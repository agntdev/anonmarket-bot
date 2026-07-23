import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  inlineButton,
  inlineKeyboard,
  registerMainMenuItem,
} from "../toolkit/index.js";
import {
  isAdmin,
  pendingListings,
  getListing,
  saveListing,
  openOrders,
  getOrder,
  saveOrder,
  openMessages,
  getMessage,
  saveMessage,
  getSettings,
  setCommissionRate,
  allOrders,
  ensureUser,
  restoreOneUnit,
} from "../lib/store.js";
import { notifyUser } from "../lib/notify.js";
import { sendEmail, receiptEmailBody } from "../lib/email.js";
import { nowIso } from "../lib/clock.js";
import { formatPrice, type OrderStatus } from "../lib/types.js";

registerMainMenuItem({ label: "Admin", data: "admin:panel", order: 90 });

const composer = new Composer<Ctx>();

async function requireAdmin(ctx: Ctx): Promise<boolean> {
  const id = ctx.from?.id;
  if (!id) return false;
  return isAdmin(id);
}

function panelKeyboard() {
  return inlineKeyboard([
    [inlineButton("Pending listings", "admin:listings")],
    [inlineButton("Open orders", "admin:orders")],
    [inlineButton("Messages", "admin:messages")],
    [inlineButton("Commissions", "admin:commissions")],
    [inlineButton("Settings", "admin:settings")],
    [inlineButton("Back to menu", "menu:main")],
  ]);
}

composer.callbackQuery("admin:panel", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) {
    await ctx.editMessageText(
      "Admin tools are limited to authorized accounts. If you're the owner, open your admin invite link or set ADMIN_TELEGRAM_IDS.",
      {
        reply_markup: inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]),
      },
    );
    return;
  }
  if (ctx.from && ctx.chat) {
    await ensureUser(ctx.from.id, ctx.chat.id, { isAdmin: true });
  }
  const settings = await getSettings();
  await ctx.editMessageText(
    `Admin panel\n\nCommission rate: ${Math.round(settings.commissionRate * 100)}%\nModerate listings, orders, and messages below.`,
    { reply_markup: panelKeyboard() },
  );
});

// ── Listings moderation ────────────────────────────────────────────

composer.callbackQuery("admin:listings", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) {
    await ctx.editMessageText("Not authorized.", {
      reply_markup: inlineKeyboard([[inlineButton("Back to menu", "menu:main")]]),
    });
    return;
  }
  const pending = await pendingListings();
  if (pending.length === 0) {
    await ctx.editMessageText("No listings waiting for approval.", {
      reply_markup: panelKeyboard(),
    });
    return;
  }
  const rows = pending.slice(0, 10).map((l) => [
    inlineButton(l.title.slice(0, 28), `admin:listing:${l.id}`),
  ]);
  rows.push([inlineButton("Approve all pending", "admin:approve_all")]);
  rows.push([inlineButton("Admin home", "admin:panel")]);
  await ctx.editMessageText(
    `${pending.length} listing(s) pending. Tap one to approve or reject.`,
    { reply_markup: inlineKeyboard(rows) },
  );
});

composer.callbackQuery("admin:approve_all", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) return;
  const pending = await pendingListings();
  if (pending.length === 0) {
    await ctx.editMessageText("No listings waiting for approval.", {
      reply_markup: panelKeyboard(),
    });
    return;
  }
  for (const l of pending) {
    l.stockStatus = "available";
    l.updatedAt = nowIso();
    await saveListing(l);
    await notifyUser(
      ctx.api,
      l.sellerTelegramId,
      `Your listing “${l.title}” was approved and is now live.`,
    );
  }
  await ctx.editMessageText(
    `Approved ${pending.length} listing(s). They are now available to buyers.`,
    {
      reply_markup: inlineKeyboard([
        [inlineButton("Open orders", "admin:orders")],
        [inlineButton("Admin home", "admin:panel")],
      ]),
    },
  );
});

composer.callbackQuery(/^admin:listing:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) return;
  const l = await getListing(ctx.match[1]!);
  if (!l) {
    await ctx.editMessageText("Listing not found.", {
      reply_markup: inlineKeyboard([[inlineButton("Pending listings", "admin:listings")]]),
    });
    return;
  }
  const body = [
    l.title,
    l.description.slice(0, 300),
    "",
    `Price: ${formatPrice(l.price, l.currency)} · Qty: ${l.quantity}`,
    `Pay: ${l.paymentInstructions.kind} — ${l.paymentInstructions.value.slice(0, 40)}`,
    `Status: ${l.stockStatus}`,
  ].join("\n");
  await ctx.editMessageText(body, {
    reply_markup: inlineKeyboard([
      [inlineButton("Approve", `admin:approve:${l.id}`)],
      [inlineButton("Reject", `admin:reject:${l.id}`)],
      [inlineButton("Pending listings", "admin:listings")],
    ]),
  });
});

composer.callbackQuery(/^admin:approve:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) return;
  const l = await getListing(ctx.match[1]!);
  if (!l) {
    await ctx.editMessageText("Listing not found.", {
      reply_markup: inlineKeyboard([[inlineButton("Pending listings", "admin:listings")]]),
    });
    return;
  }
  l.stockStatus = "available";
  l.updatedAt = nowIso();
  await saveListing(l);
  await notifyUser(
    ctx.api,
    l.sellerTelegramId,
    `Your listing “${l.title}” was approved and is now live.`,
  );
  await ctx.editMessageText(`Approved: ${l.title}`, {
    reply_markup: inlineKeyboard([
      [inlineButton("Pending listings", "admin:listings")],
      [inlineButton("Admin home", "admin:panel")],
    ]),
  });
});

composer.callbackQuery(/^admin:reject:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) return;
  const l = await getListing(ctx.match[1]!);
  if (!l) {
    await ctx.editMessageText("Listing not found.", {
      reply_markup: inlineKeyboard([[inlineButton("Pending listings", "admin:listings")]]),
    });
    return;
  }
  l.stockStatus = "rejected";
  l.rejectReason = "Does not meet marketplace guidelines";
  l.updatedAt = nowIso();
  await saveListing(l);
  await notifyUser(
    ctx.api,
    l.sellerTelegramId,
    `Your listing “${l.title}” was not approved. You can create a new one from the menu.`,
  );
  await ctx.editMessageText(`Rejected: ${l.title}`, {
    reply_markup: inlineKeyboard([
      [inlineButton("Pending listings", "admin:listings")],
      [inlineButton("Admin home", "admin:panel")],
    ]),
  });
});

// ── Orders ─────────────────────────────────────────────────────────

composer.callbackQuery("admin:orders", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) return;
  const open = await openOrders();
  if (open.length === 0) {
    await ctx.editMessageText("No open orders right now.", {
      reply_markup: panelKeyboard(),
    });
    return;
  }
  const rows = open.slice(0, 10).map((o) => [
    inlineButton(
      `${o.status.slice(0, 8)} · ${o.listingSnapshot.title.slice(0, 16)}`,
      `admin:order:${o.id}`,
    ),
  ]);
  rows.push([inlineButton("Complete latest", "admin:complete_latest")]);
  rows.push([inlineButton("Admin home", "admin:panel")]);
  await ctx.editMessageText(
    `${open.length} open order(s). Tap one to update status.`,
    { reply_markup: inlineKeyboard(rows) },
  );
});

composer.callbackQuery("admin:complete_latest", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) return;
  const open = await openOrders();
  const o = open[0];
  if (!o) {
    await ctx.editMessageText("No open orders right now.", {
      reply_markup: panelKeyboard(),
    });
    return;
  }
  o.status = "completed";
  o.updatedAt = nowIso();
  const mail = await sendEmail({
    to: o.buyerEmail,
    subject: `Receipt — ${o.listingSnapshot.title}`,
    text: receiptEmailBody({
      orderId: o.id,
      title: o.listingSnapshot.title,
      price: o.listingSnapshot.price,
      currency: o.listingSnapshot.currency,
      status: "completed",
    }),
  });
  o.receiptSent = mail.ok;
  await saveOrder(o);
  await notifyUser(
    ctx.api,
    o.buyerTelegramId,
    `Order update: “${o.listingSnapshot.title}” is now completed.`,
  );
  await ctx.editMessageText(
    `Order completed. Commission recorded: ${o.commissionApplied} ${o.listingSnapshot.currency} (${Math.round(o.commissionRate * 100)}%). Seller net: ${o.sellerNet}. Payouts are manual.`,
    {
      reply_markup: inlineKeyboard([
        [inlineButton("Commissions", "admin:commissions")],
        [inlineButton("Admin home", "admin:panel")],
      ]),
    },
  );
});

composer.callbackQuery(/^admin:order:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) return;
  const o = await getOrder(ctx.match[1]!);
  if (!o) {
    await ctx.editMessageText("Order not found.", {
      reply_markup: inlineKeyboard([[inlineButton("Open orders", "admin:orders")]]),
    });
    return;
  }
  const body = [
    `Order ${o.id}`,
    o.listingSnapshot.title,
    `Buyer: ${o.buyerEmail}`,
    `Pay: ${o.paymentMethod} — ${o.listingSnapshot.paymentInstructions.value.slice(0, 48)}`,
    `Status: ${o.status}`,
    `Price: ${formatPrice(o.listingSnapshot.price, o.listingSnapshot.currency)}`,
    `Commission (${Math.round(o.commissionRate * 100)}%): ${o.commissionApplied}`,
    `Seller net: ${o.sellerNet}`,
  ].join("\n");
  await ctx.editMessageText(body, {
    reply_markup: inlineKeyboard([
      [inlineButton("Mark verified", `admin:ostatus:${o.id}:verified`)],
      [inlineButton("Complete + receipt", `admin:ostatus:${o.id}:completed`)],
      [inlineButton("Cancel order", `admin:ostatus:${o.id}:cancelled`)],
      [inlineButton("Mark disputed", `admin:ostatus:${o.id}:disputed`)],
      [inlineButton("Open orders", "admin:orders")],
    ]),
  });
});

composer.callbackQuery(
  /^admin:ostatus:(.+):(verified|completed|cancelled|disputed)$/,
  async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!(await requireAdmin(ctx))) return;
    const orderId = ctx.match[1]!;
    const status = ctx.match[2] as OrderStatus;
    const o = await getOrder(orderId);
    if (!o) {
      await ctx.editMessageText("Order not found.", {
        reply_markup: inlineKeyboard([[inlineButton("Open orders", "admin:orders")]]),
      });
      return;
    }

    // Edge: admin fails to verify external payment — use cancelled or leave payment_sent.
    if (status === "cancelled" && o.status !== "cancelled") {
      await restoreOneUnit(o.listingId);
    }

    o.status = status;
    o.updatedAt = nowIso();

    if (status === "completed") {
      const mail = await sendEmail({
        to: o.buyerEmail,
        subject: `Receipt — ${o.listingSnapshot.title}`,
        text: receiptEmailBody({
          orderId: o.id,
          title: o.listingSnapshot.title,
          price: o.listingSnapshot.price,
          currency: o.listingSnapshot.currency,
          status: "completed",
        }),
      });
      o.receiptSent = mail.ok;
    }

    await saveOrder(o);

    await notifyUser(
      ctx.api,
      o.buyerTelegramId,
      `Order update: “${o.listingSnapshot.title}” is now ${status}.`,
    );

    const extra =
      status === "completed"
        ? o.receiptSent
          ? " Receipt emailed."
          : " Receipt email pending (configure RESEND_API_KEY) — deliver manually if needed."
        : "";

    await ctx.editMessageText(`Order ${o.id} → ${status}.${extra}`, {
      reply_markup: inlineKeyboard([
        [inlineButton("Open orders", "admin:orders")],
        [inlineButton("Admin home", "admin:panel")],
      ]),
    });
  },
);

// ── Messages ───────────────────────────────────────────────────────

composer.callbackQuery("admin:messages", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) return;
  const open = await openMessages();
  if (open.length === 0) {
    await ctx.editMessageText("No open support messages.", {
      reply_markup: panelKeyboard(),
    });
    return;
  }
  const rows = open.slice(0, 10).map((m) => [
    inlineButton(m.body.slice(0, 28), `admin:msg:${m.id}`),
  ]);
  rows.push([inlineButton("Admin home", "admin:panel")]);
  await ctx.editMessageText(`${open.length} open message(s).`, {
    reply_markup: inlineKeyboard(rows),
  });
});

composer.callbackQuery(/^admin:msg:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) return;
  const m = await getMessage(ctx.match[1]!);
  if (!m) {
    await ctx.editMessageText("Message not found.", {
      reply_markup: inlineKeyboard([[inlineButton("Messages", "admin:messages")]]),
    });
    return;
  }
  const body = [
    `From user ${m.fromTelegramId}`,
    m.listingId ? `Listing: ${m.listingId}` : "",
    m.orderId ? `Order: ${m.orderId}` : "",
    "",
    m.body,
  ]
    .filter(Boolean)
    .join("\n");
  await ctx.editMessageText(body, {
    reply_markup: inlineKeyboard([
      [inlineButton("Close", `admin:msgclose:${m.id}`)],
      [inlineButton("Reply to user", `admin:msgreply:${m.id}`)],
      [inlineButton("Messages", "admin:messages")],
    ]),
  });
});

composer.callbackQuery(/^admin:msgclose:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) return;
  const m = await getMessage(ctx.match[1]!);
  if (!m) return;
  m.status = "closed";
  m.updatedAt = nowIso();
  await saveMessage(m);
  await ctx.editMessageText("Message closed.", {
    reply_markup: inlineKeyboard([
      [inlineButton("Messages", "admin:messages")],
      [inlineButton("Admin home", "admin:panel")],
    ]),
  });
});

composer.callbackQuery(/^admin:msgreply:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) return;
  ctx.session.adminTargetId = ctx.match[1];
  ctx.session.step = "admin:reply_message";
  await ctx.editMessageText("Send the reply text for this user.", {
    reply_markup: inlineKeyboard([[inlineButton("Cancel", "flow:cancel")]]),
  });
});

composer.on("message:text", async (ctx, next) => {
  if (ctx.session.step !== "admin:reply_message") return next();
  if (!(await requireAdmin(ctx))) return next();
  const text = ctx.message.text.trim();
  if (text.startsWith("/")) return next();
  const msgId = ctx.session.adminTargetId;
  if (!msgId) {
    ctx.session.step = undefined;
    return next();
  }
  const m = await getMessage(msgId);
  if (!m) {
    ctx.session.step = undefined;
    await ctx.reply("Original message not found.");
    return;
  }
  await notifyUser(ctx.api, m.fromTelegramId, `Admin reply:\n\n${text}`);
  m.status = "forwarded";
  m.updatedAt = nowIso();
  await saveMessage(m);
  ctx.session.step = undefined;
  ctx.session.adminTargetId = undefined;
  await ctx.reply("Reply sent to the user.", {
    reply_markup: inlineKeyboard([
      [inlineButton("Messages", "admin:messages")],
      [inlineButton("Admin home", "admin:panel")],
    ]),
  });
});

// ── Commissions ────────────────────────────────────────────────────

composer.callbackQuery("admin:commissions", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) return;
  const orders = await allOrders();
  const completed = orders.filter((o) => o.status === "completed");
  let total = 0;
  for (const o of completed) {
    total += Number(o.commissionApplied) || 0;
  }
  const lines = completed.slice(-8).map(
    (o) =>
      `• ${o.listingSnapshot.title.slice(0, 20)}: ${o.commissionApplied} ${o.listingSnapshot.currency}`,
  );
  const settings = await getSettings();
  await ctx.editMessageText(
    [
      `Commission rate: ${Math.round(settings.commissionRate * 100)}%`,
      `Completed orders: ${completed.length}`,
      `Total commission tracked: ${total.toFixed(2)}`,
      "",
      lines.length ? lines.join("\n") : "No completed sales yet.",
      "",
      "Payouts are handled manually by admin.",
    ].join("\n"),
    {
      reply_markup: inlineKeyboard([
        [inlineButton("Settings", "admin:settings")],
        [inlineButton("Admin home", "admin:panel")],
      ]),
    },
  );
});

// ── Settings ───────────────────────────────────────────────────────

composer.callbackQuery("admin:settings", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) return;
  const settings = await getSettings();
  await ctx.editMessageText(
    `Settings\n\nCommission: ${Math.round(settings.commissionRate * 100)}%\n\nTap a rate to update (applies to new orders).`,
    {
      reply_markup: inlineKeyboard([
        [
          inlineButton("30%", "admin:crate:30"),
          inlineButton("40%", "admin:crate:40"),
          inlineButton("50%", "admin:crate:50"),
        ],
        [inlineButton("Admin home", "admin:panel")],
      ]),
    },
  );
});

composer.callbackQuery(/^admin:crate:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!(await requireAdmin(ctx))) return;
  const pct = Number(ctx.match[1]);
  if (!Number.isFinite(pct) || pct < 0 || pct > 90) {
    await ctx.editMessageText("Invalid rate.", {
      reply_markup: inlineKeyboard([[inlineButton("Settings", "admin:settings")]]),
    });
    return;
  }
  await setCommissionRate(pct / 100);
  await ctx.editMessageText(
    `Commission rate set to ${pct}%. New orders use this rate. Payouts remain manual.`,
    {
      reply_markup: inlineKeyboard([
        [inlineButton("Commissions", "admin:commissions")],
        [inlineButton("Admin home", "admin:panel")],
      ]),
    },
  );
});

export default composer;
