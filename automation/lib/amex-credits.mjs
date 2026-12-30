// Amex Gold statement credits, predicted at purchase time so budgets show
// the net cost: a $7 Dunkin' charge on the 1st is $0 net because the $7
// monthly Dunkin' credit will cover it. Credits are tracked per period
// (monthly for Dunkin'/Dining, Jan-Jun / Jul-Dec for Resy) so a second
// Dunkin' run in the same month only gets whatever credit is left.
// Uber Cash is intentionally absent: it is applied inside Uber Eats, so
// the card charge is already net.

import budgetConfig from "../../budgets.config.json" with { type: "json" }

export const AMEX_CREDITS = budgetConfig.amexCredits || []

const round2 = (value) => Math.round(value * 100) / 100

export function creditPeriodKey(program, dateString) {
  const [year, month] = String(dateString || "").slice(0, 7).split("-")
  if (program.period === "semiannual") {
    return `${year}-${Number(month) <= 6 ? "H1" : "H2"}`
  }
  return `${year}-${month}`
}

export function matchCreditProgram(merchant) {
  const name = String(merchant || "").toLowerCase()
  return (
    AMEX_CREDITS.find((program) =>
      program.merchants.some((keyword) => name.includes(keyword)),
    ) || null
  )
}

export function creditProgramById(id) {
  return AMEX_CREDITS.find((program) => program.id === id) || null
}

/**
 * Expected statement credit for one Amex purchase.
 * usedByPeriod: Map of `${programId}:${periodKey}` -> credit already used.
 * Returns { program, credit, net, remainingAfter } or null.
 */
export function expectedAmexCredit({ merchant, amount, date, itemLabel, usedByPeriod, programId = null }) {
  if (itemLabel && itemLabel !== "American Express") return null
  const program = programId ? creditProgramById(programId) : matchCreditProgram(merchant)
  if (!program) return null
  const total = Number(amount)
  if (!Number.isFinite(total) || total <= 0) return null
  const period = creditPeriodKey(program, date)
  const used = usedByPeriod?.get(`${program.id}:${period}`) || 0
  const remaining = Math.max(round2(program.amount - used), 0)
  const credit = round2(Math.min(remaining, total))
  return {
    program,
    period,
    credit,
    net: round2(total - credit),
    remainingAfter: round2(remaining - credit),
  }
}

/** Build the used-by-period map from stored expenses/pages. */
export function creditUsedMap(entries) {
  const used = new Map()
  for (const entry of entries || []) {
    const program = creditProgramById(entry.creditProgram)
    const credit = Number(entry.expectedCredit)
    if (!program || !Number.isFinite(credit) || credit <= 0 || !entry.date) continue
    const key = `${program.id}:${creditPeriodKey(program, entry.date)}`
    used.set(key, round2((used.get(key) || 0) + credit))
  }
  return used
}

/** Remaining credit per program for the period containing `today`. */
export function creditBalances(expenses, today) {
  const used = creditUsedMap(expenses)
  return AMEX_CREDITS.map((program) => {
    const period = creditPeriodKey(program, today)
    const usedAmount = used.get(`${program.id}:${period}`) || 0
    return {
      id: program.id,
      label: program.label,
      amount: program.amount,
      period: program.period,
      used: round2(usedAmount),
      remaining: round2(Math.max(program.amount - usedAmount, 0)),
    }
  })
}
