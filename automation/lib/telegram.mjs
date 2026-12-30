import { telegramConfig } from "./config.mjs"
import { categoryNames } from "./categories.mjs"
import { spentForNames } from "./spent-for.mjs"

async function telegramRequest(method, body, { optional = false } = {}) {
  const config = telegramConfig({ optional })
  if (!config) return null

  const response = await fetch(`https://api.telegram.org/bot${config.botToken}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = await response.json()
  if (!response.ok || !data.ok) {
    throw new Error(`Telegram ${method} failed: ${data.description || `HTTP ${response.status}`}`)
  }
  return data.result
}

export async function sendTransactionReview({
  merchant,
  amount,
  itemLabel,
  date,
  category,
  categoryNeedsReview,
  learnedLabel = null,
  credit = null,
}) {
  const config = telegramConfig({ optional: true })
  if (!config) return null

  // Only posted transactions reach this point (pending ones are held back in
  // sync-transactions.mjs), so each charge produces exactly one prompt.
  const sign = amount < 0 ? "-$" : "$"
  const displayedAmount = `${sign}${Math.abs(amount).toFixed(2)}`
  const text = [
    `New posted transaction: ${merchant}`,
    `${itemLabel} • ${date} • ${displayedAmount}`,
    `Category: ${category}${categoryNeedsReview ? " (please confirm)" : ""}`,
    ...(learnedLabel ? [`Learned from past charges: ${learnedLabel} — just reply your amount.`] : []),
    ...(credit && credit.credit > 0
      ? [`💳 Amex ${credit.program.label} credit: -$${credit.credit.toFixed(2)} expected, so net $${credit.net.toFixed(2)}. Reply all + tag to confirm the net amount.`]
      : credit
        ? [`💳 Amex ${credit.program.label} credit already used up this period, so this one is full price.`]
        : []),
    "",
    "Reply with your amount and who it was for:",
    spentForNames(),
    categoryNeedsReview
      ? "I am not confident about the category, so add it too: amount tag | category"
      : "To correct the category, use: amount tag | category",
    categoryNeedsReview
      ? `Examples: 12 🤡 | Groceries, all ❤️ | Food\nCategories: ${categoryNames().join(", ")}`
      : "Examples: 12 🤡, all ❤️, 12.50 friends, 0, or 12 😬 | Groceries",
  ].join("\n")

  return telegramRequest("sendMessage", { chat_id: config.chatId, text })
}

export async function sendTelegramMessage(text) {
  const { chatId } = telegramConfig({ optional: false })
  return telegramRequest("sendMessage", { chat_id: chatId, text })
}

export async function getTelegramUpdates() {
  const config = telegramConfig({ optional: false })
  return telegramRequest("getUpdates", {
    timeout: 0,
    limit: 100,
    allowed_updates: ["message"],
  })
}

export async function acknowledgeTelegramUpdates(lastUpdateId) {
  if (lastUpdateId === undefined || lastUpdateId === null) return
  await telegramRequest("getUpdates", {
    offset: lastUpdateId + 1,
    timeout: 0,
    limit: 1,
    allowed_updates: ["message"],
  })
}

export async function sendTelegramConfirmation(text, replyToMessageId) {
  const { chatId } = telegramConfig({ optional: false })
  return telegramRequest("sendMessage", {
    chat_id: chatId,
    text,
    reply_parameters: { message_id: replyToMessageId, allow_sending_without_reply: true },
  })
}

export function configuredTelegramChatId() {
  return String(telegramConfig({ optional: false }).chatId)
}

export async function sendAutoSavedConfirmation({ merchant, amount, category, spentForLabel: label, credit = null }) {
  const config = telegramConfig({ optional: true })
  if (!config) return null
  const text = [
    `Auto-saved: ${merchant} — $${Math.abs(amount).toFixed(2)}${credit && credit.credit > 0 ? ` net (after $${credit.credit.toFixed(2)} Amex ${credit.program.label} credit)` : ""}`,
    `${label} · ${category} (learned from your past reviews)`,
    "Reply with a different amount/tag to correct it, 40 🤞 split if friends owe part, or 0 to remove.",
  ].join("\n")
  return telegramRequest("sendMessage", { chat_id: config.chatId, text })
}
