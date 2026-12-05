import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/schedule-ocr")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const body = (await request.json().catch(() => null)) as { imageDataUrl?: unknown } | null;
        const { isValidImageDataUrl, extractScheduleTextFromImage } = await import(
          "@/lib/server/schedule-ocr.server"
        );
        if (!isValidImageDataUrl(body?.imageDataUrl)) {
          return Response.json(
            { error: "Ảnh không hợp lệ hoặc quá lớn (tối đa ~5MB, định dạng PNG/JPG/WEBP)." },
            { status: 400 },
          );
        }
        try {
          const text = await extractScheduleTextFromImage(body.imageDataUrl);
          if (!text) {
            return Response.json(
              { error: "Không đọc được bảng TKB/Lịch thi từ ảnh này." },
              { status: 422 },
            );
          }
          return Response.json({ text });
        } catch (e) {
          console.error("schedule-ocr failed", e);
          return Response.json(
            {
              error:
                "Máy chủ AI OCR chưa sẵn sàng (thiếu LOVABLE_API_KEY hoặc lỗi mạng). Bạn vẫn có thể dán bảng text trực tiếp hoặc nhập tay dựa trên ảnh xem trước.",
            },
            { status: 503 },
          );
        }
      },
    },
  },
});
