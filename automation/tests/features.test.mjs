import test from "node:test"
import assert from "node:assert/strict"
import { buildLearnedRules, learnedRuleFor, normalizeMerchant } from "../lib/learned-rules.mjs"
import { computeSplit, matchOwedSettlement, outstandingOwed } from "../lib/owed.mjs"
import { parseManualExpense } from "../lib/manual-expense.mjs"
import { computeMonthlyRecap, formatMonthlyRecap } from "../lib/budgets.mjs"

test("learns a merchant rule after two consistent full-amount reviews", () => {
  const rules = buildLearnedRules([
    { merchant: "SMOKE SHOP #123", category: "Paraphernalia", spentFor: "Me", amount: 20, statementAmount: 20 },
    { merchant: "Smoke Shop 456", category: "Paraphernalia", spentFor: "Me", amount: 15, statementAmount: 15 },
    { merchant: "Chipotle", category: "Food", spentFor: "Friends", amount: 10, statementAmount: 20 },
    { merchant: "Chipotle", category: "Food", spentFor: "Friends", amount: 12, statementAmount: 24 },
    { merchant: "One Off", category: "Food", spentFor: "Me", amount: 5, statementAmount: 5 },
  ])
  const smoke = learnedRuleFor(rules, "smoke shop")
  assert.equal(smoke.autoApply, true)
  assert.equal(smoke.spentFor, "Me")
  const chipotle = learnedRuleFor(rules, "CHIPOTLE")
  assert.equal(chipotle.autoApply, false) // shares varied: prefill only
  assert.equal(chipotle.spentFor, "Friends")
  assert.equal(learnedRuleFor(rules, "One Off"), null)
  assert.equal(normalizeMerchant("SMOKE SHOP #123"), "smoke")
})

test("does not learn inconsistent merchants", () => {
  const rules = buildLearnedRules([
    { merchant: "Target", category: "Shopping", spentFor: "Me", amount: 20, statementAmount: 20 },
    { merchant: "Target", category: "Groceries", spentFor: "Necessities", amount: 30, statementAmount: 30 },
  ])
  assert.equal(learnedRuleFor(rules, "Target"), null)
})

test("computes split shares and owed amounts", () => {
  assert.deepEqual(computeSplit(40, { type: "equal", people: 2, owedBy: null }), { share: 20, owedAmount: 20, owedBy: null })
  assert.deepEqual(computeSplit(40, { type: "equal", people: 4, owedBy: null }), { share: 10, owedAmount: 30, owedBy: null })
  assert.deepEqual(computeSplit(40, { type: "owed", owedAmount: 15, owedBy: null }), { share: 25, owedAmount: 15, owedBy: null })
  assert.equal(computeSplit(40, { type: "owed", owedAmount: 40 }), null)
  assert.deepEqual(computeSplit(12, null), { share: 12, owedAmount: 0, owedBy: null })
})

test("matches incoming Venmo payments to the oldest outstanding owed entry", () => {
  const outstanding = [
    { id: "newer", owedAmount: 20, date: "2027-01-10", merchant: "Dinner" },
    { id: "older", owedAmount: 20, date: "2027-01-02", merchant: "Lunch" },
    { id: "other", owedAmount: 15, date: "2027-01-03", merchant: "Coffee" },
  ]
  assert.equal(matchOwedSettlement(outstanding, { amount: 20, date: "2027-01-12" }).id, "older")
  assert.equal(matchOwedSettlement(outstanding, { amount: 99, date: "2027-01-12" }), null)
  assert.equal(matchOwedSettlement(outstanding, { amount: 20, date: "2026-12-01" }), null)
  assert.deepEqual(
    outstandingOwed([
      { owedAmount: 20, owedStatus: "Outstanding", date: "2027-01-02" },
      { owedAmount: 15, owedStatus: "Settled", date: "2027-01-03" },
    ]),
    { total: 20, count: 1, oldestDate: "2027-01-02" },
  )
})

test("parses cash expenses messaged directly to the bot", () => {
  assert.deepEqual(parseManualExpense("12 🤡 cash coffee"), {
    amount: 12, spentFor: "Me", category: "Food", merchant: "Coffee", split: null,
  })
  assert.equal(parseManualExpense("cash 12.50 😬 groceries").category, "Groceries")
  assert.deepEqual(parseManualExpense("40 🤞 cash dinner split").split, { type: "equal", people: 2, owedBy: null })
  assert.equal(parseManualExpense("12 🤡"), null) // ambiguous: probably a missed reply
  assert.equal(parseManualExpense("hello"), null)
})

test("builds a month-end recap with a savings sweep suggestion", () => {
  const expenses = [
    { amount: 100, date: "2026-10-10", category: "Food", spentFor: "Me", merchant: "A" },
    { amount: 120, date: "2026-11-10", category: "Food", spentFor: "Me", merchant: "A" },
    { amount: 110, date: "2026-12-10", category: "Food", spentFor: "Me", merchant: "A" },
    // January: Food target is 95 (avg 110, -10%); spent 60 -> 35 under
    { amount: 25, date: "2027-01-05", category: "Food", spentFor: "Me", merchant: "Chipotle" },
    { amount: 35, date: "2027-01-06", category: "Food", spentFor: "Anvi", merchant: "Sushi" },
    { amount: 10, date: "2027-01-07", category: "Other", spentFor: "Friends", merchant: "X", owedAmount: 10, owedStatus: "Outstanding" },
  ]
  const recap = computeMonthlyRecap(expenses, "2027-02-01")
  assert.equal(recap.month, "2027-01")
  assert.equal(recap.summary.monthTotal, 70)
  assert.equal(recap.summary.me.spent, 25)
  assert.equal(recap.netVsTargets, 35)
  assert.equal(recap.sweepSuggestion, 35)
  const text = formatMonthlyRecap(recap)
  assert.match(text, /January 2027 recap/)
  assert.match(text, /Savings sweep/)
  assert.match(text, /Still owed back to you: \$10\.00/)
})

import { parseStandaloneOwed } from "../lib/owed.mjs"
test("standalone outside owe parses", () => {
  assert.deepEqual(parseStandaloneOwed("owes kush 5"), { owedBy: "Kush", owedAmount: 5, reason: null })
  assert.deepEqual(parseStandaloneOwed("owes 5.50 kush"), { owedBy: "Kush", owedAmount: 5.5, reason: null })
  assert.deepEqual(parseStandaloneOwed("kush owes me 5 for movie"), { owedBy: "Kush", owedAmount: 5, reason: "movie" })
  assert.deepEqual(parseStandaloneOwed("Kush owes $12"), { owedBy: "Kush", owedAmount: 12, reason: null })
  assert.equal(parseStandaloneOwed("40 owes 15"), null)
  assert.equal(parseStandaloneOwed("owes kush"), null)
})

import { parseStandaloneSettlement } from "../lib/owed.mjs"
test("standalone settlement parses", () => {
  assert.deepEqual(parseStandaloneSettlement("settled kush 5"), { owedBy: "Kush", amount: 5 })
  assert.deepEqual(parseStandaloneSettlement("settled kush"), { owedBy: "Kush", amount: null })
  assert.deepEqual(parseStandaloneSettlement("kush paid me 5.50"), { owedBy: "Kush", amount: 5.5 })
  assert.deepEqual(parseStandaloneSettlement("kush paid me back"), { owedBy: "Kush", amount: null })
  assert.equal(parseStandaloneSettlement("settled"), null)
})
