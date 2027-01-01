import { categorizeTransactionDecision } from "./categories.mjs"
import { extractSplit } from "./owed.mjs"
import { extractSpentFor } from "./spent-for.mjs"

// Cash / manual expenses by messaging the bot directly (no reply needed):
//   12 🤡 cash coffee
//   cash 12.50 😬 groceries
//   20 ❤️ dinner cash | Food
//   40 🤞 cash dinner split
// The emoji/word tag works anywhere, same as review replies.

export function parseManualExpense(text) {
  const raw = String(text || "").trim()
  if (!raw) return null

  const splitResult = extractSplit(raw)
  if (!splitResult) return null
  let remainder = splitResult.rest

  let spentFor = null
  const extracted = extractSpentFor(remainder)
  if (extracted) {
    spentFor = extracted.spentFor
    remainder = extracted.rest
    const second = extractSpentFor(remainder)
    if (second && second.spentFor !== spentFor) return null
    if (second) remainder = second.rest
  }

  const hasCashWord = /\b(cash|manual)\b/i.test(remainder)
  remainder = remainder.replace(/\b(cash|manual)\b/gi, " ")

  let category = null
  const [mainPart, categoryPart] = remainder.split("|").map((part) => part.trim())
  if (categoryPart) {
    const known = ["Food", "Shopping", "School", "Transport", "Entertainment", "Paraphernalia", "Groceries", "Gifts", "Other"]
    category = known.find((name) => name.toLowerCase() === categoryPart.toLowerCase()) || null
    if (!category) return null
  }

  const tokens = (mainPart || "").split(/\s+/).filter(Boolean)
  const amountIndex = tokens.findIndex((token) => /^\$?\d+(?:\.\d{1,2})?$/.test(token))
  if (amountIndex === -1) return null
  const amount = Number(tokens[amountIndex].replace(/[$,]/g, ""))
  if (!(amount > 0)) return null
  const merchantTokens = tokens.filter((_, index) => index !== amountIndex)
  const merchant = merchantTokens.join(" ").trim()

  // A bare amount/tag with no cash word and no merchant is ambiguous: it is
  // more likely a review reply sent without replying. Let the caller help.
  if (!hasCashWord && !merchant) return null

  const merchantName = merchant
    ? merchant.replace(/\b\w/g, (letter) => letter.toUpperCase())
    : "Cash expense"
  if (!category) {
    category = categorizeTransactionDecision({ name: merchantName }).category
  }

  return { amount, spentFor, category, merchant: merchantName, split: splitResult.split }
}
