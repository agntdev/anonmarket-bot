import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import { mainMenuKeyboard } from "../toolkit/index.js";
import { WELCOME } from "../lib/copy.js";
import { ensureUser, addAdminTelegramId, isAdmin } from "../lib/store.js";

const composer = new Composer<Ctx>();

async function openMainMenu(ctx: Ctx, edit: boolean): Promise<void> {
  const from = ctx.from;
  if (from && ctx.chat) {
    const admin = await isAdmin(from.id);
    await ensureUser(from.id, ctx.chat.id, { isAdmin: admin });
  }
  // Clear any in-progress flow.
  ctx.session.step = undefined;
  if (edit && ctx.callbackQuery) {
    await ctx.editMessageText(WELCOME, { reply_markup: mainMenuKeyboard() });
  } else {
    await ctx.reply(WELCOME, { reply_markup: mainMenuKeyboard() });
  }
}

composer.command("start", async (ctx) => {
  const payload = typeof ctx.match === "string" ? ctx.match.trim() : "";
  const from = ctx.from;
  const chat = ctx.chat;

  // Deep-link: t.me/bot?start=admin_<code> — claim admin via invite code.
  if (payload.startsWith("admin_") && from && chat) {
    const code = payload.slice("admin_".length);
    const expected =
      typeof process !== "undefined" ? process.env.ADMIN_INVITE_CODE : undefined;
    if (expected && code === expected) {
      await ensureUser(from.id, chat.id, { isAdmin: true });
      await addAdminTelegramId(from.id);
      ctx.session.step = undefined;
      await ctx.reply(
        "You're registered as an admin. Tap below for the menu — Admin tools are under Admin.",
        { reply_markup: mainMenuKeyboard() },
      );
      return;
    }
  }

  // Capture chat id on /start so we can DM this user later (opt-in).
  if (from && chat) {
    await ensureUser(from.id, chat.id);
  }
  await openMainMenu(ctx, false);
});

composer.callbackQuery("menu:main", async (ctx) => {
  await ctx.answerCallbackQuery();
  await openMainMenu(ctx, true);
});

/** Global cancel for multi-step flows. */
composer.callbackQuery("flow:cancel", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.step = undefined;
  ctx.session.draftCategory = undefined;
  ctx.session.draftTitle = undefined;
  ctx.session.draftDescription = undefined;
  ctx.session.draftPrice = undefined;
  ctx.session.draftQty = undefined;
  ctx.session.draftMedia = undefined;
  ctx.session.draftPayKind = undefined;
  ctx.session.draftPayValue = undefined;
  ctx.session.draftPayLabel = undefined;
  ctx.session.purchaseListingId = undefined;
  ctx.session.purchaseEmail = undefined;
  ctx.session.purchasePayKind = undefined;
  ctx.session.contactOrderId = undefined;
  ctx.session.adminTargetId = undefined;
  await ctx.editMessageText("Cancelled. Tap below for the menu.", {
    reply_markup: mainMenuKeyboard(),
  });
});

composer.command("cancel", async (ctx) => {
  ctx.session.step = undefined;
  await ctx.reply("Cancelled. Tap /start for the menu.", {
    reply_markup: mainMenuKeyboard(),
  });
});

export default composer;
