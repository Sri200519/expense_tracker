import {
  applyPersonalReview,
  createManualExpense,
  createTrackingExpense,
  ensureExpenseSchema,
  excludeExpense,
  listBudgetExpenses,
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
import { computeSplit, extractSplit, parseStandaloneOwed, parseStandaloneSettlement } from "./lib/owed.mjs"
import { parseManualExpense } from "./lib/manual-expense.mjs"
import { parseTrackingMessage, parseTrackingReply, trackingStatus, withStatus } from "./lib/tracking.mjs"
import { creditProgramById, creditUsedMap, expectedAmexCredit } from "./lib/amex-credits.mjs"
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
      spentFor: null, spentForProvided: false, split: null, settled: true, creditProgramId: null,
    }
  }
  // Amex credit keyword, e.g. "all ❤️ resy" for a Resy restaurant charge
  // (the merchant name alone does not reveal it).
  let creditProgramId = null
  let withoutCredit = raw
  const creditMatch = raw.match(/\b(resy|grubhub|dunkin)\b/i)
  if (creditMatch) {
    creditProgramId =
      creditMatch[1].toLowerCase() === "resy"
        ? "resy"
        : creditMatch[1].toLowerCase() === "grubhub"
          ? "dining"
          : "dunkin"
    withoutCredit = raw.replace(creditMatch[0], " ").trim()
  }
  const splitResult = extractSplit(withoutCredit)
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
    creditProgramId,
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
      // Tracking-only entries: "want 80 🤡 shoes" (24h wishlist),
      // "refund 42 amazon", "date 60 dinner friday" (planned ❤️ date).
      const tracking = parseTrackingMessage(message.text)
      if (tracking) {
        if (cashMessageIds.has(message.message_id)) {
          await sendTelegramConfirmation("That was already saved.", message.message_id)
          continue
        }
        const isWishlist = tracking.kind === "Wishlist"
        const isRefund = tracking.kind === "Refund"
        const label = isWishlist ? tracking.item : isRefund ? tracking.merchant : tracking.idea
        const page = await createTrackingExpense({
          source: tracking.kind,
          date: todayString(),
          merchant: label.replace(/\b\w/g, (letter) => letter.toUpperCase()),
          amount: tracking.amount,
          category: tracking.kind === "DatePlan" ? "Food" : "Other",
          spentFor: isWishlist ? tracking.spentFor : tracking.kind === "DatePlan" ? "Anvi" : null,
          telegramUserMessageId: message.message_id,
          notes: "status:waiting",
        })
        cashMessageIds.add(message.message_id)
        pagesByMessageId.set(message.message_id, page)
        await sleep(WRITE_DELAY_MS)
        const confirmation = await sendTelegramConfirmation(
          isWishlist
            ? `⏳ Wishlist: $${tracking.amount.toFixed(2)} ${label} (${spentForLabel(tracking.spentFor)}). ` +
              `I'll check back tomorrow before it counts. Reply bought to log it, or skip to drop it.`
            : isRefund
              ? `↩️ Watching for a $${tracking.amount.toFixed(2)} refund from ${label}. ` +
                `I'll tell you when it lands and nag after 14 days. Reply got it or cancel.`
              : `❤️ Planned date: $${tracking.amount.toFixed(2)} ${label}. ` +
                `Reply done (or done 55 with the actual) after, or cancel.`,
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
      // Standalone outside owe: "owes kush 5" / "kush owes me 5".
      const standaloneOwed = parseStandaloneOwed(message.text)
      if (standaloneOwed) {
        if (cashMessageIds.has(message.message_id)) {
          await sendTelegramConfirmation("That was already saved.", message.message_id)
          continue
        }
        const page = await createManualExpense({
          date: todayString(),
          merchant: standaloneOwed.reason ? `${standaloneOwed.owedBy} owes you · ${standaloneOwed.reason}` : `${standaloneOwed.owedBy} owes you`,
          amount: 0,
          category: "Other",
          spentFor: "Friends",
          owed: standaloneOwed,
          telegramUserMessageId: message.message_id,
        })
        cashMessageIds.add(message.message_id)
        pagesByMessageId.set(message.message_id, page)
        await sleep(WRITE_DELAY_MS)
        const confirmation = await sendTelegramConfirmation(
          `🤞 Tracked: ${standaloneOwed.owedBy} owes you $${standaloneOwed.owedAmount.toFixed(2)}${standaloneOwed.reason ? ` for ${standaloneOwed.reason}` : ""}. ` +
            `It settles automatically on a matching Venmo payment, or reply settled to this message. Reply 0 to remove.`,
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
      // Standalone settlement: "settled kush 5" / "kush paid me 5".
      const settlement = parseStandaloneSettlement(message.text)
      if (settlement) {
        const outstanding = (await listBudgetExpenses())
          .filter(
            (entry) =>
              entry.owedStatus === "Outstanding" &&
              entry.owedAmount > 0 &&
              (entry.owedBy || "").toLowerCase() === settlement.owedBy.toLowerCase(),
          )
          .sort((a, b) => String(a.date).localeCompare(String(b.date)))
        if (outstanding.length === 0) {
          await sendTelegramConfirmation(
            `Nothing outstanding is tracked for ${settlement.owedBy}. Add one with "owes ${settlement.owedBy.toLowerCase()} 5".`,
            message.message_id,
          )
          continue
        }
        const target =
          (settlement.amount !== null &&
            outstanding.find((entry) => Math.abs(entry.owedAmount - settlement.amount) < 0.005)) ||
          outstanding[0]
        if (settlement.amount !== null && settlement.amount < target.owedAmount - 0.005) {
          const remaining = Math.round((target.owedAmount - settlement.amount) * 100) / 100
          await updateExpense(target.id, { "Owed Amount": { number: remaining } })
          await sleep(WRITE_DELAY_MS)
          await sendTelegramConfirmation(
            `🤞 ${settlement.owedBy} paid $${settlement.amount.toFixed(2)} — $${remaining.toFixed(2)} still owed on ${target.merchant || "that entry"}.`,
            message.message_id,
          )
        } else {
          await settleOwed(
            target.id,
            target.notes || "",
            `Owed $${target.owedAmount.toFixed(2)} marked settled from Telegram (standalone).`,
          )
          await sleep(WRITE_DELAY_MS)
          const stillOwed = outstanding
            .filter((entry) => entry.id !== target.id)
            .reduce((sum, entry) => sum + entry.owedAmount, 0)
          await sendTelegramConfirmation(
            `✅ Settled: ${settlement.owedBy} paid back $${target.owedAmount.toFixed(2)} (${target.merchant || "owed entry"}).` +
              (stillOwed > 0 ? ` $${stillOwed.toFixed(2)} still outstanding from ${settlement.owedBy}.` : ""),
            message.message_id,
          )
        }
        processed += 1
        continue
      }
      // Standalone message: cash/manual expense, e.g. "12 🤡 cash coffee".
      const manual = parseManualExpense(message.text)
      if (!manual) {
        await sendTelegramConfirmation(
          `Reply to a transaction with e.g. 12 🤡, add cash (12 🤡 cash coffee), wishlist (want 80 🤡 shoes), refund watch (refund 42 amazon), plan a date (date 60 dinner), track an owe (owes kush 5), or settle one (settled kush 5). Tags: ${spentForNames()}.`,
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
          `${manualSplit.owedAmount > 0 ? `. $${manualSplit.owedAmount.toFixed(2)} owed back to you${manualSplit.owedBy ? ` by ${manualSplit.owedBy}` : ""}.` : "."}` +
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

    const pageSource = pageSelect(page.properties?.Source)
    if (["Wishlist", "Refund", "DatePlan"].includes(pageSource)) {
      const reply = parseTrackingReply(message.text)
      const merchant = pageText(page.properties?.Merchant) || "item"
      const plannedAmount = pageNumber(page.properties?.["Total Amount"]) || 0
      const notes = pageText(page.properties?.Notes)
      if (!reply) {
        await sendTelegramConfirmation(
          pageSource === "Wishlist"
            ? "Reply bought to log it as an expense, or skip to drop it."
            : pageSource === "Refund"
              ? "Reply got it when the refund lands, or cancel to stop watching."
              : "Reply done (or done 55 with the actual amount), or cancel.",
          message.message_id,
        )
        continue
      }
      if (reply.action === "bought" && pageSource === "Wishlist") {
        await updateExpense(page.id, {
          Excluded: { checkbox: false },
          Source: { select: { name: "Manual" } },
          Date: { date: { start: todayString() } },
          Notes: { rich_text: [{ type: "text", text: { content: withStatus(notes, "bought") } }] },
        })
        await sendTelegramConfirmation(
          `Logged $${plannedAmount.toFixed(2)} for ${merchant}. Enjoy — you waited on it.`,
          message.message_id,
        )
      } else if (reply.action === "done" && pageSource === "DatePlan") {
        const actual = reply.amount || plannedAmount
        await updateExpense(page.id, {
          "Total Amount": { number: actual },
          Excluded: { checkbox: false },
          Source: { select: { name: "Manual" } },
          Date: { date: { start: todayString() } },
          "Spent For": { select: { name: "Anvi" } },
          Notes: { rich_text: [{ type: "text", text: { content: withStatus(notes, "done") } }] },
        })
        await sendTelegramConfirmation(
          `❤️ Date logged: $${actual.toFixed(2)} for ${merchant}${reply.amount && reply.amount !== plannedAmount ? ` (planned $${plannedAmount.toFixed(2)})` : ""}.`,
          message.message_id,
        )
      } else if (reply.action === "received" && pageSource === "Refund") {
        await updateExpense(page.id, {
          Notes: { rich_text: [{ type: "text", text: { content: withStatus(notes, "received") } }] },
        })
        await sendTelegramConfirmation(
          `↩️ Refund received: $${plannedAmount.toFixed(2)} from ${merchant}. Case closed.`,
          message.message_id,
        )
      } else if (["skip", "cancel"].includes(reply.action)) {
        await updateExpense(page.id, {
          Notes: { rich_text: [{ type: "text", text: { content: withStatus(notes, reply.action === "skip" ? "skipped" : "cancelled") } }] },
        })
        await sendTelegramConfirmation(
          pageSource === "Wishlist"
            ? `Skipped ${merchant} — $${plannedAmount.toFixed(2)} stays in your pocket.`
            : `Stopped tracking ${merchant}.`,
          message.message_id,
        )
      } else {
        await sendTelegramConfirmation("That reply does not apply to this entry.", message.message_id)
        continue
      }
      processed += 1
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
    // Amex statement credit: predicted at sync, or named in the reply
    // ("all ❤️ resy"). "all" and splits are statement amounts, so the
    // credit comes off your share; a plain amount you type is taken as
    // the net you actually paid.
    let credit = null
    const storedCredit = pageNumber(page.properties?.["Expected Credit"]) || 0
    const storedProgram = creditProgramById(pageText(page.properties?.["Credit Program"]))
    if (parsed.creditProgramId && parsed.creditProgramId !== storedProgram?.id) {
      const used = creditUsedMap(
        pages
          .filter((entry) => entry.id !== page.id)
          .map((entry) => ({
            creditProgram: pageText(entry.properties?.["Credit Program"]) || null,
            expectedCredit: pageNumber(entry.properties?.["Expected Credit"]) || 0,
            date: entry.properties?.Date?.date?.start || "",
          })),
      )
      credit = expectedAmexCredit({
        merchant: pageText(page.properties?.Merchant),
        amount: splitResult.share,
        date: page.properties?.Date?.date?.start || todayString(),
        itemLabel: "American Express",
        usedByPeriod: used,
        programId: parsed.creditProgramId,
      })
    } else if (storedProgram && storedCredit > 0) {
      credit = { program: storedProgram, credit: Math.min(storedCredit, splitResult.share) }
    }
    const applyCredit = Boolean(credit && credit.credit > 0 && (parsed.useFullAmount || parsed.split || parsed.creditProgramId))
    const amount = applyCredit
      ? Math.max(Math.round((splitResult.share - credit.credit) * 100) / 100, 0)
      : splitResult.share
    const owed = parsed.split ? splitResult : null
    const netZeroByCredit = amount === 0 && applyCredit

    if (amount <= 0 && !netZeroByCredit) {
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
    await applyPersonalReview(page.id, amount, parsed.category, notes, parsed.spentFor, owed, applyCredit ? credit : null)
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
        `${applyCredit ? ` (net after $${credit.credit.toFixed(2)} Amex ${credit.program.label} credit)` : ""}` +
        `${owed?.owedAmount > 0 ? `. $${owed.owedAmount.toFixed(2)} owed back to you${owed.owedBy ? ` by ${owed.owedBy}` : ""} — reply settled when paid.` : "."}`,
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
