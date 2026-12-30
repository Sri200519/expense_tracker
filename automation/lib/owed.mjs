// Who-owes-you ledger.
//
// Reply semantics: a plain amount is your share (as before). Adding "split"
// makes the amount the *total* charge: "40 🤞 split" = $40 total, your share
// $20, friends owe $20. "40 🤞 split 4" splits four ways. "40 🤞 owes 15"
// means $15 of the $40 is owed back to you. The owed part is tracked until a
// matching incoming Venmo payment settles it, or you reply "settled".

const round2 = (value) => Math.round(value * 100) / 100

export function extractSplit(text) {
  const raw = String(text || "")
  const owedMatch = raw.match(/\bowes?\s+\$?(\d+(?:\.\d{1,2})?)\b/i)
  if (owedMatch) {
    return {
      split: { type: "owed", owedAmount: Number(owedMatch[1]) },
      rest: raw.replace(owedMatch[0], " ").trim(),
    }
  }
  const splitMatch = raw.match(/\bsplit(?:\s+(\d+))?\b/i)
  if (splitMatch) {
    const people = splitMatch[1] ? Number(splitMatch[1]) : 2
    if (!Number.isInteger(people) || people < 2 || people > 20) return null
    return {
      split: { type: "equal", people },
      rest: raw.replace(splitMatch[0], " ").trim(),
    }
  }
  return { split: null, rest: raw }
}

export function computeSplit(total, split) {
  if (!split) return { share: round2(total), owedAmount: 0 }
  if (split.type === "owed") {
    const owedAmount = round2(split.owedAmount)
    if (!(owedAmount > 0) || owedAmount >= total) return null
    return { share: round2(total - owedAmount), owedAmount }
  }
  const share = round2(total / split.people)
  return { share, owedAmount: round2(total - share) }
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
