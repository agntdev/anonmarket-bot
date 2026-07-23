import {
  inlineButton,
  inlineKeyboard,
  type InlineKeyboardMarkup,
} from "../toolkit/index.js";

export function backRow(
  data = "menu:main",
  label = "Back to menu",
): ReturnType<typeof inlineButton>[] {
  return [inlineButton(label, data)];
}

export function backKeyboard(
  data = "menu:main",
  label = "Back to menu",
): InlineKeyboardMarkup {
  return inlineKeyboard([backRow(data, label)]);
}

export function cancelKeyboard(data = "flow:cancel"): InlineKeyboardMarkup {
  return inlineKeyboard([[inlineButton("Cancel", data)]]);
}
