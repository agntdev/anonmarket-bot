import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  inlineButton,
  inlineKeyboard,
  registerMainMenuItem,
} from "../toolkit/index.js";
import {
  availableListings,
  getListing,
  reserveOneUnit,
  saveOrder,
  getOrder,
  ensureUser,
  getSettings,
  ordersForBuyer,
} from "../lib/store.js";
import { notifyAdmins } from "../lib/notify.js";
import { newId } from "../lib/ids.js";
import { nowIso } from "../lib/clock.js";
import {
  calcCommission,
  formatPrice,
  isValidEmail,
  type Order,
  type PaymentMethodKind,
} from "../lib/types.js";

registerMainMenuItem({ label: "Purchase item", data: "purchase:start", order: 30 });
registerMainMenuItem({ label: "My orders", data: "purchase:orders", order: 35 });

const composer = new Composer<Ctx>();

const PURCHASE_PICK =
  "Purchase an item.\n\nPick a listing below, or browse first to find what you want.";

function listingPickKeyboard(
  items: { id: string; title: string; price: string; currency: string }[],
) {
  const rows = items.slice(0, 8).map((l) => [
    inlineButton(
      `${l.title.slice(0, 18)} · ${l.price}`,
      `purchase:listing:${l.id}`,
    ),
  ]);
  if (items.length === 1) {
    rows.unshift([inlineButton("Buy top result", "purchase:first")]);
  }
  rows.push([inlineButton("Browse listings", "browse:start")]);
  rows.push([inlineButton("Back to menu", "menu:main")]);
  return inlineKeyboard(rows);
}

/** Start checkout for the first available listing (single-item shortcut). */
async function beginCheckout(ctx: Ctx, listingId: string): Promise<void> {
  const l = await getListing(listingId);
  if (!l || l.stockStatus !== "available" || l.quantity < 1) {
    const reply = async (text: string) => {
      if (ctx.callbackQuery) await ctx.editMessageText(text, {
        reply_markup: inlineKeyboard([
          [inlineButton("Purchase item", "purchase:start")],
          [inlineButton("Browse listings", "browse:start")],
        ]),
      });
      else await ctx.reply(text);
    };
    await reply(
      "That item isn't available — it may have just sold out. Pick another.",
    );
    return;
  }
  ctx.session.purchaseListingId = listingId;
  ctx.session.step = "purchase:email";
  const text =
    `Buying: ${l.title} (${formatPrice(l.price, l.currency)}).\n\n` +
    "Send your email for the receipt and delivery (temp-mail is fine).";
  if (ctx.callbackQuery) {
    await ctx.editMessageText(text, {
      reply_markup: inlineKeyboard([[inlineButton("Cancel", "flow:cancel")]]),
    });
  } else {
    await ctx.reply(text, {
      reply_markup: inlineKeyboard([[inlineButton("Cancel", "flow:cancel")]]),
    });
  }
}

composer.callbackQuery("purchase:start", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.step = undefined;
  ctx.session.purchaseListingId = undefined;
  ctx.session.purchaseEmail = undefined;
  ctx.session.purchasePayKind = undefined;

  const items = await availableListings();
  if (items.length === 0) {
    await ctx.editMessageText(
      "Nothing is available to buy right now — check back later or browse categories.",
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Browse listings", "browse:start")],
          [inlineButton("Back to menu", "menu:main")],
        ]),
      },
    );
    return;
  }
  await ctx.editMessageText(PURCHASE_PICK, {
    reply_markup: listingPickKeyboard(items),
  });
});

composer.callbackQuery("purchase:first", async (ctx) => {
  await ctx.answerCallbackQuery();
  const items = await availableListings();
  if (items.length === 0) {
    await ctx.editMessageText(
      "Nothing is available to buy right now — check back later or browse categories.",
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Browse listings", "browse:start")],
          [inlineButton("Back to menu", "menu:main")],
        ]),
      },
    );
    return;
  }
  await beginCheckout(ctx, items[0]!.id);
});

composer.callbackQuery(/^purchase:listing:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await beginCheckout(ctx, ctx.match[1]!);
});

composer.on("message:text", async (ctx, next) => {
  if (ctx.session.step !== "purchase:email") return next();
  const text = ctx.message.text.trim();
  if (text.startsWith("/")) return next();

  if (!isValidEmail(text)) {
    await ctx.reply(
      "That email doesn't look valid. Check the spelling and send again (temp-mail is fine).",
    );
    return;
  }

  ctx.session.purchaseEmail = text.toLowerCase();
  const listingId = ctx.session.purchaseListingId;
  if (!listingId) {
    ctx.session.step = undefined;
    await ctx.reply("No listing selected. Start purchase again.", {
      reply_markup: inlineKeyboard([[inlineButton("Purchase item", "purchase:start")]]),
    });
    return;
  }
  const l = await getListing(listingId);
  if (!l) {
    ctx.session.step = undefined;
    await ctx.reply("That listing disappeared. Pick another.", {
      reply_markup: inlineKeyboard([[inlineButton("Purchase item", "purchase:start")]]),
    });
    return;
  }

  ctx.session.step = "purchase:pay_method";
  await ctx.reply(
    `Email saved. Pay via the seller's ${l.paymentInstructions.kind === "crypto" ? "crypto address" : "payment link"}, or choose:`,
    {
      reply_markup: inlineKeyboard([
        [inlineButton("Crypto", "purchase:pay:crypto")],
        [inlineButton("External link", "purchase:pay:external")],
        [inlineButton("Cancel", "flow:cancel")],
      ]),
    },
  );
});

composer.callbackQuery(/^purchase:pay:(crypto|external)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const kind = ctx.match[1] as PaymentMethodKind;
  const listingId = ctx.session.purchaseListingId;
  const email = ctx.session.purchaseEmail;
  if (!listingId || !email) {
    ctx.session.step = undefined;
    await ctx.editMessageText("Purchase session expired. Start again.", {
      reply_markup: inlineKeyboard([[inlineButton("Purchase item", "purchase:start")]]),
    });
    return;
  }

  const l = await getListing(listingId);
  if (!l || l.stockStatus !== "available" || l.quantity < 1) {
    ctx.session.step = undefined;
    await ctx.editMessageText(
      "That item sold out while you were checking out. Pick another.",
      {
        reply_markup: inlineKeyboard([[inlineButton("Purchase item", "purchase:start")]]),
      },
    );
    return;
  }

  // Prefer the listing's configured method, but allow buyer preference if it matches.
  const payKind: PaymentMethodKind =
    l.paymentInstructions.kind === kind ? kind : l.paymentInstructions.kind;
  ctx.session.purchasePayKind = payKind;

  // Reserve stock (handles concurrent buyers).
  const reserved = await reserveOneUnit(listingId);
  if (!reserved) {
    ctx.session.step = undefined;
    await ctx.editMessageText(
      "Couldn't reserve that item — another buyer may have taken the last unit.",
      {
        reply_markup: inlineKeyboard([[inlineButton("Purchase item", "purchase:start")]]),
      },
    );
    return;
  }

  const from = ctx.from!;
  const chat = ctx.chat!;
  await ensureUser(from.id, chat.id, { email });

  const settings = await getSettings();
  const { commission, sellerNet } = calcCommission(
    reserved.price,
    settings.commissionRate,
  );
  const ts = nowIso();
  const order: Order = {
    id: newId("ord"),
    listingId: reserved.id,
    listingSnapshot: {
      id: reserved.id,
      title: reserved.title,
      description: reserved.description,
      category: reserved.category,
      price: reserved.price,
      currency: reserved.currency,
      sellerId: reserved.sellerId,
      paymentInstructions: reserved.paymentInstructions,
    },
    buyerTelegramId: from.id,
    buyerEmail: email,
    paymentMethod: payKind,
    status: "awaiting_payment",
    commissionRate: settings.commissionRate,
    commissionApplied: commission,
    sellerNet,
    createdAt: ts,
    updatedAt: ts,
  };
  await saveOrder(order);

  ctx.session.step = undefined;
  ctx.session.purchaseListingId = undefined;
  ctx.session.purchaseEmail = undefined;
  ctx.session.purchasePayKind = undefined;

  await notifyAdmins(
    ctx.api,
    `New order ${order.id}\n${order.listingSnapshot.title}\nBuyer: ${email}\nPay: ${payKind}\nCommission (${Math.round(settings.commissionRate * 100)}%): ${commission} ${reserved.currency}`,
  );

  const payInfo =
    payKind === "crypto"
      ? `Send payment to this crypto address:\n${reserved.paymentInstructions.value}`
      : `Open this payment link:\n${reserved.paymentInstructions.value}`;

  const body = [
    `Order created: ${order.listingSnapshot.title}`,
    `Price: ${formatPrice(reserved.price, reserved.currency)}`,
    `Email: ${email}`,
    "",
    payInfo,
    "",
    "After you pay, tap “I've paid” so admin can verify.",
  ].join("\n");

  await ctx.editMessageText(body, {
    reply_markup: inlineKeyboard([
      [inlineButton("I've paid", `purchase:paid:${order.id}`)],
      [inlineButton("My orders", "purchase:orders")],
      [inlineButton("Back to menu", "menu:main")],
    ]),
  });
});

async function markPaid(ctx: Ctx, orderId: string): Promise<void> {
  const order = await getOrder(orderId);
  if (!order || order.buyerTelegramId !== ctx.from?.id) {
    await ctx.editMessageText("Order not found.", {
      reply_markup: inlineKeyboard([[inlineButton("My orders", "purchase:orders")]]),
    });
    return;
  }
  if (order.status !== "awaiting_payment") {
    await ctx.editMessageText(
      `This order is already marked “${order.status}”. Admin will update you.`,
      {
        reply_markup: inlineKeyboard([
          [inlineButton("My orders", "purchase:orders")],
          [inlineButton("Back to menu", "menu:main")],
        ]),
      },
    );
    return;
  }
  order.status = "payment_sent";
  order.updatedAt = nowIso();
  await saveOrder(order);

  await notifyAdmins(
    ctx.api,
    `Payment marked sent for ${order.id}\n${order.listingSnapshot.title}\nBuyer: ${order.buyerEmail}\nVerify and complete when funds clear.`,
  );

  await ctx.editMessageText(
    "Thanks — we've told admin you paid. They'll verify and update your order. You'll get a receipt by email when it's confirmed.",
    {
      reply_markup: inlineKeyboard([
        [inlineButton("My orders", "purchase:orders")],
        [inlineButton("Contact admin", "admin:contact")],
        [inlineButton("Back to menu", "menu:main")],
      ]),
    },
  );
}

composer.callbackQuery(/^purchase:paid:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await markPaid(ctx, ctx.match[1]!);
});

/** Mark the buyer's most recent awaiting_payment order as paid. */
composer.callbackQuery("purchase:paid_latest", async (ctx) => {
  await ctx.answerCallbackQuery();
  const from = ctx.from;
  if (!from) return;
  const orders = await ordersForBuyer(from.id);
  const open = [...orders].reverse().find((o) => o.status === "awaiting_payment");
  if (!open) {
    await ctx.editMessageText("No order waiting for payment.", {
      reply_markup: inlineKeyboard([[inlineButton("My orders", "purchase:orders")]]),
    });
    return;
  }
  await markPaid(ctx, open.id);
});

composer.callbackQuery("purchase:orders", async (ctx) => {
  await ctx.answerCallbackQuery();
  const from = ctx.from;
  if (!from) return;
  const orders = await ordersForBuyer(from.id);
  if (orders.length === 0) {
    await ctx.editMessageText(
      "No orders yet — tap Purchase item when you're ready to buy.",
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Purchase item", "purchase:start")],
          [inlineButton("Back to menu", "menu:main")],
        ]),
      },
    );
    return;
  }
  const lines = orders
    .slice(-10)
    .reverse()
    .map(
      (o) =>
        `• ${o.listingSnapshot.title} — ${o.status} (${formatPrice(o.listingSnapshot.price, o.listingSnapshot.currency)})`,
    );
  await ctx.editMessageText(`Your orders:\n\n${lines.join("\n")}`, {
    reply_markup: inlineKeyboard([
      [inlineButton("Purchase item", "purchase:start")],
      [inlineButton("Contact admin", "admin:contact")],
      [inlineButton("Back to menu", "menu:main")],
    ]),
  });
});

export default composer;
