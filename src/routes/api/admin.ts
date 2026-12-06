import { createFileRoute } from "@tanstack/react-router";

type AdminBody = {
  action?: string;
  sourceId?: string;
  url?: string;
  relationId?: string;
  logId?: string;
  reply?: string;
  force?: boolean;
  source?: {
    id?: string;
    name?: string;
    unit?: string;
    list_url?: string;
    base_url?: string;
    link_pattern?: string | null;
    enabled?: boolean;
  };
};

/** Admin actions, protected by the ADMIN_PASSWORD secret (header x-admin-password). */
export const Route = createFileRoute("/api/admin")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { checkAdmin } = await import("@/lib/server/admin.server");
        const denied = checkAdmin(request);
        if (denied) return denied;
        const body = ((await request.json().catch(() => null)) ?? {}) as AdminBody;
        try {
          switch (body.action) {
            case "ping":
              return Response.json({ ok: true });
            case "crawl": {
              const { crawlAll } = await import("@/lib/server/crawl.server");
              const { runRadar } = await import("@/lib/server/radar.server");
              const reports = await crawlAll(
                body.sourceId ? { sourceId: body.sourceId, limit: 1, maxNew: 5 } : { limit: 4, maxNew: 5 },
              );
              const radar = await runRadar();
              return Response.json({ reports, radar });
            }
            case "deep_crawl": {
              if (!body.sourceId) return Response.json({ error: "Thiếu sourceId" }, { status: 400 });
              const { crawlAll } = await import("@/lib/server/crawl.server");
              const reports = await crawlAll({ sourceId: body.sourceId, limit: 1, maxNew: 12, pages: 4 });
              return Response.json({ reports });
            }
            case "scheduled": {
              // Called every 30 minutes by GitHub Actions: stalest source, Radar, daily digest.
              const { crawlAll } = await import("@/lib/server/crawl.server");
              const { runRadar, runDeadlineDigest } = await import("@/lib/server/radar.server");
              const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
              const { data: locked } = await supabaseAdmin.rpc("try_lock", { lock_name: "crawl", seconds: 600 });
              if (!locked) return Response.json({ skipped: "another crawl is running" });
              try {
                const reports = await crawlAll({ limit: 1, maxNew: 8 });
                const radar = await runRadar();
                const digest = await runDeadlineDigest();
                return Response.json({ reports, radar, digest });
              } finally {
                await supabaseAdmin.from("job_locks").delete().eq("name", "crawl");
              }
            }
            case "pending": {
              const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
              const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
              const { data } = await supabaseAdmin
                .from("query_logs")
                .select("id, question, profile, status, created_at")
                .in("status", ["not_found", "not_applicable", "error"])
                .gte("created_at", since)
                .order("created_at", { ascending: false })
                .limit(100);
              return Response.json({ items: data ?? [] });
            }
            case "reply":
            case "dismiss": {
              if (!body.logId) return Response.json({ error: "Thiếu logId" }, { status: 400 });
              const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
              const { data: log } = await supabaseAdmin
                .from("query_logs")
                .select("question, profile")
                .eq("id", body.logId)
                .maybeSingle();
              if (!log) return Response.json({ error: "Không tìm thấy câu hỏi" }, { status: 404 });
              if (body.action === "dismiss") {
                await supabaseAdmin.from("query_logs").update({ status: "dismissed" }).eq("id", body.logId);
                return Response.json({ ok: true });
              }
              const reply = (body.reply ?? "").trim();
              if (reply.length < 2) return Response.json({ error: "Nội dung trả lời trống" }, { status: 400 });
              await supabaseAdmin
                .from("query_logs")
                .update({ status: "answered_by_admin", answer: reply.slice(0, 4000) })
                .eq("id", body.logId);
              const chatId = (log.profile as { chat_id?: number } | null)?.chat_id;
              let telegram = "không có (câu hỏi từ web)";
              if (typeof chatId === "number") {
                const { sendMessage, telegramConfigured } = await import("@/lib/server/telegram.server");
                const { escapeHtml } = await import("@/lib/core/format");
                if (telegramConfigured()) {
                  await sendMessage(
                    chatId,
                    `<b>Trả lời cho câu hỏi của bạn</b>\n<i>${escapeHtml(log.question)}</i>\n\n${escapeHtml(reply)}`,
                  );
                  telegram = "đã gửi";
                }
              }
              return Response.json({ ok: true, telegram });
            }
            case "ingest": {
              if (!body.url || !/^https?:\/\//.test(body.url)) {
                return Response.json({ error: "URL không hợp lệ" }, { status: 400 });
              }
              const { ingestPage } = await import("@/lib/server/crawl.server");
              const result = await ingestPage(body.url, null);
              if (result.status === "new") {
                const { runRadar } = await import("@/lib/server/radar.server");
                return Response.json({ result, radar: await runRadar() });
              }
              return Response.json({ result });
            }
            case "radar": {
              const { runRadar } = await import("@/lib/server/radar.server");
              return Response.json({ radar: await runRadar() });
            }
            case "digest": {
              const { runDeadlineDigest } = await import("@/lib/server/radar.server");
              return Response.json({ digest: await runDeadlineDigest(new Date(), { force: Boolean(body.force) }) });
            }
            case "replay": {
              if (!body.relationId) return Response.json({ error: "Thiếu relationId" }, { status: 400 });
              const { replayRelation } = await import("@/lib/server/radar.server");
              return Response.json({ radar: await replayRelation(body.relationId) });
            }
            case "telegram_setup": {
              const { webhookSecret } = await import("@/lib/server/telegram.server");
              const { setupTelegram } = await import("@/lib/server/bot.server");
              const origin = new URL(request.url).origin;
              return Response.json({ webhook: await setupTelegram(origin, await webhookSecret()) });
            }
            case "save_source": {
              const s = body.source;
              if (!s?.name || !s.list_url || !/^https?:\/\//.test(s.list_url)) {
                return Response.json({ error: "Thiếu tên hoặc URL nguồn" }, { status: 400 });
              }
              const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
              const row = {
                name: s.name,
                unit: s.unit || s.name,
                list_url: s.list_url,
                base_url: s.base_url || new URL(s.list_url).origin,
                link_pattern: s.link_pattern || null,
                enabled: s.enabled ?? true,
              };
              const q = s.id
                ? supabaseAdmin.from("sources").update(row).eq("id", s.id)
                : supabaseAdmin.from("sources").insert(row);
              const { error } = await q;
              if (error) return Response.json({ error: error.message }, { status: 400 });
              return Response.json({ ok: true });
            }
            default:
              return Response.json({ error: "Hành động không hợp lệ" }, { status: 400 });
          }
        } catch (e) {
          console.error("admin action failed", body.action, e);
          return Response.json({ error: e instanceof Error ? e.message : "Lỗi" }, { status: 500 });
        }
      },
    },
  },
});
