/**
 * Durable domain store for Digital Market.
 *
 * Backed by the toolkit's StorageAdapter surface:
 *   - Redis (REDIS_URL) in production — same adapter family as sessions
 *   - MemorySessionStorage in dev / test harness
 *
 * NEVER scans the keyspace. Collections are read through explicit index
 * records (listingIds, orderIds, messageIds, per-user pointers).
 */

import type { StorageAdapter } from "grammy";
import { MemorySessionStorage } from "../toolkit/session/memory.js";
import { RedisSessionStorage, type RedisLike } from "../toolkit/session/redis.js";
import type {
  AdminMessage,
  Listing,
  ListingCategory,
  MarketSettings,
  Order,
  UserRecord,
} from "./types.js";
import { DEFAULT_COMMISSION } from "./types.js";

// ── adapter bootstrap ──────────────────────────────────────────────

function envRedisUrl(): string | undefined {
  if (typeof process === "undefined") return undefined;
  return process.env.REDIS_URL;
}

let _adapter: StorageAdapter<unknown> | null = null;
let _memory: MemorySessionStorage<unknown> | null = null;

/** Test hook: wipe all durable data between specs if needed. */
export function _resetStoreForTests(): void {
  _memory = new MemorySessionStorage<unknown>();
  _adapter = _memory;
}

function adapter(): StorageAdapter<unknown> {
  if (_adapter) return _adapter;
  const url = envRedisUrl();
  if (url) {
    // Lazy ioredis — same pattern as toolkit defaultRedisStorage; dynamic so
    // Workers never static-import node:module / ioredis.
    let inner: Promise<RedisSessionStorage<unknown>> | null = null;
    const get = (): Promise<RedisSessionStorage<unknown>> =>
      (inner ??= (async () => {
        const { createRequire } = await import("node:module");
        const require = createRequire(import.meta.url);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const ioredis: any = require("ioredis");
        const Redis = ioredis.default ?? ioredis.Redis ?? ioredis;
        const client = new Redis(url, {
          maxRetriesPerRequest: null,
          lazyConnect: false,
          keyPrefix: "",
        });
        return new RedisSessionStorage<unknown>(client as RedisLike, "dm:");
      })());
    _adapter = {
      read: async (k) => (await get()).read(k),
      write: async (k, v) => {
        await (await get()).write(k, v);
      },
      delete: async (k) => {
        await (await get()).delete(k);
      },
    };
    return _adapter;
  }
  _memory = new MemorySessionStorage<unknown>();
  _adapter = _memory;
  return _adapter;
}

async function getJson<T>(key: string): Promise<T | undefined> {
  const v = await adapter().read(key);
  return v as T | undefined;
}

async function setJson(key: string, value: unknown): Promise<void> {
  await adapter().write(key, value);
}

// ── key helpers (explicit indices — no SCAN) ───────────────────────

const K = {
  user: (tgId: number) => `user:${tgId}`,
  listing: (id: string) => `listing:${id}`,
  order: (id: string) => `order:${id}`,
  msg: (id: string) => `msg:${id}`,
  settings: "settings",
  listingIndex: "idx:listings",
  orderIndex: "idx:orders",
  msgIndex: "idx:messages",
  userListings: (userId: string) => `idx:user_listings:${userId}`,
  userOrders: (tgId: number) => `idx:user_orders:${tgId}`,
  categoryIndex: (c: ListingCategory) => `idx:cat:${c}`,
};

// ── settings ───────────────────────────────────────────────────────

function bootstrapAdminIds(): number[] {
  if (typeof process === "undefined") return [];
  const raw = process.env.ADMIN_TELEGRAM_IDS ?? "";
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0);
}

export async function getSettings(): Promise<MarketSettings> {
  const s = await getJson<MarketSettings>(K.settings);
  if (s) {
    const envAdmins = bootstrapAdminIds();
    const merged = Array.from(new Set([...envAdmins, ...(s.adminTelegramIds ?? [])]));
    return {
      commissionRate: s.commissionRate ?? DEFAULT_COMMISSION,
      adminTelegramIds: merged,
    };
  }
  return {
    commissionRate: DEFAULT_COMMISSION,
    adminTelegramIds: bootstrapAdminIds(),
  };
}

export async function saveSettings(s: MarketSettings): Promise<void> {
  await setJson(K.settings, s);
}

export async function setCommissionRate(rate: number): Promise<void> {
  const s = await getSettings();
  s.commissionRate = rate;
  await saveSettings(s);
}

export async function addAdminTelegramId(tgId: number): Promise<void> {
  const s = await getSettings();
  if (!s.adminTelegramIds.includes(tgId)) {
    s.adminTelegramIds.push(tgId);
    await saveSettings(s);
  }
}

export async function isAdmin(tgId: number): Promise<boolean> {
  const s = await getSettings();
  if (s.adminTelegramIds.includes(tgId)) return true;
  const u = await getUser(tgId);
  return !!u?.isAdmin;
}

// ── users ──────────────────────────────────────────────────────────

export async function getUser(tgId: number): Promise<UserRecord | undefined> {
  return getJson<UserRecord>(K.user(tgId));
}

export async function upsertUser(
  partial: Omit<UserRecord, "createdAt"> & { createdAt?: string },
): Promise<UserRecord> {
  const existing = await getUser(partial.telegramId);
  const record: UserRecord = {
    id: existing?.id ?? partial.id,
    telegramId: partial.telegramId,
    dmChatId: partial.dmChatId,
    email: partial.email ?? existing?.email,
    token: partial.token ?? existing?.token,
    isAdmin: partial.isAdmin || !!existing?.isAdmin,
    createdAt: existing?.createdAt ?? partial.createdAt ?? new Date().toISOString(),
  };
  await setJson(K.user(partial.telegramId), record);
  return record;
}

export async function ensureUser(
  tgId: number,
  dmChatId: number,
  opts?: { email?: string; token?: string; isAdmin?: boolean },
): Promise<UserRecord> {
  // Env-configured admins stay in sync with the user record.
  const settings = await getSettings();
  const promote = !!opts?.isAdmin || settings.adminTelegramIds.includes(tgId);

  const existing = await getUser(tgId);
  if (existing) {
    let dirty = false;
    if (opts?.email && opts.email !== existing.email) {
      existing.email = opts.email;
      dirty = true;
    }
    if (opts?.token && !existing.token) {
      existing.token = opts.token;
      dirty = true;
    }
    if (promote && !existing.isAdmin) {
      existing.isAdmin = true;
      dirty = true;
    }
    if (existing.dmChatId !== dmChatId) {
      existing.dmChatId = dmChatId;
      dirty = true;
    }
    if (dirty) await setJson(K.user(tgId), existing);
    return existing;
  }
  const { newId } = await import("./ids.js");
  const { nowIso } = await import("./clock.js");
  return upsertUser({
    id: newId("usr"),
    telegramId: tgId,
    dmChatId,
    email: opts?.email,
    token: opts?.token,
    isAdmin: promote,
    createdAt: nowIso(),
  });
}

// ── listings ───────────────────────────────────────────────────────

export async function getListing(id: string): Promise<Listing | undefined> {
  return getJson<Listing>(K.listing(id));
}

export async function saveListing(listing: Listing): Promise<void> {
  const existing = await getListing(listing.id);
  await setJson(K.listing(listing.id), listing);

  // Maintain indices only on create or category change.
  if (!existing) {
    const all = (await getJson<string[]>(K.listingIndex)) ?? [];
    if (!all.includes(listing.id)) {
      all.push(listing.id);
      await setJson(K.listingIndex, all);
    }
    const cat = (await getJson<string[]>(K.categoryIndex(listing.category))) ?? [];
    if (!cat.includes(listing.id)) {
      cat.push(listing.id);
      await setJson(K.categoryIndex(listing.category), cat);
    }
    const ul = (await getJson<string[]>(K.userListings(listing.sellerId))) ?? [];
    if (!ul.includes(listing.id)) {
      ul.push(listing.id);
      await setJson(K.userListings(listing.sellerId), ul);
    }
  } else if (existing.category !== listing.category) {
    const oldCat = (await getJson<string[]>(K.categoryIndex(existing.category))) ?? [];
    await setJson(
      K.categoryIndex(existing.category),
      oldCat.filter((x) => x !== listing.id),
    );
    const newCat = (await getJson<string[]>(K.categoryIndex(listing.category))) ?? [];
    if (!newCat.includes(listing.id)) {
      newCat.push(listing.id);
      await setJson(K.categoryIndex(listing.category), newCat);
    }
  }
}

export async function listListingIds(): Promise<string[]> {
  return (await getJson<string[]>(K.listingIndex)) ?? [];
}

export async function listingsByCategory(cat: ListingCategory): Promise<Listing[]> {
  const ids = (await getJson<string[]>(K.categoryIndex(cat))) ?? [];
  const out: Listing[] = [];
  for (const id of ids) {
    const l = await getListing(id);
    if (l) out.push(l);
  }
  return out;
}

export async function listingsBySeller(sellerId: string): Promise<Listing[]> {
  const ids = (await getJson<string[]>(K.userListings(sellerId))) ?? [];
  const out: Listing[] = [];
  for (const id of ids) {
    const l = await getListing(id);
    if (l) out.push(l);
  }
  return out;
}

export async function availableListings(): Promise<Listing[]> {
  const ids = await listListingIds();
  const out: Listing[] = [];
  for (const id of ids) {
    const l = await getListing(id);
    if (l && l.stockStatus === "available" && l.quantity > 0) out.push(l);
  }
  return out;
}

export async function searchListings(query: string): Promise<Listing[]> {
  const q = query.trim().toLowerCase();
  if (!q) return availableListings();
  const all = await availableListings();
  return all.filter(
    (l) =>
      l.title.toLowerCase().includes(q) ||
      l.description.toLowerCase().includes(q) ||
      l.category.toLowerCase().includes(q),
  );
}

export async function pendingListings(): Promise<Listing[]> {
  const ids = await listListingIds();
  const out: Listing[] = [];
  for (const id of ids) {
    const l = await getListing(id);
    if (l && l.stockStatus === "pending_approval") out.push(l);
  }
  return out;
}

/**
 * Atomically-ish reserve one unit for purchase. Returns false if sold out
 * or not available (handles concurrent buyers on best-effort single-process).
 */
export async function reserveOneUnit(listingId: string): Promise<Listing | null> {
  const l = await getListing(listingId);
  if (!l || l.stockStatus !== "available" || l.quantity < 1) return null;
  l.quantity -= 1;
  if (l.quantity <= 0) {
    l.quantity = 0;
    l.stockStatus = "sold_out";
  }
  const { nowIso } = await import("./clock.js");
  l.updatedAt = nowIso();
  await saveListing(l);
  return l;
}

/** Restore one unit (e.g. cancelled order). */
export async function restoreOneUnit(listingId: string): Promise<void> {
  const l = await getListing(listingId);
  if (!l) return;
  l.quantity += 1;
  if (l.stockStatus === "sold_out" || l.stockStatus === "reserved") {
    l.stockStatus = "available";
  }
  const { nowIso } = await import("./clock.js");
  l.updatedAt = nowIso();
  await saveListing(l);
}

// ── orders ─────────────────────────────────────────────────────────

export async function getOrder(id: string): Promise<Order | undefined> {
  return getJson<Order>(K.order(id));
}

export async function saveOrder(order: Order): Promise<void> {
  const existing = await getOrder(order.id);
  await setJson(K.order(order.id), order);
  if (!existing) {
    const all = (await getJson<string[]>(K.orderIndex)) ?? [];
    if (!all.includes(order.id)) {
      all.push(order.id);
      await setJson(K.orderIndex, all);
    }
    const uo = (await getJson<string[]>(K.userOrders(order.buyerTelegramId))) ?? [];
    if (!uo.includes(order.id)) {
      uo.push(order.id);
      await setJson(K.userOrders(order.buyerTelegramId), uo);
    }
  }
}

export async function listOrderIds(): Promise<string[]> {
  return (await getJson<string[]>(K.orderIndex)) ?? [];
}

export async function allOrders(): Promise<Order[]> {
  const ids = await listOrderIds();
  const out: Order[] = [];
  for (const id of ids) {
    const o = await getOrder(id);
    if (o) out.push(o);
  }
  return out;
}

export async function ordersForBuyer(tgId: number): Promise<Order[]> {
  const ids = (await getJson<string[]>(K.userOrders(tgId))) ?? [];
  const out: Order[] = [];
  for (const id of ids) {
    const o = await getOrder(id);
    if (o) out.push(o);
  }
  return out;
}

export async function openOrders(): Promise<Order[]> {
  const all = await allOrders();
  return all.filter((o) =>
    ["awaiting_payment", "payment_sent", "verified", "disputed"].includes(o.status),
  );
}

// ── admin messages ─────────────────────────────────────────────────

export async function getMessage(id: string): Promise<AdminMessage | undefined> {
  return getJson<AdminMessage>(K.msg(id));
}

export async function saveMessage(msg: AdminMessage): Promise<void> {
  const existing = await getMessage(msg.id);
  await setJson(K.msg(msg.id), msg);
  if (!existing) {
    const all = (await getJson<string[]>(K.msgIndex)) ?? [];
    if (!all.includes(msg.id)) {
      all.push(msg.id);
      await setJson(K.msgIndex, all);
    }
  }
}

export async function openMessages(): Promise<AdminMessage[]> {
  const ids = (await getJson<string[]>(K.msgIndex)) ?? [];
  const out: AdminMessage[] = [];
  for (const id of ids) {
    const m = await getMessage(id);
    if (m && m.status === "open") out.push(m);
  }
  return out;
}

export async function allMessages(): Promise<AdminMessage[]> {
  const ids = (await getJson<string[]>(K.msgIndex)) ?? [];
  const out: AdminMessage[] = [];
  for (const id of ids) {
    const m = await getMessage(id);
    if (m) out.push(m);
  }
  return out;
}
