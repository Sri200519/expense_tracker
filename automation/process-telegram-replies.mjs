import {
  applyPersonalReview,
  createManualExpense,
  ensureExpenseSchema,
  excludeExpense,
  listTelegramExpenses,
  settleOwed,
  updateExpense,
  pageCheckbox,
  pageNumber,
  pageSelect,
  pageText,
  telegramMessageId,
} from "./lib/notion.mjs"
import { pathToFileURL } from "node:url"
import { categoryNames } from "./lib/categories.mjs"
import { extractSpentFor, spentForLabel, spentForNames } from "./lib/spent-for.mjs"
import { computeSplit, extractSplit } from "./lib/owed.mjs"
import { parseManualExpense } from "./lib/manual-expense.mjs"
import {
  acknowledgeTelegramUpdates,
  configuredTelegramChatId,
  getTelegramUpdates,
  sendTelegramConfirmation,
} from "./lib/telegram.mjs"

const WRITE_DELAY_MS = 350
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

export function parseAmount(text) {
  const normalized = String(text || "").trim().replace(/[$,]/g, "")
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null
  const amount = Number(normalized)
  return Number.isFinite(amount) ? amount : null
}

export function normalizeCategory(value) {
  const wanted = String(value || "").trim().toLowerCase()
  return categoryNames().find((category) => category.toLowerCase() === wanted) || null
}

/**
 * Reply grammar (the spent-for emoji/word may appear anywhere):
 *   12 🤡        🤡 12        12🤡         12 me
 *   all ❤️       12.50 friends           12 😬 | Groceries
 *   12 | Food 🤞   🤞 | 12 | Food        all | groceries ❤️
 *   🤡           (tag only: keep the amount already saved)
 *   12           all          12 | Groceries   (older forms still work)
 */
export function parseReviewReply(text) {
  const raw = String(text || "").trim()
  if (!raw) return null

  if (/^(settled|paid)$/i.test(raw)) {
    return {
      amount: null, useFullAmount: false, amountProvided: false,
      categoryProvided: false, category: null,
      spentFor: null, spentForProvided: false, split: null, settled: true,
    }
  }
  const splitResult = extractSplit(raw)
  if (!splitResult) return null

  // Pull the spent-for tag out first, wherever it sits in the message, so
  // the rest of the grammar only has to deal with amount + category.
  let spentFor = null
  let remainder = splitResult.rest
  const extracted = extractSpentFor(remainder)
  if (extracted) {
    spentFor = extracted.spentFor
    remainder = extracted.rest
    // A second, different tag makes the reply ambiguous.
    const second = extractSpentFor(remainder)
    if (second && second.spentFor !== spentFor) return null
    if (second) remainder = second.rest
  }

  // Filler words around a word tag ("12 for me", "20 with friends").
  remainder = remainder.replace(/\b(for|with)\b/gi, " ")
  const parts = remainder
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length > 2) return null

  let amount = null
  let useFullAmount = false
  let amountProvided = false
  let category = null
  let categoryProvided = false

  for (const part of parts) {
    if (part.toLowerCase() === "all") {
      if (amountProvided) return null
      useFullAmount = true
      amountProvided = true
      continue
    }
    const parsedAmount = parseAmount(part)
    if (parsedAmount !== null) {
      if (amountProvided) return null
      amount = parsedAmount
      amountProvided = true
      continue
    }
    // Anything else is treated as a category attempt, so an unknown one can
    // be reported back instead of silently ignored. A category may also be
    // space-separated after the amount ("12 food") once the tag is removed.
    const words = part.split(/\s+/)
    if (words.length === 2 && !amountProvided) {
      const leadingAmount = parseAmount(words[0])
      const trailingAmount = parseAmount(words[1])
      if (leadingAmount !== null || trailingAmount !== null || words[0].toLowerCase() === "all") {
        if (words[0].toLowerCase() === "all") {
          useFullAmount = true
          amountProvided = true
          categoryProvided = true
          category = normalizeCategory(words[1])
          continue
        }
        amount = leadingAmount ?? trailingAmount
        amountProvided = true
        categoryProvided = true
        category = normalizeCategory(leadingAmount !== null ? words[1] : words[0])
        continue
      }
    }
    if (categoryProvided) return null
    // Categories are single words; multi-word leftovers are not a reply
    // this grammar understands.
    if (words.length > 1) return null
    categoryProvided = true
    category = normalizeCategory(part)
  }

  if (!amountProvided && !spentFor && !categoryProvided) return null
  if (splitResult.split && !amountProvided && !useFullAmount) return null
  return {
    amount,
    useFullAmount,
    amountProvided,
    categoryProvided,
    category,
    spentFor,
    spentForProvided: Boolean(spentFor),
    split: splitResult.split,
    settled: false,
  }
}

function todayString() {
  const timeZone = process.env.EXPENSE_TIME_ZONE || "America/New_York"
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

async function main() {
  const updates = await getTelegramUpdates()
  if (!updates.length) {
    console.log("No Telegram replies to process")
    return
  }

  await ensureExpenseSchema()
  const pages = await listTelegramExpenses()
  const pagesByMessageId = new Map(
    pages.flatMap((page) => {
      const ids = [
        telegramMessageId(page),
        pageNumber(page.properties?.["Telegram User Message ID"]),
      ].filter(Boolean)
      return ids.map((messageId) => [messageId, page])
    }),
  )
  const cashMessageIds = new Set(
    pages
      .map((page) => pageNumber(page.properties?.["Telegram User Message ID"]))
      .filter(Boolean),
  )
  const allowedChatId = configuredTelegramChatId()
  let processed = 0
  let lastUpdateId

  for (const update of updates) {
    lastUpdateId = Math.max(lastUpdateId ?? update.update_id, update.update_id)
    const message = update.message
    if (!message || String(message.chat?.id) !== allowedChatId) continue

    const repliedToId = message.reply_to_message?.message_id
    if (!repliedToId) {
      // Standalone message: cash/manual expense, e.g. "12 🤡 cash coffee".
      const manual = parseManualExpense(message.text)
      if (!manual) {
        await sendTelegramConfirmation(
          `Reply to a transaction with e.g. 12 🤡, or add cash by messaging e.g. 12 🤡 cash coffee. Tags: ${spentForNames()}.`,
          message.message_id,
        )
        continue
      }
      if (cashMessageIds.has(message.message_id)) {
        await sendTelegramConfirmation("That cash expense was already saved.", message.message_id)
        continue
      }
      const manualSplit = computeSplit(manual.amount, manual.split)
      if (!manualSplit) {
        await sendTelegramConfirmation(
          "That split does not add up. Example: 40 🤞 cash dinner split, or 40 🤞 cash dinner owes 15.",
          message.message_id,
        )
        continue
      }
      const page = await createManualExpense({
        date: todayString(),
        merchant: manual.merchant,
        amount: manualSplit.share,
        category: manual.category,
        spentFor: manual.spentFor,
        owed: manualSplit,
        telegramUserMessageId: message.message_id,
      })
      cashMessageIds.add(message.message_id)
      pagesByMessageId.set(message.message_id, page)
      await sleep(WRITE_DELAY_MS)
      const confirmation = await sendTelegramConfirmation(
        `Saved cash $${manualSplit.share.toFixed(2)} for ${manual.merchant} in ${manual.category}` +
          `${manual.spentFor ? ` — ${spentForLabel(manual.spentFor)}` : ""}` +
          `${manualSplit.owedAmount > 0 ? `. $${manualSplit.owedAmount.toFixed(2)} owed back to you.` : "."}` +
          ` Reply to this message to correct it, or 0 to remove.`,
        message.message_id,
      )
      if (confirmation?.message_id) {
        await updateExpense(page.id, {
          "Telegram Message ID": { number: confirmation.message_id },
        })
        pagesByMessageId.set(confirmation.message_id, page)
      }
      processed += 1
      continue
    }

    const page = pagesByMessageId.get(repliedToId)
    if (!page) {
      await sendTelegramConfirmation("I could not match that reply to a transaction. Please reply to the original transaction message.", message.message_id)
      continue
    }

    const parsed = parseReviewReply(message.text)
    if (!parsed) {
      await sendTelegramConfirmation(
        `Reply with your amount and a tag anywhere in the message, e.g. 12 🤡, all ❤️, or 12 😬 | Groceries. Tags: ${spentForNames()}.`,
        message.message_id,
      )
      continue
    }

    if (parsed.settled) {
      const owedAmount = pageNumber(page.properties?.["Owed Amount"]) || 0
      if (pageSelect(page.properties?.["Owed Status"]) !== "Outstanding" || owedAmount <= 0) {
        await sendTelegramConfirmation("Nothing is marked as owed on this charge.", message.message_id)
        continue
      }
      await settleOwed(
        page.id,
        pageText(page.properties?.Notes),
        `Owed $${owedAmount.toFixed(2)} marked settled from Telegram.`,
      )
      page.properties["Owed Status"] = { select: { name: "Settled" } }
      await sleep(WRITE_DELAY_MS)
      await sendTelegramConfirmation(
        `Settled: $${owedAmount.toFixed(2)} owed on ${pageText(page.properties?.Merchant) || "this charge"} is paid back.`,
        message.message_id,
      )
      processed += 1
      continue
    }

    if (parsed.categoryProvided && !parsed.category) {
      await sendTelegramConfirmation(
        `Unknown category. Use one of: ${categoryNames().join(", ")}. Example: 12.50 😬 | Groceries`,
        message.message_id,
      )
      continue
    }

    const statementAmount = pageNumber(page.properties?.["Statement Amount"]) ?? 0
    const existingAmount = pageNumber(page.properties?.["Total Amount"])
    // Tag-only reply ("🤡"): keep the amount already saved for this charge.
    if (!parsed.amountProvided && !(existingAmount > 0)) {
      await sendTelegramConfirmation(
        "I need the amount too. Reply with e.g. 12 🤡 (emoji anywhere works).",
        message.message_id,
      )
      continue
    }
    const totalAmount = parsed.useFullAmount
      ? statementAmount
      : parsed.amountProvided
        ? parsed.amount
        : existingAmount
    const splitResult = computeSplit(totalAmount, parsed.split)
    if (!splitResult) {
      await sendTelegramConfirmation(
        "That split does not add up. Example: 40 🤞 split, 40 🤞 split 4, or 40 🤞 owes 15.",
        message.message_id,
      )
      continue
    }
    const amount = splitResult.share
    const owed = parsed.split ? splitResult : null

    if (amount <= 0) {
      if (pageCheckbox(page.properties?.Excluded)) {
        await sendTelegramConfirmation("This transaction is already excluded from your expense sheet.", message.message_id)
        continue
      }
      const notes = pageText(page.properties?.Notes)
      const merchant = pageText(page.properties?.Merchant) || "transaction"
      await excludeExpense(page.id, notes)
      await sleep(WRITE_DELAY_MS)
      await sendTelegramConfirmation(
        `Removed ${merchant} from your visible expense sheet. Credits and refunds are not imported separately.`,
        message.message_id,
      )
      processed += 1
      continue
    }

    const categoryNeedsReview = Boolean(page.properties?.["Category Needs Review"]?.checkbox)
    if (categoryNeedsReview && !parsed.category) {
      const amountExample = parsed.useFullAmount ? "all" : Math.abs(amount).toFixed(2)
      const tagExample = parsed.spentFor ? ` ${spentForLabel(parsed.spentFor).split(" ")[0]}` : " 🤡"
      await sendTelegramConfirmation(
        `I need the category too. Reply to the original transaction with: ${amountExample}${tagExample} | category\nCategories: ${categoryNames().join(", ")}`,
        message.message_id,
      )
      continue
    }

    const existingSpentFor = pageSelect(page.properties?.["Spent For"]) || null
    const effectiveSpentFor = parsed.spentFor || existingSpentFor
    if (
      pageSelect(page.properties?.["Review Status"]) === "Reviewed" &&
      pageNumber(page.properties?.["Total Amount"]) === amount &&
      (!parsed.category || pageSelect(page.properties?.Category) === parsed.category) &&
      (!parsed.spentFor || existingSpentFor === parsed.spentFor) &&
      (!owed || (pageNumber(page.properties?.["Owed Amount"]) || 0) === owed.owedAmount)
    ) {
      await sendTelegramConfirmation(
        `Your $${Math.abs(amount).toFixed(2)} share for this transaction was already saved${effectiveSpentFor ? ` (${spentForLabel(effectiveSpentFor)})` : ""}.`,
        message.message_id,
      )
      continue
    }

    const notes = pageText(page.properties?.Notes)
    await applyPersonalReview(page.id, amount, parsed.category, notes, parsed.spentFor, owed)
    // Keep the in-memory page current so a second reply in the same batch
    // (e.g. amount first, tag second) sees the saved values.
    page.properties["Total Amount"] = { number: amount }
    page.properties["Review Status"] = { select: { name: "Reviewed" } }
    if (parsed.category) page.properties.Category = { select: { name: parsed.category } }
    if (parsed.spentFor) page.properties["Spent For"] = { select: { name: parsed.spentFor } }
    if (owed) {
      page.properties["Owed Amount"] = { number: owed.owedAmount }
      page.properties["Owed Status"] = { select: { name: "Outstanding" } }
    }
    await sleep(WRITE_DELAY_MS)

    const merchant = pageText(page.properties?.Merchant) || "transaction"
    const categoryName = parsed.category || pageSelect(page.properties?.Category)
    await sendTelegramConfirmation(
      `Saved $${Math.abs(amount).toFixed(2)} for ${merchant}` +
        `${categoryName ? ` in ${categoryName}` : ""}` +
        `${effectiveSpentFor ? ` — ${spentForLabel(effectiveSpentFor)}` : `. Tag it by replying e.g. ${Math.abs(amount).toFixed(2)} 🤡`}` +
        `${owed?.owedAmount > 0 ? `. $${owed.owedAmount.toFixed(2)} owed back to you — reply settled when paid.` : "."}`,
      message.message_id,
    )
    processed += 1
  }

  await acknowledgeTelegramUpdates(lastUpdateId)
  console.log(`Processed ${processed} Telegram review replies`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
