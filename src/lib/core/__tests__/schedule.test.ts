import { describe, expect, it } from "vitest";
import {
  SAMPLE_EXAM_TEXT,
  SAMPLE_TIMETABLE_TEXT,
  detectCampus,
  detectScheduleConflicts,
  firstOccurrenceDate,
  formatPeriodRange,
  generateIcs,
  getExamCountdown,
  parsePortalScheduleText,
  resolveCs2HalfShift,
  resolvePeriodTimes,
} from "../schedule";

describe("HCMUS period time tables (26/02/2024)", () => {
  it("resolves CS1 (Nguyễn Văn Cừ) morning, afternoon, and evening periods", () => {
    expect(resolvePeriodTimes("CS1", 1, 3)).toEqual({ startTime: "07:00", endTime: "09:30" });
    expect(resolvePeriodTimes("CS1", 4, 6)).toEqual({ startTime: "09:40", endTime: "12:10" });
    expect(resolvePeriodTimes("CS1", 1, 6)).toEqual({ startTime: "07:00", endTime: "12:10" });

    expect(resolvePeriodTimes("CS1", 7, 9)).toEqual({ startTime: "12:50", endTime: "15:20" });
    expect(resolvePeriodTimes("CS1", 10, 12)).toEqual({ startTime: "15:30", endTime: "18:00" });
    expect(resolvePeriodTimes("CS1", 7, 12)).toEqual({ startTime: "12:50", endTime: "18:00" });

    expect(resolvePeriodTimes("CS1", 13, 15)).toEqual({ startTime: "18:00", endTime: "20:30" });
    expect(resolvePeriodTimes("CS1", 14, 15)).toEqual({ startTime: "18:50", endTime: "20:30" });
    expect(resolvePeriodTimes("CS1", 16, 16)).toBeNull();
    expect(resolvePeriodTimes("CS1", 5, 3)).toBeNull();
  });

  it("resolves CS2 (Linh Trung) standard periods", () => {
    expect(resolvePeriodTimes("CS2", 1, 3)).toEqual({ startTime: "07:30", endTime: "10:00" });
    expect(resolvePeriodTimes("CS2", 4, 5)).toEqual({ startTime: "10:10", endTime: "11:50" });
    expect(resolvePeriodTimes("CS2", 1, 5)).toEqual({ startTime: "07:30", endTime: "11:50" });

    expect(resolvePeriodTimes("CS2", 6, 8)).toEqual({ startTime: "12:40", endTime: "15:10" });
    expect(resolvePeriodTimes("CS2", 9, 10)).toEqual({ startTime: "15:20", endTime: "17:00" });
    expect(resolvePeriodTimes("CS2", 6, 10)).toEqual({ startTime: "12:40", endTime: "17:00" });
    expect(resolvePeriodTimes("CS2", 11, 13)).toBeNull();
  });

  it("resolves CS2 2.5-period half-shifts accurately", () => {
    expect(resolveCs2HalfShift(1)).toEqual({ startTime: "07:30", endTime: "09:35" });
    expect(resolveCs2HalfShift(3.5)).toEqual({ startTime: "09:45", endTime: "11:50" });
    expect(resolveCs2HalfShift(6)).toEqual({ startTime: "12:40", endTime: "14:45" });
    expect(resolveCs2HalfShift(8.5)).toEqual({ startTime: "14:55", endTime: "17:00" });

    expect(resolvePeriodTimes("CS2", 1, 3.5)).toEqual({ startTime: "07:30", endTime: "09:35" });
    expect(resolvePeriodTimes("CS2", 3.5, 5)).toEqual({ startTime: "09:45", endTime: "11:50" });
    expect(resolvePeriodTimes("CS2", 3.5, 6)).toEqual({ startTime: "09:45", endTime: "11:50" });
    expect(resolvePeriodTimes("CS2", 6, 8.5)).toEqual({ startTime: "12:40", endTime: "14:45" });
    expect(resolvePeriodTimes("CS2", 8.5, 10)).toEqual({ startTime: "14:55", endTime: "17:00" });
    expect(resolvePeriodTimes("CS2", 1, 3, { isHalfShift: true })).toEqual({
      startTime: "07:30",
      endTime: "09:35",
    });
  });
});

describe("Portal text parser", () => {
  it("detects campus markers in Vietnamese text", () => {
    expect(detectCampus("Cơ sở 1 - 227 Nguyễn Văn Cừ")).toBe("CS1");
    expect(detectCampus("NVC")).toBe("CS1");
    expect(detectCampus("Linh Trung - Thủ Đức")).toBe("CS2");
    expect(detectCampus("CS2")).toBe("CS2");
    expect(detectCampus("E302")).toBeNull();
  });

  it("parses sample HCMUS timetable TSV including 2.5-period shifts and evening classes", () => {
    const res = parsePortalScheduleText(SAMPLE_TIMETABLE_TEXT, { defaultCampus: "CS1" });
    expect(res.exams).toHaveLength(0);
    expect(res.classes).toHaveLength(5);
    expect(res.detectedStartDate).toBe("2026-09-07");
    expect(res.detectedEndDate).toBe("2026-12-20");

    expect(res.classes[0]).toMatchObject({
      courseCode: "CSC10001",
      dayOfWeek: 2,
      campus: "CS2",
      startTime: "07:30",
      endTime: "10:00",
      room: "E302",
    });
    expect(res.classes[1]).toMatchObject({
      courseCode: "MTH00003",
      dayOfWeek: 2,
      campus: "CS2",
      isHalfShift: true,
      startTime: "09:45",
      endTime: "11:50",
    });
    expect(res.classes[2]).toMatchObject({
      courseCode: "CSC10002",
      dayOfWeek: 4,
      campus: "CS2",
      isHalfShift: true,
      startTime: "12:40",
      endTime: "14:45",
    });
    expect(res.classes[4]).toMatchObject({
      courseCode: "CSC13002",
      dayOfWeek: 6,
      campus: "CS1",
      startTime: "18:00",
      endTime: "20:30",
      room: "I41",
    });
  });

  it("parses multi-session combined portal rows without headers", () => {
    const raw = `CSC10004\tCấu trúc dữ liệu\t24CLC1\tT2(1-3) - E201; T5(6-8.5) - PM-101\tLinh Trung`;
    const res = parsePortalScheduleText(raw, { defaultCampus: "CS1" });
    expect(res.classes).toHaveLength(2);
    expect(res.classes[0]).toMatchObject({
      dayOfWeek: 2,
      campus: "CS2",
      startTime: "07:30",
      endTime: "10:00",
      room: "E201",
    });
    expect(res.classes[1]).toMatchObject({
      dayOfWeek: 5,
      campus: "CS2",
      isHalfShift: true,
      startTime: "12:40",
      endTime: "14:45",
      room: "PM-101",
    });
  });

  it("parses headerless tabular rows with numeric day and 2.5 periods", () => {
    const raw = `CSC14003\tCơ sở AI\t24_1\t4\t8.5\t2.5\tF301\tCS2`;
    const res = parsePortalScheduleText(raw, { defaultCampus: "CS1" });
    expect(res.classes).toHaveLength(1);
    expect(res.classes[0]).toMatchObject({
      dayOfWeek: 4,
      campus: "CS2",
      isHalfShift: true,
      startTime: "14:55",
      endTime: "17:00",
      room: "F301",
    });
  });

  it("parses HCMUS exam schedule TSV and alternative time formats", () => {
    const res = parsePortalScheduleText(SAMPLE_EXAM_TEXT, { defaultCampus: "CS1" });
    expect(res.classes).toHaveLength(0);
    expect(res.exams).toHaveLength(3);
    expect(res.exams[0]).toMatchObject({
      courseCode: "CSC10001",
      examDate: "2026-12-22",
      startTime: "07:30",
      endTime: "09:00",
      room: "E301",
      campus: "CS2",
      examType: "Tự luận",
    });
    expect(res.exams[1]).toMatchObject({
      courseCode: "MTH00003",
      examDate: "2026-12-26",
      startTime: "13:30",
      endTime: "15:00",
      room: "C31",
      campus: "CS1",
    });

    const pipeExam = `CSC10009 | Hệ thống máy tính | 12/01/2027 | 09g30 (60 phút) | C22 | NVC`;
    const res2 = parsePortalScheduleText(pipeExam);
    expect(res2.exams).toHaveLength(1);
    expect(res2.exams[0]).toMatchObject({
      examDate: "2027-01-12",
      startTime: "09:30",
      endTime: "10:30",
      room: "C22",
      campus: "CS1",
    });
  });
  it("parses Portal registration table with single-date Tuần bắt đầu column", () => {
    const portalReg = [
      "Mã MH\tTên Môn Học\tLớp/Nhóm\tLoại ĐK\tLoại\tLịch Học\tTuần bắt đầu",
      "CSC00004\tNhập môn Công nghệ Thông tin\t26CTT5\t\tLT\tT5(6-9)-P.cs2:E203\t14/09/2026",
      "CSC00004\tNhập môn Công nghệ Thông tin\t26CTT5B\t\tTH\tT4(8.5-10)-P.cs2:PM_D203\t28/09/2026",
      "CSC10012\tCơ sở lập trình\t26CTT5B\t\tTH\tT4(6-7.5)-P.cs2:PM_D203\t28/09/2026",
      "MTH00021\tVi tích phân 1\t26CTT5B\t\tTH\tT3(3.5-5)-P.cs2:PM_B4-2_6.2\t28/09/2026",
    ].join("\n");

    const res = parsePortalScheduleText(portalReg, { defaultCampus: "CS1" });
    expect(res.exams).toHaveLength(0);
    expect(res.classes).toHaveLength(4);
    expect(res.detectedStartDate).toBe("2026-09-14");
    expect(res.detectedEndDate).toBeNull();

    expect(res.classes[0]).toMatchObject({
      courseCode: "CSC00004",
      group: "26CTT5",
      dayOfWeek: 5,
      campus: "CS2",
      startTime: "12:40",
      endTime: "16:10",
      room: "E203",
      startDate: "2026-09-14",
      endDate: null,
    });
    expect(res.classes[1]).toMatchObject({
      dayOfWeek: 4,
      campus: "CS2",
      isHalfShift: true,
      startTime: "14:55",
      endTime: "17:00",
      room: "PM_D203",
      startDate: "2026-09-28",
    });
    expect(res.classes[2]).toMatchObject({
      dayOfWeek: 4,
      campus: "CS2",
      isHalfShift: true,
      startTime: "12:40",
      endTime: "14:45",
      room: "PM_D203",
      startDate: "2026-09-28",
    });
    expect(res.classes[3]).toMatchObject({
      dayOfWeek: 3,
      campus: "CS2",
      isHalfShift: true,
      startTime: "09:45",
      endTime: "11:50",
      room: "PM_B4-2_6.2",
      startDate: "2026-09-28",
    });

    const ics = generateIcs({
      classes: res.classes,
      exams: [],
      semesterStartDate: res.detectedStartDate ?? "2026-09-14",
      semesterWeeks: 15,
    });
    // LT starts Thursday 2026-09-17; TH starts Wednesday 2026-09-30
    expect(ics).toContain("DTSTART;TZID=Asia/Ho_Chi_Minh:20260917T124000\r\n");
    expect(ics).toContain("DTSTART;TZID=Asia/Ho_Chi_Minh:20260930T145500\r\n");
  });
});

describe("Schedule conflict detection & exam countdown", () => {
  it("detects overlapping sessions but allows consecutive shifts with 10m break", () => {
    const parsed = parsePortalScheduleText(SAMPLE_TIMETABLE_TEXT, { defaultCampus: "CS2" });
    // Day 2 has 07:30-10:00 (1-3) and 09:45-11:50 (3.5-5) -> overlaps by 15 mins!
    const conflicts = detectScheduleConflicts(parsed.classes);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.dayOfWeek).toBe(2);

    // Fix first session to 2.5-period shift (07:30-09:35) -> no conflict with 09:45-11:50
    const fixed = parsed.classes.map((c, i) =>
      i === 0 ? { ...c, isHalfShift: true, endPeriod: 3.5, startTime: "07:30", endTime: "09:35" } : c,
    );
    expect(detectScheduleConflicts(fixed)).toHaveLength(0);
    expect(formatPeriodRange(fixed[0]!)).toBe("Ca 2.5t (1–3.5)");
  });

  it("computes exam countdown status in Asia/Ho_Chi_Minh", () => {
    const exam = { examDate: "2026-12-22", startTime: "09:30", endTime: "11:00" };
    // 10 days before
    expect(getExamCountdown(exam, new Date("2026-12-12T02:30:00Z"))).toMatchObject({
      status: "upcoming",
      daysLeft: 10,
    });
    // Same day (07:00 VN = 00:00 UTC)
    expect(getExamCountdown(exam, new Date("2026-12-22T00:00:00Z"))).toMatchObject({
      status: "today",
      daysLeft: 0,
      hoursLeft: 2,
      minutesLeft: 30,
    });
    // Ongoing (10:00 VN = 03:00 UTC)
    expect(getExamCountdown(exam, new Date("2026-12-22T03:00:00Z")).status).toBe("ongoing");
    // Past (2 days later)
    expect(getExamCountdown(exam, new Date("2026-12-24T04:00:00Z"))).toMatchObject({
      status: "past",
      daysLeft: -2,
    });
  });
});

describe("RFC 5545 .ics export", () => {
  it("aligns first class occurrence to weekday and generates valid CRLF .ics", () => {
    // 2026-09-07 is a Monday (Thứ 2)
    expect(firstOccurrenceDate("2026-09-07", 2)).toBe("2026-09-07");
    expect(firstOccurrenceDate("2026-09-07", 4)).toBe("2026-09-09");
    expect(firstOccurrenceDate("2026-09-07", 8)).toBe("2026-09-13");

    const parsedClasses = parsePortalScheduleText(
      `CSC10002\tKỹ thuật lập trình\t24CTT1\t4\t6\t2.5\tF203\tCS2\tTuần 1-2,4`,
      { defaultCampus: "CS2" },
    ).classes;
    const parsedExams = parsePortalScheduleText(SAMPLE_EXAM_TEXT).exams.slice(0, 1);

    const ics = generateIcs({
      classes: parsedClasses,
      exams: parsedExams,
      semesterStartDate: "2026-09-07",
      semesterWeeks: 15,
      now: new Date("2026-09-01T00:00:00Z"),
    });

    expect(ics).toContain("\r\n");
    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("TZID:Asia/Ho_Chi_Minh\r\n");
    expect(ics).toContain("DTSTART;TZID=Asia/Ho_Chi_Minh:20260909T124000\r\n");
    expect(ics).toContain("DTEND;TZID=Asia/Ho_Chi_Minh:20260909T144500\r\n");
    expect(ics).toContain("RRULE:FREQ=WEEKLY;COUNT=4\r\n");
    // Week 3 (2026-09-23) is skipped -> EXDATE
    expect(ics).toContain("EXDATE;TZID=Asia/Ho_Chi_Minh:20260923T124000\r\n");
    // Exam event & alarms
    expect(ics).toContain("SUMMARY:[Thi] CSC10001 - Nhập môn lập trình\r\n");
    expect(ics).toContain("DTSTART;TZID=Asia/Ho_Chi_Minh:20261222T073000\r\n");
    expect(ics).toContain("TRIGGER:-P1D\r\n");
    expect(ics).toContain("TRIGGER:-PT60M\r\n");
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  it("supports filtering classes-only or exams-only export", () => {
    const classes = parsePortalScheduleText(SAMPLE_TIMETABLE_TEXT).classes;
    const exams = parsePortalScheduleText(SAMPLE_EXAM_TEXT).exams;

    const onlyExams = generateIcs({
      classes,
      exams,
      semesterStartDate: "2026-09-07",
      semesterWeeks: 15,
      includeClasses: false,
      includeExams: true,
    });
    expect(onlyExams).not.toContain("RRULE:");
    expect(onlyExams).toContain("[Thi] CSC10001");

    const onlyClasses = generateIcs({
      classes,
      exams,
      semesterStartDate: "2026-09-07",
      semesterWeeks: 15,
      includeClasses: true,
      includeExams: false,
    });
    expect(onlyClasses).toContain("RRULE:FREQ=WEEKLY;");
    expect(onlyClasses).not.toContain("[Thi]");
  });
});
