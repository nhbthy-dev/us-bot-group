/** Question answering (RAG) with a step-by-step trace for the UI. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { formatVnDate, isPreviousAcademicYear, recencyAdjust } from "@/lib/core/dates";
import type { ChecklistView, CitationView } from "@/lib/core/format";
import { checkGuard } from "@/lib/core/guard";
import { buildTsQuery, expandAbbreviations } from "@/lib/core/normalize";
import { matchesProfile, type Profile } from "@/lib/core/profile";
import {
  answerSaysNotFound, bestPassage, isOtherAudience, isRelevant, isTimeSensitiveQuestion, missingNumbers,
  namedDocumentNumbers, rerankScore,
} from "@/lib/core/relevance";
import { resolveVersions, type Relation } from "@/lib/core/resolve";
import { generateGroundedAnswer, type AnswerSource } from "./ai.server";

/** Where a question came from; stored with the log so the admin can reply. */
export interface AskMeta {
  channel: "web" | "telegram";
  chat_id?: number;
  user_id?: string;
  email?: string;
}

export interface TraceStep {
  step: string;
  detail: string;
}

export type AskStatus = "answered" | "not_found" | "refused" | "not_applicable" | "error";

export interface AskResult {
  status: AskStatus;
  answer: string;
  citations: CitationView[];
  checklist: ChecklistView | null;
  superseded_notes: string[];
  trace: TraceStep[];
  latency_ms: number;
}

interface DocRow {
  id: string;
  title: string;
  url: string;
  posted_at: string | null;
  unit: string | null;
  content: string;
  summary: string | null;
  applies_khoa: number[];
  applies_ct: string[];
  deadline: string | null;
  steps: unknown;
  doc_type: string;
}

const DOC_COLUMNS =
  "id, title, url, posted_at, unit, content, summary, applies_khoa, applies_ct, deadline, steps, doc_type";

const NOT_FOUND =
  "Mình chưa tìm thấy thông tin này trong nguồn chính thống mà hệ thống đang theo dõi, nên không trả lời để tránh sai. " +
  "Bạn có thể hỏi Phòng Đào tạo (pdt_khtn@hcmus.edu.vn) về học vụ, hoặc Phòng Công tác Sinh viên (congtacsinhvien@hcmus.edu.vn) về giấy tờ, học bổng, rèn luyện.";

const PROGRAM_LABEL: Record<string, string> = {
  dai_tra: "Đại trà",
  clc: "Chất lượng cao",
  tien_tien: "Tiên tiến",
};

function stepsOf(doc: DocRow): string[] {
  return Array.isArray(doc.steps) ? doc.steps.filter((s): s is string => typeof s === "string") : [];
}

function supersededNote(
  oldTitle: string,
  oldPostedAt: string | null,
  newer?: { title: string; posted_at: string | null },
): string {
  const newerRef = newer?.posted_at
    ? `thông báo ngày ${formatVnDate(newer.posted_at)}`
    : newer?.title
      ? `thông báo “${newer.title}”`
      : "thông báo mới hơn";
  return `Thông báo “${oldTitle}” (${formatVnDate(oldPostedAt)}) đã được thay thế bởi ${newerRef}.`;
}

async function logQuery(
  question: string,
  profile: Profile,
  meta: AskMeta,
  result: Omit<AskResult, "latency_ms">,
  cited: string[],
  latency: number,
) {
  const { error } = await supabaseAdmin.from("query_logs").insert({
    question: question.slice(0, 1000),
    profile: { khoa: profile.khoa, ct: profile.ct, ...meta },
    answer: result.answer.slice(0, 4000),
    cited_doc_ids: cited,
    status: result.status,
    latency_ms: latency,
  });
  if (error) console.error("query log failed", error);
}

/** Cache window for identical questions (same profile); invalidated by any newer crawl. */
const CACHE_HOURS = 6;

/**
 * Re-serve a recent answer to the same question and profile, if no document was added or
 * changed since. Citations and checklist are rebuilt from the cited documents.
 */
async function cachedAnswer(question: string, profile: Profile, started: number): Promise<AskResult | null> {
  const since = new Date(started - CACHE_HOURS * 3_600_000).toISOString();
  const { data: hit } = await supabaseAdmin
    .from("query_logs")
    .select("answer, cited_doc_ids, created_at, profile")
    .eq("status", "answered")
    .ilike("question", question.trim().replace(/[%_\\]/g, ""))
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(5);
  const row = (hit ?? []).find((h) => {
    const p = (h.profile ?? {}) as { khoa?: number | null; ct?: string | null };
    return (p.khoa ?? null) === profile.khoa && (p.ct ?? null) === profile.ct;
  });
  if (!row?.answer || row.cited_doc_ids.length === 0) return null;
  const { data: latest } = await supabaseAdmin
    .from("documents")
    .select("fetched_at")
    .order("fetched_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latest && Date.parse(latest.fetched_at) > Date.parse(row.created_at)) return null;

  const { data: rows } = await supabaseAdmin.from("documents").select(DOC_COLUMNS).in("id", row.cited_doc_ids);
  const byId = new Map<string, DocRow>((rows ?? []).map((r) => [r.id, r as unknown as DocRow]));
  const { data: rels } = await supabaseAdmin
    .from("doc_relations")
    .select("old_doc_id, new_doc_id")
    .in("old_doc_id", row.cited_doc_ids)
    .gte("confidence", 0.6);
  const replacedByMap = new Map((rels ?? []).map((r) => [r.old_doc_id, r.new_doc_id]));
  const docs = row.cited_doc_ids.map((id) => byId.get(id)).filter((d): d is DocRow => Boolean(d));
  const primary = docs.find((d) => !replacedByMap.has(d.id));
  const steps = primary ? stepsOf(primary) : [];
  const notes: string[] = [];
  for (const d of docs) {
    const newerId = replacedByMap.get(d.id);
    if (!newerId) continue;
    const newer = byId.get(newerId);
    notes.push(supersededNote(d.title, d.posted_at, newer));
  }
  if (primary?.deadline && isPreviousAcademicYear(primary.posted_at, new Date())) {
    notes.push(
      `Thông báo chính đăng ngày ${formatVnDate(primary.posted_at)}, thuộc năm học trước. Thông báo cho năm học này có thể chưa được đăng.`,
    );
  }
  return {
    status: "answered",
    answer: row.answer,
    citations: docs.map((d, i) => ({
      n: i + 1,
      title: d.title,
      url: d.url,
      posted_at: d.posted_at,
      unit: d.unit,
      superseded: replacedByMap.has(d.id),
    })),
    checklist: primary && steps.length > 0 ? { title: primary.title, steps, deadline: primary.deadline } : null,
    superseded_notes: notes,
    trace: [{ step: "Bộ nhớ đệm", detail: `Câu hỏi giống hệt đã được trả lời trong ${CACHE_HOURS} giờ qua, chưa có dữ liệu mới → dùng lại` }],
    latency_ms: Date.now() - started,
  };
}

export async function askQuestion(
  question: string,
  profile: Profile,
  meta: AskMeta = { channel: "web" },
): Promise<AskResult> {
  const started = Date.now();
  const trace: TraceStep[] = [];
  const done = async (r: Omit<AskResult, "latency_ms" | "trace">, cited: string[] = []) => {
    const latency = Date.now() - started;
    const full = { ...r, trace };
    await logQuery(question, profile, meta, full, cited, latency);
    return { ...full, latency_ms: latency };
  };
  const empty = { citations: [], checklist: null, superseded_notes: [] };

  const cached = await cachedAnswer(question, profile, started).catch(() => null);
  if (cached) return cached;

  // a) normalise + expand abbreviations
  const expanded = expandAbbreviations(question);
  trace.push({
    step: "Chuẩn hóa & mở rộng viết tắt",
    detail: expanded === question.toLowerCase().trim() ? "Không có viết tắt cần mở rộng" : `“${expanded}”`,
  });

  // b) guard
  const guard = checkGuard(expanded);
  if (!guard.ok) {
    trace.push({ step: "Bộ lọc an toàn", detail: `Từ chối (${guard.reason}), không tìm kiếm` });
    return done({ status: "refused", answer: guard.message, ...empty });
  }
  trace.push({ step: "Bộ lọc an toàn", detail: "Câu hỏi hợp lệ" });

  // c) full-text search
  const tsq = buildTsQuery(expanded);
  if (!tsq) {
    trace.push({ step: "Tìm kiếm", detail: "Câu hỏi không có từ khóa" });
    return done({ status: "not_found", answer: NOT_FOUND, ...empty });
  }
  const { data: hits, error: searchError } = await supabaseAdmin.rpc("search_documents", {
    q: tsq,
    lim: 30,
  });
  if (searchError) throw new Error(`Tìm kiếm lỗi: ${searchError.message}`);
  const ids = (hits ?? []).map((h) => h.id);
  trace.push({
    step: "Tìm kiếm toàn văn (không dấu)",
    detail: ids.length ? `${ids.length} kết quả` : "Không có kết quả",
  });
  if (ids.length === 0) return done({ status: "not_found", answer: NOT_FOUND, ...empty });

  const { data: rows } = await supabaseAdmin.from("documents").select(DOC_COLUMNS).in("id", ids);
  const byId = new Map<string, DocRow>((rows ?? []).map((r) => [r.id, r as unknown as DocRow]));
  const ranked = ids.filter((id) => {
    const d = byId.get(id);
    return d ? isRelevant(expanded, `${d.title} ${d.summary ?? ""} ${d.content}`) : false;
  });
  if (ranked.length === 0) {
    trace.push({ step: "Ngưỡng liên quan", detail: "Không tài liệu nào khớp đủ từ khóa → không đoán" });
    return done({ status: "not_found", answer: NOT_FOUND, ...empty });
  }
  trace.push({ step: "Ngưỡng liên quan", detail: `${ranked.length} tài liệu khớp đủ từ khóa` });

  const now = new Date();
  // Date/schedule questions: newest first (+2 / -3). Other questions: only past-event notices older
  // than last academic year lose points; regulations, handbooks and procedure guides keep theirs.
  const useRecency = isTimeSensitiveQuestion(expanded);
  const scores = new Map(ranked.map((id, index) => {
    const d = byId.get(id);
    return [id, {
      score: d
        ? rerankScore(expanded, d.title, bestPassage(d.content, expanded, 2500)) + recencyAdjust(d, useRecency, now)
        : 0,
      index,
    }] as const;
  }));
  ranked.sort((a, b) => {
    const left = scores.get(a);
    const right = scores.get(b);
    if (!left || !right) return 0;
    return right.score - left.score || left.index - right.index;
  });
  trace.push({
    step: "Xếp hạng lại",
    detail: ranked.slice(0, 3).map((id) => byId.get(id)?.title ?? "").join(" · "),
  });

  // Drop notices for other audiences (cao đẳng, sau đại học, từ xa, liên thông) unless asked about.
  const ownAudience = ranked.filter((id) => !isOtherAudience(expanded, byId.get(id)?.title ?? ""));
  if (ownAudience.length < ranked.length) {
    trace.push({
      step: "Lọc đối tượng",
      detail: `Bỏ ${ranked.length - ownAudience.length} thông báo dành cho cao đẳng / sau đại học / từ xa / liên thông`,
    });
    ranked.splice(0, ranked.length, ...ownAudience);
  }
  if (ranked.length === 0) return done({ status: "not_found", answer: NOT_FOUND, ...empty });

  // profile filter: prefer what applies to the student, but still answer questions about
  // other cohorts (e.g. a 2nd-year student asking about graduation) with a clear note.
  const mine = ranked.filter((id) => matchesProfile(byId.get(id) as DocRow, profile));
  const ctLabel = profile.ct ? (PROGRAM_LABEL[profile.ct] ?? profile.ct) : "mọi chương trình";
  const audienceNotes: string[] = [];
  let pool = mine;
  if (mine.length === 0) {
    pool = ranked;
    const other = byId.get(ranked[0] as string) as DocRow;
    const who = other.applies_khoa.length ? `khóa ${other.applies_khoa.join(", ")}` : "đối tượng khác";
    audienceNotes.push(`Thông báo này dành cho ${who}, không phải khóa ${profile.khoa ?? "?"} / ${ctLabel} của bạn. Thông tin chỉ để tham khảo.`);
    trace.push({ step: "Lọc theo hồ sơ", detail: `Không có tài liệu cho hồ sơ của bạn → trả lời theo ${who}, kèm lưu ý` });
  } else {
    trace.push({
      step: "Lọc theo hồ sơ",
      detail:
        mine.length === ranked.length
          ? `Tất cả áp dụng cho khóa ${profile.khoa ?? "bất kỳ"} / ${ctLabel}`
          : `Ưu tiên ${mine.length} tài liệu áp dụng cho bạn, bỏ ${ranked.length - mine.length} tài liệu của khóa khác`,
    });
  }

  // version resolution (feature 1)
  const top = pool.slice(0, 4);
  const { data: rels } = await supabaseAdmin
    .from("doc_relations")
    .select("new_doc_id, old_doc_id, confidence")
    .or(`old_doc_id.in.(${top.join(",")}),new_doc_id.in.(${top.join(",")})`);
  const relations: Relation[] = (rels ?? []).map((r) => ({ ...r, confidence: Number(r.confidence) }));
  const missing = [...new Set(relations.flatMap((r) => [r.new_doc_id, r.old_doc_id]))].filter(
    (id) => !byId.has(id),
  );
  if (missing.length > 0) {
    const { data: extra } = await supabaseAdmin.from("documents").select(DOC_COLUMNS).in("id", missing);
    for (const r of extra ?? []) byId.set(r.id, r as unknown as DocRow);
  }
  const resolved = resolveVersions(top, byId, relations).slice(0, 4);
  const primary = resolved.find((r) => !r.superseded);
  if (!primary) return done({ status: "not_found", answer: NOT_FOUND, ...empty });
  const notes: string[] = [...audienceNotes];
  for (const r of resolved.filter((x) => x.superseded)) {
    const newer = byId.get(r.replacedBy ?? "");
    notes.push(supersededNote(r.doc.title, r.doc.posted_at, newer));
  }
  trace.push({
    step: "Kiểm tra phiên bản",
    detail:
      resolved.some((x) => x.superseded)
        ? `${resolved.filter((x) => x.superseded).length} thông báo cũ đã bị thay thế → dùng bản mới nhất`
        : "Không có thông báo nào bị thay thế",
  });

  // A document number named in the question (e.g. "nghị định 179") must appear in a source.
  const absent = missingNumbers(
    namedDocumentNumbers(expanded),
    resolved.map((r) => `${r.doc.title}\n${r.doc.content}`),
  );
  if (absent.length > 0) {
    trace.push({ step: "Kiểm tra số văn bản", detail: `Nguồn tìm được không nhắc tới số ${absent.join(", ")} → không đoán` });
    return done({ status: "not_found", answer: NOT_FOUND, ...empty });
  }

  // freshness
  const today = new Date();
  if (primary.doc.deadline && isPreviousAcademicYear(primary.doc.posted_at, today)) {
    notes.push(`Thông báo chính đăng ngày ${formatVnDate(primary.doc.posted_at)}, thuộc năm học trước. Thông báo cho năm học này có thể chưa được đăng.`);
    trace.push({ step: "Kiểm tra độ mới", detail: "Thông báo chính thuộc năm học trước → cảnh báo" });
  } else {
    trace.push({ step: "Kiểm tra độ mới", detail: `Thông báo chính đăng ${formatVnDate(primary.doc.posted_at)}` });
  }

  // e) grounded generation
  const sources: AnswerSource[] = resolved.map((r, i) => ({
    n: i + 1,
    title: r.doc.title,
    posted_at: r.doc.posted_at,
    unit: r.doc.unit,
    superseded: r.superseded,
    // Long documents (regulation PDFs): send the passages that match the question.
    content: bestPassage(r.doc.content, expanded, 2500),
  }));
  let answer: string;
  try {
    answer = await generateGroundedAnswer(question, sources, notes);
    trace.push({ step: "Sinh câu trả lời", detail: `Gemini viết từ ${sources.length} nguồn, có trích dẫn` });
  } catch (e) {
    console.error("generate failed", e);
    const s = primary.doc.summary || primary.doc.content.slice(0, 400);
    answer = `Theo “${primary.doc.title}” (${formatVnDate(primary.doc.posted_at)}) [1]: ${s}`;
    trace.push({ step: "Sinh câu trả lời", detail: "AI lỗi → trả về tóm tắt nguồn" });
  }

  if (answerSaysNotFound(answer)) {
    trace.push({ step: "Kiểm tra câu trả lời", detail: "Nguồn tìm được không chứa thông tin cần hỏi → không hiện nguồn" });
    return done({ status: "not_found", answer: NOT_FOUND, ...empty });
  }

  const citations: CitationView[] = resolved.map((r, i) => ({
    n: i + 1,
    title: r.doc.title,
    url: r.doc.url,
    posted_at: r.doc.posted_at,
    unit: r.doc.unit,
    superseded: r.superseded,
  }));
  const steps = stepsOf(primary.doc);
  const checklist: ChecklistView | null =
    steps.length > 0 ? { title: primary.doc.title, steps, deadline: primary.doc.deadline } : null;

  return done(
    { status: "answered", answer, citations, checklist, superseded_notes: notes },
    resolved.map((r) => r.doc.id),
  );
}
