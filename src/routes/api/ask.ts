import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/ask")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const body = (await request.json().catch(() => null)) as {
          question?: unknown;
          khoa?: unknown;
          ct?: unknown;
        } | null;
        const question = typeof body?.question === "string" ? body.question.trim() : "";
        if (question.length < 2 || question.length > 500) {
          return Response.json({ error: "Câu hỏi cần từ 2 đến 500 ký tự." }, { status: 400 });
        }
        const khoa =
          typeof body?.khoa === "number" && Number.isInteger(body.khoa) && body.khoa >= 2000 && body.khoa <= 2100
            ? body.khoa
            : null;
        const ct =
          body?.ct === "dai_tra" || body?.ct === "clc" || body?.ct === "tien_tien" ? body.ct : null;
        const { askQuestion } = await import("@/lib/server/ask.server");
        const { studentFromRequest } = await import("@/lib/server/auth.server");
        try {
          const student = await studentFromRequest(request).catch(() => null);
          const meta = student
            ? { channel: "web" as const, user_id: student.user_id, email: student.email }
            : { channel: "web" as const };
          return Response.json(await askQuestion(question, { khoa, ct }, meta));
        } catch (e) {
          console.error("ask failed", e);
          return Response.json({ error: "Hệ thống đang lỗi, bạn thử lại sau nhé." }, { status: 500 });
        }
      },
    },
  },
});
