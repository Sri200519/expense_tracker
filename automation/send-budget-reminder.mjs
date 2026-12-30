import { computeBudgetSummary, formatBudgetReminder } from "./lib/budgets.mjs"
import { ensureExpenseSchema, listBudgetExpenses } from "./lib/notion.mjs"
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
  const summary = computeBudgetSummary(expenses, todayString())
  const message = formatBudgetReminder(summary)

  if (process.argv.includes("--dry-run")) {
    console.log(message)
    return
  }
  await sendTelegramMessage(message)
  console.log(
    `Budget reminder sent: Me $${summary.me.spent} of $${summary.me.limit}, ` +
      `$${summary.me.remaining} left, ${summary.untagged.count} untagged`,
  )
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
