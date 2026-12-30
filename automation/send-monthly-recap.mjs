import { computeAnviSummary, computeMonthlyRecap, formatAnviSummary, formatMonthlyRecap } from "./lib/budgets.mjs"
import { ensureExpenseSchema, getReminderMarker, listBudgetExpenses, setReminderMarker } from "./lib/notion.mjs"
import { sendTelegramMessage } from "./lib/telegram.mjs"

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

async function main() {
  await ensureExpenseSchema()
  const expenses = await listBudgetExpenses()
  const today = todayString()
  const recap = computeMonthlyRecap(expenses, today)
  // Anvi summary for the recap month (compute as of its last day).
  const recapLastDay = `${recap.month}-28`
  const message = `${formatMonthlyRecap(recap)}\n\n${formatAnviSummary(computeAnviSummary(expenses, recapLastDay))}`
  if (process.argv.includes("--dry-run")) {
    console.log(message)
    return
  }
  const marker = await getReminderMarker("monthly-recap")
  if (marker?.value === recap.month && process.env.FORCE_SEND !== "1") {
    console.log(`Monthly recap for ${recap.month} already sent; skipping duplicate schedule.`)
    return
  }
  await sendTelegramMessage(message)
  await setReminderMarker("monthly-recap", recap.month, today)
  console.log(`Monthly recap sent for ${recap.month}: sweep suggestion $${recap.sweepSuggestion}`)
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
