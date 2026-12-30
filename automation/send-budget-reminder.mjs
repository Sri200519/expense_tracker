import {
  computeAnviSummary,
  computeBudgetSummary,
  computeWeeklyDigest,
  formatAnviSummary,
  formatBudgetReminder,
  formatWeeklyDigest,
} from "./lib/budgets.mjs"
import { ensureExpenseSchema, getReminderMarker, listBudgetExpenses, listTrackingExpenses, setReminderMarker } from "./lib/notion.mjs"
import { sendTelegramMessage } from "./lib/telegram.mjs"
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
    return
  }
  await sendTelegramMessage(message)
  await setReminderMarker("daily-budget-reminder", today, today)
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
