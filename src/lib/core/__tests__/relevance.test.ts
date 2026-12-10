import { describe, expect, it } from "vitest";
import { expandAbbreviations } from "../normalize";
import {
  bestPassage, isOtherAudience, isTimeSensitiveQuestion, missingNumbers, namedDocumentNumbers, rerankScore,
} from "../relevance";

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

describe("isOtherAudience", () => {
  const q = expandAbbreviations("bao nhiêu tín chỉ thì được tốt nghiệp");
  it("drops cao đẳng, sau đại học, từ xa and liên thông notices the student did not ask about", () => {
    expect(isOtherAudience(q, "Thông báo nộp hồ sơ xét tốt nghiệp cao đẳng hệ chính quy cho đợt tháng 3 và tháng 5 năm 2024")).toBe(true);
    expect(isOtherAudience(q, "CHƯƠNG TRÌNH HỌC BỔNG SAU ĐẠI HỌC NĂM 2026 DO TẬP ĐOÀN CT GROUP TÀI TRỢ")).toBe(true);
    expect(isOtherAudience(q, "Lịch thi cuối kỳ HK1/26-27 hệ đào tạo từ xa")).toBe(true);
    expect(isOtherAudience(q, "Thông báo nộp học phí HK2/2023-2024 chương trình Liên thông ĐH và Cao đẳng")).toBe(true);
  });
  it("keeps undergraduate notices, including ones that also mention other systems", () => {
    expect(isOtherAudience(q, "Thông báo nộp học phí học kỳ 1/2026-2027, chương trình đại trà")).toBe(false);
    expect(isOtherAudience(q, "Thông báo nhận bằng tốt nghiệp trình độ đại học hệ chính quy, từ xa và liên thông")).toBe(false);
    expect(isOtherAudience(q, "Lịch thi cuối kỳ HK1/26-27 chính quy tại LT và NVC")).toBe(false);
    expect(isOtherAudience(q, "Quy che dao tao 2021")).toBe(false);
  });
  it("keeps them when the question asks about that audience", () => {
    expect(isOtherAudience(expandAbbreviations("học phí hệ từ xa bao nhiêu"), "Lịch thi cuối kỳ HK1/26-27 hệ đào tạo từ xa")).toBe(false);
    expect(isOtherAudience(expandAbbreviations("học bổng sau đại học"), "CHƯƠNG TRÌNH HỌC BỔNG SAU ĐẠI HỌC NĂM 2026")).toBe(false);
  });
});

describe("named document numbers", () => {
  it("extracts numbers of decrees, decisions and notices named in the question", () => {
    expect(namedDocumentNumbers(expandAbbreviations("những ngành nào được học bổng nghị định 179"))).toEqual(["179"]);
    expect(namedDocumentNumbers("Quyết định số 3087 nói gì")).toEqual(["3087"]);
    expect(namedDocumentNumbers("TOEIC 550 có đủ chuẩn không")).toEqual([]);
    expect(namedDocumentNumbers("hạn đóng hp khi nào v")).toEqual([]);
  });
  it("reports a number missing from every source, matching whole numbers only", () => {
    expect(missingNumbers(["179"], ["Học bổng sau đại học CT Group", "Học bổng toàn phần"])).toEqual(["179"]);
    expect(missingNumbers(["179"], ["Thực hiện Nghị định 179/2025/NĐ-CP"])).toEqual([]);
    expect(missingNumbers(["179"], ["mã 21795"])).toEqual(["179"]);
  });
});
