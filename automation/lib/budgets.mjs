import budgetConfig from "../../budgets.config.json" with { type: "json" }
import { SPENT_FOR_OPTIONS, spentForLabel } from "./spent-for.mjs"
import { outstandingOwed, owedByPerson } from "./owed.mjs"
import { creditBalances } from "./amex-credits.mjs"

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
      (Number(expense.amount) > 0 ||
        Number(expense.owedAmount) > 0 ||
        Number(expense.expectedCredit) > 0) &&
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
      forecast: round2((spent / dayOfMonth) * totalDays),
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
        forecast: round2((spent / dayOfMonth) * totalDays),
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
    owedByPerson: owedByPerson(all),
    amexCredits: creditBalances(expenses, today),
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
    for (const person of summary.owedByPerson || []) {
      lines.push(`  ${person.name}: ${money(person.total)} (${person.count})`)
    }
  }

  if (summary.amexCredits?.length) {
    lines.push(
      "",
      `💳 Amex credits left: ${summary.amexCredits.map((entry) => `${entry.label} ${money(entry.remaining)}${entry.period === "semiannual" ? " (half-year)" : ""}`).join(" · ")}`,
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
    for (const person of summary.owedByPerson || []) {
      lines.push(`  ${person.name}: ${money(person.total)} (${person.count})`)
    }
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

/** ❤️ Anvi summary for the month containing today, vs the month before. */
export function computeAnviSummary(expenses, today) {
  const all = validExpenses(expenses).filter((expense) => expense.spentFor === "Anvi")
  const currentMonth = monthKey(today)
  const previousMonth = shiftMonth(currentMonth, -1)
  const summarize = (key) => {
    const entries = all.filter((expense) => monthKey(expense.date) === key)
    const total = round2(entries.reduce((sum, expense) => sum + Number(expense.amount), 0))
    const merchants = new Map()
    const categories = new Map()
    for (const entry of entries) {
      merchants.set(entry.merchant || "Unknown", round2((merchants.get(entry.merchant || "Unknown") || 0) + Number(entry.amount)))
      categories.set(entry.category || "Other", round2((categories.get(entry.category || "Other") || 0) + Number(entry.amount)))
    }
    return {
      month: key,
      total,
      count: entries.length,
      average: entries.length ? round2(total / entries.length) : 0,
      topMerchants: [...merchants.entries()].map(([merchant, total]) => ({ merchant, total })).sort((a, b) => b.total - a.total).slice(0, 3),
      byCategory: [...categories.entries()].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total),
    }
  }
  const current = summarize(currentMonth)
  const previous = summarize(previousMonth)
  const dayOfMonth = Number(String(today).slice(8, 10)) || 1
  return {
    current,
    previous,
    forecast: round2((current.total / dayOfMonth) * daysInMonth(currentMonth)),
  }
}

export function formatAnviSummary(anvi) {
  const { current, previous } = anvi
  const lines = [
    `❤️ Anvi this month: ${money(current.total)} across ${current.count} charge${current.count === 1 ? "" : "s"}` +
      (current.count ? ` (avg ${money(current.average)})` : ""),
  ]
  if (previous.total > 0) {
    lines.push(`Last month: ${money(previous.total)} (${previous.count} charges). Forecast this month: ${money(anvi.forecast)}.`)
  }
  if (current.topMerchants.length) {
    lines.push(`Top spots: ${current.topMerchants.map((entry) => `${entry.merchant} ${money(entry.total)}`).join(", ")}`)
  }
  return lines.join("\n")
}

/** Sunday digest: last 7 days vs the 7 before, plus month-end forecast. */
export function computeWeeklyDigest(expenses, today) {
  const all = validExpenses(expenses)
  const todayMs = Date.parse(`${today}T00:00:00Z`)
  const inWindow = (expense, startDaysAgo, endDaysAgo) => {
    const time = Date.parse(`${expense.date}T00:00:00Z`)
    const daysAgo = (todayMs - time) / 86400000
    return daysAgo >= endDaysAgo && daysAgo < startDaysAgo
  }
  const sum = (entries) => round2(entries.reduce((total, expense) => total + Number(expense.amount), 0))
  const thisWeek = all.filter((expense) => inWindow(expense, 7, 0))
  const lastWeek = all.filter((expense) => inWindow(expense, 14, 7))
  const byTag = SPENT_FOR_OPTIONS.map((option) => ({
    label: spentForLabel(option.value),
    total: sum(thisWeek.filter((expense) => expense.spentFor === option.value)),
  })).filter((entry) => entry.total > 0)
  const categories = new Map()
  for (const expense of thisWeek) {
    categories.set(expense.category || "Other", round2((categories.get(expense.category || "Other") || 0) + Number(expense.amount)))
  }
  const topCategory = [...categories.entries()]
    .map(([category, total]) => ({ category, total }))
    .sort((a, b) => b.total - a.total)[0] || null
  const summary = computeBudgetSummary(all, today)
  return {
    weekTotal: sum(thisWeek),
    weekCount: thisWeek.length,
    previousWeekTotal: sum(lastWeek),
    byTag,
    topCategory,
    summary,
  }
}

export function formatWeeklyDigest(digest) {
  const { summary } = digest
  const lines = ["🗓️ Sunday digest", ""]
  const change = digest.previousWeekTotal > 0
    ? ` (${digest.weekTotal <= digest.previousWeekTotal ? "down" : "up"} from ${money(digest.previousWeekTotal)} the week before)`
    : ""
  lines.push(`Last 7 days: ${money(digest.weekTotal)} across ${digest.weekCount} charges${change}.`)
  for (const entry of digest.byTag) lines.push(`${entry.label}: ${money(entry.total)}`)
  if (digest.topCategory) {
    lines.push(`Biggest category: ${digest.topCategory.category} at ${money(digest.topCategory.total)}.`)
  }
  lines.push(
    "",
    `Month-end forecast at this pace: ${money(round2((summary.monthTotal / summary.dayOfMonth) * summary.daysInMonth))} total, ` +
      `🤡 Me ${money(summary.me.forecast)} of ${money(summary.me.limit)}.`,
  )
  const risky = summary.byCategory.filter(
    (entry) => entry.recommended !== null && entry.forecast > entry.recommended,
  )
  for (const entry of risky) {
    lines.push(`⚠️ ${entry.category} forecasting ${money(entry.forecast)} vs ${money(entry.recommended)} target.`)
  }
  return lines.join("\n")
}
