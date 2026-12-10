/** Crawler: listing → detail pages → AI annotation → supersession → upsert. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  extractArticleLinks, extractAttachmentLinks, extractMainText, extractPaginationLinks, extractPdfLinks, extractPostedAt,
  driveDownloadUrl, extractSitemapLinks, extractTitle, isPdfUrl, pdfTitleFromUrl, pdfUploadDate, sanitizeText, sha256,
} from "@/lib/core/extract";
import type { AttachmentLink } from "@/lib/core/extract";
import { detectSupersession, findAmendmentKeyword, type DocFacts } from "@/lib/core/supersession";
import { annotateDocument, type DocAnnotation } from "./ai.server";
import { fetchPdfText } from "./pdf.server";

const USER_AGENT = "US-BOT student project";
const DELAY_MS = 1500;
/** PDF attachments read per page (each can be a long regulation). */
const MAX_PDFS_PER_PAGE = 2;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface SourceRow {
  id: string;
  name: string;
  unit: string;
  list_url: string;
  base_url: string;
  link_pattern: string | null;
}

export interface CrawlReport {
  source: string;
  fetched: number;
  new: number;
  changed: number;
  relations: number;
  skipped: number;
  error?: string;
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xml" },
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} khi tải ${url}`);
  return res.text();
}

type IngestStatus = "new" | "changed" | "unchanged" | "skipped";
export interface IngestResult {
  status: IngestStatus;
  url: string;
  title?: string;
  relations: number;
  docId?: string;
  /** Why a page was skipped. */
  reason?: string;
}

const FALLBACK: DocAnnotation = {
  doc_type: "khac", event_type: "khac", term: null, applies_khoa: [], applies_ct: [], deadline: null,
  is_amendment: false, steps: [], office: null, summary: "",
};

/** Read a page (HTML) or a PDF URL into title, text and its attachment links. */
async function readSource(url: string) {
  const drive = driveDownloadUrl(url);
  if (isPdfUrl(url) || drive) {
    const pdf = await fetchPdfText(drive ?? url);
    const title = drive ? (pdf.title ?? "Tài liệu Google Drive") : pdfTitleFromUrl(url);
    return {
      html: "", title, text: pdf.text ?? "", pdfs: [] as string[], files: [] as AttachmentLink[], isPdf: true,
      error: pdf.error,
    };
  }
  const html = await fetchText(url);
  return {
    html, title: extractTitle(html), text: extractMainText(html), pdfs: extractPdfLinks(html, url),
    files: extractAttachmentLinks(html, url), isPdf: false, error: undefined as string | undefined,
  };
}

/**
 * Fetch, parse, annotate and store one detail page (or a PDF URL).
 * The change hash covers the page text and attachment links, so attachments are only
 * downloaded again when the page itself changed.
 */
export async function ingestPage(url: string, source: SourceRow | null): Promise<IngestResult> {
  const { html, title, text, pdfs, files, isPdf, error } = await readSource(url);
  // A short notice that only says "xem file đính kèm" is still worth keeping: its title and
  // attachment links let the bot answer "xem ở đâu" with the official link.
  if (text.length < (isPdf ? 80 : 150) && pdfs.length === 0 && files.length === 0) {
    return { status: "skipped", url, title, relations: 0, reason: error ?? "Trang quá ngắn, không có nội dung" };
  }

  const base = [
    text,
    ...pdfs.map((p) => `Tệp đính kèm: ${p}`),
    ...files.map((f) => `Tệp đính kèm: ${f.name} (${f.url})`),
  ].join("\n");
  const hash = await sha256(base);
  const { data: existing } = await supabaseAdmin
    .from("documents").select("id, content_hash").eq("url", url).maybeSingle();
  if (existing?.content_hash === hash) return { status: "unchanged", url, title, relations: 0, docId: existing.id };

  let content = base;
  // Google Drive files linked from a notice are usually the PDF itself (e.g. thông báo học phí).
  const driveFiles = files.flatMap((f) => {
    const download = driveDownloadUrl(f.url);
    return download ? [{ link: f.url, download }] : [];
  });
  const toRead = [...pdfs.map((p) => ({ link: p, download: p })), ...driveFiles].slice(0, MAX_PDFS_PER_PAGE);
  for (const { link, download } of toRead) {
    await sleep(DELAY_MS);
    const { text: pdfText } = await fetchPdfText(download);
    if (pdfText) content += `\n\n--- Nội dung tệp đính kèm (${link}) ---\n${pdfText}`;
  }

  const postedAt = extractPostedAt(html, text) ?? (isPdf ? pdfUploadDate(url) : null);
  let ann = FALLBACK;
  try {
    ann = await annotateDocument(title, content, postedAt);
  } catch (e) {
    console.error("annotate failed", url, e);
    ann = { ...FALLBACK, is_amendment: findAmendmentKeyword(title) !== null };
  }

  content = sanitizeText(content);
  const row = {
    source_id: source?.id ?? null,
    url,
    title: sanitizeText(title) || url,
    posted_at: postedAt,
    unit: source?.unit ?? new URL(url).hostname,
    content,
    content_hash: hash,
    fetched_at: new Date().toISOString(),
    doc_type: ann.doc_type,
    event_type: ann.event_type,
    term: ann.term,
    applies_khoa: ann.applies_khoa,
    applies_ct: ann.applies_ct,
    deadline: ann.deadline,
    is_amendment: ann.is_amendment,
    steps: ann.steps.length > 0 ? ann.steps : null,
    office: ann.office,
    summary: sanitizeText(ann.summary ?? ""),
  };
  const { data: saved, error: saveError } = await supabaseAdmin
    .from("documents").upsert(row, { onConflict: "url" }).select("id").single();
  if (saveError || !saved) throw new Error(`Lưu tài liệu thất bại: ${saveError?.message}`);

  const relations = await linkSupersession({ ...row, id: saved.id });
  return { status: existing ? "changed" : "new", url, title, relations, docId: saved.id };
}

/** Apply the rule-based supersession module against stored candidates. */
async function linkSupersession(doc: DocFacts): Promise<number> {
  if (doc.event_type === "khac" || !doc.term) return 0;
  const { data: others } = await supabaseAdmin
    .from("documents")
    .select("id, title, content, event_type, term, applies_khoa, posted_at, deadline, is_amendment")
    .eq("event_type", doc.event_type)
    .eq("term", doc.term)
    .neq("id", doc.id)
    .limit(50);
  const found = detectSupersession(doc, others ?? []);
  if (found.length === 0) return 0;
  const { error } = await supabaseAdmin.from("doc_relations").upsert(
    found.map((r) => ({ new_doc_id: doc.id, ...r })),
    { onConflict: "new_doc_id,old_doc_id" },
  );
  if (error) console.error("relation insert failed", error);
  return found.length;
}

/**
 * Crawl one source: new links first (bounded), then re-check a few known ones for changes.
 * `pages` > 1 also follows the listing's pagination (deep crawl, used when seeding data).
 */
export async function crawlSource(source: SourceRow, maxNew = 15, recheck = 3, pages = 1): Promise<CrawlReport> {
  const report: CrawlReport = { source: source.name, fetched: 0, new: 0, changed: 0, relations: 0, skipped: 0 };
  try {
    const listing = await fetchText(source.list_url);
    const isXml = listing.trimStart().startsWith("<?xml") || source.list_url.endsWith(".xml");
    const links = isXml
      ? extractSitemapLinks(listing, source.link_pattern)
      : extractArticleLinks(listing, source.list_url, source.link_pattern);
    if (!isXml && pages > 1) {
      for (const pageUrl of extractPaginationLinks(listing, source.list_url, pages - 1)) {
        await sleep(DELAY_MS);
        try {
          links.push(...extractArticleLinks(await fetchText(pageUrl), pageUrl, source.link_pattern));
        } catch (e) {
          console.error("listing page failed", pageUrl, e);
        }
      }
    }
    const urls = [...new Set(links.map((l) => l.url))].slice(0, 60 * pages);
    const knownSet = new Set<string>();
    for (let i = 0; i < urls.length; i += 50) {
      const { data: known } = await supabaseAdmin.from("documents").select("url").in("url", urls.slice(i, i + 50));
      for (const k of known ?? []) knownSet.add(k.url);
    }
    const queue = [
      ...urls.filter((u) => !knownSet.has(u)).slice(0, maxNew),
      ...urls.filter((u) => knownSet.has(u)).slice(0, recheck),
    ];
    for (const url of queue) {
      await sleep(DELAY_MS);
      try {
        const r = await ingestPage(url, source);
        report.fetched++;
        if (r.status === "new") report.new++;
        if (r.status === "changed") report.changed++;
        if (r.status === "skipped") report.skipped++;
        report.relations += r.relations;
      } catch (e) {
        console.error("page failed", url, e);
        report.skipped++;
      }
    }
  } catch (e) {
    report.error = e instanceof Error ? e.message : String(e);
  }
  await supabaseAdmin.from("sources").update({ last_crawled_at: new Date().toISOString() }).eq("id", source.id);
  return report;
}

/** Crawl enabled sources (optionally only the stalest `limit`). */
export async function crawlAll(
  opts: { limit?: number; maxNew?: number; sourceId?: string; pages?: number } = {},
): Promise<CrawlReport[]> {
  let q = supabaseAdmin
    .from("sources").select("id, name, unit, list_url, base_url, link_pattern").eq("enabled", true)
    .order("last_crawled_at", { ascending: true, nullsFirst: true });
  if (opts.sourceId) q = q.eq("id", opts.sourceId);
  if (opts.limit) q = q.limit(opts.limit);
  const { data: sources } = await q;
  const reports: CrawlReport[] = [];
  for (const s of sources ?? []) reports.push(await crawlSource(s, opts.maxNew ?? 15, 3, opts.pages ?? 1));
  return reports;
}
