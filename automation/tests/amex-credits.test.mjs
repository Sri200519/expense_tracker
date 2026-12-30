import assert from "node:assert/strict"
import test from "node:test"

import {
  creditBalances,
  creditUsedMap,
  expectedAmexCredit,
} from "../lib/amex-credits.mjs"
import { parseReviewReply } from "../process-telegram-replies.mjs"

test("first Dunkin' charge of the month nets to $0", () => {
  const result = expectedAmexCredit({
    merchant: "DUNKIN #12345",
    amount: 7,
    date: "2027-01-01",
    itemLabel: "American Express",
    usedByPeriod: new Map(),
  })
  assert.equal(result.program.id, "dunkin")
  assert.equal(result.credit, 7)
  assert.equal(result.net, 0)
})

test("second Dunkin' charge only gets leftover credit", () => {
  const used = creditUsedMap([
    { creditProgram: "dunkin", expectedCredit: 5, date: "2027-01-03" },
  ])
  const result = expectedAmexCredit({
    merchant: "Dunkin'",
    amount: 6,
    date: "2027-01-20",
    itemLabel: "American Express",
    usedByPeriod: used,
  })
  assert.equal(result.credit, 2)
  assert.equal(result.net, 4)
  assert.equal(result.remainingAfter, 0)
})

test("Grubhub dining credit caps at $10/month, other cards get nothing", () => {
  const grubhub = expectedAmexCredit({
    merchant: "GRUBHUB*ORDER",
    amount: 24,
    date: "2027-01-05",
    itemLabel: "American Express",
    usedByPeriod: new Map(),
  })
  assert.equal(grubhub.credit, 10)
  assert.equal(grubhub.net, 14)
  assert.equal(
    expectedAmexCredit({
      merchant: "GRUBHUB*ORDER",
      amount: 24,
      date: "2027-01-05",
      itemLabel: "Capital One",
      usedByPeriod: new Map(),
    }),
    null,
  )
  assert.equal(
    expectedAmexCredit({
      merchant: "UBER EATS",
      amount: 24,
      date: "2027-01-05",
      itemLabel: "American Express",
      usedByPeriod: new Map(),
    }),
    null,
  )
})

test("Resy credit is $50 per half-year and keyword-applied", () => {
  const used = creditUsedMap([
    { creditProgram: "resy", expectedCredit: 50, date: "2027-02-10" },
  ])
  const exhausted = expectedAmexCredit({
    merchant: "Some Restaurant",
    amount: 80,
    date: "2027-03-01",
    itemLabel: "American Express",
    usedByPeriod: used,
    programId: "resy",
  })
  assert.equal(exhausted.credit, 0)
  const nextHalf = expectedAmexCredit({
    merchant: "Some Restaurant",
    amount: 80,
    date: "2027-07-01",
    itemLabel: "American Express",
    usedByPeriod: used,
    programId: "resy",
  })
  assert.equal(nextHalf.credit, 50)
  assert.equal(nextHalf.net, 30)
})

test("reply grammar: resy keyword anywhere", () => {
  const parsed = parseReviewReply("all ❤️ resy")
  assert.equal(parsed.useFullAmount, true)
  assert.equal(parsed.spentFor, "Anvi")
  assert.equal(parsed.creditProgramId, "resy")
  assert.equal(parseReviewReply("12 🤡").creditProgramId, null)
})

test("credit balances report remaining per program", () => {
  const balances = creditBalances(
    [{ creditProgram: "dunkin", expectedCredit: 7, date: "2027-01-02" }],
    "2027-01-15",
  )
  assert.equal(balances.find((entry) => entry.id === "dunkin").remaining, 0)
  assert.equal(balances.find((entry) => entry.id === "dining").remaining, 10)
  assert.equal(balances.find((entry) => entry.id === "resy").remaining, 50)
})
