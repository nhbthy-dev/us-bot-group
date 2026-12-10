/** Plain-text / Telegram-HTML formatting of answers and radar alerts (pure). */
import { daysUntil, formatVnDate } from "./dates";

export interface CitationView {
  n: number;
  title: string;
  url: string;
  posted_at: string | null;
  unit: string | null;
  superseded: boolean;
}

export interface ChecklistView {
  title: string;
  steps: string[];
  deadline: string | null;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export interface InlineMarkdownPart {
  type: "text" | "strong" | "em" | "code";
  text: string;
}

/** Parse complete inline delimiters only; unmatched punctuation stays literal. */
export function parseInlineMarkdown(text: string): InlineMarkdownPart[] {
  const parts: InlineMarkdownPart[] = [];
  const pattern = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|(?<!\*)\*([^*\n]+)\*(?!\*)|(?<![\w_])_([^_\n]+)_(?![\w_])/g;
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > start) parts.push({ type: "text", text: text.slice(start, match.index) });
    if (match[1] !== undefined) parts.push({ type: "code", text: match[1] });
    else if (match[2] !== undefined) parts.push({ type: "strong", text: match[2] });
    else parts.push({ type: "em", text: match[3] ?? match[4] ?? "" });
    start = match.index + match[0].length;
  }
  if (start < text.length) parts.push({ type: "text", text: text.slice(start) });
  return parts;
}

/** Escape source text before adding Telegram's supported formatting tags. */
export function formatTelegramMarkdown(text: string): string {
  return escapeHtml(text).replace(/`([^`\n]+)`|\*\*([^*\n]+)\*\*/g, (_match, code: string | undefined, bold: string | undefined) =>
    code !== undefined ? `<code>${code}</code>` : `<b>${bold ?? ""}</b>`,
  ).replace(/\*/g, "");
}

function safeUrl(url: string): string | null {
  return /^https?:\/\//i.test(url) ? url.replace(/"/g, "%22") : null;
}

/** "còn 5 ngày" / "hôm nay là hạn chót" / "đã quá hạn 2 ngày". */
export function countdownText(deadline: string, today: Date): string {
  const d = daysUntil(deadline, today);
  if (d > 0) return `còn ${d} ngày`;
  if (d === 0) return "hôm nay là hạn chót";
  return `đã quá hạn ${-d} ngày`;
}

/** Telegram HTML message for an answer. */
export function formatAnswerForTelegram(
  answer: string,
  citations: CitationView[],
  checklist: ChecklistView | null,
  notes: string[],
  today: Date,
): string {
  const parts: string[] = [formatTelegramMarkdown(answer)];
  for (const n of notes) parts.push(`⚠️ ${formatTelegramMarkdown(n)}`);
  if (checklist && checklist.steps.length > 0) {
    const lines = checklist.steps.map((s, i) => `${i + 1}. ${formatTelegramMarkdown(s)}`);
    const due = checklist.deadline
      ? `\nHạn chót ${formatVnDate(checklist.deadline)} (${countdownText(checklist.deadline, today)})`
      : "";
    parts.push(`<b>Checklist: ${escapeHtml(checklist.title)}</b>\n${lines.join("\n")}${due}`);
  }
  if (citations.length > 0) {
    const lines = citations.map((c) => {
      const url = safeUrl(c.url);
      const title = escapeHtml(c.title);
      const link = url ? `<a href="${url}">${title}</a>` : title;
      const old = c.superseded ? " — <i>đã bị thay thế</i>" : "";
      return `[${c.n}] ${link} (${formatVnDate(c.posted_at)})${old}`;
    });
    parts.push(`<b>Nguồn</b>\n${lines.join("\n")}`);
  }
  return parts.join("\n\n");
}

export interface AlertView {
  title: string;
  url: string;
  summary: string | null;
  deadline: string | null;
  posted_at: string | null;
  unit: string | null;
  replacesPostedAt: string | null;
  replacesOld?: boolean;
  replayOf: string | null;
  important?: boolean;
}

/** Telegram HTML message for a Radar alert. */
export function formatRadarAlert(a: AlertView, today: Date): string {
  const head = a.replayOf
    ? `<i>[Phát lại sự kiện thật ngày ${formatVnDate(a.replayOf)}]</i>\n`
    : "";
  const tag = a.important ? "❗ QUAN TRỌNG · " : "";
  const lines = [`${head}<b>${tag}Radar US BOT: ${escapeHtml(a.title)}</b>`];
  if (a.summary) lines.push(escapeHtml(a.summary));
  if (a.replacesPostedAt) {
    lines.push(`⚠️ Thay thế thông báo ngày ${formatVnDate(a.replacesPostedAt)}.`);
  } else if (a.replacesOld) {
    lines.push("⚠️ Thay thế thông báo trước đó.");
  }
  if (a.deadline)
    lines.push(`Hạn chót: ${formatVnDate(a.deadline)} (${countdownText(a.deadline, today)})`);
  const url = safeUrl(a.url);
  const src = `${escapeHtml(a.unit ?? "Nguồn")} · ${formatVnDate(a.posted_at)}`;
  lines.push(url ? `<a href="${url}">${src}</a>` : src);
  return lines.join("\n");
}

export interface DigestItem {
  title: string;
  url: string;
  deadline: string;
}

/** Daily "deadlines soon" message for one student. */
export function formatDeadlineDigest(items: DigestItem[], today: Date): string {
  const lines = items.map((it) => {
    const url = safeUrl(it.url);
    const title = escapeHtml(it.title);
    const link = url ? `<a href="${url}">${title}</a>` : title;
    return `• ${link}\n  Hạn ${formatVnDate(it.deadline)} (${countdownText(it.deadline, today)})`;
  });
  return `<b>⏰ Sắp hết hạn</b>\n${lines.join("\n")}\n\nGõ câu hỏi nếu bạn cần biết cách thực hiện.`;
}

function closingTagsFor(html: string): string {
  const stack: string[] = [];
  for (const m of html.matchAll(/<\/?([a-z]+)(?:\s[^>]*)?>/gi)) {
    const raw = m[0];
    const tag = m[1]?.toLowerCase() ?? "";
    if (raw.startsWith("</")) {
      const idx = stack.lastIndexOf(tag);
      if (idx !== -1) stack.splice(idx, 1);
    } else if (!raw.endsWith("/>")) {
      stack.push(tag);
    }
  }
  return stack
    .reverse()
    .map((t) => `</${t}>`)
    .join("");
}

/** Truncate Telegram HTML safely without leaving broken tags or entities. */
export function truncateTelegramHtml(html: string, maxLen = 4000): string {
  if (html.length <= maxLen) return html;
  const suffix = "…";
  const lines = html.split("\n");
  let kept = "";
  for (const line of lines) {
    const next = kept ? `${kept}\n${line}` : line;
    const closing = closingTagsFor(next);
    if (next.length + closing.length + suffix.length + 1 <= maxLen) {
      kept = next;
    } else {
      break;
    }
  }
  if (kept) return `${kept}${closingTagsFor(kept)}\n${suffix}`;

  // Single oversized line: strip partial trailing tag/entity before closing open tags.
  let cut = html.slice(0, Math.max(0, maxLen - 20));
  cut = cut.replace(/<[^>]*$/, "").replace(/&[a-z0-9#]*$/i, "");
  let closing = closingTagsFor(cut);
  const avail = Math.max(0, maxLen - closing.length - suffix.length);
  if (cut.length > avail) {
    cut = cut.slice(0, avail).replace(/<[^>]*$/, "").replace(/&[a-z0-9#]*$/i, "");
    closing = closingTagsFor(cut);
  }
  return `${cut}${closing}${suffix}`;
}
