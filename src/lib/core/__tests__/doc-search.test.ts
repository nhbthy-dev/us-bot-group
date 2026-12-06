import { describe, expect, it } from "vitest";
import { buildDocSearchQuery, classifySearchItem, isDocFilter } from "../doc-search";

describe("doc-search", () => {
  it("validates filter keys", () => {
    expect(isDocFilter("all")).toBe(true);
    expect(isDocFilter("exam")).toBe(true);
    expect(isDocFilter("slide")).toBe(true);
    expect(isDocFilter("textbook")).toBe(true);
    expect(isDocFilter("invalid")).toBe(false);
  });

  it("classifies search items accurately", () => {
    expect(classifySearchItem("Đề thi cuối kỳ Cấu trúc dữ liệu", "", "")).toBe("Đề thi");
    expect(classifySearchItem("Lecture 03", "slide bài giảng môn học", "")).toBe("Slide");
    expect(classifySearchItem("Giáo trình Toán rời rạc", "", "")).toBe("Giáo trình");
    expect(classifySearchItem("Ghi chú ôn tập", "", "https://example.com")).toBe("Tài liệu");
  });

  it("builds Tavily query with optional PDF/Drive filter", () => {
    expect(buildDocSearchQuery("  Toán rời rạc ", "exam", false)).toContain("Toán rời rạc HCMUS");
    expect(buildDocSearchQuery("Toán rời rạc", "exam", true)).toContain("site:drive.google.com");
  });
});
