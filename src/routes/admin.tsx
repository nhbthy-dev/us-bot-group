import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";

import { supabase } from "@/integrations/supabase/client";
import { formatVnDate } from "@/lib/core/dates";

export const Route = createFileRoute("/admin")({
  head: () => ({ meta: [{ title: "US BOT – Quản trị" }, { name: "robots", content: "noindex" }] }),
  component: AdminPage,
});

interface Source {
  id: string;
  name: string;
  unit: string;
  list_url: string;
  base_url: string;
  link_pattern: string | null;
  enabled: boolean;
  last_crawled_at: string | null;
}
interface Doc {
  id: string;
  title: string;
  url: string;
  posted_at: string | null;
  doc_type: string;
  event_type: string;
  term: string | null;
  deadline: string | null;
  applies_khoa: number[];
  is_amendment: boolean;
}
interface Rel {
  id: string;
  new_doc_id: string;
  old_doc_id: string;
  reason: string;
  confidence: number;
}

interface PendingQ {
  id: string;
  question: string;
  status: string;
  created_at: string;
  profile: { khoa?: number | null; ct?: string | null; channel?: string; chat_id?: number; email?: string } | null;
}

const PW_KEY = "usbot.admin";
const STATUS_LABEL: Record<string, string> = {
  not_found: "chưa tìm thấy",
  not_applicable: "khác khóa",
  error: "lỗi",
};
const box = "rounded-xl border border-slate-300 bg-white p-4 dark:border-slate-800 dark:bg-slate-900";
const btn =
  "min-h-9 rounded-lg bg-slate-900 px-3 text-sm font-semibold text-white disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900";
const field =
  "min-h-9 rounded-lg border border-slate-300 bg-slate-50 px-2 text-sm dark:border-slate-700 dark:bg-slate-800";

function AdminPage() {
  const [pw, setPw] = useState("");
  const [authed, setAuthed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [log, setLog] = useState<string>("");
  const [sources, setSources] = useState<Source[]>([]);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [docCount, setDocCount] = useState(0);
  const [rels, setRels] = useState<Rel[]>([]);
  const [url, setUrl] = useState("");
  const [draft, setDraft] = useState({ name: "", list_url: "", link_pattern: "" });
  const [pending, setPending] = useState<PendingQ[]>([]);
  const [replies, setReplies] = useState<Record<string, string>>({});

  const call = useCallback(
    async (action: string, extra: Record<string, unknown> = {}) => {
      setBusy(action);
      try {
        const res = await fetch("/api/admin", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-admin-password": pw },
          body: JSON.stringify({ action, ...extra }),
        });
        const data = (await res.json()) as Record<string, unknown>;
        setLog(JSON.stringify(data, null, 2));
        return res.ok ? data : null;
      } catch (e) {
        setLog(String(e));
        return null;
      } finally {
        setBusy(null);
      }
    },
    [pw],
  );

  const load = useCallback(async () => {
    const [s, d, r] = await Promise.all([
      supabase.from("sources").select("*").order("name"),
      supabase
        .from("documents")
        .select(
          "id, title, url, posted_at, doc_type, event_type, term, deadline, applies_khoa, is_amendment",
          { count: "exact" },
        )
        .order("fetched_at", { ascending: false })
        .limit(60),
      supabase.from("doc_relations").select("*").order("created_at", { ascending: false }).limit(50),
    ]);
    setSources((s.data ?? []) as Source[]);
    setDocs((d.data ?? []) as Doc[]);
    setDocCount(d.count ?? 0);
    setRels(((r.data ?? []) as Rel[]).map((x) => ({ ...x, confidence: Number(x.confidence) })));
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-password": pw },
        body: JSON.stringify({ action: "pending" }),
      });
      const data = (await res.json()) as { items?: PendingQ[] };
      setPending(data.items ?? []);
    } catch {
      setPending([]);
    }
  }, [pw]);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(PW_KEY);
      if (saved) setPw(saved);
    } catch {
      /* ignore */
    }
  }, []);

  async function login() {
    const ok = await call("ping");
    if (ok) {
      setAuthed(true);
      try {
        sessionStorage.setItem(PW_KEY, pw);
      } catch {
        /* ignore */
      }
      void load();
    }
  }

  async function run(action: string, extra: Record<string, unknown> = {}) {
    await call(action, extra);
    void load();
  }

  const titleOf = (id: string) => docs.find((d) => d.id === id)?.title ?? id.slice(0, 8);

  if (!authed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-200 p-4 dark:bg-slate-950">
        <div className={`${box} w-full max-w-sm space-y-3`}>
          <h1 className="text-xl font-bold">Quản trị US BOT</h1>
          <input
            type="password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void login()}
            placeholder="Mật khẩu (ADMIN_PASSWORD)"
            className={`${field} w-full`}
          />
          <button className={`${btn} w-full`} onClick={() => void login()} disabled={!pw || busy !== null}>
            Đăng nhập
          </button>
          {log && <pre className="whitespace-pre-wrap text-xs text-red-600">{log}</pre>}
          <Link to="/" className="block text-sm text-slate-500 hover:underline">
            ← Về trang chat
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-200 p-4 text-slate-950 dark:bg-slate-950 dark:text-slate-50">
      <div className="mx-auto max-w-7xl space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold">Quản trị US BOT</h1>
          <div className="flex flex-wrap gap-2">
            <button className={btn} disabled={busy !== null} onClick={() => void run("crawl")}>
              {busy === "crawl" ? "Đang quét…" : "Quét tất cả nguồn"}
            </button>
            <button className={btn} disabled={busy !== null} onClick={() => void run("radar")}>
              Chạy Radar
            </button>
            <button
              className={btn}
              disabled={busy !== null}
              title="Gửi bản tin các hạn chót quan trọng trong 3 ngày tới qua Telegram"
              onClick={() => void run("digest", { force: true })}
            >
              Gửi bản tin hạn chót
            </button>
            <button className={btn} disabled={busy !== null} onClick={() => void run("telegram_setup")}>
              Đăng ký webhook Telegram
            </button>
            <Link to="/" className="self-center text-sm text-slate-500 hover:underline">
              Trang chat
            </Link>
          </div>
        </header>

        <section className={box}>
          <h2 className="mb-2 text-lg font-semibold">Nguồn chính thống</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-slate-500">
                <tr>
                  <th className="py-1 pr-3">Tên</th>
                  <th className="py-1 pr-3">URL danh sách</th>
                  <th className="py-1 pr-3">Mẫu link</th>
                  <th className="py-1 pr-3">Quét lần cuối</th>
                  <th className="py-1 pr-3">Bật</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sources.map((s) => (
                  <tr key={s.id} className="border-t border-slate-200 dark:border-slate-800">
                    <td className="py-1.5 pr-3 font-medium">{s.name}</td>
                    <td className="max-w-xs truncate py-1.5 pr-3">
                      <a href={s.list_url} target="_blank" rel="noreferrer" className="hover:underline">
                        {s.list_url}
                      </a>
                    </td>
                    <td className="py-1.5 pr-3 font-mono text-xs">{s.link_pattern ?? "—"}</td>
                    <td className="py-1.5 pr-3">
                      {s.last_crawled_at ? new Date(s.last_crawled_at).toLocaleString("vi-VN") : "chưa"}
                    </td>
                    <td className="py-1.5 pr-3">
                      <input
                        type="checkbox"
                        checked={s.enabled}
                        onChange={() => void run("save_source", { source: { ...s, enabled: !s.enabled } })}
                      />
                    </td>
                    <td className="space-x-1.5 whitespace-nowrap py-1.5 text-right">
                      <button
                        className={btn}
                        disabled={busy !== null}
                        onClick={() => void run("crawl", { sourceId: s.id })}
                      >
                        Quét ngay
                      </button>
                      <button
                        className={btn}
                        disabled={busy !== null}
                        title="Đọc cả trang 2–4 của danh sách, tối đa 12 tài liệu mới. Dùng khi khởi tạo dữ liệu."
                        onClick={() => void run("deep_crawl", { sourceId: s.id })}
                      >
                        {busy === "deep_crawl" ? "Đang quét sâu…" : "Quét sâu"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <input className={field} placeholder="Tên nguồn" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            <input className={`${field} min-w-64 flex-1`} placeholder="URL trang danh sách thông báo" value={draft.list_url} onChange={(e) => setDraft({ ...draft, list_url: e.target.value })} />
            <input className={field} placeholder="Mẫu link (regex, tùy chọn)" value={draft.link_pattern} onChange={(e) => setDraft({ ...draft, link_pattern: e.target.value })} />
            <button
              className={btn}
              disabled={busy !== null || !draft.name || !draft.list_url}
              onClick={() => {
                void run("save_source", { source: draft });
                setDraft({ name: "", list_url: "", link_pattern: "" });
              }}
            >
              Thêm nguồn
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <input className={`${field} min-w-64 flex-1`} placeholder="Nạp 1 URL thông báo hoặc file PDF (quy chế, sổ tay…)" value={url} onChange={(e) => setUrl(e.target.value)} />
            <button className={btn} disabled={busy !== null || !url} onClick={() => void run("ingest", { url })}>
              {busy === "ingest" ? "Đang nạp…" : "Nạp 1 URL"}
            </button>
          </div>
        </section>

        <section className={box}>
          <h2 className="mb-1 text-lg font-semibold">Câu hỏi chờ xử lý ({pending.length})</h2>
          <p className="mb-3 text-xs text-slate-500">
            Câu bot chưa trả lời được trong 30 ngày qua. Cách xử lý: nạp thêm nguồn có câu trả lời (ô “Nạp 1 URL”), rồi
            trả lời trực tiếp. Câu hỏi từ Telegram sẽ nhận tin nhắn; sinh viên đã đăng nhập thấy câu trả lời trên web.
          </p>
          {pending.length === 0 && <p className="text-sm text-slate-500">Không có câu hỏi nào đang chờ.</p>}
          <ul className="space-y-2">
            {pending.map((q) => (
              <li key={q.id} className="rounded-lg border border-slate-200 p-2.5 text-sm dark:border-slate-800">
                <p className="font-medium">{q.question}</p>
                <p className="text-xs text-slate-500">
                  {new Date(q.created_at).toLocaleString("vi-VN")} · {STATUS_LABEL[q.status] ?? q.status} · khóa{" "}
                  {q.profile?.khoa ?? "?"} · {q.profile?.channel === "telegram" ? "Telegram" : q.profile?.email ? "web (đã đăng nhập)" : "web (ẩn danh)"}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <textarea
                    className={`${field} min-h-16 flex-1 py-1.5`}
                    placeholder="Câu trả lời (ghi kèm link nguồn chính thống)"
                    value={replies[q.id] ?? ""}
                    onChange={(e) => setReplies((r) => ({ ...r, [q.id]: e.target.value }))}
                  />
                  <div className="flex flex-col gap-1.5">
                    <button
                      className={btn}
                      disabled={busy !== null || (replies[q.id] ?? "").trim().length < 2}
                      onClick={() => void run("reply", { logId: q.id, reply: replies[q.id] })}
                    >
                      Gửi trả lời
                    </button>
                    <button className={btn} disabled={busy !== null} onClick={() => void run("dismiss", { logId: q.id })}>
                      Bỏ qua
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className={box}>
          <h2 className="mb-2 text-lg font-semibold">Quan hệ “B thay thế A” ({rels.length})</h2>
          {rels.length === 0 && <p className="text-sm text-slate-500">Chưa phát hiện quan hệ nào.</p>}
          <ul className="space-y-2">
            {rels.map((r) => (
              <li key={r.id} className="rounded-lg border border-slate-200 p-2.5 text-sm dark:border-slate-800">
                <p>
                  <b>{titleOf(r.new_doc_id)}</b> thay thế <span className="line-through">{titleOf(r.old_doc_id)}</span>
                  <span className="ml-2 text-xs text-slate-500">độ tin cậy {r.confidence}</span>
                </p>
                <p className="text-xs text-slate-500">{r.reason}</p>
                <button className={`${btn} mt-1.5`} disabled={busy !== null} onClick={() => void run("replay", { relationId: r.id })}>
                  Phát lại Radar
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className={box}>
          <h2 className="mb-2 text-lg font-semibold">Tài liệu ({docCount}, hiện 60 mới nhất)</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-slate-500">
                <tr>
                  <th className="py-1 pr-3">Tiêu đề</th>
                  <th className="py-1 pr-3">Ngày đăng</th>
                  <th className="py-1 pr-3">Loại</th>
                  <th className="py-1 pr-3">Sự kiện</th>
                  <th className="py-1 pr-3">Học kỳ</th>
                  <th className="py-1 pr-3">Khóa</th>
                  <th className="py-1 pr-3">Hạn</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id} className="border-t border-slate-200 dark:border-slate-800">
                    <td className="max-w-md py-1.5 pr-3">
                      <a href={d.url} target="_blank" rel="noreferrer" className="hover:underline">
                        {d.is_amendment ? "✎ " : ""}
                        {d.title}
                      </a>
                    </td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{formatVnDate(d.posted_at)}</td>
                    <td className="py-1.5 pr-3">{d.doc_type}</td>
                    <td className="py-1.5 pr-3">{d.event_type}</td>
                    <td className="py-1.5 pr-3">{d.term ?? "—"}</td>
                    <td className="py-1.5 pr-3">{d.applies_khoa.length ? d.applies_khoa.join(", ") : "tất cả"}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{d.deadline ? formatVnDate(d.deadline) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {log && (
          <section className={box}>
            <h2 className="mb-2 text-lg font-semibold">Kết quả thao tác gần nhất</h2>
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap text-xs">{log}</pre>
          </section>
        )}
      </div>
    </div>
  );
}
