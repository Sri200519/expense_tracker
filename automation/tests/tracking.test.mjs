import assert from "node:assert/strict"
import test from "node:test"

import { extractSplit, computeSplit, owedByPerson } from "../lib/owed.mjs"
import {
  matchRefund,
  parseTrackingMessage,
  parseTrackingReply,
  trackingStatus,
  withStatus,
} from "../lib/tracking.mjs"
import {
  computeAnviSummary,
  computeWeeklyDigest,
  formatWeeklyDigest,
} from "../lib/budgets.mjs"

test("owed by person: names in split and owes forms", () => {
  assert.equal(extractSplit("40 🤞 split rahul").split.owedBy, "Rahul")
  assert.equal(extractSplit("40 split 4 rahul").split.people, 4)
  assert.equal(extractSplit("40 split 4 rahul").split.owedBy, "Rahul")
  assert.equal(extractSplit("40 owes rahul 15").split.owedAmount, 15)
  assert.equal(extractSplit("40 owes 15 rahul").split.owedBy, "Rahul")
  assert.equal(extractSplit("40 split").split.owedBy, null)
  const split = computeSplit(40, extractSplit("40 split rahul").split)
  assert.deepEqual(split, { share: 20, owedAmount: 20, owedBy: "Rahul" })
})

test("owedByPerson groups outstanding by name", () => {
  const grouped = owedByPerson([
    { owedStatus: "Outstanding", owedAmount: 20, owedBy: "Rahul" },
    { owedStatus: "Outstanding", owedAmount: 10, owedBy: "Rahul" },
    { owedStatus: "Outstanding", owedAmount: 5, owedBy: null },
    { owedStatus: "Settled", owedAmount: 99, owedBy: "Rahul" },
  ])
  assert.deepEqual(grouped, [
    { name: "Rahul", total: 30, count: 2 },
    { name: "Friends", total: 5, count: 1 },
  ])
})

test("tracking messages: wishlist, refund, date plan", () => {
  assert.deepEqual(parseTrackingMessage("want 80 🤡 shoes"), {
    kind: "Wishlist", amount: 80, item: "shoes", spentFor: "Me",
  })
  assert.equal(parseTrackingMessage("want headphones 120").spentFor, "Me")
  assert.deepEqual(parseTrackingMessage("refund 42 amazon"), {
    kind: "Refund", amount: 42, merchant: "amazon",
  })
  assert.deepEqual(parseTrackingMessage("date 60 dinner friday"), {
    kind: "DatePlan", amount: 60, idea: "dinner friday",
  })
  assert.equal(parseTrackingMessage("plan date 45 ❤️ sushi").kind, "DatePlan")
  assert.equal(parseTrackingMessage("12 🤡 cash coffee"), null)
})

test("tracking replies and status", () => {
  assert.equal(parseTrackingReply("bought").action, "bought")
  assert.equal(parseTrackingReply("skip").action, "skip")
  assert.equal(parseTrackingReply("got it").action, "received")
  assert.deepEqual(parseTrackingReply("done 55"), { action: "done", amount: 55 })
  assert.equal(trackingStatus("status:waiting"), "waiting")
  assert.equal(trackingStatus(withStatus("status:waiting", "bought")), "bought")
})

test("refund matching needs amount, merchant, and recency", () => {
  const waiting = [
    { id: "1", amount: 42, merchant: "amazon", date: "2026-12-20", notes: "status:waiting" },
    { id: "2", amount: 42, merchant: "target", date: "2026-12-20", notes: "status:waiting" },
  ]
  const match = matchRefund(waiting, { amount: 42, merchant: "AMAZON MKTPL", date: "2026-12-28" })
  assert.equal(match.id, "1")
  assert.equal(matchRefund(waiting, { amount: 41, merchant: "AMAZON", date: "2026-12-28" }), null)
  assert.equal(matchRefund(waiting, { amount: 42, merchant: "AMAZON", date: "2027-06-01" }), null)
})

test("anvi summary and weekly digest forecast", () => {
  const expenses = [
    { amount: 60, date: "2026-12-05", category: "Food", spentFor: "Anvi", merchant: "Sushi Place" },
    { amount: 40, date: "2026-12-20", category: "Entertainment", spentFor: "Anvi", merchant: "Cinema" },
    { amount: 50, date: "2026-11-10", category: "Food", spentFor: "Anvi", merchant: "Sushi Place" },
    { amount: 10, date: "2026-12-27", category: "Food", spentFor: "Me", merchant: "Coffee" },
  ]
  const anvi = computeAnviSummary(expenses, "2026-12-29")
  assert.equal(anvi.current.total, 100)
  assert.equal(anvi.current.count, 2)
  assert.equal(anvi.previous.total, 50)
  assert.equal(anvi.current.topMerchants[0].merchant, "Sushi Place")

  const digest = computeWeeklyDigest(expenses, "2026-12-29")
  assert.equal(digest.weekTotal, 10)
  assert.match(formatWeeklyDigest(digest), /Sunday digest/)
  assert.match(formatWeeklyDigest(digest), /forecast/i)
})
