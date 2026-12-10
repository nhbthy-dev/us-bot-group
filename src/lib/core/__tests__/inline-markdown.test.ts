import { describe, expect, it } from "vitest";
import { formatAnswerForTelegram, formatTelegramMarkdown, parseInlineMarkdown } from "../format";

describe("parseInlineMarkdown", () => {
  it("parses bold, both italic delimiters and inline code", () => {
    expect(parseInlineMarkdown("**đậm** *nghiêng* _khác_ `code`" )).toEqual([
      { type: "strong", text: "đậm" }, { type: "text", text: " " },
      { type: "em", text: "nghiêng" }, { type: "text", text: " " },
      { type: "em", text: "khác" }, { type: "text", text: " " },
      { type: "code", text: "code" },
    ]);
  });
  it("keeps a citation immediately after closing bold delimiters", () => {
    expect(parseInlineMarkdown("**Cách đăng ký:**[1]")).toEqual([
      { type: "strong", text: "Cách đăng ký:" }, { type: "text", text: "[1]" },
    ]);
    const segments = "**Cách đăng ký:**[1]".split(/(\[\d+\])/g);
    expect(parseInlineMarkdown(segments[0] ?? "")).toEqual([{ type: "strong", text: "Cách đăng ký:" }]);
    expect(segments[1]).toBe("[1]");
  });
  it("preserves unmatched stars and list whitespace", () => {
    expect(parseInlineMarkdown("Dấu * lẻ\n- **đậm**\n- mục khác *")).toEqual([
      { type: "text", text: "Dấu * lẻ\n- " }, { type: "strong", text: "đậm" },
      { type: "text", text: "\n- mục khác *" },
    ]);
    expect(parseInlineMarkdown("**chưa đóng")).toEqual([{ type: "text", text: "**chưa đóng" }]);
  });
  it("keeps HTML as text and does not parse code contents", () => {
    expect(parseInlineMarkdown("`**x**` <script>x</script>")).toEqual([
      { type: "code", text: "**x**" }, { type: "text", text: " <script>x</script>" },
    ]);
  });
});

describe("Telegram Markdown", () => {
  it("escapes HTML before converting bold and code, then removes stray stars", () => {
    expect(formatTelegramMarkdown("**Cách <đăng ký>:**[1] `a & b` *lẻ"))
      .toBe("<b>Cách &lt;đăng ký&gt;:</b>[1] <code>a &amp; b</code> lẻ");
  });
  it("applies formatting to the answer without losing citations", () => {
    expect(formatAnswerForTelegram("**Đăng ký:**[1] `online` *", [], null, [], new Date("2026-12-10")))
      .toBe("<b>Đăng ký:</b>[1] <code>online</code> ");
  });
});