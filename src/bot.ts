import { Composer } from "grammy";
import { createBot, type BotContext, type CreateBotOptions } from "./toolkit/index.js";
import type { StorageAdapter } from "grammy";
import type { ListingCategory, PaymentMethodKind } from "./lib/types.js";
import { UNKNOWN } from "./lib/copy.js";

// Ephemeral conversation state only. Durable domain data lives in src/lib/store.ts.
export interface Session {
  step?: string;
  // Seller listing draft
  draftCategory?: ListingCategory;
  draftTitle?: string;
  draftDescription?: string;
  draftPrice?: string;
  draftQty?: number;
  draftMedia?: string;
  draftPayKind?: PaymentMethodKind;
  draftPayValue?: string;
  draftPayLabel?: string;
  // Browse / purchase
  browseCategory?: ListingCategory;
  purchaseListingId?: string;
  purchaseEmail?: string;
  purchasePayKind?: PaymentMethodKind;
  // Admin contact
  contactOrderId?: string;
  contactListingId?: string;
  // Admin moderation
  adminTargetId?: string;
  adminAction?: string;
  // My listings
  manageListingId?: string;
}

export type Ctx = BotContext<Session>;

export interface BuildBotOptions {
  handlers?: Composer<Ctx>[];
  storage?: StorageAdapter<Session>;
  telemetryEnv?: CreateBotOptions<Session>["telemetryEnv"];
  telemetryReporterOptions?: CreateBotOptions<Session>["telemetryReporterOptions"];
}

/**
 * buildBot — assembles the bot, AUTO-LOADS every feature handler from
 * src/handlers/, then registers the global fallback. Does NOT start the bot.
 * Add a feature by creating src/handlers/<name>.ts that default-exports a grammY
 * Composer — NEVER edit this file to add features (except Session shape).
 */
export async function buildBot(token: string, opts: BuildBotOptions = {}) {
  const bot = createBot<Session>(token, {
    initial: () => ({}),
    storage: opts.storage,
    telemetryEnv: opts.telemetryEnv,
    telemetryReporterOptions: opts.telemetryReporterOptions,
  });

  const handlers = opts.handlers ?? (await loadHandlersFromDisk());
  for (const h of handlers) bot.use(h);

  bot.on("message", (ctx) => ctx.reply(UNKNOWN));

  return bot;
}

async function loadHandlersFromDisk(): Promise<Composer<Ctx>[]> {
  const { readdirSync } = await import("node:fs");
  const dir = new URL("./handlers/", import.meta.url);
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter(
      (f) =>
        (f.endsWith(".js") || f.endsWith(".ts")) &&
        !f.endsWith(".d.ts") &&
        !f.includes(".test.") &&
        !f.includes(".spec."),
    );
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    files = [];
  }
  const out: Composer<Ctx>[] = [];
  for (const file of files.sort()) {
    const mod = (await import(new URL(file, dir).href)) as { default?: Composer<Ctx> };
    if (!mod.default) {
      throw new Error(`handler ${file} must default-export a grammY Composer`);
    }
    out.push(mod.default);
  }
  return out;
}
