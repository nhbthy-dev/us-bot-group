/**
 * Pure client-side HCMUS Portal timetable & exam parser, period-time resolver
 * (effective 26/02/2024), conflict detector, exam countdown, and RFC 5545 .ics generator.
 */
import { removeDiacritics } from "./normalize";

export type Campus = "CS1" | "CS2";

/** Vietnamese weekday number: 2 = Thứ 2 (Mon) .. 7 = Thứ 7 (Sat), 8 = Chủ nhật (Sun). */
export type DayOfWeek = 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface TimeRange {
  startTime: string;
  endTime: string;
}

export type HalfShiftStart = 1 | 3.5 | 6 | 8.5;

export interface HalfShiftOption {
  startPeriod: HalfShiftStart;
  endPeriod: number;
  label: string;
  startTime: string;
  endTime: string;
}

export interface ClassSession {
  id: string;
  courseCode: string;
  courseName: string;
  group: string;
  dayOfWeek: DayOfWeek;
  campus: Campus;
  startPeriod: number;
  endPeriod: number;
  isHalfShift: boolean;
  startTime: string;
  endTime: string;
  room: string;
  weeks: number[] | null;
  startDate: string | null;
  endDate: string | null;
  note: string;
  enabled: boolean;
}

export interface ExamItem {
  id: string;
  courseCode: string;
  courseName: string;
  group: string;
  examDate: string;
  startTime: string;
  endTime: string;
  room: string;
  campus: Campus;
  examType: string;
  note: string;
  enabled: boolean;
}

export interface ParsedScheduleResult {
  classes: ClassSession[];
  exams: ExamItem[];
  warnings: string[];
  detectedStartDate: string | null;
  detectedEndDate: string | null;
}

export interface ScheduleConflict {
  dayOfWeek: DayOfWeek;
  firstId: string;
  secondId: string;
  reason: string;
}

export interface ExamCountdown {
  status: "upcoming" | "today" | "ongoing" | "past";
  daysLeft: number;
  hoursLeft: number;
  minutesLeft: number;
  label: string;
}

export interface CourseColorSpec {
  /** Google Calendar API / Apps Script CalendarApp.EventColor ID ("1".."11"). */
  googleColorId: string;
  /** Vietnamese color label matching Google Calendar palette. */
  label: string;
  /** RFC 7986 CSS3 color name for iCalendar COLOR property. */
  icsColor: string;
  /** Hex color for UI swatch indicators. */
  hex: string;
  /** Tailwind classes for timetable grid cards. */
  cardClass: string;
}

export const COURSE_COLOR_PALETTE: CourseColorSpec[] = [
  {
    googleColorId: "9",
    label: "Xanh dương (Blueberry)",
    icsColor: "royalblue",
    hex: "#3f51b5",
    cardClass: "border-indigo-500/50 bg-indigo-50 text-indigo-950 dark:bg-indigo-950/50 dark:text-indigo-100",
  },
  {
    googleColorId: "10",
    label: "Xanh lá (Basil)",
    icsColor: "seagreen",
    hex: "#0b8043",
    cardClass: "border-emerald-500/50 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/50 dark:text-emerald-100",
  },
  {
    googleColorId: "6",
    label: "Cam (Tangerine)",
    icsColor: "darkorange",
    hex: "#f4511e",
    cardClass: "border-orange-500/50 bg-orange-50 text-orange-950 dark:bg-orange-950/50 dark:text-orange-100",
  },
  {
    googleColorId: "3",
    label: "Tím (Grape)",
    icsColor: "darkorchid",
    hex: "#8e24aa",
    cardClass: "border-purple-500/50 bg-purple-50 text-purple-950 dark:bg-purple-950/50 dark:text-purple-100",
  },
  {
    googleColorId: "7",
    label: "Xanh ngọc (Peacock)",
    icsColor: "dodgerblue",
    hex: "#039be5",
    cardClass: "border-sky-500/50 bg-sky-50 text-sky-950 dark:bg-sky-950/50 dark:text-sky-100",
  },
  {
    googleColorId: "11",
    label: "Đỏ (Tomato)",
    icsColor: "crimson",
    hex: "#d50000",
    cardClass: "border-rose-500/50 bg-rose-50 text-rose-950 dark:bg-rose-950/50 dark:text-rose-100",
  },
  {
    googleColorId: "2",
    label: "Lục nhạt (Sage)",
    icsColor: "mediumseagreen",
    hex: "#33b679",
    cardClass: "border-teal-500/50 bg-teal-50 text-teal-950 dark:bg-teal-950/50 dark:text-teal-100",
  },
  {
    googleColorId: "4",
    label: "Hồng san hô (Flamingo)",
    icsColor: "coral",
    hex: "#e67c73",
    cardClass: "border-pink-500/50 bg-pink-50 text-pink-950 dark:bg-pink-950/50 dark:text-pink-100",
  },
  {
    googleColorId: "5",
    label: "Vàng (Banana)",
    icsColor: "goldenrod",
    hex: "#f6bf26",
    cardClass: "border-amber-500/50 bg-amber-50 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100",
  },
  {
    googleColorId: "1",
    label: "Oải hương (Lavender)",
    icsColor: "mediumpurple",
    hex: "#7986cb",
    cardClass: "border-violet-500/50 bg-violet-50 text-violet-950 dark:bg-violet-950/50 dark:text-violet-100",
  },
  {
    googleColorId: "8",
    label: "Xám chì (Graphite)",
    icsColor: "slategray",
    hex: "#616161",
    cardClass: "border-slate-500/50 bg-slate-100 text-slate-950 dark:bg-slate-800/70 dark:text-slate-100",
  },
];

/** Canonical key used to assign identical color to events with the same course code. */
export function normalizeCourseKey(courseCode: string, courseName = ""): string {
  const code = courseCode.trim().toUpperCase();
  if (code) return code;
  const name = courseName.trim().toLowerCase();
  return name || "COURSE";
}

/**
 * Assign deterministic, collision-free (up to palette size) colors by unique course key.
 * Sessions and exams sharing the same courseCode always receive the same color.
 */
export function buildCourseColorMap(
  classes: Pick<ClassSession, "courseCode" | "courseName">[],
  exams: Pick<ExamItem, "courseCode" | "courseName">[] = [],
): Map<string, CourseColorSpec> {
  const map = new Map<string, CourseColorSpec>();
  let idx = 0;
  for (const item of [...classes, ...exams]) {
    const key = normalizeCourseKey(item.courseCode, item.courseName);
    if (!map.has(key)) {
      const spec = COURSE_COLOR_PALETTE[idx % COURSE_COLOR_PALETTE.length]!;
      map.set(key, spec);
      idx++;
    }
  }
  return map;
}

export const CAMPUS_INFO: Record<Campus, { shortLabel: string; name: string; address: string }> = {
  CS1: {
    shortLabel: "CS1 (Nguyễn Văn Cừ)",
    name: "Cơ sở 1 - Nguyễn Văn Cừ",
    address: "227 Nguyễn Văn Cừ, P.4, Q.5, TP.HCM",
  },
  CS2: {
    shortLabel: "CS2 (Linh Trung)",
    name: "Cơ sở 2 - Linh Trung",
    address: "Khu phố 6, P. Linh Trung, TP. Thủ Đức, TP.HCM",
  },
};

export const DAY_LABELS: Record<DayOfWeek, string> = {
  2: "Thứ 2",
  3: "Thứ 3",
  4: "Thứ 4",
  5: "Thứ 5",
  6: "Thứ 6",
  7: "Thứ 7",
  8: "Chủ nhật",
};

export const DAY_SHORT_LABELS: Record<DayOfWeek, string> = {
  2: "T2",
  3: "T3",
  4: "T4",
  5: "T5",
  6: "T6",
  7: "T7",
  8: "CN",
};

/**
 * Standard HCMUS period table effective from 26/02/2024:
 * CS1 (NVC): Morning 1-6 (07:00-12:10, 10m break after 3),
 *            Afternoon 7-12 (12:50-18:00, 10m break after 9),
 *            Evening 13-15 (18:00-20:30).
 */
export const CS1_PERIODS: Record<number, TimeRange> = {
  1: { startTime: "07:00", endTime: "07:50" },
  2: { startTime: "07:50", endTime: "08:40" },
  3: { startTime: "08:40", endTime: "09:30" },
  4: { startTime: "09:40", endTime: "10:30" },
  5: { startTime: "10:30", endTime: "11:20" },
  6: { startTime: "11:20", endTime: "12:10" },
  7: { startTime: "12:50", endTime: "13:40" },
  8: { startTime: "13:40", endTime: "14:30" },
  9: { startTime: "14:30", endTime: "15:20" },
  10: { startTime: "15:30", endTime: "16:20" },
  11: { startTime: "16:20", endTime: "17:10" },
  12: { startTime: "17:10", endTime: "18:00" },
  13: { startTime: "18:00", endTime: "18:50" },
  14: { startTime: "18:50", endTime: "19:40" },
  15: { startTime: "19:40", endTime: "20:30" },
};

/**
 * CS2 (Linh Trung): Morning 1-5 (07:30-11:50, 10m break after 3),
 *                   Afternoon 6-10 (12:40-17:00, 10m break after 8).
 */
export const CS2_PERIODS: Record<number, TimeRange> = {
  1: { startTime: "07:30", endTime: "08:20" },
  2: { startTime: "08:20", endTime: "09:10" },
  3: { startTime: "09:10", endTime: "10:00" },
  4: { startTime: "10:10", endTime: "11:00" },
  5: { startTime: "11:00", endTime: "11:50" },
  6: { startTime: "12:40", endTime: "13:30" },
  7: { startTime: "13:30", endTime: "14:20" },
  8: { startTime: "14:20", endTime: "15:10" },
  9: { startTime: "15:20", endTime: "16:10" },
  10: { startTime: "16:10", endTime: "17:00" },
};

/** CS2 2.5-period shifts (125 minutes each, 10m break between morning/afternoon halves). */
export const CS2_HALF_SHIFTS: HalfShiftOption[] = [
  {
    startPeriod: 1,
    endPeriod: 3.5,
    label: "Ca 1 sáng (2.5 tiết · 07:30–09:35)",
    startTime: "07:30",
    endTime: "09:35",
  },
  {
    startPeriod: 3.5,
    endPeriod: 5,
    label: "Ca 2 sáng (2.5 tiết · 09:45–11:50)",
    startTime: "09:45",
    endTime: "11:50",
  },
  {
    startPeriod: 6,
    endPeriod: 8.5,
    label: "Ca 1 chiều (2.5 tiết · 12:40–14:45)",
    startTime: "12:40",
    endTime: "14:45",
  },
  {
    startPeriod: 8.5,
    endPeriod: 10,
    label: "Ca 2 chiều (2.5 tiết · 14:55–17:00)",
    startTime: "14:55",
    endTime: "17:00",
  },
];

export function maxPeriodForCampus(campus: Campus): number {
  return campus === "CS1" ? 15 : 10;
}

export function resolveCs2HalfShift(startPeriod: number): TimeRange | null {
  const hit = CS2_HALF_SHIFTS.find((s) => s.startPeriod === startPeriod);
  return hit ? { startTime: hit.startTime, endTime: hit.endTime } : null;
}

/**
 * Resolve clock start/end time ("HH:mm") for a campus and period range.
 * Returns null if the period numbers are invalid for the given campus.
 */
export function resolvePeriodTimes(
  campus: Campus,
  startPeriod: number,
  endPeriod: number,
  options?: { isHalfShift?: boolean },
): TimeRange | null {
  if (!Number.isFinite(startPeriod) || !Number.isFinite(endPeriod)) return null;

  const isHalf = options?.isHalfShift ?? false;
  if (campus === "CS2") {
    const hasFractional = !Number.isInteger(startPeriod) || !Number.isInteger(endPeriod);
    if (isHalf || hasFractional) {
      if (startPeriod === 1 && (isHalf || endPeriod === 3.5 || endPeriod === 2.5)) {
        return { startTime: "07:30", endTime: "09:35" };
      }
      if (startPeriod === 3.5 && (isHalf || endPeriod === 3.5 || endPeriod === 5 || endPeriod === 5.5 || endPeriod === 6)) {
        return { startTime: "09:45", endTime: "11:50" };
      }
      if (startPeriod === 6 && (isHalf || endPeriod === 8.5 || endPeriod === 7.5)) {
        return { startTime: "12:40", endTime: "14:45" };
      }
      if (startPeriod === 8.5 && (isHalf || endPeriod === 8.5 || endPeriod === 10 || endPeriod === 10.5 || endPeriod === 11)) {
        return { startTime: "14:55", endTime: "17:00" };
      }
      return null;
    }
    if (startPeriod > endPeriod || startPeriod < 1 || endPeriod > 10) return null;
    const s = CS2_PERIODS[startPeriod];
    const e = CS2_PERIODS[endPeriod];
    return s && e ? { startTime: s.startTime, endTime: e.endTime } : null;
  }

  if (!Number.isInteger(startPeriod) || !Number.isInteger(endPeriod)) return null;
  if (startPeriod > endPeriod || startPeriod < 1 || endPeriod > 15) return null;
  const s = CS1_PERIODS[startPeriod];
  const e = CS1_PERIODS[endPeriod];
  return s && e ? { startTime: s.startTime, endTime: e.endTime } : null;
}

export function timeToMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return NaN;
  return h * 60 + min;
}

export function minutesToTime(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function addMinutesToTime(hhmm: string, deltaMinutes: number): string {
  const base = timeToMinutes(hhmm);
  if (!Number.isFinite(base)) return hhmm;
  return minutesToTime(base + deltaMinutes);
}

/** Format period expression for display, e.g. "Tiết 1–3" or "Ca 2.5t (1)". */
export function formatPeriodRange(session: Pick<ClassSession, "startPeriod" | "endPeriod" | "isHalfShift">): string {
  if (session.isHalfShift) {
    return `Ca 2.5t (${session.startPeriod}–${session.endPeriod})`;
  }
  if (session.startPeriod === session.endPeriod) {
    return `Tiết ${session.startPeriod}`;
  }
  return `Tiết ${session.startPeriod}–${session.endPeriod}`;
}

export function detectCampus(text: string): Campus | null {
  const plain = removeDiacritics(text).toLowerCase();
  if (
    /\b(cs\s*1|co\s*so\s*1|nvc|nguyen\s*van\s*cu|q\.?\s*5|quan\s*5)\b/.test(plain)
  ) {
    return "CS1";
  }
  if (
    /\b(cs\s*2|co\s*so\s*2|lt|linh\s*trung|thu\s*duc|lang\s*dh|di\s*an)\b/.test(plain)
  ) {
    return "CS2";
  }
  return null;
}

export function normalizeDateIso(raw: string): string | null {
  const dmy = /\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/.exec(raw);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = Number(dmy[3]);
    return validIsoDate(y, m, d);
  }
  const ymd = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(raw);
  if (ymd) {
    return validIsoDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
  }
  return null;
}

function validIsoDate(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

function parseClockTime(raw: string): string | null {
  const m = /\b(\d{1,2})\s*[:hg]\s*(\d{2})\b/i.exec(raw);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

function parseDayOfWeek(raw: string): DayOfWeek | null {
  const plain = removeDiacritics(raw).toLowerCase().trim();
  if (/\b(?:cn|chu\s*nhat)\b/.test(plain)) return 8;
  const named = /\b(?:thu\s*([2-7])|t([2-7]))(?=$|[\s(),;:/|-])/.exec(plain);
  if (named) {
    const n = Number(named[1] ?? named[2]);
    return n >= 2 && n <= 7 ? (n as DayOfWeek) : null;
  }
  if (/^[2-8]$/.test(plain)) return Number(plain) as DayOfWeek;
  return null;
}

function parseWeeksList(raw: string): number[] | null {
  // Match patterns like "Tuần 1-15" or "Tuan: 1,2,3,5-8"
  const m = /(?:tu[aầ]n|tuan|week)s?\s*[:.]?\s*([0-9,\s–-]+)/i.exec(raw);
  const expr = m?.[1]?.trim();
  if (!expr) return null;
  const out = new Set<number>();
  for (const part of expr.split(",")) {
    const trimmed = part.trim();
    const range = /^(\d{1,2})\s*[–-]\s*(\d{1,2})$/.exec(trimmed);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      if (a >= 1 && b >= a && b <= 30) {
        for (let w = a; w <= b; w++) out.add(w);
      }
      continue;
    }
    if (/^\d{1,2}$/.test(trimmed)) {
      const w = Number(trimmed);
      if (w >= 1 && w <= 30) out.add(w);
    }
  }
  return out.size > 0 ? [...out].sort((a, b) => a - b) : null;
}

function parseDateRange(raw: string): { startDate: string | null; endDate: string | null } {
  const matches = [...raw.matchAll(/\b(\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{1,2}-\d{1,2})\b/g)];
  if (matches.length === 0) return { startDate: null, endDate: null };
  const d1 = normalizeDateIso(matches[0]?.[1] ?? "");
  if (matches.length === 1) return { startDate: d1, endDate: null };
  const d2 = normalizeDateIso(matches[1]?.[1] ?? "");
  if (d1 && d2 && d1 <= d2) return { startDate: d1, endDate: d2 };
  return { startDate: d1, endDate: null };
}

interface PeriodSpec {
  startPeriod: number;
  endPeriod: number;
  isHalfShift: boolean;
}

function parsePeriodRangeExpr(raw: string): PeriodSpec | null {
  // e.g. "1-3", "1 - 3.5", "3.5->5", "8.5-10", "1..3", "6 (2.5t)"
  const halfTag = /2\.5\s*(?:t|tiet|tiết)|ca\s*2\.5/i.test(raw);
  const range = /(\d{1,2}(?:\.5)?)\s*(?:-|–|->|\.\.|đến|to)\s*(\d{1,2}(?:\.5)?)/i.exec(raw);
  if (range) {
    const start = Number(range[1]);
    const end = Number(range[2]);
    const hasDecimal = !Number.isInteger(start) || !Number.isInteger(end);
    const isHalf = halfTag || hasDecimal;
    return { startPeriod: start, endPeriod: end, isHalfShift: isHalf };
  }
  const single = /(?:ti[eế]t\s*)?(\d{1,2}(?:\.5)?)/i.exec(raw);
  if (single) {
    const start = Number(single[1]);
    if (!Number.isInteger(start)) {
      // Standalone 3.5 or 8.5 means the 2.5-period shift starting there
      const end = start === 3.5 ? 5 : start === 8.5 ? 10 : start;
      return { startPeriod: start, endPeriod: end, isHalfShift: true };
    }
    if (halfTag) {
      const end = start === 1 ? 3.5 : start === 6 ? 8.5 : start + 2;
      return { startPeriod: start, endPeriod: end, isHalfShift: true };
    }
    return { startPeriod: start, endPeriod: start, isHalfShift: false };
  }
  return null;
}

function fromStartAndCount(startPeriod: number, count: number): PeriodSpec | null {
  if (!Number.isFinite(startPeriod) || !Number.isFinite(count) || count <= 0) return null;
  if (Math.abs(count - 2.5) < 0.01 || !Number.isInteger(startPeriod)) {
    const endPeriod =
      startPeriod === 1 ? 3.5 : startPeriod === 3.5 ? 5 : startPeriod === 6 ? 8.5 : startPeriod === 8.5 ? 10 : startPeriod + count;
    return { startPeriod, endPeriod, isHalfShift: true };
  }
  return {
    startPeriod,
    endPeriod: startPeriod + count - 1,
    isHalfShift: false,
  };
}

function splitCells(line: string): string[] {
  if (line.includes("\t")) {
    return line.split("\t").map((c) => c.trim());
  }
  if (line.includes("|")) {
    return line
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim());
  }
  return line
    .split(/\s{2,}/)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
}

/** Merge multiline quoted cells from HTML-table copy-paste. */
function preprocessLines(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n?/g, "\n");
  const out: string[] = [];
  let buf = "";
  let inQuotes = false;
  for (const line of normalized.split("\n")) {
    const quoteCount = (line.match(/"/g) ?? []).length;
    if (!inQuotes) {
      buf = line;
      if (quoteCount % 2 === 1) {
        inQuotes = true;
      } else {
        const trimmed = buf.trim();
        if (trimmed) out.push(trimmed);
        buf = "";
      }
    } else {
      buf += " ; " + line.trim();
      if (quoteCount % 2 === 1) {
        inQuotes = false;
        const cleaned = buf.replace(/"/g, "").trim();
        if (cleaned) out.push(cleaned);
        buf = "";
      }
    }
  }
  if (buf.trim()) out.push(buf.replace(/"/g, "").trim());
  return out;
}

interface HeaderMap {
  kind: "timetable" | "exam" | "mixed";
  stt?: number;
  code?: number;
  name?: number;
  group?: number;
  credits?: number;
  schedule?: number;
  day?: number;
  startPeriod?: number;
  periodCount?: number;
  endPeriod?: number;
  room?: number;
  campus?: number;
  weeks?: number;
  examDate?: number;
  examTime?: number;
  examType?: number;
  note?: number;
}

function detectHeader(cells: string[]): HeaderMap | null {
  if (cells.length < 3) return null;
  const plain = cells.map((c) => removeDiacritics(c).toLowerCase().trim());
  const joined = plain.join(" ");
  const looksLikeHeader =
    /(ma\s*(mh|hp|mon)|ten\s*mon|lich\s*hoc|ngay\s*thi|gio\s*thi|phong|tiet\s*(bd|bat\s*dau)|thu\b)/.test(joined);
  if (!looksLikeHeader) return null;

  const map: HeaderMap = {
    kind: /(ngay\s*thi|gio\s*thi|ca\s*thi|hinh\s*thuc\s*thi)/.test(joined) ? "exam" : "timetable",
  };
  plain.forEach((h, i) => {
    if (/^(stt|#)$/.test(h)) map.stt = i;
    else if (/(ma\s*(mh|hp|mon)|course\s*code)/.test(h)) map.code = i;
    else if (/(ten\s*(mh|mon)|mon\s*hoc|course\s*name)/.test(h)) map.name = i;
    else if (/(nhom|lop|group)/.test(h)) map.group = i;
    else if (/(so\s*tc|stc|tin\s*chi)/.test(h)) map.credits = i;
    else if (/(lich\s*hoc|thoi\s*khoa\s*bieu|tkb)/.test(h)) map.schedule = i;
    else if (/^thu$/.test(h) || /\bthu\b/.test(h)) map.day = i;
    else if (/(tiet\s*bd|tiet\s*bat\s*dau|tu\s*tiet)/.test(h)) map.startPeriod = i;
    else if (/(so\s*tiet)/.test(h)) map.periodCount = i;
    else if (/(tiet\s*kt|tiet\s*ket\s*thuc|den\s*tiet|^tiet$)/.test(h)) map.endPeriod = i;
    else if (/(ngay\s*thi)/.test(h)) map.examDate = i;
    else if (/(gio\s*thi|ca\s*thi|thoi\s*gian\s*thi)/.test(h)) map.examTime = i;
    else if (/(hinh\s*thuc)/.test(h)) map.examType = i;
    else if (/(phong)/.test(h)) map.room = i;
    else if (/(co\s*so|dia\s*diem|cs)/.test(h)) map.campus = i;
    else if (/(tuan|thoi\s*gian\s*hoc|ngay\s*bat\s*dau)/.test(h)) map.weeks = i;
    else if (/(ghi\s*chu|note)/.test(h)) map.note = i;
  });
  return map;
}

function isNoiseLine(line: string): boolean {
  const plain = removeDiacritics(line).toLowerCase().trim();
  return (
    plain.length < 4 ||
    /^(tong\s*(so\s*)?(tin\s*chi|mon)|ghi\s*chu:|luu\s*y:|portal|hoc\s*ky)/.test(plain)
  );
}

const COURSE_CODE_RE = /\b([A-Z]{2,5}\d{4,6})\b/;

function extractCourseMeta(cells: string[], header: HeaderMap | null): {
  courseCode: string;
  courseName: string;
  group: string;
} {
  let courseCode = header?.code !== undefined ? (cells[header.code] ?? "") : "";
  let courseName = header?.name !== undefined ? (cells[header.name] ?? "") : "";
  let group = header?.group !== undefined ? (cells[header.group] ?? "") : "";

  if (!courseCode) {
    for (const c of cells) {
      const m = COURSE_CODE_RE.exec(c);
      if (m?.[1]) {
        courseCode = m[1];
        break;
      }
    }
  }
  if (!courseName) {
    // Pick longest descriptive cell that isn't the schedule/date/room/code
    const candidates = cells.filter((c) => {
      if (!c || c === courseCode || /^\d+$/.test(c)) return false;
      if (/\b(?:T[2-7]|CN)\s*\(/i.test(c)) return false;
      if (normalizeDateIso(c) && c.length <= 16) return false;
      return /[a-zA-ZÀ-ỹ]{3,}/.test(c);
    });
    courseName = candidates.sort((a, b) => b.length - a.length)[0] ?? "";
  }
  if (!group) {
    for (const c of cells) {
      if (c !== courseCode && /^(2\d[A-Z]{2,5}\d*|\d{2}_[A-Za-z0-9]+|CQ\d+|CLC\d*)$/i.test(c)) {
        group = c;
        break;
      }
    }
  }
  return { courseCode: courseCode.trim(), courseName: courseName.trim(), group: group.trim() };
}

function splitMultiValueCell(raw: string): string[] {
  return raw
    .split(/[;\n/]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function extractRoomToken(raw: string): string {
  // Remove day/period expressions, campus labels, weeks, and date ranges to isolate room name
  const cleaned = raw
    .replace(/\b(?:Thứ\s*[2-7]|T[2-7]|CN)\s*(?:\([^)]+\)|[:,-]?\s*\d{1,2}(?:\.\d)?\s*(?:-|–|->|\.\.)\s*\d{1,2}(?:\.\d)?)?/gi, " ")
    .replace(/\((?:tu[aầ]n|cs\s*[12]|nvc|lt|linh\s*trung|nguy[eễ]n\s*v[aă]n\s*c[uừ])[^)]*\)/gi, " ")
    .replace(/\b(?:CS\s*[12]|Cơ sở\s*[12]|NVC|LT|Linh Trung|Nguyễn Văn Cừ)\b/gi, " ")
    .replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{4}\b/g, " ")
    .replace(/\b(?:phòng|phong|p\.)\s*[:.]?\s*/gi, " ")
    .replace(/(?:^|\s)[-–,;()]+|[-–,;()]+(?:\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned;
}

function inferCampusForPeriod(
  explicitCampus: Campus | null,
  spec: PeriodSpec,
  defaultCampus: Campus,
): Campus {
  if (explicitCampus) return explicitCampus;
  if (spec.isHalfShift || !Number.isInteger(spec.startPeriod) || !Number.isInteger(spec.endPeriod)) {
    return "CS2";
  }
  if (spec.endPeriod > 10) return "CS1";
  return defaultCampus;
}

function parseSessionFragmentsFromLine(
  scheduleText: string,
  roomText: string,
  rowCampus: Campus | null,
  defaultCampus: Campus,
  rowWeeks: number[] | null,
  rowDates: { startDate: string | null; endDate: string | null },
  meta: { courseCode: string; courseName: string; group: string },
  note: string,
  nextId: () => string,
  warnings: string[],
): ClassSession[] {
  const fragments = splitMultiValueCell(scheduleText);
  const rooms = splitMultiValueCell(roomText);
  const out: ClassSession[] = [];

  fragments.forEach((frag, idx) => {
    const day = parseDayOfWeek(frag);
    // Look for "(1-3)" or "tiết 1-3" or "1-3.5"
    const parenPeriod = /\(([^)]+)\)/.exec(frag)?.[1];
    const periodPart =
      parenPeriod ??
      /(?:ti[eế]t\s*)?(\d{1,2}(?:\.5)?\s*(?:-|–|->|\.\.|đến)\s*\d{1,2}(?:\.5)?(?:\s*\(2\.5[^)]*\))?)/i.exec(frag)?.[1] ??
      "";
    const spec = periodPart ? parsePeriodRangeExpr(periodPart) : null;
    if (!day || !spec) return;

    const fragCampus = detectCampus(frag) ?? rowCampus;
    const campus = inferCampusForPeriod(fragCampus, spec, defaultCampus);
    const resolved = resolvePeriodTimes(campus, spec.startPeriod, spec.endPeriod, {
      isHalfShift: spec.isHalfShift,
    });
    if (!resolved) {
      warnings.push(
        `Không xác định được giờ học cho ${meta.courseCode || meta.courseName || "môn học"} (${DAY_SHORT_LABELS[day]} tiết ${spec.startPeriod}–${spec.endPeriod} tại ${campus}).`,
      );
      return;
    }

    const roomCandidate = rooms[idx] ?? rooms[0] ?? extractRoomToken(frag);
    const fragDates = parseDateRange(frag);
    const fragWeeks = parseWeeksList(frag) ?? rowWeeks;

    out.push({
      id: nextId(),
      courseCode: meta.courseCode,
      courseName: meta.courseName || meta.courseCode || "Môn học",
      group: meta.group,
      dayOfWeek: day,
      campus,
      startPeriod: spec.startPeriod,
      endPeriod: spec.endPeriod,
      isHalfShift: spec.isHalfShift,
      startTime: resolved.startTime,
      endTime: resolved.endTime,
      room: roomCandidate.trim(),
      weeks: fragWeeks,
      startDate: fragDates.startDate ?? rowDates.startDate,
      endDate: fragDates.endDate ?? rowDates.endDate,
      note,
      enabled: true,
    });
  });

  return out;
}

function parseExamDurationMinutes(raw: string): number {
  const m = /(\d{2,3})\s*(?:phút|phut|p|min)/i.exec(raw);
  if (m) {
    const mins = Number(m[1]);
    if (mins >= 15 && mins <= 360) return mins;
  }
  return 90;
}

function parseExamTimeRange(raw: string, fallbackText: string): TimeRange | null {
  const times = [...raw.matchAll(/\b(\d{1,2})\s*[:hg]\s*(\d{2})\b/gi)];
  if (times.length === 0) return null;
  const start = parseClockTime(times[0]?.[0] ?? "");
  if (!start) return null;
  if (times.length >= 2) {
    const end = parseClockTime(times[1]?.[0] ?? "");
    if (end && timeToMinutes(end) > timeToMinutes(start)) {
      return { startTime: start, endTime: end };
    }
  }
  const duration = parseExamDurationMinutes(`${raw} ${fallbackText}`);
  return { startTime: start, endTime: addMinutesToTime(start, duration) };
}

/**
 * Parse pasted HCMUS Portal text (Timetable and/or Exam schedule).
 * Handles tab-separated, pipe-separated, multi-space tables, with or without headers.
 */
export function parsePortalScheduleText(
  rawText: string,
  options?: { defaultCampus?: Campus },
): ParsedScheduleResult {
  const defaultCampus: Campus = options?.defaultCampus ?? "CS1";
  const lines = preprocessLines(rawText);
  const classes: ClassSession[] = [];
  const exams: ExamItem[] = [];
  const warnings: string[] = [];

  let header: HeaderMap | null = null;
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-${seq++}`;

  let detectedStartDate: string | null = null;
  let detectedEndDate: string | null = null;

  for (const line of lines) {
    if (isNoiseLine(line)) continue;
    const cells = splitCells(line);
    const maybeHeader = detectHeader(cells);
    if (maybeHeader) {
      header = maybeHeader;
      continue;
    }

    const joined = cells.join(" ");
    const rowCampus =
      (header?.campus !== undefined ? detectCampus(cells[header.campus] ?? "") : null) ??
      detectCampus(joined);
    const meta = extractCourseMeta(cells, header);
    const note = header?.note !== undefined ? (cells[header.note] ?? "") : "";

    // 1. Check if this row is an exam row (header indicates exam OR single date + clock time)
    const examDateCell = header?.examDate !== undefined ? (cells[header.examDate] ?? "") : "";
    const examTimeCell = header?.examTime !== undefined ? (cells[header.examTime] ?? "") : "";
    const dateMatches = [...joined.matchAll(/\b(\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{1,2}-\d{1,2})\b/g)];
    const hasSchedulePattern = /\b(?:T[2-7]|CN|Thứ\s*[2-7])\s*(?:\(|[:,]?\s*tiết)/i.test(joined);

    if (
      (header?.kind === "exam" && (examDateCell || dateMatches.length === 1)) ||
      (!hasSchedulePattern && dateMatches.length === 1 && parseClockTime(joined) !== null)
    ) {
      const examDate = normalizeDateIso(examDateCell || (dateMatches[0]?.[1] ?? ""));
      const timeRange = parseExamTimeRange(examTimeCell || joined, joined);
      if (examDate && timeRange) {
        const room =
          header?.room !== undefined
            ? (cells[header.room] ?? "")
            : cells.find(
                (c) =>
                  c !== meta.courseCode &&
                  c !== meta.courseName &&
                  c !== meta.group &&
                  !normalizeDateIso(c) &&
                  !parseClockTime(c) &&
                  detectCampus(c) === null &&
                  /^[A-Za-z0-9._-]{2,15}$/.test(c),
              ) ?? "";
        const examType =
          header?.examType !== undefined
            ? (cells[header.examType] ?? "")
            : /(tự luận|trắc nghiệm|vấn đáp|thực hành|đồ án|báo cáo)/i.exec(joined)?.[1] ?? "";
        exams.push({
          id: nextId("exam"),
          courseCode: meta.courseCode,
          courseName: meta.courseName || meta.courseCode || "Môn thi",
          group: meta.group,
          examDate,
          startTime: timeRange.startTime,
          endTime: timeRange.endTime,
          room: room.trim(),
          campus: rowCampus ?? defaultCampus,
          examType: examType.trim(),
          note,
          enabled: true,
        });
        continue;
      }
    }

    // 2. Check timetable with separate Day + StartPeriod + PeriodCount/EndPeriod columns (headered or headerless)
    const hasHeaderCols =
      header?.day !== undefined && (header.startPeriod !== undefined || header.endPeriod !== undefined);
    if (hasHeaderCols) {
      const day = parseDayOfWeek(cells[header!.day!] ?? "");
      const startRaw = Number(cells[header!.startPeriod ?? -1]);
      let spec: PeriodSpec | null = null;
      if (header!.periodCount !== undefined && Number.isFinite(startRaw)) {
        const count = Number(cells[header!.periodCount]);
        spec = fromStartAndCount(startRaw, count);
      } else if (header!.endPeriod !== undefined) {
        const endCell = cells[header!.endPeriod] ?? "";
        if (Number.isFinite(startRaw) && /^\d+(?:\.5)?$/.test(endCell)) {
          const endRaw = Number(endCell);
          spec = {
            startPeriod: startRaw,
            endPeriod: endRaw,
            isHalfShift: !Number.isInteger(startRaw) || !Number.isInteger(endRaw),
          };
        } else {
          spec = parsePeriodRangeExpr(endCell);
        }
      }

      if (day && spec) {
        const campus = inferCampusForPeriod(rowCampus, spec, defaultCampus);
        const resolved = resolvePeriodTimes(campus, spec.startPeriod, spec.endPeriod, {
          isHalfShift: spec.isHalfShift,
        });
        if (resolved) {
          const weeksCell = header!.weeks !== undefined ? (cells[header!.weeks] ?? "") : joined;
          const dates = parseDateRange(weeksCell);
          if (dates.startDate && (!detectedStartDate || dates.startDate < detectedStartDate)) {
            detectedStartDate = dates.startDate;
          }
          if (dates.endDate && (!detectedEndDate || dates.endDate > detectedEndDate)) {
            detectedEndDate = dates.endDate;
          }
          classes.push({
            id: nextId("cls"),
            courseCode: meta.courseCode,
            courseName: meta.courseName || meta.courseCode || "Môn học",
            group: meta.group,
            dayOfWeek: day,
            campus,
            startPeriod: spec.startPeriod,
            endPeriod: spec.endPeriod,
            isHalfShift: spec.isHalfShift,
            startTime: resolved.startTime,
            endTime: resolved.endTime,
            room: (header!.room !== undefined ? cells[header!.room] ?? "" : "").trim(),
            weeks: parseWeeksList(weeksCell),
            startDate: dates.startDate,
            endDate: dates.endDate,
            note,
            enabled: true,
          });
          continue;
        }
      }
    } else if (!header && !hasSchedulePattern && cells.length >= 6) {
      // Headerless tabular row: e.g. [Code, Name, Group, Day(2-8), StartPeriod, PeriodCount, Room?, Campus?]
      const dayIdx = cells.findIndex((c, idx) => idx >= 2 && /^(?:[2-8]|CN)$/i.test(c.trim()));
      const startCell = dayIdx >= 0 ? cells[dayIdx + 1] : undefined;
      const countCell = dayIdx >= 0 ? cells[dayIdx + 2] : undefined;
      if (dayIdx >= 0 && startCell && countCell && /^\d+(?:\.5)?$/.test(startCell) && /^\d+(?:\.5)?$/.test(countCell)) {
        const day = parseDayOfWeek(cells[dayIdx] ?? "");
        const spec = fromStartAndCount(Number(startCell), Number(countCell));
        if (day && spec) {
          const campus = inferCampusForPeriod(rowCampus, spec, defaultCampus);
          const resolved = resolvePeriodTimes(campus, spec.startPeriod, spec.endPeriod, {
            isHalfShift: spec.isHalfShift,
          });
          if (resolved) {
            const roomCellVal = cells[dayIdx + 3] ?? "";
            const room = detectCampus(roomCellVal) === null ? roomCellVal : "";
            const dates = parseDateRange(joined);
            if (dates.startDate && (!detectedStartDate || dates.startDate < detectedStartDate)) {
              detectedStartDate = dates.startDate;
            }
            if (dates.endDate && (!detectedEndDate || dates.endDate > detectedEndDate)) {
              detectedEndDate = dates.endDate;
            }
            classes.push({
              id: nextId("cls"),
              courseCode: meta.courseCode,
              courseName: meta.courseName || meta.courseCode || "Môn học",
              group: meta.group,
              dayOfWeek: day,
              campus,
              startPeriod: spec.startPeriod,
              endPeriod: spec.endPeriod,
              isHalfShift: spec.isHalfShift,
              startTime: resolved.startTime,
              endTime: resolved.endTime,
              room: room.trim(),
              weeks: parseWeeksList(joined),
              startDate: dates.startDate,
              endDate: dates.endDate,
              note,
              enabled: true,
            });
            continue;
          }
        }
      }
    }

    // 3. Check timetable with combined schedule cell like "T2(1-3); T5(6-8.5)"
    const scheduleCell =
      header?.schedule !== undefined
        ? (cells[header.schedule] ?? "")
        : cells.find((c) => /\b(?:T[2-7]|CN|Thứ\s*[2-7])\s*(?:\(|[:,]?\s*tiết|\s*\d)/i.test(c)) ?? joined;
    const roomCell = header?.room !== undefined ? (cells[header.room] ?? "") : "";
    const weeksCell = header?.weeks !== undefined ? (cells[header.weeks] ?? "") : joined;
    const rowDates = parseDateRange(weeksCell);
    if (rowDates.startDate && (!detectedStartDate || rowDates.startDate < detectedStartDate)) {
      detectedStartDate = rowDates.startDate;
    }
    if (rowDates.endDate && (!detectedEndDate || rowDates.endDate > detectedEndDate)) {
      detectedEndDate = rowDates.endDate;
    }
    const rowWeeks = parseWeeksList(weeksCell);

    const parsedFragments = parseSessionFragmentsFromLine(
      scheduleCell,
      roomCell,
      rowCampus,
      defaultCampus,
      rowWeeks,
      rowDates,
      meta,
      note,
      () => nextId("cls"),
      warnings,
    );
    if (parsedFragments.length > 0) {
      classes.push(...parsedFragments);
      continue;
    }

    if (cells.length >= 3 && meta.courseCode) {
      warnings.push(`Chưa nhận diện được dòng: "${line.slice(0, 80)}"`);
    }
  }

  return {
    classes,
    exams,
    warnings,
    detectedStartDate,
    detectedEndDate,
  };
}

/** Detect overlapping active class sessions on the same day of week. */
export function detectScheduleConflicts(classes: ClassSession[]): ScheduleConflict[] {
  const active = classes.filter((c) => c.enabled);
  const conflicts: ScheduleConflict[] = [];
  for (let i = 0; i < active.length; i++) {
    const a = active[i];
    if (!a) continue;
    const aStart = timeToMinutes(a.startTime);
    const aEnd = timeToMinutes(a.endTime);
    if (!Number.isFinite(aStart) || !Number.isFinite(aEnd)) continue;

    for (let j = i + 1; j < active.length; j++) {
      const b = active[j];
      if (!b || a.dayOfWeek !== b.dayOfWeek) continue;
      const bStart = timeToMinutes(b.startTime);
      const bEnd = timeToMinutes(b.endTime);
      if (!Number.isFinite(bStart) || !Number.isFinite(bEnd)) continue;

      if (aStart < bEnd && bStart < aEnd) {
        conflicts.push({
          dayOfWeek: a.dayOfWeek,
          firstId: a.id,
          secondId: b.id,
          reason: `Trùng giờ ${DAY_LABELS[a.dayOfWeek]}: ${a.courseName || a.courseCode} (${a.startTime}–${a.endTime}) và ${b.courseName || b.courseCode} (${b.startTime}–${b.endTime})`,
        });
      }
    }
  }
  return conflicts;
}

/**
 * Compute countdown for an exam in Asia/Ho_Chi_Minh (UTC+7).
 */
export function getExamCountdown(
  exam: Pick<ExamItem, "examDate" | "startTime" | "endTime">,
  now: Date = new Date(),
): ExamCountdown {
  const [y, m, d] = exam.examDate.split("-").map(Number);
  const [sh, sm] = exam.startTime.split(":").map(Number);
  const [eh, em] = exam.endTime.split(":").map(Number);

  // Build UTC epoch for Asia/Ho_Chi_Minh (UTC+7 -> subtract 7 hours)
  const startUtc = Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1, (sh ?? 0) - 7, sm ?? 0, 0);
  const endUtc = Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1, (eh ?? 0) - 7, em ?? 0, 0);
  const nowMs = now.getTime();

  const vnToday = new Date(nowMs + 7 * 3_600_000).toISOString().slice(0, 10);
  const diffMs = startUtc - nowMs;

  if (nowMs >= startUtc && nowMs <= endUtc) {
    return {
      status: "ongoing",
      daysLeft: 0,
      hoursLeft: 0,
      minutesLeft: 0,
      label: "Đang diễn ra",
    };
  }

  if (diffMs < 0) {
    const pastDays = Math.max(0, Math.floor((nowMs - startUtc) / 86_400_000));
    return {
      status: "past",
      daysLeft: -pastDays,
      hoursLeft: 0,
      minutesLeft: 0,
      label: pastDays === 0 ? "Đã thi hôm nay" : `Đã thi ${pastDays} ngày trước`,
    };
  }

  const totalMinutes = Math.ceil(diffMs / 60_000);
  const daysLeft = Math.floor(totalMinutes / 1440);
  const hoursLeft = Math.floor((totalMinutes % 1440) / 60);
  const minutesLeft = totalMinutes % 60;

  if (exam.examDate === vnToday) {
    const label = hoursLeft > 0 ? `Hôm nay · còn ${hoursLeft}g ${minutesLeft}p` : `Hôm nay · còn ${minutesLeft} phút`;
    return { status: "today", daysLeft: 0, hoursLeft, minutesLeft, label };
  }

  const label =
    daysLeft === 1
      ? `Ngày mai · còn ${hoursLeft}g`
      : daysLeft > 1
        ? `Còn ${daysLeft} ngày`
        : `Còn ${hoursLeft}g ${minutesLeft}p`;
  return { status: "upcoming", daysLeft, hoursLeft, minutesLeft, label };
}

/**
 * Find the first ISO date >= `semesterStartDate` matching HCMUS DayOfWeek (2=Mon..8=Sun).
 */
export function firstOccurrenceDate(semesterStartDate: string, dayOfWeek: DayOfWeek): string {
  const [y, m, d] = semesterStartDate.split("-").map(Number);
  const base = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1));
  const targetJsDay = dayOfWeek === 8 ? 0 : dayOfWeek - 1;
  const offset = (targetJsDay - base.getUTCDay() + 7) % 7;
  base.setUTCDate(base.getUTCDate() + offset);
  return base.toISOString().slice(0, 10);
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function formatIcsLocalDateTime(isoDate: string, hhmm: string): string {
  const d = isoDate.replace(/-/g, "");
  const [h, m] = hhmm.split(":");
  return `${d}T${(h ?? "00").padStart(2, "0")}${(m ?? "00").padStart(2, "0")}00`;
}

function formatIcsUtcStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function escapeIcsText(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/** Fold lines exceeding 75 octets per RFC 5545 Section 3.1. */
function foldIcsLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const chunks: string[] = [];
  let current = "";
  let bytes = 0;
  for (const ch of line) {
    const chBytes = enc.encode(ch).length;
    const limit = chunks.length === 0 ? 75 : 74; // leading space takes 1 byte
    if (bytes + chBytes > limit && current.length > 0) {
      chunks.push(current);
      current = ch;
      bytes = chBytes;
    } else {
      current += ch;
      bytes += chBytes;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks.join("\r\n ");
}

function buildAlarmBlock(trigger: string, summary: string): string[] {
  return [
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeIcsText(summary)}`,
    `TRIGGER:${trigger}`,
    "END:VALARM",
  ];
}

export interface IcsExportOptions {
  classes: ClassSession[];
  exams: ExamItem[];
  semesterStartDate: string;
  semesterWeeks: number;
  calendarName?: string;
  calendarColor?: string;
  colorMap?: Map<string, CourseColorSpec>;
  classReminderMinutes?: number | null;
  examReminderMinutes?: number | null;
  examDayBeforeReminder?: boolean;
  includeClasses?: boolean;
  includeExams?: boolean;
  now?: Date;
}

export interface CourseIcsBundle {
  courseKey: string;
  courseCode: string;
  courseName: string;
  filename: string;
  color: CourseColorSpec;
  classCount: number;
  examCount: number;
  ics: string;
}

/**
 * Generate a Google Calendar-compatible RFC 5545 .ics string completely client-side.
 * Includes RFC 7986 COLOR and CATEGORIES per VEVENT mapped deterministically by courseCode.
 */
export function generateIcs(options: IcsExportOptions): string {
  const {
    classes,
    exams,
    semesterStartDate,
    semesterWeeks,
    calendarName = "Thời khóa biểu & Lịch thi HCMUS",
    calendarColor,
    colorMap: providedColorMap,
    classReminderMinutes = 15,
    examReminderMinutes = 60,
    examDayBeforeReminder = true,
    includeClasses = true,
    includeExams = true,
    now = new Date(),
  } = options;

  const colorMap = providedColorMap ?? buildCourseColorMap(classes, exams);
  const stamp = formatIcsUtcStamp(now);
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//US BOT HCMUS//Schedule Exporter//VI",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    "X-WR-TIMEZONE:Asia/Ho_Chi_Minh",
  ];
  if (calendarColor) {
    lines.push(`COLOR:${calendarColor}`);
  }
  lines.push(
    "BEGIN:VTIMEZONE",
    "TZID:Asia/Ho_Chi_Minh",
    "X-LIC-LOCATION:Asia/Ho_Chi_Minh",
    "BEGIN:STANDARD",
    "TZOFFSETFROM:+0700",
    "TZOFFSETTO:+0700",
    "TZNAME:+07",
    "DTSTART:19700101T000000",
    "END:STANDARD",
    "END:VTIMEZONE",
  );

  if (includeClasses) {
    for (const c of classes) {
      if (!c.enabled) continue;
      const baseDate = c.startDate ?? semesterStartDate;
      let firstDate = firstOccurrenceDate(baseDate, c.dayOfWeek);
      let count = Math.max(1, Math.min(52, semesterWeeks));
      const exdates: string[] = [];

      if (c.weeks && c.weeks.length > 0) {
        const minWeek = Math.min(...c.weeks);
        const maxWeek = Math.max(...c.weeks);
        firstDate = addDaysIso(firstDate, (minWeek - 1) * 7);
        count = maxWeek - minWeek + 1;
        const weekSet = new Set(c.weeks);
        for (let w = minWeek; w <= maxWeek; w++) {
          if (!weekSet.has(w)) {
            const skipDate = addDaysIso(firstDate, (w - minWeek) * 7);
            exdates.push(formatIcsLocalDateTime(skipDate, c.startTime));
          }
        }
      } else if (c.endDate && c.endDate >= firstDate) {
        const [y1, m1, d1] = firstDate.split("-").map(Number);
        const [y2, m2, d2] = c.endDate.split("-").map(Number);
        const diffDays = Math.floor(
          (Date.UTC(y2 ?? 2026, (m2 ?? 1) - 1, d2 ?? 1) - Date.UTC(y1 ?? 2026, (m1 ?? 1) - 1, d1 ?? 1)) /
            86_400_000,
        );
        count = Math.max(1, Math.floor(diffDays / 7) + 1);
      }

      const courseKey = normalizeCourseKey(c.courseCode, c.courseName);
      const colorSpec = colorMap.get(courseKey) ?? COURSE_COLOR_PALETTE[0]!;
      const campusMeta = CAMPUS_INFO[c.campus];
      const titleParts = [c.courseCode, c.courseName].filter(Boolean);
      const summary = titleParts.join(" - ") || "Lịch học HCMUS";
      const location = [c.room ? `Phòng ${c.room}` : "", campusMeta.name].filter(Boolean).join(" · ");
      const descLines = [
        c.group ? `Nhóm/Lớp: ${c.group}` : "",
        `Thời gian: ${formatPeriodRange(c)} (${c.startTime}–${c.endTime})`,
        `Địa điểm: ${campusMeta.address}`,
        c.note ? `Ghi chú: ${c.note}` : "",
      ].filter(Boolean);

      lines.push(
        "BEGIN:VEVENT",
        `UID:${c.id}-${firstDate}@usbot.hcmus.edu.vn`,
        `DTSTAMP:${stamp}`,
        `DTSTART;TZID=Asia/Ho_Chi_Minh:${formatIcsLocalDateTime(firstDate, c.startTime)}`,
        `DTEND;TZID=Asia/Ho_Chi_Minh:${formatIcsLocalDateTime(firstDate, c.endTime)}`,
        `RRULE:FREQ=WEEKLY;COUNT=${count}`,
      );
      if (exdates.length > 0) {
        lines.push(`EXDATE;TZID=Asia/Ho_Chi_Minh:${exdates.join(",")}`);
      }
      lines.push(
        `SUMMARY:${escapeIcsText(summary)}`,
        `LOCATION:${escapeIcsText(location)}`,
        `DESCRIPTION:${escapeIcsText(descLines.join("\n"))}`,
        `CATEGORIES:${escapeIcsText(courseKey)}`,
        `COLOR:${colorSpec.icsColor}`,
      );
      if (classReminderMinutes && classReminderMinutes > 0) {
        lines.push(...buildAlarmBlock(`-PT${classReminderMinutes}M`, summary));
      }
      lines.push("END:VEVENT");
    }
  }

  if (includeExams) {
    for (const ex of exams) {
      if (!ex.enabled) continue;
      const courseKey = normalizeCourseKey(ex.courseCode, ex.courseName);
      const colorSpec = colorMap.get(courseKey) ?? COURSE_COLOR_PALETTE[0]!;
      const campusMeta = CAMPUS_INFO[ex.campus];
      const titleParts = [ex.courseCode, ex.courseName].filter(Boolean);
      const summary = `[Thi] ${titleParts.join(" - ") || "Lịch thi HCMUS"}`;
      const location = [ex.room ? `Phòng ${ex.room}` : "", campusMeta.name].filter(Boolean).join(" · ");
      const descLines = [
        ex.group ? `Nhóm/Lớp: ${ex.group}` : "",
        ex.examType ? `Hình thức: ${ex.examType}` : "",
        `Giờ thi: ${ex.startTime}–${ex.endTime}`,
        `Địa điểm: ${campusMeta.address}`,
        ex.note ? `Ghi chú: ${ex.note}` : "",
      ].filter(Boolean);

      lines.push(
        "BEGIN:VEVENT",
        `UID:${ex.id}-${ex.examDate}@usbot.hcmus.edu.vn`,
        `DTSTAMP:${stamp}`,
        `DTSTART;TZID=Asia/Ho_Chi_Minh:${formatIcsLocalDateTime(ex.examDate, ex.startTime)}`,
        `DTEND;TZID=Asia/Ho_Chi_Minh:${formatIcsLocalDateTime(ex.examDate, ex.endTime)}`,
        `SUMMARY:${escapeIcsText(summary)}`,
        `LOCATION:${escapeIcsText(location)}`,
        `DESCRIPTION:${escapeIcsText(descLines.join("\n"))}`,
        `CATEGORIES:${escapeIcsText(courseKey)}`,
        `COLOR:${colorSpec.icsColor}`,
      );
      if (examDayBeforeReminder) {
        lines.push(...buildAlarmBlock("-P1D", summary));
      }
      if (examReminderMinutes && examReminderMinutes > 0) {
        lines.push(...buildAlarmBlock(`-PT${examReminderMinutes}M`, summary));
      }
      lines.push("END:VEVENT");
    }
  }

  lines.push("END:VCALENDAR");
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

/**
 * Split active classes and exams into one .ics file per distinct course code
 * so Google Calendar users can import each course into its own colored calendar.
 */
export function generateIcsByCourse(options: IcsExportOptions): CourseIcsBundle[] {
  const includeClasses = options.includeClasses ?? true;
  const includeExams = options.includeExams ?? true;
  const activeClasses = includeClasses ? options.classes.filter((c) => c.enabled) : [];
  const activeExams = includeExams ? options.exams.filter((e) => e.enabled) : [];
  const colorMap = options.colorMap ?? buildCourseColorMap(activeClasses, activeExams);

  const groups = new Map<
    string,
    { courseCode: string; courseName: string; classes: ClassSession[]; exams: ExamItem[] }
  >();

  for (const c of activeClasses) {
    const key = normalizeCourseKey(c.courseCode, c.courseName);
    const existing = groups.get(key);
    if (existing) {
      existing.classes.push(c);
    } else {
      groups.set(key, {
        courseCode: c.courseCode,
        courseName: c.courseName,
        classes: [c],
        exams: [],
      });
    }
  }

  for (const ex of activeExams) {
    const key = normalizeCourseKey(ex.courseCode, ex.courseName);
    const existing = groups.get(key);
    if (existing) {
      existing.exams.push(ex);
    } else {
      groups.set(key, {
        courseCode: ex.courseCode,
        courseName: ex.courseName,
        classes: [],
        exams: [ex],
      });
    }
  }

  const bundles: CourseIcsBundle[] = [];
  for (const [courseKey, group] of groups.entries()) {
    const color = colorMap.get(courseKey) ?? COURSE_COLOR_PALETTE[0]!;
    const calTitle = [group.courseCode, group.courseName].filter(Boolean).join(" - ") || courseKey;
    const safeSlug = courseKey.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-|-$/g, "") || "mon-hoc";
    bundles.push({
      courseKey,
      courseCode: group.courseCode,
      courseName: group.courseName,
      filename: `hcmus-${safeSlug}.ics`,
      color,
      classCount: group.classes.length,
      examCount: group.exams.length,
      ics: generateIcs({
        ...options,
        classes: group.classes,
        exams: group.exams,
        calendarName: calTitle,
        calendarColor: color.icsColor,
        colorMap,
      }),
    });
  }
  return bundles;
}

/**
 * Generate a ready-to-run Google Apps Script that colors imported events on Google Calendar
 * by course code (same course code = same color, different code = different color).
 */
export function generateGoogleCalendarColorScript(options: {
  classes: ClassSession[];
  exams: ExamItem[];
  semesterStartDate: string;
  semesterWeeks: number;
  colorMap?: Map<string, CourseColorSpec>;
}): string {
  const activeClasses = options.classes.filter((c) => c.enabled);
  const activeExams = options.exams.filter((e) => e.enabled);
  const colorMap = options.colorMap ?? buildCourseColorMap(activeClasses, activeExams);

  const entries: { prefix: string; colorId: string; label: string }[] = [];
  for (const [key, color] of colorMap.entries()) {
    const sample =
      activeClasses.find((c) => normalizeCourseKey(c.courseCode, c.courseName) === key) ??
      activeExams.find((e) => normalizeCourseKey(e.courseCode, e.courseName) === key);
    const label = sample ? [sample.courseCode, sample.courseName].filter(Boolean).join(" - ") : key;
    entries.push({ prefix: key, colorId: color.googleColorId, label });
  }

  const startDate = options.semesterStartDate || "2026-09-07";
  const endByWeeks = addDaysIso(startDate, Math.max(1, options.semesterWeeks) * 7 + 14);
  const latestExam = activeExams
    .map((e) => e.examDate)
    .sort()
    .at(-1);
  const endDate = latestExam && latestExam > endByWeeks ? addDaysIso(latestExam, 2) : endByWeeks;

  return `function colorizeHcmusSchedule() {
  var cal = CalendarApp.getDefaultCalendar();
  var start = new Date("${startDate}T00:00:00+07:00");
  var end = new Date("${endDate}T23:59:59+07:00");
  var rules = ${JSON.stringify(
    entries.map((e) => ({ match: e.prefix, colorId: e.colorId, name: e.label })),
    null,
    2,
  )};
  var events = cal.getEvents(start, end);
  var updated = 0;
  for (var i = 0; i < events.length; i++) {
    var ev = events[i];
    var title = ev.getTitle().toUpperCase();
    for (var j = 0; j < rules.length; j++) {
      if (title.indexOf(rules[j].match.toUpperCase()) !== -1) {
        ev.setColor(rules[j].colorId);
        updated++;
        break;
      }
    }
  }
  Logger.log("Đã cập nhật màu cho " + updated + " sự kiện.");
}`;
}

export const SAMPLE_TIMETABLE_TEXT = `Mã MH\tTên môn học\tNhóm\tThứ\tTiết BĐ\tSố tiết\tPhòng\tCơ sở\tTuần học
CSC10001\tNhập môn lập trình\t24CTT1\t2\t1\t3\tE302\tLinh Trung\t07/09/2026 - 20/12/2026
MTH00003\tVi tích phân 1B\t24CTT1\t2\t3.5\t2.5\tE104\tLinh Trung\t07/09/2026 - 20/12/2026
CSC10002\tKỹ thuật lập trình\t24CTT1\t4\t6\t2.5\tF203\tCS2\t07/09/2026 - 20/12/2026
BAA00004\tPháp luật đại cương\t24_2\t5\t7\t3\tC32\tCS1\t07/09/2026 - 20/12/2026
CSC13002\tNhập môn Công nghệ phần mềm\t24_1\t6\t13\t3\tI41\tNguyễn Văn Cừ\t07/09/2026 - 20/12/2026`;

export const SAMPLE_EXAM_TEXT = `STT\tMã MH\tTên môn học\tLớp\tNgày thi\tGiờ thi\tPhòng thi\tCơ sở\tHình thức
1\tCSC10001\tNhập môn lập trình\t24CTT1\t22/12/2026\t07:30 - 09:00\tE301\tLinh Trung\tTự luận
2\tMTH00003\tVi tích phân 1B\t24CTT1\t26/12/2026\t13:30\tC31\tCS1\tTrắc nghiệm (90 phút)
3\tCSC10002\tKỹ thuật lập trình\t24CTT1\t30/12/2026\t09:30 - 11:00\tF201\tCS2\tThực hành`;
