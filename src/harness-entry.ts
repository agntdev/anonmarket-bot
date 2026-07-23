import { buildBot } from "./bot.js";
import { _resetStoreForTests } from "./lib/store.js";

// The Tests-gate harness imports THIS module and calls makeBot() with no args,
// replaying dialog specs tokenlessly (it fakes the Bot API transport — no real
// Telegram call is made). The token is a placeholder for replay. The agntdev-ci
// orchestrator points AGNTDEV_BOT_MODULE at the compiled dist/harness-entry.js.
export async function makeBot() {
  // Deterministic admin for dialog specs (default harness user id is 1).
  // Production sets ADMIN_TELEGRAM_IDS or uses ADMIN_INVITE_CODE deep link.
  if (!process.env.ADMIN_TELEGRAM_IDS) {
    process.env.ADMIN_TELEGRAM_IDS = "1";
  }
  // Fresh durable store per spec so dialogs don't leak listings/orders.
  _resetStoreForTests();
  return buildBot(process.env.BOT_TOKEN ?? "harness-test-token");
}
