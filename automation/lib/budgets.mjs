import budgetConfig from "../../budgets.config.json" with { type: "json" }
import { SPENT_FOR_OPTIONS, spentForLabel } from "./spent-for.mjs"
import { outstandingOwed } from "./owed.mjs"

// Budget rules live in budgets.config.json (shared with the app):
// 🤡 Me has a hard monthly limit; ❤️ Anvi / 🤞 Friends / 😬 Necessities are
// tracked with no limit. Expense categories (Food, Paraphernalia, ...) get a
// *recommended* limit: slightly below the recent monthly average, so the
// target nudges spending down instead of just describing it.

export const RECOMMENDATION = budgetConfig.recommendations

const round2 = (value) => Math.round(value * 100) / 100

export function monthKey(dateString) {
  return String(dateString || "").slice(0, 7)
}

function shiftMonth(key, delta) {
  const [year, month] = key.split("-").map(Number)
  const date = new Date(Date.UTC(year, month - 1 + delta, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`
}

function daysInMonth(key) {
  const [year, month] = key.split("-").map(Number)
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function validExpenses(expenses) {
  return (expenses || []).filter(
    (expense) =>
      Number.isFinite(Number(expense.amount)) &&
      Number(expense.amount) > 0 &&
      /^\d{4}-\d{2}-\d{2}/.test(String(expense.date || "")) &&
      !expense.pending &&
      !expense.excluded,
  )
}

/**
 * Recommended monthly limit for one category from its history.
 * Average over the last few *complete* months (months before the earliest
 * expense on file are ignored; zero months inside the tracked window count,
 * so sporadic categories get a lower, honest target), reduced by
 * reductionPercent and rounded down to a clean number.
 */
export function recommendCategoryLimit(expenses, category, currentMonth) {
  const all = validExpenses(expenses)
  if (!all.length) return null
  const earliestMonth = all.map((expense) => monthKey(expense.date)).sort()[0]
  const months = []
  for (let i = 1; i <= RECOMMENDATION.lookbackCompleteMonths; i += 1) {
    const key = shiftMonth(currentMonth, -i)
    if (key >= earliestMonth) months.push(key)
  }
  if (!months.length) return null

  const totals = months.map((key) =>
    round2(
      all
        .filter((expense) => expense.category === category && monthKey(expense.date) === key)
        .reduce((sum, expense) => sum + Number(expense.amount), 0),
    ),
  )
  const average = totals.reduce((sum, total) => sum + total, 0) / months.length
  if (average <= 0) return null

  const reduced = average * (1 - RECOMMENDATION.reductionPercent / 100)
  const step = reduced >= 20 ? 5 : 1
  const recommended = Math.max(step, Math.floor(reduced / step) * step)
  return {
    category,
    recommended,
    monthlyAverage: round2(average),
    monthsConsidered: months.length,
    reductionPercent: RECOMMENDATION.reductionPercent,
  }
}

/**
 * Full budget picture for the month containing `today` (YYYY-MM-DD).
 * expenses: [{ amount, date, category, spentFor, pending?, excluded? }]
 */
export function computeBudgetSummary(expenses, today) {
  const all = validExpenses(expenses)
  const currentMonth = monthKey(today)
  const dayOfMonth = Number(String(today).slice(8, 10)) || 1
  const totalDays = daysInMonth(currentMonth)
  const daysLeft = Math.max(totalDays - dayOfMonth, 0)
  const monthExpenses = all.filter((expense) => monthKey(expense.date) === currentMonth)

  const bySpentFor = SPENT_FOR_OPTIONS.map((option) => {
    const tagged = monthExpenses.filter((expense) => expense.spentFor === option.value)
    const spent = round2(tagged.reduce((sum, expense) => sum + Number(expense.amount), 0))
    const limit = option.monthlyLimit ?? null
    return {
      value: option.value,
      emoji: option.emoji,
      label: spentForLabel(option.value),
      spent,
      count: tagged.length,
      limit,
      remaining: limit === null ? null : round2(limit - spent),
      percentUsed: limit ? round2((spent / limit) * 100) : null,
      // Even pace for the rest of the month, counting today.
      perDayLeft:
        limit === null ? null : round2(Math.max(limit - spent, 0) / (daysLeft + 1)),
    }
  })

  const untaggedExpenses = monthExpenses.filter(
    (expense) => !SPENT_FOR_OPTIONS.some((option) => option.value === expense.spentFor),
  )
  const untagged = {
    spent: round2(untaggedExpenses.reduce((sum, expense) => sum + Number(expense.amount), 0)),
    count: untaggedExpenses.length,
  }

  const categoryNames = [...new Set(all.map((expense) => expense.category || "Other"))]
  const byCategory = categoryNames
    .map((category) => {
      const spent = round2(
        monthExpenses
          .filter((expense) => (expense.category || "Other") === category)
          .reduce((sum, expense) => sum + Number(expense.amount), 0),
      )
      const recommendation = recommendCategoryLimit(all, category, currentMonth)
      const paceTarget = recommendation
        ? round2((recommendation.recommended * dayOfMonth) / totalDays)
        : null
      return {
        category,
        spent,
        recommended: recommendation?.recommended ?? null,
        monthlyAverage: recommendation?.monthlyAverage ?? null,
        monthsConsidered: recommendation?.monthsConsidered ?? 0,
        remainingVsRecommended:
          recommendation === null ? null : round2(recommendation.recommended - spent),
        paceTarget,
        overPace: paceTarget !== null && spent > paceTarget,
      }
    })
    .filter((entry) => entry.spent > 0 || entry.recommended !== null)
    .sort((a, b) => b.spent - a.spent)

  return {
    month: currentMonth,
    today,
    dayOfMonth,
    daysInMonth: totalDays,
    daysLeft,
    monthTotal: round2(monthExpenses.reduce((sum, expense) => sum + Number(expense.amount), 0)),
    monthCount: monthExpenses.length,
    me: bySpentFor.find((entry) => entry.value === "Me"),
    owed: outstandingOwed(all),
    bySpentFor,
    untagged,
    byCategory,
  }
}

const money = (value) => `$${Number(value).toFixed(2)}`

export function formatBudgetReminder(summary) {
  const monthName = new Date(`${summary.month}-01T12:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    timeZone: "UTC",
  })
  const me = summary.me
  const lines = [`💸 ${monthName} budget — day ${summary.dayOfMonth} of ${summary.daysInMonth}`, ""]

  if (me.remaining >= 0) {
    lines.push(
      `🤡 Me: ${money(me.remaining)} left of ${money(me.limit)} ` +
        `(spent ${money(me.spent)}, ${me.percentUsed}% used)`,
      `That's about ${money(me.perDayLeft)}/day for the rest of the month.`,
    )
  } else {
    lines.push(
      `🤡 Me: ${money(Math.abs(me.remaining))} OVER your ${money(me.limit)} budget ` +
        `(spent ${money(me.spent)}).`,
    )
  }

  const tracked = summary.bySpentFor.filter((entry) => entry.limit === null)
  lines.push("", "Tracked, no limit:")
  for (const entry of tracked) {
    lines.push(`${entry.label}: ${money(entry.spent)} (${entry.count} charge${entry.count === 1 ? "" : "s"})`)
  }
  if (summary.untagged.count > 0) {
    lines.push(
      `Untagged: ${money(summary.untagged.spent)} (${summary.untagged.count}) — reply to a charge with e.g. 12 🤡 to tag it.`,
    )
  }

  const withRecommendations = summary.byCategory.filter((entry) => entry.recommended !== null)
  if (withRecommendations.length) {
    lines.push(
      "",
      `Category targets (avg of last ${Math.max(...withRecommendations.map((e) => e.monthsConsidered))} complete month(s), -${RECOMMENDATION.reductionPercent}%):`,
    )
    for (const entry of withRecommendations) {
      const status =
        entry.remainingVsRecommended < 0
          ? `${money(Math.abs(entry.remainingVsRecommended))} over target`
          : entry.overPace
            ? `${money(entry.remainingVsRecommended)} left, but ahead of pace`
            : `${money(entry.remainingVsRecommended)} left`
      lines.push(
        `${entry.category}: ${money(entry.spent)} / ${money(entry.recommended)} recommended — ${status}`,
      )
    }
  }

  if (summary.owed?.count > 0) {
    lines.push(
      "",
      `🤞 Owed back to you: ${money(summary.owed.total)} across ${summary.owed.count} charge${summary.owed.count === 1 ? "" : "s"}${summary.owed.oldestDate ? ` (oldest ${summary.owed.oldestDate})` : ""}.`,
    )
  }

  lines.push("", `Total this month: ${money(summary.monthTotal)} across ${summary.monthCount} charges.`)
  return lines.join("\n")
}

/**
 * Month-end recap for the month before `today`, with a savings-sweep
 * suggestion: what came in under the recommended category targets is money
 * that can move to savings instead of quietly getting spent.
 */
export function computeMonthlyRecap(expenses, today) {
  const all = validExpenses(expenses)
  const previousMonth = shiftMonth(monthKey(today), -1)
  const lastDay = `${previousMonth}-${String(daysInMonth(previousMonth)).padStart(2, "0")}`
  const summary = computeBudgetSummary(all, lastDay)
  const monthBefore = shiftMonth(previousMonth, -1)
  const monthBeforeTotal = round2(
    all
      .filter((expense) => monthKey(expense.date) === monthBefore)
      .reduce((sum, expense) => sum + Number(expense.amount), 0),
  )
  const targeted = summary.byCategory.filter((entry) => entry.recommended !== null)
  const netVsTargets = round2(
    targeted.reduce((sum, entry) => sum + (entry.recommended - entry.spent), 0),
  )
  const merchantTotals = new Map()
  for (const expense of all.filter((entry) => monthKey(entry.date) === previousMonth)) {
    const merchant = expense.merchant || "Unknown"
    merchantTotals.set(merchant, round2((merchantTotals.get(merchant) || 0) + Number(expense.amount)))
  }
  const topMerchants = [...merchantTotals.entries()]
    .map(([merchant, total]) => ({ merchant, total }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 5)

  return {
    month: previousMonth,
    summary,
    monthBeforeTotal,
    changeVsMonthBefore:
      monthBeforeTotal > 0
        ? round2(((summary.monthTotal - monthBeforeTotal) / monthBeforeTotal) * 100)
        : null,
    netVsTargets,
    sweepSuggestion: Math.max(Math.floor(netVsTargets), 0),
    topMerchants,
  }
}

export function formatMonthlyRecap(recap) {
  const { summary } = recap
  const monthName = new Date(`${recap.month}-01T12:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
  const lines = [`📊 ${monthName} recap`, ""]
  lines.push(
    `Total: ${money(summary.monthTotal)} across ${summary.monthCount} charges` +
      (recap.changeVsMonthBefore !== null
        ? ` (${Math.abs(recap.changeVsMonthBefore)}% ${recap.changeVsMonthBefore <= 0 ? "lower" : "higher"} than the month before)`
        : ""),
  )
  lines.push(
    summary.me.remaining >= 0
      ? `🤡 Me: ${money(summary.me.spent)} of ${money(summary.me.limit)} — ${money(summary.me.remaining)} under budget 🎉`
      : `🤡 Me: ${money(summary.me.spent)} of ${money(summary.me.limit)} — ${money(Math.abs(summary.me.remaining))} over`,
  )
  for (const entry of summary.bySpentFor.filter((item) => item.limit === null)) {
    lines.push(`${entry.label}: ${money(entry.spent)} (${entry.count} charges, no limit)`)
  }
  if (summary.untagged.count > 0) {
    lines.push(`Untagged: ${money(summary.untagged.spent)} (${summary.untagged.count})`)
  }

  const targeted = summary.byCategory.filter((entry) => entry.recommended !== null)
  if (targeted.length) {
    lines.push("", "Vs recommended category targets:")
    for (const entry of targeted) {
      lines.push(
        `${entry.category}: ${money(entry.spent)} / ${money(entry.recommended)} — ` +
          (entry.remainingVsRecommended >= 0
            ? `${money(entry.remainingVsRecommended)} under`
            : `${money(Math.abs(entry.remainingVsRecommended))} over`),
      )
    }
  }

  if (recap.topMerchants.length) {
    lines.push("", "Top merchants:")
    for (const entry of recap.topMerchants) {
      lines.push(`${entry.merchant}: ${money(entry.total)}`)
    }
  }

  if (summary.owed?.count > 0) {
    lines.push("", `🤞 Still owed back to you: ${money(summary.owed.total)} (${summary.owed.count} charges).`)
  }

  lines.push("")
  if (recap.sweepSuggestion > 0) {
    lines.push(
      `💰 Savings sweep: you came in ${money(recap.netVsTargets)} under your category targets. ` +
        `Consider moving $${recap.sweepSuggestion} to savings before it gets spent.`,
    )
  } else if (targeted.length) {
    lines.push(
      `No sweep this month: ${money(Math.abs(recap.netVsTargets))} over your category targets overall. Next month's targets adjust from your recent average.`,
    )
  }
  return lines.join("\n")
}
