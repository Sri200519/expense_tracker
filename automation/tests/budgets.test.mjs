import test from "node:test"
import assert from "node:assert/strict"
import {
  computeBudgetSummary,
  formatBudgetReminder,
  recommendCategoryLimit,
} from "../lib/budgets.mjs"
import { extractSpentFor } from "../lib/spent-for.mjs"

test("extracts the spent-for tag from anywhere in a message", () => {
  assert.deepEqual(extractSpentFor("12 🤡"), { spentFor: "Me", rest: "12" })
  assert.deepEqual(extractSpentFor("🤡 12"), { spentFor: "Me", rest: "12" })
  assert.deepEqual(extractSpentFor("12🤡"), { spentFor: "Me", rest: "12" })
  assert.deepEqual(extractSpentFor("all ❤"), { spentFor: "Anvi", rest: "all" })
  assert.deepEqual(extractSpentFor("12 | Food 🤞"), { spentFor: "Friends", rest: "12 | Food" })
  assert.deepEqual(extractSpentFor("12 necessities"), { spentFor: "Necessities", rest: "12" })
  assert.equal(extractSpentFor("12 | Groceries"), null)
})

const history = [
  // Food: Oct 100, Nov 120, Dec 110 -> avg 110 -> recommend 95 (110*0.9=99, floor to 5)
  { amount: 100, date: "2026-10-10", category: "Food", spentFor: "Me" },
  { amount: 120, date: "2026-11-10", category: "Food", spentFor: "Friends" },
  { amount: 110, date: "2026-12-10", category: "Food", spentFor: "Me" },
  // Paraphernalia: only Nov 40 -> avg 13.33 over 3 months -> recommend 12
  { amount: 40, date: "2026-11-15", category: "Paraphernalia", spentFor: "Me" },
  // Current month (Jan 2027)
  { amount: 12, date: "2027-01-03", category: "Food", spentFor: "Me" },
  { amount: 50, date: "2027-01-04", category: "Food", spentFor: "Anvi" },
  { amount: 20, date: "2027-01-05", category: "Groceries", spentFor: "Necessities" },
  { amount: 9, date: "2027-01-06", category: "Other", spentFor: null },
  { amount: 999, date: "2027-01-06", category: "Food", spentFor: "Me", pending: true },
]

test("recommends category limits slightly below the recent average", () => {
  assert.deepEqual(recommendCategoryLimit(history, "Food", "2027-01"), {
    category: "Food",
    recommended: 95,
    monthlyAverage: 110,
    monthsConsidered: 3,
    reductionPercent: 10,
  })
  assert.equal(recommendCategoryLimit(history, "Paraphernalia", "2027-01").recommended, 12)
  assert.equal(recommendCategoryLimit(history, "Groceries", "2027-01"), null)
})

test("tracks the $30 Me budget and leaves the other tags unlimited", () => {
  const summary = computeBudgetSummary(history, "2027-01-10")
  assert.equal(summary.me.limit, 30)
  assert.equal(summary.me.spent, 12) // pending 999 excluded
  assert.equal(summary.me.remaining, 18)
  const anvi = summary.bySpentFor.find((entry) => entry.value === "Anvi")
  assert.equal(anvi.spent, 50)
  assert.equal(anvi.limit, null)
  assert.equal(anvi.remaining, null)
  assert.deepEqual(summary.untagged, { spent: 9, count: 1 })
  const food = summary.byCategory.find((entry) => entry.category === "Food")
  assert.equal(food.spent, 62)
  assert.equal(food.recommended, 95)
  assert.equal(food.overPace, true) // 62 by day 10 of 31 is ahead of a 95 pace
})

test("formats the daily reminder with remaining budget first", () => {
  const text = formatBudgetReminder(computeBudgetSummary(history, "2027-01-10"))
  assert.match(text, /🤡 Me: \$18\.00 left of \$30\.00/)
  assert.match(text, /❤️ Anvi: \$50\.00/)
  assert.match(text, /Food: \$62\.00 \/ \$95\.00 recommended/)
  assert.match(text, /Untagged: \$9\.00/)
})
