import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  inlineButton,
  inlineKeyboard,
  registerMainMenuItem,
} from "../toolkit/index.js";
import { ensureUser, saveMessage } from "../lib/store.js";
import { notifyAdmins } from "../lib/notify.js";
import { newId } from "../lib/ids.js";
import { nowIso } from "../lib/clock.js";
import type { AdminMessage } from "../lib/types.js";

registerMainMenuItem({ label: "Contact admin", data: "admin:contact", order: 40 });

const composer = new Composer<Ctx>();

const CONTACT_INTRO =
  "Contact admin for support or disputes.\n\n" +
  "Send your message in one reply. Include order details if you have them. Admin will review and may forward to the seller.";

composer.callbackQuery("admin:contact", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.contactListingId = undefined;
  ctx.session.contactOrderId = undefined;
  ctx.session.step = "admin:awaiting_message";
  await ctx.editMessageText(CONTACT_INTRO, {
    reply_markup: inlineKeyboard([[inlineButton("Cancel", "flow:cancel")]]),
  });
});

composer.callbackQuery(/^admin:contact:listing:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.contactListingId = ctx.match[1];
  ctx.session.step = "admin:awaiting_message";
  await ctx.editMessageText(
    "Contact admin about this listing.\n\nSend your message in one reply.",
    {
      reply_markup: inlineKeyboard([[inlineButton("Cancel", "flow:cancel")]]),
    },
  );
});

composer.on("message:text", async (ctx, next) => {
  if (ctx.session.step !== "admin:awaiting_message") return next();
  const text = ctx.message.text.trim();
  if (text.startsWith("/")) return next();
  if (text.length < 3) {
    await ctx.reply("Message is too short — add a bit more detail.");
    return;
  }
  if (text.length > 2000) {
    await ctx.reply("Keep it under 2000 characters.");
    return;
  }

  const from = ctx.from;
  const chat = ctx.chat;
  if (!from || !chat) return;

  await ensureUser(from.id, chat.id);
  const ts = nowIso();
  const msg: AdminMessage = {
    id: newId("msg"),
    fromTelegramId: from.id,
    fromRole: "user",
    body: text,
    listingId: ctx.session.contactListingId,
    orderId: ctx.session.contactOrderId,
    status: "open",
    createdAt: ts,
    updatedAt: ts,
  };
  await saveMessage(msg);

  ctx.session.step = undefined;
  ctx.session.contactListingId = undefined;
  ctx.session.contactOrderId = undefined;

  await notifyAdmins(
    ctx.api,
    `Support message ${msg.id}\nFrom user ${from.id}\n\n${text.slice(0, 500)}`,
  );

  await ctx.reply(
    "Message sent to admin. You'll hear back here when they respond.",
    {
      reply_markup: inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]),
    },
  );
});

export default composer;
