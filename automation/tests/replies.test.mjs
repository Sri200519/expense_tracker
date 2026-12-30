import test from "node:test"
import assert from "node:assert/strict"
import { normalizeCategory, parseAmount, parseReviewReply } from "../process-telegram-replies.mjs"

test("parses common amount replies", () => {
  assert.equal(parseAmount("$12.50"), 12.5)
  assert.equal(parseAmount("1,234.56"), 1234.56)
  assert.equal(parseAmount("0"), 0)
})

test("rejects ambiguous reply text", () => {
  assert.equal(parseAmount("mine is 12.50"), null)
  assert.equal(parseAmount("12.345"), null)
  assert.equal(parseAmount("-12.50"), null)
})

test("parses amount plus a Notion category", () => {
  assert.deepEqual(parseReviewReply("$12.50 | groceries"), {
    amount: 12.5,
    useFullAmount: false,
    amountProvided: true,
    categoryProvided: true,
    category: "Groceries",
    spentFor: null,
    spentForProvided: false,
    split: null,
    settled: false,
    creditProgramId: null,
  })
  assert.equal(normalizeCategory("transport"), "Transport")
})

test("flags an unknown supplied category", () => {
  assert.deepEqual(parseReviewReply("4 | Pets"), {
    amount: 4,
    useFullAmount: false,
    amountProvided: true,
    categoryProvided: true,
    category: null,
    spentFor: null,
    spentForProvided: false,
    split: null,
    settled: false,
    creditProgramId: null,
  })
})

test("uses all for the complete statement amount", () => {
  assert.deepEqual(parseReviewReply("all"), {
    amount: null,
    useFullAmount: true,
    amountProvided: true,
    categoryProvided: false,
    category: null,
    spentFor: null,
    spentForProvided: false,
    split: null,
    settled: false,
    creditProgramId: null,
  })
  assert.deepEqual(parseReviewReply("ALL | food"), {
    amount: null,
    useFullAmount: true,
    amountProvided: true,
    categoryProvided: true,
    category: "Food",
    spentFor: null,
    spentForProvided: false,
    split: null,
    settled: false,
    creditProgramId: null,
  })
})

test("parses a spent-for emoji or word anywhere in the reply", () => {
  for (const text of ["12 🤡", "🤡 12", "12🤡", "🤡12", "12 me", "me 12", "12 for me"]) {
    assert.equal(parseReviewReply(text).amount, 12, text)
    assert.equal(parseReviewReply(text).spentFor, "Me", text)
  }
  assert.equal(parseReviewReply("all ❤️").spentFor, "Anvi")
  assert.equal(parseReviewReply("all ❤").useFullAmount, true)
  assert.equal(parseReviewReply("12.50 friends").spentFor, "Friends")
  assert.equal(parseReviewReply("12 😬 | Groceries").category, "Groceries")
  assert.equal(parseReviewReply("12 | Food 🤞").spentFor, "Friends")
  assert.equal(parseReviewReply("🤞 | 12 | Food").amount, 12)
  assert.equal(parseReviewReply("12 necessities").spentFor, "Necessities")
  assert.equal(parseReviewReply("anvi 20").amount, 20)
})

test("parses a tag-only reply and rejects two different tags", () => {
  const tagOnly = parseReviewReply("🤡")
  assert.equal(tagOnly.spentFor, "Me")
  assert.equal(tagOnly.amountProvided, false)
  assert.equal(parseReviewReply("12 🤡 ❤️"), null)
  assert.equal(parseReviewReply("mine is 12.50"), null)
})

test("parses split and settled replies", () => {
  assert.deepEqual(parseReviewReply("40 🤞 split").split, { type: "equal", people: 2, owedBy: null })
  assert.deepEqual(parseReviewReply("40 🤞 split 4").split, { type: "equal", people: 4, owedBy: null })
  assert.deepEqual(parseReviewReply("40 🤞 owes 15").split, { type: "owed", owedAmount: 15, owedBy: null })
  assert.equal(parseReviewReply("all 🤞 split").useFullAmount, true)
  assert.equal(parseReviewReply("settled").settled, true)
  assert.equal(parseReviewReply("paid").settled, true)
})
