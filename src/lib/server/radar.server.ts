/** Radar (feature 2): push new, relevant announcements to Telegram subscribers. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { daysUntil, isQuietHours, vnDateString } from "@/lib/core/dates";
import { formatDeadlineDigest, formatRadarAlert } from "@/lib/core/format";
import { deadlineSoon, isImportant } from "@/lib/core/importance";
import { matchesProfile } from "@/lib/core/profile";
import { sendMessage, telegramConfigured, TelegramError } from "./telegram.server";

export interface RadarReport {
  sent: number;
  skipped: number;
  quiet: boolean;
  error?: string;
}

interface AlertDoc {
  id: string;
  title: string;
  url: string;
  summary: string | null;
  deadline: string | null;
  posted_at: string | null;
  unit: string | null;
  applies_khoa: number[];
  applies_ct: string[];
  event_type: string;
}

const DOC_COLUMNS = "id, title, url, summary, deadline, posted_at, unit, applies_khoa, applies_ct, event_type";
/** Only recent announcements are pushed, so the first crawl does not flood subscribers. */
const RECENT_DAYS = 14;
/** Per run: important notices first (up to 5), then at most 2 others (events, seminars). */
const MAX_IMPORTANT = 5;
const MAX_OTHER = 2;
const SEND_PACE_MS = 40;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isUnreachableChatError(err: unknown): boolean {
  if (!(err instanceof TelegramError)) return false;
  if (err.status === 403) return true;
  return err.status === 400 && /chat not found|user is deactivated/i.test(err.message);
}

async function pruneBlockedSubscriber(chatId: number): Promise<void> {
  const { error } = await supabaseAdmin.from("subscribers").delete().eq("telegram_chat_id", chatId);
  if (error) console.error("prune subscriber failed", chatId, error);
}

/** Batch-load supersession metadata for candidate docs: which are replaced, and what each replaces. */
async function loadRelationMaps(docIds: string[]) {
  if (docIds.length === 0) {
    return { supersededSet: new Set<string>(), replacesMap: new Map<string, string | null>() };
  }
  const [{ data: supersededRels }, { data: newRels }] = await Promise.all([
    supabaseAdmin.from("doc_relations").select("old_doc_id").in("old_doc_id", docIds).gte("confidence", 0.6),
    supabaseAdmin
      .from("doc_relations")
      .select("new_doc_id, old_doc_id, confidence")
      .in("new_doc_id", docIds)
      .gte("confidence", 0.6)
      .order("confidence", { ascending: false }),
  ]);
  const supersededSet = new Set((supersededRels ?? []).map((r) => r.old_doc_id));
  const newToOld = new Map<string, string>();
  for (const r of newRels ?? []) {
    if (!newToOld.has(r.new_doc_id)) newToOld.set(r.new_doc_id, r.old_doc_id);
  }
  const oldIds = [...new Set(newToOld.values())];
  const { data: oldDocs } = oldIds.length
    ? await supabaseAdmin.from("documents").select("id, posted_at").in("id", oldIds)
    : { data: [] };
  const oldPosted = new Map((oldDocs ?? []).map((d) => [d.id, d.posted_at]));
  const replacesMap = new Map<string, string | null>();
  for (const [newId, oldId] of newToOld) {
    replacesMap.set(newId, oldPosted.get(oldId) ?? null);
  }
  return { supersededSet, replacesMap };
}

/**
 * Send every recent doc that a subscriber has not been alerted about yet.
 * Idempotent (alerts table), and quiet hours simply postpone delivery to a later run.
 */
export async function runRadar(now = new Date()): Promise<RadarReport> {
  const report: RadarReport = { sent: 0, skipped: 0, quiet: isQuietHours(now) };
  if (!telegramConfigured()) return { ...report, error: "Telegram chưa được kết nối" };
  if (report.quiet) return report;

  const { data: locked } = await supabaseAdmin.rpc("try_lock", { lock_name: "radar", seconds: 300 });
  if (!locked) return { ...report, error: "Radar đang chạy ở tiến trình khác" };

  try {
    const since = vnDateString(new Date(now.getTime() - RECENT_DAYS * 86_400_000));
    const { data: docs } = await supabaseAdmin
      .from("documents")
      .select(DOC_COLUMNS)
      .or(`posted_at.gte.${since},and(posted_at.is.null,doc_type.eq.thong_bao,fetched_at.gte.${since})`)
      .order("posted_at", { ascending: false, nullsFirst: false })
      .order("fetched_at", { ascending: false })
      .limit(120);
    const { data: subs } = await supabaseAdmin.from("subscribers").select("telegram_chat_id, khoa, ct");
    if (!docs?.length || !subs?.length) return report;

    const docIds = docs.map((d) => d.id);
    const [{ data: sentRows }, { supersededSet, replacesMap }] = await Promise.all([
      supabaseAdmin.from("alerts").select("doc_id, chat_id").in("doc_id", docIds),
      loadRelationMaps(docIds),
    ]);
    const already = new Set((sentRows ?? []).map((a) => `${a.doc_id}:${a.chat_id}`));

    const active = (docs as unknown as AlertDoc[]).filter(
      (d) => !supersededSet.has(d.id) && (!d.deadline || daysUntil(d.deadline, now) >= 0),
    );
    const ordered = [...active.filter((d) => isImportant(d)), ...active.filter((d) => !isImportant(d))];

    for (const sub of subs) {
      let important = 0;
      let other = 0;
      for (const d of ordered) {
        const imp = isImportant(d);
        if (imp ? important >= MAX_IMPORTANT : other >= MAX_OTHER) continue;
        if (already.has(`${d.id}:${sub.telegram_chat_id}`)) continue;
        if (!matchesProfile(d, { khoa: sub.khoa, ct: sub.ct })) continue;

        const hasRelation = replacesMap.has(d.id);
        const text = formatRadarAlert(
          {
            ...d,
            replacesPostedAt: replacesMap.get(d.id) ?? null,
            replacesOld: hasRelation,
            replayOf: null,
            important: imp,
          },
          now,
        );
        try {
          await sendMessage(sub.telegram_chat_id, text);
          await supabaseAdmin
            .from("alerts")
            .upsert(
              { doc_id: d.id, chat_id: sub.telegram_chat_id },
              { onConflict: "doc_id,chat_id", ignoreDuplicates: true },
            );
          report.sent++;
          if (imp) important++;
          else other++;
          await sleep(SEND_PACE_MS);
        } catch (e) {
          console.error("radar send failed", sub.telegram_chat_id, e);
          report.skipped++;
          if (isUnreachableChatError(e)) {
            await pruneBlockedSubscriber(sub.telegram_chat_id);
            break;
          }
        }
      }
    }
    return report;
  } finally {
    await supabaseAdmin.from("job_locks").delete().eq("name", "radar");
  }
}

/**
 * Demo helper: re-send the alert for the newer doc of a real relation, clearly labelled
 * as a replay. Ignores quiet hours and does not touch the alerts table.
 */
export async function replayRelation(relationId: string, now = new Date()): Promise<RadarReport> {
  const report: RadarReport = { sent: 0, skipped: 0, quiet: false };
  if (!telegramConfigured()) return { ...report, error: "Telegram chưa được kết nối" };
  const { data: rel } = await supabaseAdmin
    .from("doc_relations")
    .select("new_doc_id, old_doc_id")
    .eq("id", relationId)
    .maybeSingle();
  if (!rel) return { ...report, error: "Không tìm thấy quan hệ" };
  const { data: pair } = await supabaseAdmin
    .from("documents")
    .select(DOC_COLUMNS)
    .in("id", [rel.new_doc_id, rel.old_doc_id]);
  const doc = (pair ?? []).find((p) => p.id === rel.new_doc_id) as unknown as AlertDoc | undefined;
  const old = (pair ?? []).find((p) => p.id === rel.old_doc_id);
  if (!doc) return { ...report, error: "Không tìm thấy tài liệu" };
  const { data: subs } = await supabaseAdmin.from("subscribers").select("telegram_chat_id, khoa, ct");
  const text = formatRadarAlert(
    {
      ...doc,
      replacesPostedAt: old?.posted_at ?? null,
      replacesOld: true,
      replayOf: doc.posted_at ?? vnDateString(now),
      important: isImportant(doc),
    },
    now,
  );
  for (const sub of subs ?? []) {
    if (!matchesProfile(doc, { khoa: sub.khoa, ct: sub.ct })) {
      report.skipped++;
      continue;
    }
    try {
      await sendMessage(sub.telegram_chat_id, text);
      report.sent++;
      await sleep(SEND_PACE_MS);
    } catch (e) {
      console.error("replay send failed", e);
      report.skipped++;
      if (isUnreachableChatError(e)) await pruneBlockedSubscriber(sub.telegram_chat_id);
    }
  }
  return report;
}

/**
 * Once a day (first run after 07:00 Vietnam time): remind each subscriber of important
 * deadlines in the next 3 days. A per-day lock makes it idempotent across runs.
 */
export async function runDeadlineDigest(
  now = new Date(),
  opts: { force?: boolean } = {},
): Promise<{ sent: number; failed?: number; skipped?: string }> {
  if (!telegramConfigured()) return { sent: 0, skipped: "Telegram chưa được kết nối" };
  const vnHour = (now.getUTCHours() + 7) % 24;
  if (!opts.force && (vnHour < 7 || isQuietHours(now))) return { sent: 0, skipped: "ngoài khung giờ gửi" };
  const day = vnDateString(now);
  const lockName = `digest-${day}`;
  if (!opts.force) {
    const { data: first } = await supabaseAdmin.rpc("try_lock", { lock_name: lockName, seconds: 172_800 });
    if (!first) return { sent: 0, skipped: "đã gửi hôm nay" };
  }

  const horizon = vnDateString(new Date(now.getTime() + 3 * 86_400_000));
  const { data: docs } = await supabaseAdmin
    .from("documents")
    .select(DOC_COLUMNS)
    .gte("deadline", day)
    .lte("deadline", horizon)
    .order("deadline", { ascending: true })
    .limit(40);
  const { data: subs } = await supabaseAdmin.from("subscribers").select("telegram_chat_id, khoa, ct");
  const candidates = ((docs ?? []) as unknown as AlertDoc[]).filter(
    (d) => isImportant(d) && deadlineSoon(d.deadline, now),
  );
  // Skip announcements that a newer one has replaced (the newer one carries the real deadline).
  const { data: rels } = candidates.length
    ? await supabaseAdmin
        .from("doc_relations")
        .select("old_doc_id")
        .in(
          "old_doc_id",
          candidates.map((d) => d.id),
        )
        .gte("confidence", 0.6)
    : { data: [] };
  const replaced = new Set((rels ?? []).map((r) => r.old_doc_id));
  const soon = candidates.filter((d) => !replaced.has(d.id));
  let sent = 0;
  let failed = 0;
  for (const sub of subs ?? []) {
    const mine = soon
      .filter((d) => matchesProfile(d, { khoa: sub.khoa, ct: sub.ct }))
      .slice(0, 6)
      .map((d) => ({ title: d.title, url: d.url, deadline: d.deadline as string }));
    if (mine.length === 0) continue;
    try {
      await sendMessage(sub.telegram_chat_id, formatDeadlineDigest(mine, now));
      sent++;
      await sleep(SEND_PACE_MS);
    } catch (e) {
      console.error("digest send failed", sub.telegram_chat_id, e);
      failed++;
      if (isUnreachableChatError(e)) await pruneBlockedSubscriber(sub.telegram_chat_id);
    }
  }
  if (!opts.force && sent === 0 && failed > 0) {
    await supabaseAdmin.from("job_locks").delete().eq("name", lockName);
  }
  return failed > 0 ? { sent, failed } : { sent };
}

