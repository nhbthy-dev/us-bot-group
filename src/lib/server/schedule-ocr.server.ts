/** Server-side OCR helper using Lovable AI Gateway (Gemini Vision) to transcribe Portal screenshots into TSV text. */
import { generateChatCompletion } from "@lovable.dev/ai-gateway";

const MODEL = "google/gemini-3.8-flash" as const;
const MAX_IMAGE_CHARS = 7_500_000; // ~5.5MB base64 data URL

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (typeof p === "object" && p && "text" in p ? String(p.text) : ""))
      .join("");
  }
  return "";
}

export function isValidImageDataUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  if (raw.length < 32 || raw.length > MAX_IMAGE_CHARS) return false;
  return /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(raw);
}

export async function extractScheduleTextFromImage(imageDataUrl: string): Promise<string> {
  const res = await generateChatCompletion({
    model: MODEL,
    messages: [
      {
        role: "system",
        content:
          "Bạn trích xuất chính xác bảng Thời khóa biểu hoặc Lịch thi từ ảnh chụp Portal Trường ĐH Khoa học Tự nhiên (HCMUS). " +
          "Chỉ trả về văn bản dạng bảng phân tách bằng ký tự TAB (\\t), KHÔNG bọc markdown ``` và KHÔNG thêm lời giải thích. " +
          "Nếu là Thời khóa biểu, dùng cột: Mã MH\\tTên môn học\\tNhóm\\tThứ\\tTiết BĐ\\tSố tiết\\tPhòng\\tCơ sở\\tTuần học " +
          "(hoặc giữ nguyên chuỗi Lịch học dạng T2(1-3), T4(6-8.5) nếu ảnh ghi gộp; giữ nguyên 2.5 hoặc 3.5 nếu có ca 2.5 tiết). " +
          "Nếu là Lịch thi, dùng cột: Mã MH\\tTên môn học\\tLớp\\tNgày thi\\tGiờ thi\\tPhòng thi\\tCơ sở\\tHình thức. " +
          "Ngày dùng dd/mm/yyyy, giờ dùng HH:mm. Không bịa dữ liệu không có trong ảnh.",
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "Hãy đọc toàn bộ các dòng thời khóa biểu / lịch thi trong ảnh này thành bảng TSV.",
          },
          {
            type: "image_url",
            image_url: { url: imageDataUrl, detail: "high" },
          },
        ],
      },
    ],
  });

  return textOf(res.choices[0]?.message?.content)
    .replace(/^```[a-z]*\n?/i, "")
    .replace(/\n?```$/i, "")
    .trim();
}
