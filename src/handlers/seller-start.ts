import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  inlineButton,
  inlineKeyboard,
  registerMainMenuItem,
} from "../toolkit/index.js";
import {
  ensureUser,
  saveListing,
  listingsBySeller,
  getListing,
  isAdmin,
} from "../lib/store.js";
import { notifyAdmins } from "../lib/notify.js";
import { newId, newAnonToken } from "../lib/ids.js";
import { nowIso } from "../lib/clock.js";
import {
  CATEGORIES,
  DEFAULT_CURRENCY,
  isValidPrice,
  isValidUrl,
  isValidEmail,
  type Listing,
  type ListingCategory,
  type PaymentMethodKind,
} from "../lib/types.js";

registerMainMenuItem({ label: "Create listing", data: "seller:start", order: 20 });
registerMainMenuItem({ label: "My listings", data: "seller:mine", order: 25 });

const composer = new Composer<Ctx>();

function clearDraft(ctx: Ctx): void {
  ctx.session.draftCategory = undefined;
  ctx.session.draftTitle = undefined;
  ctx.session.draftDescription = undefined;
  ctx.session.draftPrice = undefined;
  ctx.session.draftQty = undefined;
  ctx.session.draftMedia = undefined;
  ctx.session.draftPayKind = undefined;
  ctx.session.draftPayValue = undefined;
  ctx.session.draftPayLabel = undefined;
}

function typeKeyboard() {
  return inlineKeyboard([
    ...CATEGORIES.map((c) => [inlineButton(c.label, `seller:type:${c.id}`)]),
    [inlineButton("Cancel", "flow:cancel")],
  ]);
}

const SELLER_INTRO =
  "Create a listing.\n\n" +
  "Choose the type — service, item, or voucher. You'll set title, description, price, quantity, and payment details next.";

composer.callbackQuery("seller:start", async (ctx) => {
  await ctx.answerCallbackQuery();
  clearDraft(ctx);
  ctx.session.step = "seller:type";
  await ctx.editMessageText(SELLER_INTRO, { reply_markup: typeKeyboard() });
});

composer.callbackQuery(/^seller:type:(service|item|voucher)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.draftCategory = ctx.match[1] as ListingCategory;
  ctx.session.step = "seller:title";
  await ctx.editMessageText("Send the listing title (max 80 characters).", {
    reply_markup: inlineKeyboard([[inlineButton("Cancel", "flow:cancel")]]),
  });
});

composer.on("message:text", async (ctx, next) => {
  const step = ctx.session.step;
  if (!step?.startsWith("seller:")) return next();
  const text = ctx.message.text.trim();
  if (text.startsWith("/")) return next();

  if (step === "seller:title") {
    if (text.length < 3 || text.length > 80) {
      await ctx.reply("Title must be 3–80 characters. Try again.");
      return;
    }
    ctx.session.draftTitle = text;
    ctx.session.step = "seller:description";
    await ctx.reply("Send a short description (what the buyer gets).");
    return;
  }

  if (step === "seller:description") {
    if (text.length < 5 || text.length > 1000) {
      await ctx.reply("Description must be 5–1000 characters. Try again.");
      return;
    }
    ctx.session.draftDescription = text;
    ctx.session.step = "seller:price";
    await ctx.reply(
      `Send the price in ${DEFAULT_CURRENCY} (e.g. 19.99).`,
    );
    return;
  }

  if (step === "seller:price") {
    if (!isValidPrice(text)) {
      await ctx.reply("That doesn't look like a valid price. Send a number like 19.99.");
      return;
    }
    ctx.session.draftPrice = Number(text).toFixed(2);
    ctx.session.step = "seller:qty";
    await ctx.reply("How many units are available? Send a whole number (1 or more).");
    return;
  }

  if (step === "seller:qty") {
    const n = Number(text);
    if (!Number.isInteger(n) || n < 1 || n > 100_000) {
      await ctx.reply("Quantity must be a whole number from 1 to 100000.");
      return;
    }
    ctx.session.draftQty = n;
    ctx.session.step = "seller:media";
    await ctx.reply(
      "Optional: send a media URL (https…) or photo caption, or tap Skip.",
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Skip media", "seller:media:skip")],
          [inlineButton("Cancel", "flow:cancel")],
        ]),
      },
    );
    return;
  }

  if (step === "seller:media") {
    if (isValidUrl(text) || text.length <= 500) {
      ctx.session.draftMedia = text.slice(0, 500);
    }
    ctx.session.step = "seller:pay_kind";
    await ctx.reply("How will buyers pay?", {
      reply_markup: inlineKeyboard([
        [inlineButton("Crypto address", "seller:pay:crypto")],
        [inlineButton("External payment link", "seller:pay:external")],
        [inlineButton("Cancel", "flow:cancel")],
      ]),
    });
    return;
  }

  if (step === "seller:pay_value") {
    const kind = ctx.session.draftPayKind;
    if (kind === "external" && !isValidUrl(text)) {
      await ctx.reply("Send a valid payment URL starting with https://.");
      return;
    }
    if (kind === "crypto" && (text.length < 10 || text.length > 200)) {
      await ctx.reply("Send a wallet address (10–200 characters).");
      return;
    }
    ctx.session.draftPayValue = text.trim();
    ctx.session.step = "seller:identity";
    await ctx.reply(
      "Post anonymously, or register with an email for this seller account.",
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Post anonymously", "seller:anon")],
          [inlineButton("Register with email", "seller:reg")],
          [inlineButton("Cancel", "flow:cancel")],
        ]),
      },
    );
    return;
  }

  if (step === "seller:reg_email") {
    if (!isValidEmail(text)) {
      await ctx.reply(
        "That email doesn't look valid. Check the spelling and try again (temp-mail is fine).",
      );
      return;
    }
    await finishListing(ctx, { email: text.trim(), anonymous: false });
    return;
  }

  return next();
});

composer.callbackQuery("seller:media:skip", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.draftMedia = undefined;
  ctx.session.step = "seller:pay_kind";
  await ctx.editMessageText("How will buyers pay?", {
    reply_markup: inlineKeyboard([
      [inlineButton("Crypto address", "seller:pay:crypto")],
      [inlineButton("External payment link", "seller:pay:external")],
      [inlineButton("Cancel", "flow:cancel")],
    ]),
  });
});

composer.callbackQuery(/^seller:pay:(crypto|external)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const kind = ctx.match[1] as PaymentMethodKind;
  ctx.session.draftPayKind = kind;
  ctx.session.step = "seller:pay_value";
  const prompt =
    kind === "crypto"
      ? "Send the cryptocurrency wallet address buyers should pay to."
      : "Send the external payment link (https://…).";
  await ctx.editMessageText(prompt, {
    reply_markup: inlineKeyboard([[inlineButton("Cancel", "flow:cancel")]]),
  });
});

composer.callbackQuery("seller:anon", async (ctx) => {
  await ctx.answerCallbackQuery();
  await finishListing(ctx, { anonymous: true });
});

composer.callbackQuery("seller:reg", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.step = "seller:reg_email";
  await ctx.editMessageText(
    "Send the email to register this seller account (temp-mail allowed).",
    {
      reply_markup: inlineKeyboard([[inlineButton("Cancel", "flow:cancel")]]),
    },
  );
});

async function finishListing(
  ctx: Ctx,
  opts: { anonymous: boolean; email?: string },
): Promise<void> {
  const from = ctx.from;
  const chat = ctx.chat;
  if (!from || !chat) return;

  const cat = ctx.session.draftCategory;
  const title = ctx.session.draftTitle;
  const description = ctx.session.draftDescription;
  const price = ctx.session.draftPrice;
  const qty = ctx.session.draftQty;
  const payKind = ctx.session.draftPayKind;
  const payValue = ctx.session.draftPayValue;

  if (!cat || !title || !description || !price || !qty || !payKind || !payValue) {
    clearDraft(ctx);
    ctx.session.step = undefined;
    await ctx.reply("Listing data was incomplete. Start again from Create listing.", {
      reply_markup: inlineKeyboard([[inlineButton("Create listing", "seller:start")]]),
    });
    return;
  }

  const token = opts.anonymous ? newAnonToken() : undefined;
  const user = await ensureUser(from.id, chat.id, {
    email: opts.email,
    token,
  });

  const ts = nowIso();
  const listing: Listing = {
    id: newId("lst"),
    title,
    description,
    category: cat,
    price,
    currency: DEFAULT_CURRENCY,
    quantity: qty,
    media: ctx.session.draftMedia,
    sellerId: user.id,
    sellerTelegramId: from.id,
    stockStatus: "pending_approval",
    paymentInstructions: {
      kind: payKind,
      value: payValue,
      label: payKind === "crypto" ? "Crypto wallet" : "Payment link",
    },
    sellerRegistered: !opts.anonymous,
    createdAt: ts,
    updatedAt: ts,
  };

  await saveListing(listing);
  clearDraft(ctx);
  ctx.session.step = undefined;

  await notifyAdmins(
    ctx.api,
    `New listing pending approval\n\n${listing.title}\n${listing.price} ${listing.currency}\nId: ${listing.id}`,
  );

  const reply = opts.anonymous
    ? `Listing submitted for admin approval.\n\nTitle: ${listing.title}\nPrice: ${listing.price} ${listing.currency}\nPosted anonymously.\n\nYou'll be notified when it's approved.`
    : `Listing submitted for admin approval.\n\nTitle: ${listing.title}\nPrice: ${listing.price} ${listing.currency}\nRegistered email: ${opts.email}\n\nYou'll be notified when it's approved.`;

  if (ctx.callbackQuery) {
    await ctx.editMessageText(reply, {
      reply_markup: inlineKeyboard([
        [inlineButton("My listings", "seller:mine")],
        [inlineButton("Back to menu", "menu:main")],
      ]),
    });
  } else {
    await ctx.reply(reply, {
      reply_markup: inlineKeyboard([
        [inlineButton("My listings", "seller:mine")],
        [inlineButton("Back to menu", "menu:main")],
      ]),
    });
  }
}

// ── My listings ────────────────────────────────────────────────────

composer.callbackQuery("seller:mine", async (ctx) => {
  await ctx.answerCallbackQuery();
  const from = ctx.from;
  if (!from || !ctx.chat) return;
  const user = await ensureUser(from.id, ctx.chat.id);
  const mine = await listingsBySeller(user.id);
  if (mine.length === 0) {
    await ctx.editMessageText(
      "You have no listings yet — tap Create listing to post one.",
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Create listing", "seller:start")],
          [inlineButton("Back to menu", "menu:main")],
        ]),
      },
    );
    return;
  }
  const rows = mine.slice(0, 10).map((l) => [
    inlineButton(
      `${l.stockStatus === "available" ? "●" : "○"} ${l.title.slice(0, 20)}`,
      `seller:manage:${l.id}`,
    ),
  ]);
  rows.push([inlineButton("Back to menu", "menu:main")]);
  await ctx.editMessageText(
    `Your listings (${mine.length}). Tap one to manage.`,
    { reply_markup: inlineKeyboard(rows) },
  );
});

composer.callbackQuery(/^seller:manage:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const id = ctx.match[1]!;
  const l = await getListing(id);
  if (!l) {
    await ctx.editMessageText("Listing not found.", {
      reply_markup: inlineKeyboard([[inlineButton("My listings", "seller:mine")]]),
    });
    return;
  }
  const admin = ctx.from ? await isAdmin(ctx.from.id) : false;
  if (l.sellerTelegramId !== ctx.from?.id && !admin) {
    await ctx.editMessageText("Listing not found.", {
      reply_markup: inlineKeyboard([[inlineButton("My listings", "seller:mine")]]),
    });
    return;
  }
  ctx.session.manageListingId = id;
  const canEdit =
    l.stockStatus === "pending_approval" || l.stockStatus === "rejected";
  const lines = [
    l.title,
    `Status: ${l.stockStatus}`,
    `Price: ${l.price} ${l.currency}`,
    `Qty: ${l.quantity}`,
    "",
    canEdit
      ? "You can update quantity while pending, or mark sold out after approval."
      : "After a purchase, stock is managed by orders. You can mark sold out.",
  ];
  const rows = [
    [inlineButton("Mark sold out", `seller:soldout:${id}`)],
    [inlineButton("My listings", "seller:mine")],
  ];
  await ctx.editMessageText(lines.join("\n"), {
    reply_markup: inlineKeyboard(rows),
  });
});

composer.callbackQuery(/^seller:soldout:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const id = ctx.match[1]!;
  const l = await getListing(id);
  if (!l || l.sellerTelegramId !== ctx.from?.id) {
    await ctx.editMessageText("You can only manage your own listings.", {
      reply_markup: inlineKeyboard([[inlineButton("My listings", "seller:mine")]]),
    });
    return;
  }
  // Edge: seller tries to modify after purchase — sold_out is allowed; editing title/price is not.
  l.stockStatus = "sold_out";
  l.quantity = 0;
  l.updatedAt = nowIso();
  await saveListing(l);
  await ctx.editMessageText(
    `“${l.title}” is marked sold out. New buyers won't see it.`,
    {
      reply_markup: inlineKeyboard([
        [inlineButton("My listings", "seller:mine")],
        [inlineButton("Back to menu", "menu:main")],
      ]),
    },
  );
});

export default composer;
