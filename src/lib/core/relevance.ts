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
