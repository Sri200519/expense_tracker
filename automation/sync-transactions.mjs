import { categorizeTransactionDecision } from "./lib/categories.mjs"
import { configuredPlaidItems, telegramConfig } from "./lib/config.mjs"
import {
  archiveExpense,
  createExpense,
  ensureExpenseSchema,
  listPlaidExpenses,
  listTelegramExpenses,
  listTrackingExpenses,
  markAutoSaved,
  markNotification,
  markNotificationMissing,
  pageCheckbox,
  pageNumber,
  pageSelect,
  pageText,
  plaidTransactionId,
  settleOwed,
  transactionProperties,
  updateExpense,
} from "./lib/notion.mjs"
import { buildLearnedRules, learnedRuleFor } from "./lib/learned-rules.mjs"
import { matchOwedSettlement } from "./lib/owed.mjs"
import { creditUsedMap, expectedAmexCredit } from "./lib/amex-credits.mjs"
import { matchRefund, withStatus } from "./lib/tracking.mjs"
import { spentForLabel } from "./lib/spent-for.mjs"
import { fetchTransactions } from "./lib/plaid.mjs"
import { sendAutoSavedConfirmation, sendTelegramMessage, sendTransactionReview } from "./lib/telegram.mjs"
import {
  isAllowedAmexCardholder,
  isOnOrAfterImportDate,
  isPendingTransaction,
  isStalePendingPage,
  isVenmoFundingDuplicate,
  shouldIncludeTransaction,
} from "./lib/transaction-filter.mjs"

const DAY_MS = 24 * 60 * 60 * 1000
const WRITE_DELAY_MS = 350

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

function dateString(date) {
  const timeZone = process.env.EXPENSE_TIME_ZONE || "America/New_York"
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function accountMap(accounts) {
  return new Map(accounts.map((account) => [account.account_id, account]))
}

function differs(page, transaction, itemLabel) {
  const properties = page.properties || {}
  const expectedPaymentMethod = itemLabel === "Venmo" ? "Venmo" : "Card"
  return (
    pageNumber(properties["Statement Amount"]) !== transaction.amount ||
    properties.Date?.date?.start !== transaction.date ||
    pageText(properties.Merchant) !== (transaction.merchant_name || transaction.name || "Unknown") ||
    Boolean(properties.Pending?.checkbox) !== Boolean(transaction.pending) ||
    pageText(properties["Plaid Item"]) !== itemLabel ||
    pageSelect(properties["Payment Method"]) !== expectedPaymentMethod
  )
}

async function notifyIfNeeded(page, transaction, itemLabel, category, categoryNeedsReview, learnedRule = null, credit = null) {
  if (isPendingTransaction(transaction)) return false
  if (pageCheckbox(page.properties?.Excluded)) return false
  const existingMessageId = pageNumber(page.properties?.["Telegram Message ID"])
  if (existingMessageId) return false

  if (!telegramConfig({ optional: true })) {
    if (pageSelect(page.properties?.["Review Status"]) !== "Notification not sent") {
      await markNotificationMissing(page.id)
      await sleep(WRITE_DELAY_MS)
    }
    return false
  }

  const message = await sendTransactionReview({
    merchant: transaction.merchant_name || transaction.name || "Unknown",
    amount: transaction.amount,
    itemLabel,
    date: transaction.date,
    category,
    categoryNeedsReview,
    learnedLabel: learnedRule
      ? `${spentForLabel(learnedRule.spentFor)} · ${learnedRule.category}`
      : null,
    credit,
  })
  await markNotification(page.id, message.message_id)
  await sleep(WRITE_DELAY_MS)
  return true
}

async function main() {
  const addedColumns = await ensureExpenseSchema()
  if (addedColumns.length > 0) console.log(`Added Notion fields: ${addedColumns.join(", ")}`)

  const existingPages = await listPlaidExpenses()
  const pagesByTransactionId = new Map(existingPages.map((page) => [plaidTransactionId(page), page]))
  // Amex statement credits already predicted this period, so a second
  // Dunkin' run only gets whatever of the $7 is left.
  const creditUsed = creditUsedMap(
    existingPages.map((page) => ({
      creditProgram: pageText(page.properties?.["Credit Program"]) || null,
      expectedCredit: pageNumber(page.properties?.["Expected Credit"]) || 0,
      date: page.properties?.Date?.date?.start || "",
    })),
  )
  const items = configuredPlaidItems()
  const importStartDate = process.env.PLAID_IMPORT_START_DATE?.trim() || dateString(new Date())
  const amexImportStartDate = process.env.AMEX_IMPORT_START_DATE?.trim() || importStartDate
  if (![importStartDate, amexImportStartDate].every((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))) {
    throw new Error("PLAID_IMPORT_START_DATE and AMEX_IMPORT_START_DATE must use YYYY-MM-DD format")
  }
  const endDate = dateString(new Date())
  const rollingStartDate = dateString(new Date(Date.now() - 45 * DAY_MS))
  const startDateFor = (itemLabel) => {
    const configuredStart = itemLabel === "American Express" ? amexImportStartDate : importStartDate
    return configuredStart > rollingStartDate ? configuredStart : rollingStartDate
  }

  const summary = {
    created: 0,
    updated: 0,
    archivedPending: 0,
    carriedExclusions: 0,
    notified: 0,
    unchanged: 0,
    skippedCardholder: 0,
    skippedPending: 0,
    archivedStalePending: 0,
    autoSaved: 0,
    settledOwed: 0,
  }
  const seenTransactionIds = new Set()

  const learnedRules = buildLearnedRules(
    existingPages
      .filter((page) => pageSelect(page.properties?.["Review Status"]) === "Reviewed")
      .map((page) => ({
        merchant: pageText(page.properties?.Merchant),
        category: pageSelect(page.properties?.Category),
        spentFor: pageSelect(page.properties?.["Spent For"]) || null,
        amount: pageNumber(page.properties?.["Total Amount"]),
        statementAmount: pageNumber(page.properties?.["Statement Amount"]),
      })),
  )
  if (learnedRules.size) console.log(`Learned rules for ${learnedRules.size} merchant(s)`)

  const itemResults = []
  for (const item of items) {
    const startDate = startDateFor(item.label)
    console.log(`Syncing ${item.label} from ${startDate} through ${endDate}`)
    const { accounts, transactions } = await fetchTransactions(item.accessToken, startDate, endDate)
    itemResults.push({ item, accounts, transactions })
  }

  const venmoTransactions = itemResults
    .filter(({ item }) => item.label === "Venmo")
    .flatMap(({ transactions }) => transactions)
    .filter(
      (transaction) =>
        isOnOrAfterImportDate(transaction, importStartDate) && shouldIncludeTransaction(transaction, "Venmo"),
    )

  for (const { item, accounts, transactions } of itemResults) {
    const accountsById = accountMap(accounts)
    const itemImportStartDate = item.label === "American Express" ? amexImportStartDate : importStartDate

    for (const transaction of transactions) {
      seenTransactionIds.add(transaction.transaction_id)
      if (!isOnOrAfterImportDate(transaction, itemImportStartDate)) continue
      if (!isAllowedAmexCardholder(transaction, item.label, process.env.AMEX_ALLOWED_ACCOUNT_OWNER)) {
        summary.skippedCardholder += 1
        continue
      }
      if (!shouldIncludeTransaction(transaction, item.label)) continue
      if (item.label !== "Venmo" && isVenmoFundingDuplicate(transaction, venmoTransactions)) continue
      // Wait until the charge posts: pending authorizations get no Notion
      // row and no Telegram prompt, so the same charge is never announced
      // twice (once pending, once posted).
      if (isPendingTransaction(transaction)) {
        summary.skippedPending += 1
        continue
      }

      // Legacy pending rows (from before pending charges were held back) may
      // already have a Telegram prompt and even a review. Carry both over to
      // the posted row so posting does not trigger a second prompt or lose
      // the amount/category/tag already supplied.
      let inherited = null
      if (transaction.pending_transaction_id) {
        const pendingPage = pagesByTransactionId.get(transaction.pending_transaction_id)
        if (pendingPage && !pendingPage.archived) {
          const pendingProps = pendingPage.properties || {}
          inherited = {
            excluded: pageCheckbox(pendingProps.Excluded),
            telegramMessageId: pageNumber(pendingProps["Telegram Message ID"]),
            reviewed: pageSelect(pendingProps["Review Status"]) === "Reviewed",
            amount: pageNumber(pendingProps["Total Amount"]),
            category: pageSelect(pendingProps.Category) || null,
            spentFor: pageSelect(pendingProps["Spent For"]) || null,
          }
          await archiveExpense(pendingPage.id)
          pendingPage.archived = true
          summary.archivedPending += 1
          await sleep(WRITE_DELAY_MS)
        }
      }
      const inheritedExclusion = Boolean(inherited?.excluded)

      const categoryDecision = categorizeTransactionDecision(transaction)
      const { category, needsReview: categoryNeedsReview } = categoryDecision
      let page = pagesByTransactionId.get(transaction.transaction_id)
      const merchantName = transaction.merchant_name || transaction.name || "Unknown"
      const learnedRule = !page && !inherited ? learnedRuleFor(learnedRules, merchantName) : null
      const autoSave = Boolean(learnedRule?.autoApply)
      const credit = !page
        ? expectedAmexCredit({
            merchant: merchantName,
            amount: transaction.amount,
            date: transaction.date,
            itemLabel: item.label,
            usedByPeriod: creditUsed,
          })
        : null
      if (credit && credit.credit > 0) {
        const key = `${credit.program.id}:${credit.period}`
        creditUsed.set(key, Math.round(((creditUsed.get(key) || 0) + credit.credit) * 100) / 100)
      }

      if (!page) {
        page = await createExpense({
          ...transactionProperties({
            transaction,
            account: accountsById.get(transaction.account_id),
            itemLabel: item.label,
            category:
              inherited?.reviewed && inherited.category
                ? inherited.category
                : learnedRule?.category || category,
            categoryNeedsReview: inherited?.reviewed || learnedRule ? false : categoryNeedsReview,
            excluded: inheritedExclusion,
            spentFor: inherited?.spentFor || learnedRule?.spentFor || null,
            personalAmount: inherited?.reviewed
              ? inherited.amount
              : autoSave
                ? Math.round((transaction.amount - (credit?.credit || 0)) * 100) / 100
                : null,
            expectedCredit: credit,
          }),
          ...(inherited?.telegramMessageId
            ? { "Telegram Message ID": { number: inherited.telegramMessageId } }
            : {}),
          "Review Status": {
            select: {
              name:
                inheritedExclusion || inherited?.reviewed || autoSave
                  ? "Reviewed"
                  : telegramConfig({ optional: true })
                    ? "Awaiting reply"
                    : "Notification not sent",
            },
          },
        })
        pagesByTransactionId.set(transaction.transaction_id, page)
        summary.created += 1
        if (inheritedExclusion) summary.carriedExclusions += 1
        await sleep(WRITE_DELAY_MS)
      } else if (differs(page, transaction, item.label)) {
        const reviewed = pageSelect(page.properties?.["Review Status"]) === "Reviewed"
        const excluded = pageCheckbox(page.properties?.Excluded)
        page = await updateExpense(
          page.id,
          transactionProperties({
            transaction,
            account: accountsById.get(transaction.account_id),
            itemLabel: item.label,
            category: pageSelect(page.properties?.Category) || category,
            categoryNeedsReview: Boolean(page.properties?.["Category Needs Review"]?.checkbox),
            excluded,
            preservePersonalAmount: reviewed,
            includeNotes: false,
          }),
        )
        pagesByTransactionId.set(transaction.transaction_id, page)
        summary.updated += 1
        await sleep(WRITE_DELAY_MS)
      } else {
        summary.unchanged += 1
      }

      try {
        if (autoSave && !pageNumber(page.properties?.["Telegram Message ID"])) {
          const confirmation = await sendAutoSavedConfirmation({
            merchant: merchantName,
            amount: Math.round((transaction.amount - (credit?.credit || 0)) * 100) / 100,
            category: learnedRule.category,
            spentForLabel: spentForLabel(learnedRule.spentFor),
            credit,
          })
          if (confirmation?.message_id) {
            await markAutoSaved(page.id, confirmation.message_id)
            await sleep(WRITE_DELAY_MS)
          }
          summary.autoSaved += 1
        } else if (
          await notifyIfNeeded(
            page,
            transaction,
            item.label,
            learnedRule?.category || category,
            learnedRule ? false : categoryNeedsReview,
            learnedRule,
            credit,
          )
        ) {
          summary.notified += 1
        }
      } catch (error) {
        console.warn(`Notification failed for ${transaction.transaction_id}: ${error.message}`)
      }
    }
  }

  // Incoming Venmo payments settle outstanding who-owes-you entries.
  const incomingVenmo = itemResults
    .filter(({ item }) => item.label === "Venmo")
    .flatMap(({ transactions }) => transactions)
    .filter((transaction) => Number(transaction.amount) < 0 && transaction.date >= importStartDate)
  if (incomingVenmo.length) {
    const telegramPages = await listTelegramExpenses()
    const outstanding = telegramPages
      .filter(
        (page) =>
          pageSelect(page.properties?.["Owed Status"]) === "Outstanding" &&
          (pageNumber(page.properties?.["Owed Amount"]) || 0) > 0,
      )
      .map((page) => ({
        id: page.id,
        owedAmount: pageNumber(page.properties?.["Owed Amount"]),
        date: page.properties?.Date?.date?.start || "",
        merchant: pageText(page.properties?.Merchant),
        notes: pageText(page.properties?.Notes),
      }))
    for (const payment of incomingVenmo) {
      const match = matchOwedSettlement(outstanding, {
        amount: Math.abs(Number(payment.amount)),
        date: payment.date,
        name: payment.name,
      })
      if (!match) continue
      await settleOwed(
        match.id,
        match.notes,
        `Owed $${match.owedAmount.toFixed(2)} settled by Venmo payment ${payment.name || ""} on ${payment.date}.`.trim(),
      )
      outstanding.splice(outstanding.indexOf(match), 1)
      summary.settledOwed += 1
      await sleep(WRITE_DELAY_MS)
      if (telegramConfig({ optional: true })) {
        await sendTelegramMessage(
          `🤞 Settled: $${match.owedAmount.toFixed(2)} owed on ${match.merchant} was paid back via Venmo.`,
        ).catch((error) => console.warn(`Settlement notice failed: ${error.message}`))
      }
    }
  }

  // Incoming card credits settle expected refunds ("refund 42 amazon").
  const incomingCredits = itemResults
    .filter(({ item }) => item.label !== "Venmo")
    .flatMap(({ transactions }) => transactions)
    .filter(
      (transaction) =>
        Number(transaction.amount) < 0 &&
        !transaction.pending &&
        transaction.date >= importStartDate,
    )
  if (incomingCredits.length) {
    const waitingRefunds = (await listTrackingExpenses()).filter(
      (entry) => entry.source === "Refund",
    )
    for (const credit of incomingCredits) {
      const match = matchRefund(waitingRefunds, {
        amount: Math.abs(Number(credit.amount)),
        merchant: credit.merchant_name || credit.name || "",
        date: credit.date,
      })
      if (!match) continue
      await updateExpense(match.id, {
        Notes: {
          rich_text: [
            {
              type: "text",
              text: {
                content: `${withStatus(match.notes, "received")} | Refund landed ${credit.date} via ${credit.merchant_name || credit.name || "card credit"}.`,
              },
            },
          ],
        },
      })
      waitingRefunds.splice(waitingRefunds.indexOf(match), 1)
      summary.refundsReceived = (summary.refundsReceived || 0) + 1
      await sleep(WRITE_DELAY_MS)
      if (telegramConfig({ optional: true })) {
        await sendTelegramMessage(
          `↩️ Refund landed: $${match.amount.toFixed(2)} from ${match.merchant} is back on your card.`,
        ).catch((error) => console.warn(`Refund notice failed: ${error.message}`))
      }
    }
  }

  for (const page of pagesByTransactionId.values()) {
    if (page.archived) continue
    const transactionId = plaidTransactionId(page)
    if (
      isStalePendingPage({
        pending: pageCheckbox(page.properties?.Pending),
        date: page.properties?.Date?.date?.start,
        seenInFeed: seenTransactionIds.has(transactionId),
        today: endDate,
      })
    ) {
      await archiveExpense(page.id)
      page.archived = true
      summary.archivedStalePending += 1
      await sleep(WRITE_DELAY_MS)
    }
  }

  console.log(`Sync complete: ${JSON.stringify(summary)}`)
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
