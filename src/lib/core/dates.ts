/** Date helpers for Vietnamese pages and academic years (pure). */

function toIso(d: number, m: number, y: number): string | null {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return null;
  return date.toISOString().slice(0, 10);
}

/** First Vietnamese date in text: "dd/mm/yyyy", "dd-mm-yyyy" or "ngày dd tháng mm năm yyyy". */
export function parseVietnameseDate(text: string): string | null {
  const long = /ng[aà]y\s+(\d{1,2})\s+th[aá]ng\s+(\d{1,2})\s+n[aă]m\s+(\d{4})/i.exec(text);
  const short = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(text);
  const candidates = [long, short]
    .filter((m): m is RegExpExecArray => m !== null)
    .sort((a, b) => a.index - b.index);
  for (const m of candidates) {
    const iso = toIso(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso) return iso;
  }
  return null;
}

/** ISO date of Aug 1 that starts the academic year containing `today`. */
export function academicYearStart(today: Date): string {
  const y = today.getUTCMonth() >= 7 ? today.getUTCFullYear() : today.getUTCFullYear() - 1;
  return `${y}-08-01`;
}

/** True when a doc with a deadline was posted before the current academic year. */
export function isPreviousAcademicYear(postedAt: string | null, today: Date): boolean {
  if (!postedAt) return false;
  return postedAt < academicYearStart(today);
}

/**
 * Ranking adjustment by how recent a notice is: +2 in the current academic year,
 * 0 in the previous one or when undated, -3 when older (e.g. a 2022 tuition notice
 * should not outrank this year's when asking "hạn đóng học phí").
 */
export function recencyBonus(postedAt: string | null, today: Date): number {
  if (!postedAt) return 0;
  const start = academicYearStart(today);
  if (postedAt >= start) return 2;
  const previousStart = `${Number(start.slice(0, 4)) - 1}${start.slice(4)}`;
  return postedAt >= previousStart ? 0 : -3;
}

/**
 * Ranking adjustment used by the answer pipeline. Date/schedule questions get the full recency
 * bonus. Other questions only penalise notices ("thong_bao") older than last academic year, such as
 * a 2023 diploma-pickup notice; regulations, handbooks and procedure guides stay neutral.
 */
export function recencyAdjust(
  doc: { posted_at: string | null; doc_type: string },
  timeSensitive: boolean,
  today: Date,
): number {
  const bonus = recencyBonus(doc.posted_at, today);
  if (timeSensitive) return bonus;
  return doc.doc_type === "thong_bao" ? Math.min(0, bonus) : 0;
}

/** Whole days from today (Vietnam UTC+7 date) until an ISO date; negative when past. */
export function daysUntil(isoDate: string, today: Date): number {
  const [ty, tm, td] = vnDateString(today).split("-").map(Number);
  const t = Date.UTC(ty ?? 0, (tm ?? 1) - 1, td ?? 1);
  const [y, m, d] = isoDate.split("-").map(Number);
  return Math.round((Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1) - t) / 86_400_000);
}

/** Quiet hours 23:00–06:00 Asia/Ho_Chi_Minh (UTC+7, no DST). */
export function isQuietHours(now: Date): boolean {
  const h = (now.getUTCHours() + 7) % 24;
  return h >= 23 || h < 6;
}

/** dd/mm/yyyy for display. */
export function formatVnDate(iso: string | null): string {
  if (!iso) return "không rõ ngày";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/** Today's date in Vietnam (UTC+7) as YYYY-MM-DD. */
export function vnDateString(now: Date): string {
  return new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}
