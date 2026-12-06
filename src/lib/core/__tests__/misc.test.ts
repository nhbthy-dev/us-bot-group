import { describe, expect, it } from "vitest";
import {
  countdownText,
  escapeHtml,
  formatAnswerForTelegram,
  formatRadarAlert,
  truncateTelegramHtml,
} from "../format";
import { matchesProfile } from "../profile";
import { isRelevant, tokenCoverage } from "../relevance";

const today = new Date("2026-11-28T03:00:00Z");

describe("profile", () => {
  it("matches empty audiences and specific cohorts", () => {
    expect(matchesProfile({ applies_khoa: [], applies_ct: [] }, { khoa: 2024, ct: "dai_tra" })).toBe(true);
    expect(matchesProfile({ applies_khoa: [2025], applies_ct: [] }, { khoa: 2024, ct: "dai_tra" })).toBe(false);
    expect(matchesProfile({ applies_khoa: [2024], applies_ct: ["clc"] }, { khoa: 2024, ct: "dai_tra" })).toBe(false);
  });
});

describe("relevance", () => {
  it("measures keyword coverage without diacritics", () => {
    expect(tokenCoverage("hạn đóng học phí", "Thông báo thu hoc phi: han dong 05/12")).toBe(1);
    expect(isRelevant("thư viện mở cửa mấy giờ", "Thông báo thu học phí sinh viên")).toBe(false);
  });
});

describe("format", () => {
  it("writes countdowns", () => {
    expect(countdownText("2026-12-05", today)).toBe("còn 7 ngày");
    expect(countdownText("2026-11-28", today)).toBe("hôm nay là hạn chót");
    expect(countdownText("2026-11-26", today)).toBe("đã quá hạn 2 ngày");
  });
  it("escapes HTML and refuses non-http links in Telegram output", () => {
    expect(escapeHtml("<b>&")).toBe("&lt;b&gt;&amp;");
    const msg = formatAnswerForTelegram(
      "Hạn là 05/12 [1]",
      [{ n: 1, title: "A<b>", url: "javascript:alert(1)", posted_at: "2026-11-03", unit: null, superseded: true }],
      { title: "Phúc khảo", steps: ["Nộp đơn"], deadline: "2026-12-05" },
      [],
      today,
    );
    expect(msg).not.toContain("javascript:");
    expect(msg).toContain("A&lt;b&gt;");
    expect(msg).toContain("1. Nộp đơn");
    expect(msg).toContain("đã bị thay thế");
  });
  it("labels replayed radar alerts", () => {
    const msg = formatRadarAlert(
      {
        title: "Gia hạn học phí",
        url: "https://hcmus.edu.vn/x",
        summary: null,
        deadline: null,
        posted_at: "2026-11-28",
        unit: "Phòng Đào tạo",
        replacesPostedAt: "2026-11-03",
        replayOf: "2026-11-28",
        important: true,
      },
      today,
    );
    expect(msg).toContain("[Phát lại sự kiện thật ngày 28/11/2026]");
    expect(msg).toContain("❗ QUAN TRỌNG");
    expect(msg).toContain("Thay thế thông báo ngày 03/11/2026");
  });
  it("falls back to generic replacement note when old posted_at is null", () => {
    const msg = formatRadarAlert(
      {
        title: "Điều chỉnh lịch thi",
        url: "https://hcmus.edu.vn/y",
        summary: null,
        deadline: null,
        posted_at: "2026-11-28",
        unit: "Phòng Đào tạo",
        replacesPostedAt: null,
        replacesOld: true,
        replayOf: null,
      },
      today,
    );
    expect(msg).toContain("Thay thế thông báo trước đó");
  });
  it("truncates Telegram HTML without leaving unclosed tags", () => {
    const html = '<b>Tiêu đề</b>\n<a href="https://hcmus.edu.vn">Rất dài ' + "a".repeat(80) + "</a>";
    const cut = truncateTelegramHtml(html, 50);
    expect(cut.length).toBeLessThanOrEqual(50);
    expect(cut).toContain("<b>Tiêu đề</b>");
    expect(cut.endsWith("…")).toBe(true);

    const singleLine = "<b>" + "x".repeat(60) + "&amp;</b>";
    const cutSingle = truncateTelegramHtml(singleLine, 35);
    expect(cutSingle.length).toBeLessThanOrEqual(35);
    expect(cutSingle).toContain("</b>");
  });
});

import { answerSaysNotFound, hasPhraseMatch } from "../relevance";

describe("relevance gates", () => {
  it("needs a matching phrase for multi-word questions", () => {
    expect(hasPhraseMatch("thư viện trường ở đâu", "Thông báo thu học phí sinh viên năm học")).toBe(false);
    expect(hasPhraseMatch("thư viện trường ở đâu", "Thư viện mở cửa từ 7 giờ")).toBe(true);
    expect(isRelevant("thư viện trường ở đâu", "Sinh viên thư ký thông báo viện nghiên cứu")).toBe(false);
  });
  it("detects answers that say nothing was found", () => {
    expect(answerSaysNotFound("Hiện tại, thông tin về thư viện chưa tìm thấy trong nguồn.")).toBe(true);
    expect(answerSaysNotFound("Hạn đóng học phí là 05/12/2026 [1].")).toBe(false);
  });
});
