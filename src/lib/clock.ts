/**
 * Injectable clock seam — every schedule, "today", expiry, and timestamp
 * decision routes through now() so tests can freeze time.
 */

let _now: () => number = () => Date.now();

/** Current wall-clock ms. Override with setNow for tests. */
export function now(): number {
  return _now();
}

/** Override the clock (tests). Pass nothing to restore real time. */
export function setNow(fn?: () => number): void {
  _now = fn ?? (() => Date.now());
}

/** ISO timestamp from the injectable clock. */
export function nowIso(): string {
  return new Date(now()).toISOString();
}
