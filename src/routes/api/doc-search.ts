import { createFileRoute } from "@tanstack/react-router";

/** Server-side proxy for Tavily course material search so TAVILY_API_KEY stays off the browser. */
export const Route = createFileRoute("/api/doc-search")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apiKey = process.env["TAVILY_API_KEY"];
        if (!apiKey) {
          return Response.json(
            { error: "Chưa cấu hình TAVILY_API_KEY trong Secrets của Lovable." },
            { status: 503 },
          );
        }
        const body = (await request.json().catch(() => null)) as {
          subject?: unknown;
          filter?: unknown;
          onlyPdfOrDrive?: unknown;
        } | null;
        const subject = typeof body?.subject === "string" ? body.subject.trim() : "";
        if (subject.length < 2 || subject.length > 120) {
          return Response.json({ error: "Tên môn học cần từ 2 đến 120 ký tự." }, { status: 400 });
        }
        const { buildDocSearchQuery, classifySearchItem, isDocFilter } = await import(
          "@/lib/core/doc-search"
        );
        const filter = isDocFilter(body?.filter) ? body.filter : "all";
        const query = buildDocSearchQuery(subject, filter, Boolean(body?.onlyPdfOrDrive));

        try {
          const response = await fetch("https://api.tavily.com/search", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              api_key: apiKey,
              query,
              max_results: 10,
              search_depth: "advanced",
              include_answer: false,
            }),
          });
          if (!response.ok) {
            return Response.json(
              { error: `Không gọi được Tavily API (HTTP ${response.status}).` },
              { status: 502 },
            );
          }
          const data = (await response.json()) as {
            results?: { title?: string; url?: string; content?: string }[];
          };
          const seenUrls = new Set<string>();
          const results = [];
          for (const item of Array.isArray(data.results) ? data.results : []) {
            if (!item?.url || !/^https?:\/\//i.test(item.url) || seenUrls.has(item.url)) continue;
            seenUrls.add(item.url);
            results.push({
              title: item.title,
              url: item.url,
              content: item.content,
              detectedType: classifySearchItem(item.title, item.content, item.url),
            });
          }
          return Response.json({ results });
        } catch (e) {
          console.error("doc-search failed", e);
          return Response.json({ error: "Không thể kết nối máy chủ tìm kiếm tài liệu." }, { status: 502 });
        }
      },
    },
  },
});
