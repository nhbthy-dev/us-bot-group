/** Telegram bot: profile onboarding (/start, /hoso) and question answering. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { formatAnswerForTelegram } from "@/lib/core/format";
import { COHORTS, PROGRAMS } from "@/lib/core/profile";
import { askQuestion } from "./ask.server";
import { sendMessage, tg } from "./telegram.server";

interface TgUpdate {
  message?: { chat: { id: number }; text?: string };
  callback_query?: { id: string; data?: string; message?: { chat: { id: number }; message_id: number } };
}

const WELCOME =
  "Chào bạn! Mình là <b>US BOT</b>, trợ lý tra cứu học vụ cho sinh viên Khoa CNTT – HCMUS. " +
  "Mình chỉ trả lời từ trang web chính thống của trường, luôn kèm nguồn và ngày đăng.\n\n" +
  "Chọn <b>khóa</b> của bạn để nhận đúng thông báo (Radar):";

function cohortKeyboard() {
  return {
    inline_keyboard: [COHORTS.map((k) => ({ text: `Khóa ${k}`, callback_data: `k:${k}` }))],
  };
}

function programKeyboard(khoa: number) {
  return {
    inline_keyboard: [PROGRAMS.map((p) => ({ text: p.label, callback_data: `c:${khoa}:${p.value}` }))],
  };
}

async function handleCallback(cb: NonNullable<TgUpdate["callback_query"]>) {
  const chatId = cb.message?.chat.id;
  const data = cb.data ?? "";
  await tg("answerCallbackQuery", { callback_query_id: cb.id }).catch(() => undefined);
  if (!chatId) return;
  const k = /^k:(\d{4})$/.exec(data);
  if (k) {
    await sendMessage(chatId, `Khóa ${k[1]}. Bạn học chương trình nào?`, {
      reply_markup: programKeyboard(Number(k[1])),
    });
    return;
  }
  const c = /^c:(\d{4}):(dai_tra|clc|tien_tien)$/.exec(data);
  if (c) {
    const khoa = Number(c[1]);
    const ct = c[2] as string;
    await supabaseAdmin
      .from("subscribers")
      .upsert({ telegram_chat_id: chatId, khoa, ct }, { onConflict: "telegram_chat_id" });
    const label = PROGRAMS.find((p) => p.value === ct)?.label ?? ct;
    await sendMessage(
      chatId,
      `Đã lưu hồ sơ: <b>Khóa ${khoa} · ${label}</b>.\n\nRadar sẽ tự báo khi trường có thông báo mới liên quan đến bạn. ` +
        "Bạn cũng có thể hỏi bất cứ lúc nào, ví dụ: <i>Khi nào đăng ký học phần?</i>\nGõ /hoso để đổi hồ sơ.",
    );
  }
}

async function handleText(chatId: number, text: string) {
  const cmd = text.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  if (cmd === "/start" || cmd === "/hoso") {
    await sendMessage(chatId, WELCOME, { reply_markup: cohortKeyboard() });
    return;
  }
  if (cmd === "/huy" || cmd === "/tat") {
    await supabaseAdmin.from("subscribers").delete().eq("telegram_chat_id", chatId);
    await sendMessage(
      chatId,
      "Đã tắt nhận thông báo Radar tự động. Bạn vẫn có thể hỏi mình bất cứ lúc nào, hoặc gõ /hoso để bật lại Radar.",
    );
    return;
  }
  if (cmd === "/help") {
    await sendMessage(
      chatId,
      "Gõ câu hỏi về học vụ, thủ tục, dịch vụ của trường.\n/hoso: chọn hoặc đổi khóa và chương trình để nhận Radar.\n/huy: ngừng nhận thông báo Radar tự động.",
    );
    return;
  }
  const { data: sub } = await supabaseAdmin
    .from("subscribers")
    .select("khoa, ct")
    .eq("telegram_chat_id", chatId)
    .maybeSingle();
  await tg("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => undefined);
  const r = await askQuestion(
    text.slice(0, 500),
    { khoa: sub?.khoa ?? null, ct: sub?.ct ?? null },
    { channel: "telegram", chat_id: chatId },
  );
  await sendMessage(
    chatId,
    formatAnswerForTelegram(r.answer, r.citations, r.checklist, r.superseded_notes, new Date()),
  );
  if (!sub) {
    await sendMessage(chatId, "Mẹo: gõ /hoso để chọn khóa, mình sẽ lọc thông báo đúng cho bạn.");
  }
}

export async function handleTelegramUpdate(update: TgUpdate): Promise<void> {
  if (update.callback_query) return handleCallback(update.callback_query);
  const msg = update.message;
  if (msg?.text) {
    try {
      await handleText(msg.chat.id, msg.text);
    } catch (e) {
      console.error("bot error", e);
      await sendMessage(msg.chat.id, "Xin lỗi, mình đang gặp lỗi. Bạn thử lại sau ít phút nhé.").catch(
        () => undefined,
      );
    }
  }
}

/** Register the webhook and command menu. */
export async function setupTelegram(origin: string, secret: string) {
  const url = `${origin.replace(/\/$/, "")}/api/telegram`;
  await tg("setWebhook", {
    url,
    secret_token: secret,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: true,
  });
  await tg("setMyCommands", {
    commands: [
      { command: "start", description: "Bắt đầu và chọn khóa" },
      { command: "hoso", description: "Đổi khóa / chương trình" },
      { command: "huy", description: "Tắt nhận thông báo Radar" },
      { command: "help", description: "Hướng dẫn" },
    ],
  });
  return url;
}
