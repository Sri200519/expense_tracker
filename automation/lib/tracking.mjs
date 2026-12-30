// Tracking-only entries stored as excluded Notion pages so they never count
// toward budgets until converted: wishlist (wait 24h), expected refunds,
// and planned dates. Status lives in Notes as "status:<value>".

import { extractSpentFor } from "./spent-for.mjs"

export const TRACKING_SOURCES = ["Wishlist", "Refund", "DatePlan"]

const AMOUNT_RE = /\$?(\d+(?:\.\d{1,2})?)/

export function trackingStatus(notes) {
  const match = String(notes || "").match(/status:([a-z]+)/i)
  return match ? match[1].toLowerCase() : "waiting"
}

export function withStatus(notes, status) {
  const cleaned = String(notes || "").replace(/status:[a-z]+/i, "").trim()
  return [cleaned, `status:${status}`].filter(Boolean).join(" ")
}

function cleanItem(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .replace(/^[-–—|:,.\s]+|[-–—|:,.\s]+$/g, "")
    .trim()
}

/** "want 80 🤡 shoes" / "want shoes 80" -> { amount, item, spentFor } */
export function parseWishlist(text) {
  const raw = String(text || "").trim()
  if (!/^want\b/i.test(raw)) return null
  const extracted = extractSpentFor(raw.replace(/^want\b/i, " "))
  const spentFor = extracted?.spentFor || null
  const rest = extracted ? extracted.rest : raw.replace(/^want\b/i, " ")
  const amountMatch = rest.match(AMOUNT_RE)
  if (!amountMatch) return null
  const item = cleanItem(rest.replace(amountMatch[0], " "))
  if (!item) return null
  return { amount: Number(amountMatch[1]), item, spentFor: spentFor || "Me" }
}

/** "refund 42 amazon" / "refund amazon 42" -> { amount, merchant } */
export function parseRefund(text) {
  const raw = String(text || "").trim()
  if (!/^refund\b/i.test(raw)) return null
  const rest = raw.replace(/^refund\b/i, " ")
  const amountMatch = rest.match(AMOUNT_RE)
  if (!amountMatch) return null
  const merchant = cleanItem(rest.replace(amountMatch[0], " "))
  if (!merchant) return null
  return { amount: Number(amountMatch[1]), merchant }
}

/** "date 60 dinner friday" / "plan date 60 ❤️ sushi" -> { amount, idea } */
export function parseDatePlan(text) {
  const raw = String(text || "").trim()
  if (!/^(plan\s+)?date\b/i.test(raw)) return null
  const extracted = extractSpentFor(raw.replace(/^(plan\s+)?date\b/i, " "))
  const rest = extracted ? extracted.rest : raw.replace(/^(plan\s+)?date\b/i, " ")
  const amountMatch = rest.match(AMOUNT_RE)
  if (!amountMatch) return null
  const idea = cleanItem(rest.replace(amountMatch[0], " "))
  if (!idea) return null
  return { amount: Number(amountMatch[1]), idea }
}

export function parseTrackingMessage(text) {
  const wishlist = parseWishlist(text)
  if (wishlist) return { kind: "Wishlist", ...wishlist }
  const refund = parseRefund(text)
  if (refund) return { kind: "Refund", ...refund }
  const datePlan = parseDatePlan(text)
  if (datePlan) return { kind: "DatePlan", ...datePlan }
  return null
}

/** Reply verbs for tracking entries: bought/skip, got/cancel, done/cancel. */
export function parseTrackingReply(text) {
  const raw = String(text || "").trim().toLowerCase()
  if (/^(bought|buy|yes|keep)\b/.test(raw)) return { action: "bought" }
  if (/^(skip|pass|no|never ?mind)\b/.test(raw)) return { action: "skip" }
  if (/^(got( it)?|received|landed|arrived)\b/.test(raw)) return { action: "received" }
  if (/^(cancel|never ?mind)\b/.test(raw)) return { action: "cancel" }
  const done = raw.match(/^done(?:\s+\$?(\d+(?:\.\d{1,2})?))?/)
  if (done) return { action: "done", amount: done[1] ? Number(done[1]) : null }
  return null
}

function normalizeMerchant(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * Match an incoming credit to a waiting expected refund.
 * waiting: [{ id, amount, merchant, date }] ; credit: { amount (positive), merchant, date }
 */
export function matchRefund(waiting, credit) {
  const amount = Math.abs(Number(credit?.amount))
  if (!Number.isFinite(amount) || amount <= 0) return null
  const creditMerchant = normalizeMerchant(credit.merchant)
  const creditTime = Date.parse(`${credit.date}T00:00:00Z`)
  const candidates = (waiting || [])
    .filter((entry) => trackingStatus(entry.notes) === "waiting")
    .filter((entry) => Math.abs(Number(entry.amount) - amount) < 0.005)
    .filter((entry) => {
      const expected = normalizeMerchant(entry.merchant)
      if (!expected || !creditMerchant) return false
      const firstWord = expected.split(" ")[0]
      return creditMerchant.includes(expected) || expected.includes(creditMerchant) ||
        (firstWord.length >= 3 && creditMerchant.includes(firstWord))
    })
    .filter((entry) => {
      const entryTime = Date.parse(`${entry.date}T00:00:00Z`)
      if (!Number.isFinite(entryTime) || !Number.isFinite(creditTime)) return false
      const days = (creditTime - entryTime) / 86400000
      return days >= 0 && days <= 60
    })
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
  return candidates[0] || null
}

export function daysBetween(fromDate, toDate) {
  const from = Date.parse(`${fromDate}T00:00:00Z`)
  const to = Date.parse(`${toDate}T00:00:00Z`)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0
  return Math.round((to - from) / 86400000)
}
