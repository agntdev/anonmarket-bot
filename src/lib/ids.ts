/** Short, unique ids for durable records (WebCrypto — Workers-safe). */
export function newId(prefix: string): string {
  const hex = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  return `${prefix}_${hex}`;
}

/** Anonymous seller token shown to buyers (not a Telegram id). */
export function newAnonToken(): string {
  return `anon_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
}
