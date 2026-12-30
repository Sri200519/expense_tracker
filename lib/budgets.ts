import budgetConfig from "@/budgets.config.json"

// Shared with the automation via budgets.config.json: 🤡 Me has a hard
// monthly limit; ❤️ Anvi / 🤞 Friends / 😬 Necessities are tracked with no
// limit. Expense categories get a recommended limit slightly below their
// recent monthly average. Keep the math in sync with automation/lib/budgets.mjs.

export interface SpentForOption {
  value: string
  emoji: string
  aliases: string[]
  monthlyLimit: number | null
}

export const SPENT_FOR_OPTIONS = budgetConfig.spentFor as SpentForOption[]
export const RECOMMENDATION = budgetConfig.recommendations

export interface BudgetExpense {
  amount: number
  category: string
  date: Date
  spentFor?: string | null
  pending?: boolean
  owedAmount?: number
  owedStatus?: string | null
  merchant?: string
}

export function spentForLabel(value?: string | null): string {
  const option = SPENT_FOR_OPTIONS.find((entry) => entry.value === value)
  return option ? `${option.emoji} ${option.value}` : "Untagged"
}

const round2 = (value: number) => Math.round(value * 100) / 100
const monthKeyOf = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`

function shiftMonth(key: string, delta: number): string {
  const [year, month] = key.split("-").map(Number)
  const date = new Date(year, month - 1 + delta, 1)
  return monthKeyOf(date)
}

export interface CategoryBudget {
  category: string
  spent: number
  recommended: number | null
  monthlyAverage: number | null
  monthsConsidered: number
  remainingVsRecommended: number | null
  overPace: boolean
}

export interface BudgetSummary {
  monthTotal: number
  dayOfMonth: number
  daysInMonth: number
  daysLeft: number
  me: {
    spent: number
    limit: number
    remaining: number
    percentUsed: number
    perDayLeft: number
  }
  bySpentFor: Array<{
    value: string
    emoji: string
    label: string
    spent: number
    count: number
    limit: number | null
    remaining: number | null
  }>
  untagged: { spent: number; count: number }
  owed: { total: number; count: number }
  byCategory: CategoryBudget[]
}

function recommendCategoryLimit(
  expenses: BudgetExpense[],
  category: string,
  currentMonth: string,
): { recommended: number; monthlyAverage: number; monthsConsidered: number } | null {
  if (!expenses.length) return null
  const earliestMonth = expenses.map((expense) => monthKeyOf(expense.date)).sort()[0]
  const months: string[] = []
  for (let i = 1; i <= RECOMMENDATION.lookbackCompleteMonths; i += 1) {
    const key = shiftMonth(currentMonth, -i)
    if (key >= earliestMonth) months.push(key)
  }
  if (!months.length) return null
  const totals = months.map((key) =>
    round2(
      expenses
        .filter((expense) => expense.category === category && monthKeyOf(expense.date) === key)
        .reduce((sum, expense) => sum + expense.amount, 0),
    ),
  )
  const average = totals.reduce((sum, total) => sum + total, 0) / months.length
  if (average <= 0) return null
  const reduced = average * (1 - RECOMMENDATION.reductionPercent / 100)
  const step = reduced >= 20 ? 5 : 1
  return {
    recommended: Math.max(step, Math.floor(reduced / step) * step),
    monthlyAverage: round2(average),
    monthsConsidered: months.length,
  }
}

export function computeBudgetSummary(expenses: BudgetExpense[], now = new Date()): BudgetSummary {
  const valid = expenses.filter(
    (expense) => Number.isFinite(expense.amount) && expense.amount > 0 && !expense.pending,
  )
  const currentMonth = monthKeyOf(now)
  const dayOfMonth = now.getDate()
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const daysLeft = Math.max(daysInMonth - dayOfMonth, 0)
  const monthExpenses = valid.filter((expense) => monthKeyOf(expense.date) === currentMonth)

  const bySpentFor = SPENT_FOR_OPTIONS.map((option) => {
    const tagged = monthExpenses.filter((expense) => expense.spentFor === option.value)
    const spent = round2(tagged.reduce((sum, expense) => sum + expense.amount, 0))
    return {
      value: option.value,
      emoji: option.emoji,
      label: spentForLabel(option.value),
      spent,
      count: tagged.length,
      limit: option.monthlyLimit,
      remaining: option.monthlyLimit === null ? null : round2(option.monthlyLimit - spent),
    }
  })
  const meEntry = bySpentFor.find((entry) => entry.value === "Me")!
  const meLimit = meEntry.limit ?? 0

  const untaggedExpenses = monthExpenses.filter(
    (expense) => !SPENT_FOR_OPTIONS.some((option) => option.value === expense.spentFor),
  )

  const categoryNames = [...new Set(valid.map((expense) => expense.category || "Other"))]
  const byCategory = categoryNames
    .map((category) => {
      const spent = round2(
        monthExpenses
          .filter((expense) => (expense.category || "Other") === category)
          .reduce((sum, expense) => sum + expense.amount, 0),
      )
      const recommendation = recommendCategoryLimit(valid, category, currentMonth)
      const paceTarget = recommendation
        ? round2((recommendation.recommended * dayOfMonth) / daysInMonth)
        : null
      return {
        category,
        spent,
        recommended: recommendation?.recommended ?? null,
        monthlyAverage: recommendation?.monthlyAverage ?? null,
        monthsConsidered: recommendation?.monthsConsidered ?? 0,
        remainingVsRecommended: recommendation
          ? round2(recommendation.recommended - spent)
          : null,
        overPace: paceTarget !== null && spent > paceTarget,
      }
    })
    .filter((entry) => entry.spent > 0 || entry.recommended !== null)
    .sort((a, b) => b.spent - a.spent)

  return {
    monthTotal: round2(monthExpenses.reduce((sum, expense) => sum + expense.amount, 0)),
    dayOfMonth,
    daysInMonth,
    daysLeft,
    me: {
      spent: meEntry.spent,
      limit: meLimit,
      remaining: round2(meLimit - meEntry.spent),
      percentUsed: meLimit ? round2((meEntry.spent / meLimit) * 100) : 0,
      perDayLeft: round2(Math.max(meLimit - meEntry.spent, 0) / (daysLeft + 1)),
    },
    bySpentFor,
    untagged: {
      spent: round2(untaggedExpenses.reduce((sum, expense) => sum + expense.amount, 0)),
      count: untaggedExpenses.length,
    },
    owed: (() => {
      const outstanding = valid.filter(
        (expense) => expense.owedStatus === "Outstanding" && (expense.owedAmount || 0) > 0,
      )
      return {
        total: round2(outstanding.reduce((sum, expense) => sum + (expense.owedAmount || 0), 0)),
        count: outstanding.length,
      }
    })(),
    byCategory,
  }
}


export interface MonthlyRecap {
  monthLabel: string
  total: number
  meSpent: number
  meLimit: number
  meRemaining: number
  netVsTargets: number
  sweepSuggestion: number
}

export function computeMonthlyRecap(expenses: BudgetExpense[], now = new Date()): MonthlyRecap {
  const lastDayOfPreviousMonth = new Date(now.getFullYear(), now.getMonth(), 0)
  const summary = computeBudgetSummary(expenses, lastDayOfPreviousMonth)
  const targeted = summary.byCategory.filter((entry) => entry.recommended !== null)
  const netVsTargets = round2(
    targeted.reduce((sum, entry) => sum + ((entry.recommended ?? 0) - entry.spent), 0),
  )
  return {
    monthLabel: lastDayOfPreviousMonth.toLocaleDateString("en-US", { month: "long", year: "numeric" }),
    total: summary.monthTotal,
    meSpent: summary.me.spent,
    meLimit: summary.me.limit,
    meRemaining: summary.me.remaining,
    netVsTargets,
    sweepSuggestion: Math.max(Math.floor(netVsTargets), 0),
  }
}
