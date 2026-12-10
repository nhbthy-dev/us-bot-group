/** Regex-based HTML extraction that runs on Workers without a DOM (pure). */
import { parseVietnameseDate } from "./dates";

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

export interface FoundLink {
  url: string;
  text: string;
}

function resolveUrl(href: string, base: string): string | null {
  try {
    const u = new URL(decodeEntities(href), base);
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

const NOTICE_HINT =
  /(thong-bao|thông báo|ke-hoach|kế hoạch|huong-dan|hướng dẫn|lich|lịch|dang-ky|đăng ký|hoc-phi|học phí|hoc-bong|học bổng|tot-nghiep|tốt nghiệp|quy-dinh|quy định|ket-qua|kết quả|tuyen|danh sách|danh-sach|thoi-khoa-bieu|thời khóa biểu)/i;
const SKIP = /\.(jpg|jpeg|png|gif|svg|zip|rar|docx?|xlsx?|pdf)$|\/(tag|category|author|page|wp-content|feed)\//i;

/** Same-domain article links from a listing page. */
export function extractArticleLinks(
  html: string,
  pageUrl: string,
  linkPattern: string | null,
): FoundLink[] {
  const host = new URL(pageUrl).hostname.replace(/^www\./, "");
  const pattern = linkPattern ? new RegExp(linkPattern) : null;
  const seen = new Map<string, FoundLink>();
  const re = /<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const url = resolveUrl(m[1] ?? "", pageUrl);
    if (!url) continue;
    const u = new URL(url);
    if (u.hostname.replace(/^www\./, "") !== host || SKIP.test(u.pathname)) continue;
    if (u.pathname === "/" || url === pageUrl) continue;
    const text = stripTags(m[2] ?? "");
    const ok = pattern
      ? pattern.test(u.pathname)
      : text.length > 20 && (NOTICE_HINT.test(text) || NOTICE_HINT.test(u.pathname) || text.length > 40);
    if (ok && !seen.has(url)) seen.set(url, { url, text });
  }
  return [...seen.values()];
}

/** <loc> URLs from a sitemap XML. */
export function extractSitemapLinks(xml: string, linkPattern: string | null): FoundLink[] {
  const pattern = linkPattern ? new RegExp(linkPattern) : null;
  const out: FoundLink[] = [];
  for (const m of xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) {
    const url = m[1] ?? "";
    const path = new URL(url).pathname;
    if (path === "/" || (pattern && !pattern.test(path))) continue;
    out.push({ url, text: path });
  }
  return out;
}

export function extractTitle(html: string): string {
  const og = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html);
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const t = /<title>([\s\S]*?)<\/title>/i.exec(html);
  const raw = stripTags(h1?.[1] ?? "") || decodeEntities(og?.[1] ?? "") || stripTags(t?.[1] ?? "");
  return raw.replace(/\s*[|–-]\s*(Trường|HCMUS|Khoa|Phòng).*$/i, "").trim().slice(0, 300);
}

/** Main readable text: prefers <article>/<main>/content blocks, strips chrome and scripts. */
export function extractMainText(html: string): string {
  let body = html
    .replace(/<(script|style|noscript|svg|iframe|form)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const block =
    /<article\b[\s\S]*?<\/article>/i.exec(body)?.[0] ??
    /<main\b[\s\S]*?<\/main>/i.exec(body)?.[0] ??
    /<div[^>]+class=["'][^"']*(entry-content|post-content|item-page|article-content|content-detail|news-detail)[^"']*["'][\s\S]*$/i.exec(body)?.[0];
  if (block) body = block;
  body = body.replace(/<(nav|header|footer|aside)\b[\s\S]*?<\/\1>/gi, " ");
  const withBreaks = body.replace(/<\/(p|div|li|h[1-6]|tr|br)>|<br\s*\/?>/gi, "\n");
  return decodeEntities(withBreaks.replace(/<[^>]+>/g, " "))
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 0)
    .join("\n")
    .slice(0, 30000);
}

export function extractPdfLinks(html: string, pageUrl: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/href\s*=\s*["']([^"']+\.pdf(?:\?[^"']*)?)["']/gi)) {
    const u = resolveUrl(m[1] ?? "", pageUrl);
    if (u) out.add(u);
  }
  return [...out];
}

export interface AttachmentLink {
  url: string;
  /** File name shown to students, e.g. "LICH_THI_CUOI_KY_HK1_2627.xlsx". */
  name: string;
}

const OFFICE_FILE = /\.(xlsx?|docx?|pptx?|csv)(?:[?#].*)?$/i;
const GOOGLE_FILE = /^https:\/\/(?:drive|docs)\.google\.com\//i;
const MAX_ATTACHMENTS = 10;

/**
 * Non-PDF attachments of a notice: Office files (lịch thi đăng dạng Excel) and Google
 * Drive/Docs/Sheets links. PDFs are handled by extractPdfLinks. Keeping these lets a
 * short page such as "Sinh viên xem trong file đính kèm" still be answered with its link.
 */
export function extractAttachmentLinks(html: string, pageUrl: string): AttachmentLink[] {
  const out = new Map<string, AttachmentLink>();
  for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = resolveUrl(m[1] ?? "", pageUrl);
    if (!url || out.has(url) || isPdfUrl(url)) continue;
    if (!OFFICE_FILE.test(url) && !GOOGLE_FILE.test(url)) continue;
    let fileName = url.split(/[?#]/)[0]?.split("/").pop() ?? "";
    try {
      fileName = decodeURIComponent(fileName);
    } catch {
      /* keep raw */
    }
    const label = stripTags(m[2] ?? "").replace(/\s+/g, " ").trim();
    const name = OFFICE_FILE.test(url) ? fileName : label || "Tài liệu Google";
    out.set(url, { url, name: name || url });
    if (out.size >= MAX_ATTACHMENTS) break;
  }
  return [...out.values()];
}

/** Hex sha256 using Web Crypto (Workers + Node). */
export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Posting date: article meta → <time> → first Vietnamese date near the top of the text. */
export function extractPostedAt(html: string, mainText: string): string | null {
  const meta =
    /<meta[^>]+(?:article:published_time|datePublished|og:updated_time)["'][^>]+content=["'](\d{4}-\d{2}-\d{2})/i.exec(html) ??
    /"datePublished"\s*:\s*"(\d{4}-\d{2}-\d{2})/i.exec(html) ??
    /<time[^>]+datetime=["'](\d{4}-\d{2}-\d{2})/i.exec(html);
  if (meta?.[1]) return meta[1];
  // Khảo thí publishes scanned notices: the dated notice image matches the
  // date printed on the scan, while visitor counters elsewhere are unrelated.
  const noticeImage = /<img\b[^>]*\bsrc=["'][^"']*\/images\/thongbao\/(\d{4})-(\d{2})-(\d{2})[-_][^"']*["']/i.exec(html);
  if (noticeImage) {
    const date = parseVietnameseDate(`${noticeImage[3]}/${noticeImage[2]}/${noticeImage[1]}`);
    if (date) return date;
  }
  return parseVietnameseDate(mainText.slice(0, 800)) ?? parseVietnameseDate(mainText);
}

/** Undated PDFs in WordPress uploads use the first day of their upload month. */
export function pdfUploadDate(url: string): string | null {
  if (!isPdfUrl(url)) return null;
  const match = /\/wp-content\/uploads\/(\d{4})\/(\d{2})\//i.exec(url);
  return match ? parseVietnameseDate(`01/${match[2]}/${match[1]}`) : null;
}

/** True when a URL points at a PDF file. */
export function isPdfUrl(url: string): boolean {
  return /\.pdf(?:[?#].*)?$/i.test(url);
}

/** Readable title from a PDF URL: "quy-che-dao-tao_2024.pdf" → "quy che dao tao 2024". */
export function pdfTitleFromUrl(url: string): string {
  let name = url.split(/[?#]/)[0]?.split("/").pop() ?? url;
  try {
    name = decodeURIComponent(name);
  } catch {
    /* keep raw */
  }
  return name.replace(/\.pdf$/i, "").replace(/[-_+]+/g, " ").replace(/\s+/g, " ").trim() || url;
}

const PAGE_PARAM = /[?&](?:page|paged|p|trang|start)=(\d+)|\/page\/(\d+)|\/trang-(\d+)|[-/]p(\d+)(?:\.html?)?$/i;

/**
 * Next listing pages (page 2, 3, …) linked from a listing page, same host only,
 * ordered by page number. Used by the one-off "deep crawl" when seeding data.
 */
export function extractPaginationLinks(html: string, listUrl: string, maxPages = 3): string[] {
  let host: string;
  try {
    host = new URL(listUrl).host;
  } catch {
    return [];
  }
  const found = new Map<string, number>();
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = resolveUrl(decodeEntities(m[1] ?? ""), listUrl);
    if (!url || url === listUrl) continue;
    try {
      if (new URL(url).host !== host) continue;
    } catch {
      continue;
    }
    const text = stripTags(m[2] ?? "").trim().toLowerCase();
    const p = PAGE_PARAM.exec(url);
    const fromUrl = p ? Number(p[1] ?? p[2] ?? p[3] ?? p[4]) : NaN;
    const fromText = /^\d{1,3}$/.test(text) ? Number(text) : NaN;
    const isNext = /^(›|»|>|next|sau|trang sau|tiếp|tiếp theo)$/.test(text);
    let page = Number.isFinite(fromUrl) ? fromUrl : fromText;
    if (!Number.isFinite(page) && isNext && p) page = 2;
    if (!Number.isFinite(page) || page < 2 || page > maxPages + 1) continue;
    if (!p && !Number.isFinite(fromText)) continue;
    if (!found.has(url)) found.set(url, page);
  }
  const byPage = new Map<number, string>();
  for (const [url, page] of [...found].sort((a, b) => a[1] - b[1])) if (!byPage.has(page)) byPage.set(page, url);
  return [...byPage.values()].slice(0, maxPages);
}

/**
 * Google Drive "view" links open a viewer page, not the file. Return the direct
 * download URL for a shared file, or null when the URL is not a Drive file link.
 */
export function driveDownloadUrl(url: string): string | null {
  const m =
    /drive\.google\.com\/file\/d\/([\w-]{10,})/i.exec(url) ??
    /drive\.google\.com\/(?:open|uc)\?(?:[^#]*&)?id=([\w-]{10,})/i.exec(url);
  return m ? `https://drive.google.com/uc?export=download&id=${m[1]}` : null;
}

/**
 * Remove characters Postgres text cannot store or that only add noise: NUL and other
 * control characters (tabs/newlines kept) and unpaired UTF-16 surrogates, which PDF
 * text extraction sometimes produces.
 */
export function sanitizeText(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
}
