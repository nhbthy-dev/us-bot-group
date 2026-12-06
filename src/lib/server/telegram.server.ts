/** Telegram Bot API through the Lovable connector gateway. */
import { escapeHtml, truncateTelegramHtml } from "@/lib/core/format";

const GATEWAY_URL = "https://connector-gateway.lovable.dev/telegram";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class TelegramError extends Error {
  constructor(
    public readonly method: string,
    public readonly status: number,
    message: string,
    public readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "TelegramError";
  }
}

export function telegramConfigured(): boolean {
  return Boolean(process.env["LOVABLE_API_KEY"] && process.env["TELEGRAM_API_KEY"]);
}

async function callGateway<T>(
  method: string,
  body: Record<string, unknown>,
  lovableKey: string,
  tgKey: string,
): Promise<T> {
  const res = await fetch(`${GATEWAY_URL}/${method}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${lovableKey}`,
      "X-Connection-Api-Key": tgKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: { ok?: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } } | null = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* non-JSON response */
  }
  if (!res.ok) {
    const code = parsed?.error_code ?? res.status;
    const desc = parsed?.description ?? text;
    throw new TelegramError(method, code, `Telegram ${method} [${code}]: ${desc}`, parsed?.parameters?.retry_after);
  }
  if (!parsed?.ok) {
    const code = parsed?.error_code ?? 400;
    throw new TelegramError(method, code, `Telegram ${method}: ${parsed?.description ?? "lỗi"}`, parsed?.parameters?.retry_after);
  }
  return parsed.result as T;
}

export async function tg<T = unknown>(method: string, body: Record<string, unknown>): Promise<T> {
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const tgKey = process.env["TELEGRAM_API_KEY"];
  if (!lovableKey || !tgKey) throw new Error("Telegram chưa được kết nối");
  try {
    return await callGateway<T>(method, body, lovableKey, tgKey);
  } catch (e) {
    if (e instanceof TelegramError && e.status === 429) {
      await sleep(Math.min((e.retryAfter ?? 2) * 1000, 5000));
      return callGateway<T>(method, body, lovableKey, tgKey);
    }
    throw e;
  }
}

export function sendMessage(chatId: number, text: string, extra: Record<string, unknown> = {}) {
  return tg("sendMessage", {
    chat_id: chatId,
    text: truncateTelegramHtml(text, 4000),
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...extra,
  });
}

export { escapeHtml };

/** Webhook secret derived from the connection key so setup and handler agree. */
export async function webhookSecret(): Promise<string> {
  const key = process.env["TELEGRAM_API_KEY"] ?? "";
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`telegram-webhook:${key}`));
  return btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
