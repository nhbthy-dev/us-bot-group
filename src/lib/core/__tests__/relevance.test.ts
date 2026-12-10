import { describe, expect, it } from "vitest";
import { expandAbbreviations } from "../normalize";
import { bestPassage, isTimeSensitiveQuestion, rerankScore } from "../relevance";

describe("rerankScore", () => {
  it("counts distinct keywords, not repeated occurrences", () => {
    expect(rerankScore("giấy online", "", "giấy giấy online online")).toBe(4);
  });

  it("adds two points for each adjacent question keyword pair", () => {
    expect(rerankScore("xác nhận sinh viên", "", "xác nhận sinh viên")).toBe(10);
    expect(rerankScore("xác nhận sinh viên", "", "xác rồi nhận rồi sinh rồi viên")).toBe(4);
  });

  it("adds three points only when the title contains at least two keywords", () => {
    expect(rerankScore("giấy online", "Giấy", "online")).toBe(4);
    expect(rerankScore("giấy online", "Giấy online", "")).toBe(7);
  });

  it("normalizes Vietnamese accents and matches whole words", () => {
    expect(rerankScore("xac nhan", "XÁC NHẬN", "")).toBe(7);
    expect(rerankScore("sinh", "", "sinhhoc")).toBe(0);
  });

  it("prefers a short online confirmation guide over a long scattered handbook", () => {
    const question = expandAbbreviations("giấy xác nhận sinh viên online được không hay phải lên phòng");
    const shortTitle = "Huong dan dang ky giay to hanh chinh 2026";
    const shortContent = "Sinh viên đăng ký online trên cổng dịch vụ. Đăng ký xác nhận sinh viên, chọn giấy xác nhận và gửi yêu cầu online.";
    const filler = "Nội dung quy định chung về hoạt động học tập. ".repeat(1800);
    const longContent = `sinh viên ${filler} xác nhận ${filler} phòng ${filler}`;
    expect(longContent.length).toBeGreaterThan(231_000);
    expect(rerankScore(question, shortTitle, bestPassage(shortContent, question, 2500)))
      .toBeGreaterThan(rerankScore(question, "Sổ tay học tập", bestPassage(longContent, question, 2500)));
  });

  it("returns zero when there are no search keywords", () => {
    expect(rerankScore("khi nào vậy", "Xác nhận sinh viên", "online")).toBe(0);
  });
});

describe("isTimeSensitiveQuestion", () => {
  it("flags date, schedule and current-semester questions", () => {
    for (const q of [
      "hạn đóng hp khi nào v",
      "Khi nào đăng ký học phần HK2?",
      "Lịch thi cuối kỳ xem ở đâu?",
      "han dong hoc phi hk nay la khi nao",
      "Danh sách các lớp bị hủy học kỳ này đã có chưa?",
    ]) {
      expect(isTimeSensitiveQuestion(expandAbbreviations(q)), q).toBe(true);
    }
  });

  it("does not flag procedure questions, so an older guide is not pushed down", () => {
    for (const q of [
      "giấy xn sv online được ko hay phải lên phòng",
      "Làm sao phúc khảo bài thi?",
      "Điều kiện làm khóa luận tốt nghiệp là gì?",
      "Học phần có bị hạn chế số tín chỉ không",
    ]) {
      expect(isTimeSensitiveQuestion(expandAbbreviations(q)), q).toBe(false);
    }
  });
});
