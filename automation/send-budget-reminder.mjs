import {
  computeAnviSummary,
  computeBudgetSummary,
  computeWeeklyDigest,
  formatAnviSummary,
  formatBudgetReminder,
  formatWeeklyDigest,
} from "./lib/budgets.mjs"
import {
  ensureExpenseSchema,
  getReminderMarker,
  listBudgetExpenses,
  listPlaidExpenses,
  listTrackingExpenses,
  markNotification,
  pageCheckbox,
  pageNumber,
  pageSelect,
  pageText,
  setReminderMarker,
} from "./lib/notion.mjs"
import { sendTelegramMessage, sendTransactionReview } from "./lib/telegram.mjs"
import { formatOwedCatchup, formatQueueHeader, selectAwaitingQueue } from "./lib/awaiting-queue.mjs"
import { creditProgramById } from "./lib/amex-credits.mjs"
import { daysBetween, trackingStatus } from "./lib/tracking.mjs"

function todayString() {
  const timeZone = process.env.EXPENSE_TIME_ZONE || "America/New_York"
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

const money = (value) => `$${Number(value).toFixed(2)}`

function trackingSections(tracking, today, summary) {
  const waiting = tracking.filter((entry) => trackingStatus(entry.notes) === "waiting")
  const lines = []

  // Wishlist: check back the next day (24h wait) before it can be bought.
  const wishlistDue = waiting.filter(
    (entry) => entry.source === "Wishlist" && daysBetween(entry.date, today) >= 1,
  )
  if (wishlistDue.length) {
    lines.push("", "⏳ Wishlist check — still want these? Reply bought or skip on the original message:")
    for (const entry of wishlistDue) {
      const fits =
        entry.spentFor === "Me"
          ? entry.amount <= summary.me.remaining
            ? ` (fits your ${money(summary.me.remaining)} 🤡 left)`
            : ` (over your ${money(summary.me.remaining)} 🤡 left)`
          : ""
      lines.push(`• ${money(entry.amount)} ${entry.merchant}${fits}`)
    }
  }

  // Refunds: nag once they have been missing 14+ days.
  const staleRefunds = waiting.filter(
    (entry) => entry.source === "Refund" && daysBetween(entry.date, today) >= 14,
  )
  if (staleRefunds.length) {
    lines.push("", "↩️ Refunds still missing (14+ days):")
    for (const entry of staleRefunds) {
      lines.push(
        `• ${money(entry.amount)} from ${entry.merchant} — expected since ${entry.date}. Reply got it or cancel on the original message.`,
      )
    }
  }

  // Planned dates: show what is coming up against ❤️ actuals.
  const plannedDates = waiting.filter((entry) => entry.source === "DatePlan")
  if (plannedDates.length) {
    const plannedTotal = plannedDates.reduce((sum, entry) => sum + entry.amount, 0)
    lines.push("", `❤️ Planned dates: ${money(plannedTotal)} across ${plannedDates.length}:`)
    for (const entry of plannedDates) {
      lines.push(`• ${money(entry.amount)} ${entry.merchant} (planned ${entry.date})`)
    }
  }

  return lines
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Weekly queue (Sundays): re-push charges still awaiting a reply as fresh
// Telegram prompts so each can be answered. Dedupe marker keeps the backup
// cron from sending the queue twice in one week. --queue forces it any day.
async function resendAwaitingQueue(today) {
  const marker = await getReminderMarker("weekly-awaiting-queue")
  const manualRun = process.env.GITHUB_EVENT_NAME === "workflow_dispatch"
  if (marker?.value === today && process.env.FORCE_SEND !== "1" && !manualRun) {
    console.log(`Weekly awaiting queue already sent today (${today}); skipping.`)
    return
  }
  const pages = await listPlaidExpenses()
  const entries = pages.map((page) => ({
    page,
    date: page.properties?.Date?.date?.start || "",
    reviewStatus: pageSelect(page.properties?.["Review Status"]),
    excluded: pageCheckbox(page.properties?.Excluded),
    pending: pageCheckbox(page.properties?.Pending),
  }))
  const { queue, total } = selectAwaitingQueue(entries)
  const owedCatchup = formatOwedCatchup(await listBudgetExpenses())
  if (!total && !owedCatchup) {
    console.log("Weekly awaiting queue: nothing awaiting reply, nobody owes anything.")
    await setReminderMarker("weekly-awaiting-queue", today, today)
    return
  }
  if (total) await sendTelegramMessage(formatQueueHeader(total, queue.length))
  if (owedCatchup) await sendTelegramMessage(owedCatchup)
  for (const entry of queue) {
    const page = entry.page
    const expectedCredit = pageNumber(page.properties?.["Expected Credit"]) || 0
    const program = creditProgramById(pageText(page.properties?.["Credit Program"]))
    const statementAmount = pageNumber(page.properties?.["Statement Amount"]) ?? 0
    const message = await sendTransactionReview({
      merchant: pageText(page.properties?.Merchant) || "Unknown",
      amount: statementAmount,
      itemLabel: pageText(page.properties?.["Plaid Item"]) || "Card",
      date: entry.date,
      category: pageSelect(page.properties?.Category) || "Other",
      categoryNeedsReview: pageCheckbox(page.properties?.["Category Needs Review"]),
      credit:
        program && expectedCredit > 0
          ? { program, credit: expectedCredit, net: Math.round((statementAmount - expectedCredit) * 100) / 100 }
          : null,
    })
    if (message?.message_id) await markNotification(page.id, message.message_id)
    await sleep(400)
  }
  await setReminderMarker("weekly-awaiting-queue", today, today)
  console.log(`Weekly awaiting queue sent: ${queue.length} of ${total} awaiting charges.`)
}

async function main() {
  await ensureExpenseSchema()
  const today = todayString()
  const expenses = await listBudgetExpenses()
  const tracking = await listTrackingExpenses()
  const summary = computeBudgetSummary(expenses, today)
  const sections = [formatBudgetReminder(summary)]

  const trackingLines = trackingSections(tracking, today, summary)
  if (trackingLines.length) sections.push(trackingLines.join("\n").trim())

  // Sunday: weekly digest + forecast, and the ❤️ Anvi summary.
  const isSunday = new Date(`${today}T12:00:00Z`).getUTCDay() === 0
  if (isSunday) {
    sections.push(formatWeeklyDigest(computeWeeklyDigest(expenses, today)))
    sections.push(formatAnviSummary(computeAnviSummary(expenses, today)))
  }

  // Queue runs Sundays, on --queue, or when the workflow is run manually
  // from GitHub Actions (workflow_dispatch).
  const queueDue =
    isSunday ||
    process.argv.includes("--queue") ||
    process.env.GITHUB_EVENT_NAME === "workflow_dispatch"
  const message = sections.join("\n\n")
  if (process.argv.includes("--dry-run")) {
    console.log(message)
    return
  }
  // Backup cron times exist because GitHub sometimes drops a schedule;
  // this marker keeps it to one reminder per day. FORCE_SEND=1 overrides.
  const marker = await getReminderMarker("daily-budget-reminder")
  if (marker?.value === today && process.env.FORCE_SEND !== "1") {
    console.log(`Budget reminder already sent today (${today}); skipping duplicate schedule.`)
    if (queueDue) await resendAwaitingQueue(today)
    return
  }
  await sendTelegramMessage(message)
  await setReminderMarker("daily-budget-reminder", today, today)
  if (queueDue) {
    await resendAwaitingQueue(today)
  }
  console.log(
    `Budget reminder sent: Me $${summary.me.spent} of $${summary.me.limit}, ` +
      `$${summary.me.remaining} left, ${summary.untagged.count} untagged` +
      `${isSunday ? ", with Sunday digest" : ""}`,
  )
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
