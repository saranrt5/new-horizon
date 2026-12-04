import { getSupabase } from "@/lib/supabase";
import { findChat, sendTelegram } from "@/lib/telegram";

export const dynamic = "force-dynamic";

/**
 * Behind the app password. Open it once after messaging the bot: it saves your chat
 * (the private chat that last messaged the bot) and sends a test. ?relink=1 picks the chat again.
 */
export async function GET(req: Request) {
  const db = getSupabase();
  if (!db) return Response.json({ error: "Database is not configured" }, { status: 503 });
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return Response.json({ error: "Add TELEGRAM_BOT_TOKEN in Vercel, then redeploy" }, { status: 503 });

  const { data: s, error } = await db.from("app_settings").select("telegram_chat_id").single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  let chatId: number | null = s.telegram_chat_id;
  let linked: string | null = null;
  if (!chatId || new URL(req.url).searchParams.get("relink") === "1") {
    const chat = await findChat(token);
    if (!chat) return Response.json({ error: "Send the bot any message in Telegram first, then open this again" }, { status: 409 });
    const up = await db.from("app_settings").update({ telegram_chat_id: chat.id }).eq("id", true);
    if (up.error) return Response.json({ error: up.error.message }, { status: 500 });
    chatId = chat.id;
    linked = chat.name;
  }
  await sendTelegram(token, chatId, "New Horizon alerts are on. You'll get queue, resume, code, submission, failure and spend alerts here.", "/");
  return Response.json({ ok: true, linked: linked ?? "already linked", sent: true });
}
