/** Relevance gate for search hits (pure): refuse to answer rather than guess. */
import { removeDiacritics, searchTokens } from "./normalize";

/** Share of the question's content tokens that occur in the document text (0..1). */
export function tokenCoverage(question: string, docText: string): number {
  const q = searchTokens(question);
  if (q.length === 0) return 0;
  const words = new Set(removeDiacritics(docText.toLowerCase()).match(/[a-z0-9]+/g) ?? []);
  return q.filter((t) => words.has(t)).length / q.length;
}

export const MIN_COVERAGE = 0.5;

/** True when some pair of adjacent question words also appears side by side in the document. */
export function hasPhraseMatch(question: string, docText: string): boolean {
  const q = searchTokens(question);
  if (q.length < 2) return true;
  const words = removeDiacritics(docText.toLowerCase()).match(/[a-z0-9]+/g) ?? [];
  const pairs = new Set<string>();
  for (let i = 0; i < words.length - 1; i++) pairs.add(`${words[i]} ${words[i + 1]}`);
  for (let i = 0; i < q.length - 1; i++) if (pairs.has(`${q[i]} ${q[i + 1]}`)) return true;
  return false;
}

/**
 * A hit is usable when enough of the question's words appear in it and, for multi-word
 * questions, at least one phrase matches ("thư viện", not "thư" here and "viên" there).
 */
export function isRelevant(question: string, docText: string, minCoverage = MIN_COVERAGE): boolean {
  return tokenCoverage(question, docText) >= minCoverage && hasPhraseMatch(question, docText);
}

/** Rank a title and selected passage by distinct keywords and adjacent keyword pairs. */
export function rerankScore(question: string, title: string, passage: string): number {
  const q = searchTokens(question);
  const titleWords = new Set(removeDiacritics(title.toLowerCase()).match(/[a-z0-9]+/g) ?? []);
  const words = removeDiacritics(`${title} ${passage}`.toLowerCase()).match(/[a-z0-9]+/g) ?? [];
  const wordSet = new Set(words);
  const pairs = new Set<string>();
  for (let i = 0; i + 1 < words.length; i++) pairs.add(`${words[i]} ${words[i + 1]}`);
  const keywordCount = q.filter((t) => wordSet.has(t)).length;
  let pairCount = 0;
  for (let i = 0; i + 1 < q.length; i++) {
    if (pairs.has(`${q[i]} ${q[i + 1]}`)) pairCount++;
  }
  const titleBonus = q.filter((t) => titleWords.has(t)).length >= 2 ? 3 : 0;
  return keywordCount + 2 * pairCount + titleBonus;
}

const TIME_SENSITIVE = [
  /\bhan\b(?! che)/, /\bkhi nao\b/, /\bbao gio\b/, /\bluc nao\b/, /\bngay nao\b/, /\bthoi gian\b/,
  /\blich\b/, /\bhoc ky\b/, /\bhk\s?\d\b/, /\bdot\b/, /\bnam nay\b/, /\bky nay\b/, /\bhien tai\b/,
  /\bmoi nhat\b/, /\bsap toi\b/, /\bdeadline\b/, /\bhoc phi\b/, /\bco chua\b/,
];

/**
 * Questions about a date, schedule or "this semester" need the newest notice; procedure
 * questions ("xin giấy xác nhận thế nào") do not, so recency must not reorder them.
 */
export function isTimeSensitiveQuestion(question: string): boolean {
  const plain = removeDiacritics(question.toLowerCase());
  return TIME_SENSITIVE.some((re) => re.test(plain));
}

/** Audiences outside US BOT's users (undergraduate students); used only when the question does not name them. */
const OTHER_AUDIENCES = [
  /\bcao dang\b/, /\bsau dai hoc\b/, /\bcao hoc\b/, /\bnghien cuu sinh\b/, /\bthac si\b/, /\btien si\b/,
  /\btu xa\b/, /\blien thong\b/,
];

/**
 * True when a notice is for another audience (cao đẳng, sau đại học, từ xa, liên thông…) that the
 * question does not mention. Notices that also cover undergraduates ("đại học hệ chính quy, từ xa
 * và liên thông") are kept.
 */
export function isOtherAudience(question: string, title: string): boolean {
  const q = removeDiacritics(question.toLowerCase());
  const t = removeDiacritics(title.toLowerCase());
  const foreign = OTHER_AUDIENCES.some((re) => re.test(t) && !re.test(q));
  if (!foreign) return false;
  const alsoUndergrad = /\bdai hoc\b/.test(t.replace(/sau dai hoc/g, " ")) || /\bdai tra\b/.test(t);
  return !alsoUndergrad;
}

/**
 * Numbers of legal documents named in the question ("nghị định 179", "QĐ 3087", "thông báo số 1493").
 * If none of the sources contains such a number, the sources are about something else.
 */
export function namedDocumentNumbers(question: string): string[] {
  const q = removeDiacritics(question.toLowerCase());
  const re = /\b(?:nghi dinh|nd|quyet dinh|qd|thong tu|tt|cong van|cv|thong bao|tb)\s*(?:so\s*)?(\d{2,5})\b/g;
  return [...new Set([...q.matchAll(re)].map((m) => m[1] as string))];
}

/** The named numbers that appear in none of the given texts (as a whole number, e.g. "179/2025"). */
export function missingNumbers(numbers: string[], texts: string[]): string[] {
  return numbers.filter((n) => !texts.some((t) => new RegExp(`(^|\\D)${n}(\\D|$)`).test(t)));
}

/** The model answered that the sources do not contain the information. */
export function answerSaysNotFound(answer: string): boolean {
  return /(chưa|không) (tìm thấy|có thông tin)/i.test(answer) && !/\[\d+\]/.test(answer);
}

/**
 * The parts of a long document (e.g. a regulation PDF) that best match the question,
 * kept in reading order, up to `maxLen` characters. Short documents are returned whole.
 */
export function bestPassage(content: string, question: string, maxLen = 3500, windowLen = 900): string {
  if (content.length <= maxLen) return content;
  const q = searchTokens(question);
  const windows: { i: number; text: string; score: number }[] = [];
  for (let start = 0, i = 0; start < content.length; start += windowLen, i++) {
    const text = content.slice(start, start + windowLen);
    const words = new Set(removeDiacritics(text.toLowerCase()).match(/[a-z0-9]+/g) ?? []);
    const score = q.filter((t) => words.has(t)).length + (i === 0 ? 0.5 : 0);
    windows.push({ i, text, score });
  }
  const keep = Math.max(1, Math.floor(maxLen / windowLen));
  const chosen = [...windows].sort((a, b) => b.score - a.score || a.i - b.i).slice(0, keep);
  return chosen
    .sort((a, b) => a.i - b.i)
    .map((w) => w.text.trim())
    .join("\n…\n");
}
