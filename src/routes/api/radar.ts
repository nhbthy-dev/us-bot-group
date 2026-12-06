import { createFileRoute } from "@tanstack/react-router";

/** Web Radar feed: recent announcements relevant to a profile, newest first. */
export const Route = createFileRoute("/api/radar")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const params = new URL(request.url).searchParams;
        const khoaRaw = Number(params.get("khoa"));
        const khoa = Number.isInteger(khoaRaw) && khoaRaw > 2000 ? khoaRaw : null;
        const ct = params.get("ct") || null;
        const allCohorts = params.get("all") === "1";
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { matchesProfile } = await import("@/lib/core/profile");
        const { isImportant } = await import("@/lib/core/importance");
        const { vnDateString } = await import("@/lib/core/dates");
        const since = vnDateString(new Date(Date.now() - 45 * 86_400_000));
        const { data: docs } = await supabaseAdmin
          .from("documents")
          .select("id, title, url, summary, deadline, posted_at, unit, applies_khoa, applies_ct, event_type")
          .or(`posted_at.gte.${since},and(posted_at.is.null,doc_type.eq.thong_bao,fetched_at.gte.${since})`)
          .order("posted_at", { ascending: false, nullsFirst: false })
          .order("fetched_at", { ascending: false })
          .limit(100);
        const visible = (docs ?? []).filter((d) => allCohorts || matchesProfile(d, { khoa, ct }));
        const items = visible.slice(0, 12);
        const ids = items.map((d) => d.id);
        const { data: rels } = ids.length
          ? await supabaseAdmin
              .from("doc_relations")
              .select("new_doc_id, old_doc_id, confidence")
              .in("new_doc_id", ids)
              .gte("confidence", 0.6)
          : { data: [] };
        const replaces = new Set((rels ?? []).map((r) => r.new_doc_id));
        const today = vnDateString(new Date());
        const { data: upcoming } = await supabaseAdmin
          .from("documents")
          .select("id, title, url, deadline, unit, applies_khoa, applies_ct, event_type")
          .gte("deadline", today)
          .order("deadline", { ascending: true })
          .limit(40);
        const { data: oldRels } = (upcoming ?? []).length
          ? await supabaseAdmin
              .from("doc_relations")
              .select("old_doc_id")
              .in(
                "old_doc_id",
                (upcoming ?? []).map((d) => d.id),
              )
              .gte("confidence", 0.6)
          : { data: [] };
        const replacedOld = new Set((oldRels ?? []).map((r) => r.old_doc_id));
        const deadlines = (upcoming ?? [])
          .filter((d) => !replacedOld.has(d.id) && isImportant({ ...d, deadline: d.deadline }))
          .filter((d) => allCohorts || matchesProfile(d, { khoa, ct }))
          .slice(0, 8)
          .map(({ id, title, url, deadline, unit, applies_khoa }) => ({ id, title, url, deadline, unit, applies_khoa }));
        return Response.json({
          items: items.map(({ applies_ct, event_type, ...d }) => ({
            ...d,
            important: isImportant({ event_type, deadline: d.deadline, title: d.title }),
            replaces_older: replaces.has(d.id),
          })),
          deadlines,
        });
      },
    },
  },
});
