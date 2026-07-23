import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  inlineButton,
  inlineKeyboard,
  registerMainMenuItem,
  paginate,
} from "../toolkit/index.js";
import {
  availableListings,
  listingsByCategory,
  searchListings,
  getListing,
} from "../lib/store.js";
import {
  CATEGORIES,
  categoryLabel,
  formatPrice,
  type Listing,
  type ListingCategory,
} from "../lib/types.js";
import { SELLER_CONTACT_POLICY } from "../lib/copy.js";

registerMainMenuItem({ label: "Browse listings", data: "browse:start", order: 10 });

const composer = new Composer<Ctx>();

function listingButtonLabel(l: Listing): string {
  const title = l.title.length > 22 ? l.title.slice(0, 21) + "…" : l.title;
  return title;
}

function categoriesKeyboard() {
  return inlineKeyboard([
    ...CATEGORIES.map((c) => [inlineButton(c.label, `browse:cat:${c.id}`)]),
    [inlineButton("Search", "browse:search")],
    [inlineButton("All available", "browse:all")],
    [inlineButton("Back to menu", "menu:main")],
  ]);
}

function listingsKeyboard(items: Listing[], prefix: string, page = 0) {
  const { pageItems, controls } = paginate(items, {
    page,
    perPage: 5,
    callbackPrefix: `${prefix}:page`,
  });
  const rows: ReturnType<typeof inlineButton>[][] = pageItems.map((l) => [
    inlineButton(listingButtonLabel(l), `browse:view:${l.id}`),
  ]);
  for (const row of controls.inline_keyboard) {
    rows.push(row.map((b) => ("callback_data" in b ? b : inlineButton(b.text, "#"))));
  }
  rows.push([inlineButton("Back to browse", "browse:start")]);
  return inlineKeyboard(rows);
}

function formatListingCard(l: Listing): string {
  const stock =
    l.stockStatus === "available"
      ? `${l.quantity} in stock`
      : l.stockStatus === "sold_out"
        ? "Sold out"
        : l.stockStatus;
  return [
    l.title,
    "",
    l.description,
    "",
    `Category: ${categoryLabel(l.category)}`,
    `Price: ${formatPrice(l.price, l.currency)}`,
    `Stock: ${stock}`,
    "",
    SELLER_CONTACT_POLICY,
  ].join("\n");
}

function listingDetailKeyboard(l: Listing) {
  const rows = [];
  if (l.stockStatus === "available" && l.quantity > 0) {
    rows.push([inlineButton("Buy this", `purchase:listing:${l.id}`)]);
  }
  rows.push([inlineButton("Contact admin", `admin:contact:listing:${l.id}`)]);
  rows.push([inlineButton("Back to browse", "browse:start")]);
  return inlineKeyboard(rows);
}

const BROWSE_HOME =
  "Browse Digital Market.\n\nPick a category, search by keyword, or see everything available.";

composer.callbackQuery("browse:start", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.step = undefined;
  ctx.session.browseCategory = undefined;
  await ctx.editMessageText(BROWSE_HOME, { reply_markup: categoriesKeyboard() });
});

composer.callbackQuery(/^browse:cat:(service|item|voucher)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const cat = ctx.match[1] as ListingCategory;
  ctx.session.browseCategory = cat;
  const items = (await listingsByCategory(cat)).filter(
    (l) => l.stockStatus === "available" && l.quantity > 0,
  );
  if (items.length === 0) {
    await ctx.editMessageText(
      `No ${categoryLabel(cat).toLowerCase()} listings yet — check back later or create one.`,
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Create listing", "seller:start")],
          [inlineButton("Back to browse", "browse:start")],
        ]),
      },
    );
    return;
  }
  await ctx.editMessageText(
    `${categoryLabel(cat)} — ${items.length} available. Tap one for details.`,
    { reply_markup: listingsKeyboard(items, `browse:cat:${cat}`) },
  );
});

composer.callbackQuery("browse:all", async (ctx) => {
  await ctx.answerCallbackQuery();
  const items = await availableListings();
  if (items.length === 0) {
    await ctx.editMessageText(
      "No listings available yet — be the first to create one.",
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Create listing", "seller:start")],
          [inlineButton("Back to browse", "browse:start")],
        ]),
      },
    );
    return;
  }
  await ctx.editMessageText(
    `All available — ${items.length} listing${items.length === 1 ? "" : "s"}. Tap one for details.`,
    { reply_markup: listingsKeyboard(items, "browse:all") },
  );
});

composer.callbackQuery("browse:search", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.step = "browse:awaiting_query";
  await ctx.editMessageText(
    "Send a search keyword (title or description). Type /cancel to stop.",
    {
      reply_markup: inlineKeyboard([[inlineButton("Cancel", "flow:cancel")]]),
    },
  );
});

composer.on("message:text", async (ctx, next) => {
  if (ctx.session.step !== "browse:awaiting_query") return next();
  const q = ctx.message.text.trim();
  if (!q || q.startsWith("/")) return next();
  ctx.session.step = undefined;
  const items = await searchListings(q);
  if (items.length === 0) {
    await ctx.reply(
      `No listings match “${q.slice(0, 40)}”. Try another keyword or browse categories.`,
      { reply_markup: categoriesKeyboard() },
    );
    return;
  }
  await ctx.reply(
    `Found ${items.length} for “${q.slice(0, 40)}”. Tap one for details.`,
    { reply_markup: listingsKeyboard(items, "browse:search") },
  );
});

composer.callbackQuery(/^browse:view:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const id = ctx.match[1]!;
  const l = await getListing(id);
  if (!l) {
    await ctx.editMessageText("That listing is gone. Browse again?", {
      reply_markup: categoriesKeyboard(),
    });
    return;
  }
  await ctx.editMessageText(formatListingCard(l), {
    reply_markup: listingDetailKeyboard(l),
  });
});

// Pagination stubs — re-query based on prefix
composer.callbackQuery(/^browse:cat:(service|item|voucher):page:(?:prev|next):(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const cat = ctx.match[1] as ListingCategory;
  const page = Number(ctx.match[2]);
  const items = (await listingsByCategory(cat)).filter(
    (l) => l.stockStatus === "available" && l.quantity > 0,
  );
  await ctx.editMessageText(
    `${categoryLabel(cat)} — page ${page + 1}. Tap one for details.`,
    { reply_markup: listingsKeyboard(items, `browse:cat:${cat}`, page) },
  );
});

composer.callbackQuery(/^browse:all:page:(?:prev|next):(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const page = Number(ctx.match[1]);
  const items = await availableListings();
  await ctx.editMessageText(`All available — page ${page + 1}.`, {
    reply_markup: listingsKeyboard(items, "browse:all", page),
  });
});

export default composer;
