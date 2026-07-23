/** Durable domain types for Digital Market. */

export type ListingCategory = "service" | "item" | "voucher";

export type StockStatus =
  | "pending_approval"
  | "available"
  | "rejected"
  | "sold_out"
  | "reserved";

export type OrderStatus =
  | "awaiting_payment"
  | "payment_sent"
  | "verified"
  | "completed"
  | "cancelled"
  | "disputed";

export type PaymentMethodKind = "crypto" | "external";

export interface PaymentInstructions {
  kind: PaymentMethodKind;
  /** Crypto wallet address or external payment URL. */
  value: string;
  /** Optional coin/network label or link label. */
  label?: string;
}

export interface UserRecord {
  id: string;
  telegramId: number;
  /** DM chat id captured when they /start — only way to message them later. */
  dmChatId: number;
  email?: string;
  /** Anonymous seller token when they opt not to register. */
  token?: string;
  isAdmin: boolean;
  createdAt: string;
}

export interface Listing {
  id: string;
  title: string;
  description: string;
  category: ListingCategory;
  /** Price as decimal string, e.g. "19.99". */
  price: string;
  currency: string;
  quantity: number;
  /** Optional media file_id or URL (seller-provided). */
  media?: string;
  sellerId: string;
  sellerTelegramId: number;
  stockStatus: StockStatus;
  paymentInstructions: PaymentInstructions;
  /** Whether seller registered with email on this listing. */
  sellerRegistered: boolean;
  createdAt: string;
  updatedAt: string;
  /** Reject reason if stockStatus === rejected. */
  rejectReason?: string;
}

export interface ListingSnapshot {
  id: string;
  title: string;
  description: string;
  category: ListingCategory;
  price: string;
  currency: string;
  sellerId: string;
  paymentInstructions: PaymentInstructions;
}

export interface Order {
  id: string;
  listingSnapshot: ListingSnapshot;
  listingId: string;
  buyerTelegramId: number;
  buyerEmail: string;
  paymentMethod: PaymentMethodKind;
  status: OrderStatus;
  /** Commission rate applied (0–1), default 0.4. */
  commissionRate: number;
  /** Commission amount as decimal string. */
  commissionApplied: string;
  /** Seller net after commission. */
  sellerNet: string;
  createdAt: string;
  updatedAt: string;
  /** Receipt email send status. */
  receiptSent?: boolean;
}

export interface AdminMessage {
  id: string;
  fromTelegramId: number;
  fromRole: "buyer" | "seller" | "user";
  body: string;
  /** Optional linked order or listing. */
  orderId?: string;
  listingId?: string;
  status: "open" | "forwarded" | "closed";
  /** Seller telegram id when admin forwards. */
  forwardedToSellerId?: number;
  createdAt: string;
  updatedAt: string;
}

export interface MarketSettings {
  commissionRate: number;
  /** Bootstrap admin telegram ids (merged with env). */
  adminTelegramIds: number[];
}

export const CATEGORIES: { id: ListingCategory; label: string }[] = [
  { id: "service", label: "Services" },
  { id: "item", label: "Items" },
  { id: "voucher", label: "Vouchers" },
];

export const DEFAULT_COMMISSION = 0.4;
export const DEFAULT_CURRENCY = "USD";

export function categoryLabel(c: ListingCategory): string {
  return CATEGORIES.find((x) => x.id === c)?.label ?? c;
}

export function formatPrice(price: string, currency: string): string {
  return `${price} ${currency}`;
}

export function calcCommission(
  price: string,
  rate: number,
): { commission: string; sellerNet: string } {
  const p = Number(price);
  if (!Number.isFinite(p) || p < 0) {
    return { commission: "0.00", sellerNet: "0.00" };
  }
  const commission = Math.round(p * rate * 100) / 100;
  const sellerNet = Math.round((p - commission) * 100) / 100;
  return {
    commission: commission.toFixed(2),
    sellerNet: sellerNet.toFixed(2),
  };
}

export function isValidEmail(raw: string): boolean {
  const s = raw.trim();
  // Practical email check; temp-mail allowed.
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 254;
}

export function isValidPrice(raw: string): boolean {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n < 1_000_000_000;
}

export function isValidUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}
