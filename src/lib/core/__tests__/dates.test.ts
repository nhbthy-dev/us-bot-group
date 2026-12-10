import { describe, expect, it } from "vitest";
import { academicYearStart, daysUntil, formatVnDate, isPreviousAcademicYear, isQuietHours, parseVietnameseDate, recencyAdjust, recencyBonus } from "../dates";

describe("dates", () => {
  it("parses short and long Vietnamese dates", () => {
    expect(parseVietnameseDate("Hạn chót 05/12/2026.")).toBe("2026-12-05");
    expect(parseVietnameseDate("TP.HCM, ngày 3 tháng 11 năm 2026")).toBe("2026-11-03");
    expect(parseVietnameseDate("31/02/2026")).toBeNull();
  });
  it("computes the academic year start", () => {
    expect(academicYearStart(new Date("2026-11-28T00:00:00Z"))).toBe("2026-08-01");
    expect(academicYearStart(new Date("2027-03-01T00:00:00Z"))).toBe("2026-08-01");
    expect(isPreviousAcademicYear("2025-11-12", new Date("2026-11-28T00:00:00Z"))).toBe(true);
  });
  it("counts days and quiet hours (UTC+7)", () => {
    expect(daysUntil("2026-12-05", new Date("2026-11-28T10:00:00Z"))).toBe(7);
    // 23:30 UTC on Nov 28 is 06:30 VN on Nov 29
    expect(daysUntil("2026-11-29", new Date("2026-11-28T23:30:00Z"))).toBe(0);
    expect(isQuietHours(new Date("2026-11-28T17:00:00Z"))).toBe(true); // 00:00 VN
    expect(isQuietHours(new Date("2026-11-28T03:00:00Z"))).toBe(false); // 10:00 VN
    expect(formatVnDate("2026-12-05")).toBe("05/12/2026");
  });

  it("ranks current-year notices above notices older than last academic year", () => {
    const today = new Date("2026-12-10T03:00:00Z");
    expect(recencyBonus("2026-10-20", today)).toBe(2);
    expect(recencyBonus("2026-08-01", today)).toBe(2);
    expect(recencyBonus("2026-03-01", today)).toBe(0);
    expect(recencyBonus("2025-08-01", today)).toBe(0);
    expect(recencyBonus("2022-05-09", today)).toBe(-3);
    expect(recencyBonus(null, today)).toBe(0);
  });

  it("penalises only stale notices for non-time questions and keeps regulations neutral", () => {
    const today = new Date("2026-12-10T03:00:00Z");
    expect(recencyAdjust({ posted_at: "2024-01-11", doc_type: "thong_bao" }, false, today)).toBe(-3);
    expect(recencyAdjust({ posted_at: "2026-11-13", doc_type: "thong_bao" }, false, today)).toBe(0);
    expect(recencyAdjust({ posted_at: "2026-04-01", doc_type: "thu_tuc" }, false, today)).toBe(0);
    expect(recencyAdjust({ posted_at: "2021-09-24", doc_type: "quy_che" }, false, today)).toBe(0);
    expect(recencyAdjust({ posted_at: "2026-10-20", doc_type: "thong_bao" }, true, today)).toBe(2);
    expect(recencyAdjust({ posted_at: "2022-05-09", doc_type: "thong_bao" }, true, today)).toBe(-3);
  });
});
