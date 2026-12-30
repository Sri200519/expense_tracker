// Learned auto-tag rules: when the same merchant has been reviewed the same
// way at least twice, stop asking from scratch.
//
// - If every past review kept the full statement amount as the personal
//   share, the next charge is auto-saved (amount + category + tag) and a
//   confirmation is sent instead of a prompt; replying to that confirmation
//   still corrects it (amount, tag, category, or 0 to remove).
// - If past shares varied (splits etc.), the category/tag are pre-filled
//   and the prompt only asks for the amount.

export const MIN_LEARNED_MATCHES = 2

export function normalizeMerchant(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\b(store|shop|location|#\d+|\d{3,})\b/g, " ")
    .replace(/[^a-z]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * reviewed: [{ merchant, category, spentFor, amount, statementAmount }]
 * Returns a Map of normalized merchant -> rule.
 */
export function buildLearnedRules(reviewed) {
  const byMerchant = new Map()
  for (const entry of reviewed || []) {
    const key = normalizeMerchant(entry.merchant)
    if (!key || !entry.spentFor || !entry.category) continue
    if (!byMerchant.has(key)) byMerchant.set(key, [])
    byMerchant.get(key).push(entry)
  }

  const rules = new Map()
  for (const [key, entries] of byMerchant) {
    if (entries.length < MIN_LEARNED_MATCHES) continue
    const spentForValues = new Set(entries.map((entry) => entry.spentFor))
    const categoryValues = new Set(entries.map((entry) => entry.category))
    if (spentForValues.size !== 1 || categoryValues.size !== 1) continue
    const alwaysFullAmount = entries.every(
      (entry) =>
        Number.isFinite(entry.statementAmount) &&
        Math.abs(entry.amount - entry.statementAmount) < 0.005,
    )
    rules.set(key, {
      merchant: entries[0].merchant,
      category: entries[0].category,
      spentFor: entries[0].spentFor,
      matches: entries.length,
      autoApply: alwaysFullAmount,
    })
  }
  return rules
}

export function learnedRuleFor(rules, merchant) {
  return rules?.get(normalizeMerchant(merchant)) || null
}
