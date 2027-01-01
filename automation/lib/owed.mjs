// Who-owes-you ledger (tracking only — nothing is ever sent to anyone).
//
// Reply semantics: a plain amount is your share (as before). Adding "split"
// makes the amount the *total* charge: "40 🤞 split" = $40 total, your share
// $20, friends owe $20. "40 🤞 split 4" splits four ways. "40 🤞 owes 15"
// means $15 of the $40 is owed back to you. Add a name to track who owes it:
// "40 🤞 split rahul", "40 🤞 split 4 rahul", "40 owes rahul 15",
// "40 owes 15 rahul". The owed part is tracked until a matching incoming
// Venmo payment settles it, or you reply "settled".

const round2 = (value) => Math.round(value * 100) / 100

const NAME = "[A-Za-z][A-Za-z'-]*"
const cleanName = (name) =>
  name ? name.charAt(0).toUpperCase() + name.slice(1).toLowerCase() : null

export function extractSplit(text) {
  const raw = String(text || "")
  // "owes rahul 15" / "owes 15 rahul" / "owes 15"
  const owedNamed = raw.match(new RegExp(`\\bowes?\\s+(${NAME})\\s+\\$?(\\d+(?:\\.\\d{1,2})?)\\b`, "i"))
  if (owedNamed) {
    return {
      split: { type: "owed", owedAmount: Number(owedNamed[2]), owedBy: cleanName(owedNamed[1]) },
      rest: raw.replace(owedNamed[0], " ").trim(),
    }
  }
  const owedMatch = raw.match(new RegExp(`\\bowes?\\s+\\$?(\\d+(?:\\.\\d{1,2})?)(?:\\s+(${NAME}))?\\b`, "i"))
  if (owedMatch) {
    return {
      split: { type: "owed", owedAmount: Number(owedMatch[1]), owedBy: cleanName(owedMatch[2]) },
      rest: raw.replace(owedMatch[0], " ").trim(),
    }
  }
  // "split" / "split 4" / "split rahul" / "split 4 rahul" / "split rahul 4"
  const splitMatch = raw.match(
    new RegExp(`\\bsplit(?:\\s+(\\d+))?(?:\\s+(${NAME}))?(?:\\s+(\\d+))?\\b`, "i"),
  )
  if (splitMatch) {
    const people = splitMatch[1] ? Number(splitMatch[1]) : splitMatch[3] ? Number(splitMatch[3]) : 2
    if (!Number.isInteger(people) || people < 2 || people > 20) return null
    return {
      split: { type: "equal", people, owedBy: cleanName(splitMatch[2]) },
      rest: raw.replace(splitMatch[0], " ").trim(),
    }
  }
  return { split: null, rest: raw }
}

export function computeSplit(total, split) {
  if (!split) return { share: round2(total), owedAmount: 0, owedBy: null }
  if (split.type === "owed") {
    const owedAmount = round2(split.owedAmount)
    if (!(owedAmount > 0) || owedAmount >= total) return null
    return { share: round2(total - owedAmount), owedAmount, owedBy: split.owedBy || null }
  }
  const share = round2(total / split.people)
  return { share, owedAmount: round2(total - share), owedBy: split.owedBy || null }
}

/**
 * Match an incoming Venmo payment to an outstanding owed entry.
 * outstanding: [{ id, owedAmount, date, merchant }] (oldest first wins).
 * payment: { amount (positive), date, name }
 */
export function matchOwedSettlement(outstanding, payment) {
  const amount = Math.abs(Number(payment?.amount))
  if (!Number.isFinite(amount) || amount <= 0) return null
  const paymentTime = Date.parse(`${payment.date}T00:00:00Z`)
  const candidates = (outstanding || [])
    .filter((entry) => Math.abs(entry.owedAmount - amount) < 0.005)
    .filter((entry) => {
      const entryTime = Date.parse(`${entry.date}T00:00:00Z`)
      if (!Number.isFinite(entryTime) || !Number.isFinite(paymentTime)) return false
      const days = (paymentTime - entryTime) / (24 * 60 * 60 * 1000)
      return days >= 0 && days <= 45
    })
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
  return candidates[0] || null
}

export function outstandingOwed(expenses) {
  const outstanding = (expenses || []).filter(
    (expense) => expense.owedStatus === "Outstanding" && Number(expense.owedAmount) > 0,
  )
  return {
    total: round2(outstanding.reduce((sum, expense) => sum + Number(expense.owedAmount), 0)),
    count: outstanding.length,
    oldestDate: outstanding.map((expense) => expense.date).sort()[0] || null,
  }
}

/** Outstanding owed grouped by person: [{ name, total, count }] desc. */
export function owedByPerson(expenses) {
  const byName = new Map()
  for (const expense of expenses || []) {
    if (expense.owedStatus !== "Outstanding" || !(Number(expense.owedAmount) > 0)) continue
    const name = expense.owedBy || "Friends"
    const entry = byName.get(name) || { name, total: 0, count: 0 }
    entry.total = round2(entry.total + Number(expense.owedAmount))
    entry.count += 1
    byName.set(name, entry)
  }
  return [...byName.values()].sort((a, b) => b.total - a.total)
}

/**
 * Standalone outside-owe entry (no charge attached):
 * "owes kush 5" / "owes 5 kush" / "kush owes me 5" / "kush owes 5"
 * with an optional reason: "kush owes me 5 for movie"
 * -> { owedBy: "Kush", owedAmount: 5, reason: "movie" | null }
 */
export function parseStandaloneOwed(text) {
  const raw = String(text || "").trim()
  const patterns = [
    new RegExp(`^owes?\\s+(${NAME})\\s+\\$?(\\d+(?:\\.\\d{1,2})?)(?:\\s+(?:for\\s+)?(.+))?$`, "i"),
    new RegExp(`^owes?\\s+\\$?(\\d+(?:\\.\\d{1,2})?)\\s+(${NAME})(?:\\s+(?:for\\s+)?(.+))?$`, "i"),
    new RegExp(`^(${NAME})\\s+owes?(?:\\s+me)?\\s+\\$?(\\d+(?:\\.\\d{1,2})?)(?:\\s+(?:for\\s+)?(.+))?$`, "i"),
  ]
  for (const [index, pattern] of patterns.entries()) {
    const match = raw.match(pattern)
    if (!match) continue
    const owedBy = cleanName(index === 1 ? match[2] : match[1])
    const owedAmount = round2(Number(index === 1 ? match[1] : match[2]))
    const reason = match[3] ? match[3].trim().replace(/\s+/g, " ") : null
    if (owedBy && owedAmount > 0) return { owedBy, owedAmount, reason }
  }
  return null
}

/**
 * Standalone settlement (no reply needed):
 * "settled kush 5" / "settled kush" / "kush settled 5" / "kush paid me 5"
 * / "kush paid 5" / "kush paid me back" -> { owedBy, amount|null }
 */
export function parseStandaloneSettlement(text) {
  const raw = String(text || "").trim()
  const patterns = [
    new RegExp(`^(?:settled|paid)\\s+(${NAME})(?:\\s+\\$?(\\d+(?:\\.\\d{1,2})?))?$`, "i"),
    new RegExp(`^(${NAME})\\s+(?:settled|paid(?:\\s+me)?(?:\\s+back)?)(?:\\s+\\$?(\\d+(?:\\.\\d{1,2})?))?$`, "i"),
  ]
  for (const pattern of patterns) {
    const match = raw.match(pattern)
    if (!match) continue
    const owedBy = cleanName(match[1])
    const amount = match[2] ? round2(Number(match[2])) : null
    if (owedBy && (amount === null || amount > 0)) return { owedBy, amount }
  }
  return null
}
