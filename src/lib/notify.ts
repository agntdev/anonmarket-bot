/**
 * Admin notifications. Every DM is wrapped to tolerate 403 (blocked /
 * never started) without aborting the rest of the loop.
 */

import type { Api } from "grammy";
import { getSettings, getUser } from "./store.js";

async function safeSend(
  api: Api,
  chatId: number,
  text: string,
): Promise<boolean> {
  try {
    await api.sendMessage(chatId, text);
    return true;
  } catch {
    // 403 / blocked / never started — skip, keep going
    return false;
  }
}

/** Notify every known admin (env + stored). */
export async function notifyAdmins(api: Api, text: string): Promise<void> {
  const settings = await getSettings();
  const seen = new Set<number>();
  for (const tgId of settings.adminTelegramIds) {
    if (seen.has(tgId)) continue;
    seen.add(tgId);
    const u = await getUser(tgId);
    const chatId = u?.dmChatId ?? tgId;
    await safeSend(api, chatId, text);
  }
}

/** Notify a single user by their captured dmChatId. */
export async function notifyUser(
  api: Api,
  telegramId: number,
  text: string,
): Promise<boolean> {
  const u = await getUser(telegramId);
  const chatId = u?.dmChatId ?? telegramId;
  return safeSend(api, chatId, text);
}
