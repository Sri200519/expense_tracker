"use client"

import { useState } from "react"
import {
  Banknote,
  Book,
  Car,
  Coffee,
  CreditCard,
  Gift,
  Home,
  MoreHorizontal,
  Package,
  ReceiptText,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Tv,
  Utensils,
  Zap,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { computeAmexCreditBalances, computeAnviSummary, computeBudgetSummary, computeMonthlyRecap, spentForLabel } from "@/lib/budgets"

interface Expense {
  id: string
  amount: number
  category: string
  merchant: string
  date: Date
  paymentMethod?: string
  spentFor?: string | null
  pending?: boolean
  owedAmount?: number
  owedStatus?: string | null
  owedBy?: string | null
  expectedCredit?: number
  creditProgram?: string | null
  statementAmount?: number | null
}

export interface TrackingEntry {
  id: string
  source: string
  date: string | null
  merchant: string
  amount: number
  spentFor?: string | null
  status: string
}

const categoryConfig: Record<string, { icon: typeof Utensils; color: string; barColor: string }> = {
  Food: { icon: Utensils, color: "bg-orange-500/20 text-orange-400", barColor: "bg-orange-400" },
  Coffee: { icon: Coffee, color: "bg-amber-500/20 text-amber-400", barColor: "bg-amber-400" },
  Shopping: { icon: ShoppingBag, color: "bg-pink-500/20 text-pink-400", barColor: "bg-pink-400" },
  Transport: { icon: Car, color: "bg-blue-500/20 text-blue-400", barColor: "bg-blue-400" },
  Home: { icon: Home, color: "bg-emerald-500/20 text-emerald-400", barColor: "bg-emerald-400" },
  Utilities: { icon: Zap, color: "bg-yellow-500/20 text-yellow-400", barColor: "bg-yellow-400" },
  Bills: { icon: Zap, color: "bg-red-500/20 text-red-400", barColor: "bg-red-400" },
  School: { icon: Book, color: "bg-sky-500/20 text-sky-400", barColor: "bg-sky-400" },
  Entertainment: { icon: Tv, color: "bg-purple-500/20 text-purple-400", barColor: "bg-purple-400" },
  Paraphernalia: { icon: Package, color: "bg-slate-500/20 text-slate-400", barColor: "bg-slate-400" },
  Groceries: { icon: ShoppingCart, color: "bg-green-500/20 text-green-400", barColor: "bg-green-400" },
  Gifts: { icon: Gift, color: "bg-rose-500/20 text-rose-400", barColor: "bg-rose-400" },
  Other: { icon: MoreHorizontal, color: "bg-gray-500/20 text-gray-400", barColor: "bg-gray-400" },
}

const paymentIcons: Record<string, typeof CreditCard> = {
  Card: CreditCard,
  "Capital One": CreditCard,
  "American Express": CreditCard,
  Cash: Banknote,
  Venmo: Smartphone,
}

interface SpendingDashboardProps {
  expenses: Expense[]
  tracking?: TrackingEntry[]
}

const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
})

export function SpendingDashboard({ expenses, tracking = [] }: SpendingDashboardProps) {
  const [visibleTransactionCount, setVisibleTransactionCount] = useState(20)
  const now = new Date()
  const validExpenses = expenses.filter((expense) => Number.isFinite(expense.amount) && (expense.amount > 0 || (expense.expectedCredit || 0) > 0))
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const previousMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1)

  const monthlyExpenses = validExpenses.filter((expense) => expense.date >= monthStart && expense.date <= now)
  const previousMonthExpenses = validExpenses.filter(
    (expense) => expense.date >= previousMonthStart && expense.date < monthStart
  )
  const monthlyTotal = monthlyExpenses.reduce((sum, expense) => sum + expense.amount, 0)
  const previousMonthTotal = previousMonthExpenses.reduce((sum, expense) => sum + expense.amount, 0)
  const monthChange = previousMonthTotal === 0
    ? null
    : ((monthlyTotal - previousMonthTotal) / Math.abs(previousMonthTotal)) * 100
  const averagePurchase = monthlyExpenses.length ? monthlyTotal / monthlyExpenses.length : 0

  const monthlyData = Array.from({ length: 6 }, (_, index) => {
    const monthsAgo = 5 - index
    const periodStart = new Date(now.getFullYear(), now.getMonth() - monthsAgo, 1)
    const periodEnd = new Date(now.getFullYear(), now.getMonth() - monthsAgo + 1, 1)
    const total = validExpenses
      .filter((expense) => expense.date >= periodStart && expense.date < periodEnd)
      .reduce((sum, expense) => sum + expense.amount, 0)

    return {
      label: periodStart.toLocaleDateString("en-US", { month: "short" }),
      total,
    }
  })
  const maxMonthlySpend = Math.max(...monthlyData.map((month) => Math.max(Math.abs(month.total), 0)), 1)

  const categoryTotals = monthlyExpenses.reduce((totals, expense) => {
    const current = totals[expense.category] || { total: 0, count: 0 }
    current.total += expense.amount
    current.count += 1
    totals[expense.category] = current
    return totals
  }, {} as Record<string, { total: number; count: number }>)
  const sortedCategories = Object.entries(categoryTotals).sort(([, a], [, b]) => b.total - a.total)
  const maxCategorySpend = Math.max(...sortedCategories.map(([, totals]) => totals.total), 1)

  const paymentTotals = monthlyExpenses.reduce((totals, expense) => {
    const method = expense.paymentMethod || "Card"
    const current = totals[method] || { total: 0, count: 0 }
    current.total += expense.amount
    current.count += 1
    totals[method] = current
    return totals
  }, {} as Record<string, { total: number; count: number }>)
  const sortedPaymentMethods = Object.entries(paymentTotals).sort(([, a], [, b]) => b.total - a.total)

  const recentTransactions = validExpenses.slice(0, visibleTransactionCount)
  const budget = computeBudgetSummary(validExpenses, now)
  const recap = computeMonthlyRecap(validExpenses, now)
  const anvi = computeAnviSummary(validExpenses, now)
  const amexCredits = computeAmexCreditBalances(validExpenses, now)
  const waitingTracking = tracking.filter((entry) => entry.status === "waiting")
  const plannedDates = waitingTracking.filter((entry) => entry.source === "DatePlan")
  const plannedDatesTotal = plannedDates.reduce((sum, entry) => sum + entry.amount, 0)
  const wishlist = waitingTracking.filter((entry) => entry.source === "Wishlist")
  const refunds = waitingTracking.filter((entry) => entry.source === "Refund")
  const [copiedAnvi, setCopiedAnvi] = useState(false)
  const shareAnvi = async () => {
    const text =
      `❤️ Anvi this month: ${currency.format(anvi.total)} across ${anvi.count} charges` +
      (anvi.count ? ` (avg ${currency.format(anvi.average)})` : "") +
      (anvi.previousTotal > 0 ? `. Last month: ${currency.format(anvi.previousTotal)}.` : "") +
      (anvi.topMerchants.length
        ? ` Top spots: ${anvi.topMerchants.map((entry) => `${entry.merchant} ${currency.format(entry.total)}`).join(", ")}.`
        : "")
    try {
      if (navigator.share) await navigator.share({ text })
      else {
        await navigator.clipboard.writeText(text)
        setCopiedAnvi(true)
        setTimeout(() => setCopiedAnvi(false), 2000)
      }
    } catch {
      // Share sheet dismissed; nothing to do.
    }
  }

  const formatDate = (date: Date) => {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const transactionDay = new Date(date.getFullYear(), date.getMonth(), date.getDate())
    const diffDays = Math.round((today.getTime() - transactionDay.getTime()) / 86_400_000)
    if (diffDays === 0) return "Today"
    if (diffDays === 1) return "Yesterday"
    return date.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
    })
  }

  const getCategoryInfo = (categoryName: string) => categoryConfig[categoryName] || categoryConfig.Other

  return (
    <div className="min-h-dvh bg-background px-4 pb-28 safe-area-pt max-w-md mx-auto w-full">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold text-foreground">Analytics</h1>
        <p className="text-sm text-muted-foreground">Monthly, category, and card breakdowns</p>
      </header>

      <div className="bg-card rounded-2xl p-5 mb-4 border border-border">
        <p className="text-xs uppercase tracking-wide text-muted-foreground mb-1">
          {now.toLocaleDateString("en-US", { month: "long" })} spending
        </p>
        <span className="text-4xl font-bold text-foreground">{currency.format(monthlyTotal)}</span>
        <div className="mt-2 flex items-center justify-between gap-3 text-sm text-muted-foreground">
          <span>{monthlyExpenses.length} transactions</span>
          {monthChange !== null && (
            <span className={cn("text-right", monthChange <= 0 ? "text-green-500" : "text-orange-400")}>
              {Math.abs(monthChange).toFixed(0)}% {monthChange <= 0 ? "lower" : "higher"} than last month
            </span>
          )}
        </div>
      </div>


      <div className="bg-card rounded-2xl p-5 mb-5 border border-border">
        <h2 className="text-xs uppercase tracking-wide text-muted-foreground mb-4">
          Budget · day {budget.dayOfMonth} of {budget.daysInMonth}
        </h2>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm font-medium text-foreground">🤡 Me</span>
          <span className={cn("text-sm font-semibold", budget.me.remaining < 0 ? "text-red-500" : "text-foreground")}>
            {budget.me.remaining >= 0
              ? `${currency.format(budget.me.remaining)} left`
              : `${currency.format(Math.abs(budget.me.remaining))} over`}
          </span>
        </div>
        <div className="h-2 bg-secondary rounded-full overflow-hidden mt-2">
          <div
            className={cn("h-full rounded-full transition-all duration-500", budget.me.remaining < 0 ? "bg-red-500" : "bg-primary")}
            style={{ width: `${Math.min(budget.me.percentUsed, 100)}%` }}
          />
        </div>
        <p className="text-xs text-muted-foreground mt-2">
          {currency.format(budget.me.spent)} of {currency.format(budget.me.limit)} ·{" "}
          {budget.me.remaining >= 0
            ? `about ${currency.format(budget.me.perDayLeft)}/day for the rest of the month`
            : "over the monthly limit"}
        </p>

        <div className="mt-4 space-y-2">
          {budget.bySpentFor
            .filter((entry) => entry.limit === null)
            .map((entry) => (
              <div key={entry.value} className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{entry.label} · no limit</span>
                <span className="font-medium text-foreground">
                  {currency.format(entry.spent)}
                  <span className="text-xs text-muted-foreground"> · {entry.count}</span>
                </span>
              </div>
            ))}
          {budget.owed.count > 0 && (
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">🤞 Owed back to you</span>
              <span className="font-medium text-foreground">
                {currency.format(budget.owed.total)}
                <span className="text-xs text-muted-foreground"> · {budget.owed.count}</span>
              </span>
            </div>
          )}
          {budget.untagged.count > 0 && (
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Untagged</span>
              <span className="font-medium text-foreground">
                {currency.format(budget.untagged.spent)}
                <span className="text-xs text-muted-foreground"> · {budget.untagged.count}</span>
              </span>
            </div>
          )}
        </div>

        <p className="text-xs text-muted-foreground mt-3">
          Month-end forecast at this pace: {currency.format(budget.forecastTotal)}
        </p>
        <p className="text-xs text-muted-foreground mt-1">
          💳 Amex credits left:{" "}
          {amexCredits
            .map((entry) => `${entry.label} ${currency.format(entry.remaining)}${entry.period === "semiannual" ? " (half-year)" : ""}`)
            .join(" · ")}
        </p>

        {budget.byCategory.some((entry) => entry.recommended !== null) && (
          <div className="mt-5">
            <h3 className="text-xs uppercase tracking-wide text-muted-foreground mb-3">
              Recommended category limits
            </h3>
            <div className="space-y-3">
              {budget.byCategory
                .filter((entry) => entry.recommended !== null)
                .map((entry) => (
                  <div key={entry.category}>
                    <div className="flex items-center justify-between text-sm mb-1">
                      <span className="text-foreground">{entry.category}</span>
                      <span className="text-muted-foreground">
                        {currency.format(entry.spent)} / {currency.format(entry.recommended!)}
                        {entry.remainingVsRecommended !== null && entry.remainingVsRecommended < 0 ? (
                          <span className="text-red-500"> · over</span>
                        ) : entry.overPace ? (
                          <span className="text-orange-400"> · ahead of pace</span>
                        ) : null}
                      </span>
                    </div>
                    <div className="h-1.5 bg-secondary rounded-full overflow-hidden">
                      <div
                        className={cn(
                          "h-full rounded-full",
                          entry.remainingVsRecommended !== null && entry.remainingVsRecommended < 0
                            ? "bg-red-500"
                            : entry.overPace
                              ? "bg-orange-400"
                              : "bg-emerald-500",
                        )}
                        style={{
                          width: `${Math.min((entry.spent / Math.max(entry.recommended!, 1)) * 100, 100)}%`,
                        }}
                      />
                    </div>
                    <p className="text-[10px] text-muted-foreground mt-1">
                      avg {currency.format(entry.monthlyAverage ?? 0)}/mo, target 10% lower · forecast{" "}
                      {currency.format(entry.forecast)}
                    </p>
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 mb-5">
        <div className="bg-card rounded-xl p-3 border border-border">
          <ReceiptText className="w-4 h-4 text-primary mb-2" />
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Total</p>
          <p className="text-sm font-semibold text-foreground mt-1">{currency.format(monthlyTotal)}</p>
          <p className="text-[10px] text-muted-foreground">{monthlyExpenses.length} charges</p>
        </div>
        <div className="bg-card rounded-xl p-3 border border-border">
          <MoreHorizontal className="w-4 h-4 text-muted-foreground mb-2" />
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Average</p>
          <p className="text-sm font-semibold text-foreground mt-1">{currency.format(averagePurchase)}</p>
          <p className="text-[10px] text-muted-foreground">per charge</p>
        </div>
      </div>

      {budget.owed.count > 0 && (
        <div className="bg-card rounded-2xl p-5 mb-5 border border-border">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs uppercase tracking-wide text-muted-foreground">
              🤞 Owed back to you
            </h2>
            <span className="text-sm font-semibold text-foreground">
              {currency.format(budget.owed.total)}
            </span>
          </div>
          {budget.owedByPerson.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-3">
              {budget.owedByPerson.map((person) => (
                <span key={person.name} className="rounded-full bg-secondary px-3 py-1 text-xs text-foreground">
                  {person.name}: {currency.format(person.total)}
                </span>
              ))}
            </div>
          )}
          <div className="space-y-2">
            {validExpenses
              .filter((expense) => expense.owedStatus === "Outstanding" && (expense.owedAmount || 0) > 0)
              .map((expense) => (
                <div key={expense.id} className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground truncate">
                    {expense.merchant} · {formatDate(expense.date)}
                    {expense.owedBy ? ` · ${expense.owedBy}` : ""}
                  </span>
                  <span className="font-medium text-orange-400 shrink-0 ml-2">
                    {currency.format(expense.owedAmount || 0)}
                  </span>
                </div>
              ))}
          </div>
          <p className="text-[10px] text-muted-foreground mt-3">
            Settles automatically when a matching Venmo payment lands, or reply "settled" to the charge in Telegram.
          </p>
        </div>
      )}

      <div className="bg-card rounded-2xl p-5 mb-5 border border-border">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xs uppercase tracking-wide text-muted-foreground">❤️ Anvi</h2>
          <button
            onClick={shareAnvi}
            className="min-h-[36px] rounded-full bg-secondary px-3 text-xs font-medium text-foreground active:scale-95 transition-transform"
          >
            {copiedAnvi ? "Copied" : "Share summary"}
          </button>
        </div>
        <div className="space-y-2 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">This month</span>
            <span className="font-medium text-foreground">
              {currency.format(anvi.total)}
              <span className="text-xs text-muted-foreground"> · {anvi.count} charges</span>
            </span>
          </div>
          {anvi.count > 0 && (
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Average</span>
              <span className="font-medium text-foreground">{currency.format(anvi.average)}</span>
            </div>
          )}
          {anvi.previousTotal > 0 && (
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Last month</span>
              <span className="font-medium text-foreground">
                {currency.format(anvi.previousTotal)}
                <span className="text-xs text-muted-foreground"> · {anvi.previousCount}</span>
              </span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Forecast</span>
            <span className="font-medium text-foreground">{currency.format(anvi.forecast)}</span>
          </div>
          {plannedDates.length > 0 && (
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Planned dates</span>
              <span className="font-medium text-foreground">
                {currency.format(plannedDatesTotal)}
                <span className="text-xs text-muted-foreground"> · {plannedDates.length}</span>
              </span>
            </div>
          )}
          {plannedDates.length > 0 && (
            <p className="text-xs text-muted-foreground pt-1">
              Projected with plans: {currency.format(anvi.total + plannedDatesTotal)}
              {anvi.previousTotal > 0 && anvi.total + plannedDatesTotal > anvi.previousTotal
                ? " — trending above last month; a cheaper swap on one plan keeps it in line."
                : "."}
            </p>
          )}
          {anvi.topMerchants.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Top spots: {anvi.topMerchants.map((entry) => `${entry.merchant} ${currency.format(entry.total)}`).join(" · ")}
            </p>
          )}
          {plannedDates.map((entry) => (
            <div key={entry.id} className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground truncate">📅 {entry.merchant}</span>
              <span className="font-medium text-foreground shrink-0 ml-2">{currency.format(entry.amount)}</span>
            </div>
          ))}
        </div>
      </div>

      {(wishlist.length > 0 || refunds.length > 0) && (
        <div className="bg-card rounded-2xl p-5 mb-5 border border-border">
          <h2 className="text-xs uppercase tracking-wide text-muted-foreground mb-3">Watching</h2>
          <div className="space-y-2 text-sm">
            {wishlist.map((entry) => (
              <div key={entry.id} className="flex items-center justify-between">
                <span className="text-muted-foreground truncate">
                  ⏳ {entry.merchant}
                  {entry.spentFor ? ` · ${spentForLabel(entry.spentFor)}` : ""}
                </span>
                <span className="font-medium text-foreground shrink-0 ml-2">{currency.format(entry.amount)}</span>
              </div>
            ))}
            {refunds.map((entry) => (
              <div key={entry.id} className="flex items-center justify-between">
                <span className="text-muted-foreground truncate">↩️ Refund from {entry.merchant}</span>
                <span className="font-medium text-emerald-500 shrink-0 ml-2">{currency.format(entry.amount)}</span>
              </div>
            ))}
          </div>
          <p className="text-[10px] text-muted-foreground mt-3">
            Manage these in Telegram: reply bought/skip, got it/cancel on the original message.
          </p>
        </div>
      )}

      <div className="bg-card rounded-2xl p-5 mb-5 border border-border">
        <h2 className="text-xs uppercase tracking-wide text-muted-foreground mb-3">
          {recap.monthLabel} recap
        </h2>
        <div className="space-y-2 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Total spent</span>
            <span className="font-medium text-foreground">{currency.format(recap.total)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">🤡 Me vs {currency.format(recap.meLimit)}</span>
            <span className={cn("font-medium", recap.meRemaining < 0 ? "text-red-500" : "text-emerald-500")}>
              {recap.meRemaining >= 0
                ? `${currency.format(recap.meRemaining)} under`
                : `${currency.format(Math.abs(recap.meRemaining))} over`}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Vs category targets</span>
            <span className="font-medium text-foreground">
              {recap.netVsTargets >= 0
                ? `${currency.format(recap.netVsTargets)} under`
                : `${currency.format(Math.abs(recap.netVsTargets))} over`}
            </span>
          </div>
          {recap.sweepSuggestion > 0 && (
            <p className="text-xs text-muted-foreground pt-1">
              💰 Savings sweep suggestion: move ${recap.sweepSuggestion} to savings.
            </p>
          )}
        </div>
      </div>

      <div className="bg-card rounded-2xl p-5 mb-5 border border-border">
        <h2 className="text-xs uppercase tracking-wide text-muted-foreground mb-4">Monthly spending</h2>
        <div className="space-y-3">
          {monthlyData.map((month) => (
            <div key={month.label} className="flex items-center gap-3">
              <span className="text-xs text-muted-foreground w-10 shrink-0">{month.label}</span>
              <div className="flex-1 h-6 bg-secondary rounded-lg overflow-hidden">
                <div
                  className="h-full rounded-lg bg-primary transition-all duration-500"
                  style={{ width: `${(Math.abs(month.total) / maxMonthlySpend) * 100}%` }}
                />
              </div>
              <span className="text-sm font-medium w-[72px] shrink-0 text-right text-foreground">
                {currency.format(month.total)}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="bg-card rounded-2xl p-5 mb-5 border border-border">
        <h2 className="text-xs uppercase tracking-wide text-muted-foreground mb-4">By category</h2>
        {sortedCategories.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-4">No expenses this month</p>
        ) : (
          <div className="space-y-4">
            {sortedCategories.map(([category, totals]) => {
              const catInfo = getCategoryInfo(category)
              const Icon = catInfo.icon
              const percentage = monthlyTotal > 0 ? (totals.total / monthlyTotal) * 100 : 0

              return (
                <div key={category}>
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className={cn("w-8 h-8 rounded-full flex items-center justify-center shrink-0", catInfo.color)}>
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground truncate">{category}</p>
                        <p className="text-[10px] text-muted-foreground">
                          {totals.count} transactions · {percentage.toFixed(0)}% of total
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0 ml-2">
                      <p className="text-sm font-semibold text-foreground">
                        {currency.format(totals.total)}
                      </p>
                    </div>
                  </div>
                  <div className="h-2 bg-secondary rounded-full overflow-hidden">
                    <div
                      className={cn("h-full rounded-full transition-all duration-500", catInfo.barColor)}
                      style={{ width: `${(totals.total / maxCategorySpend) * 100}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div className="bg-card rounded-2xl p-5 mb-5 border border-border">
        <h2 className="text-xs uppercase tracking-wide text-muted-foreground mb-4">By payment method</h2>
        {sortedPaymentMethods.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-4">No expenses this month</p>
        ) : (
          <div className="space-y-3">
            {sortedPaymentMethods.map(([method, totals]) => {
              const Icon = paymentIcons[method] || CreditCard
              return (
                <div key={method} className="flex items-center gap-3 rounded-xl bg-secondary/50 p-3">
                  <div className="w-9 h-9 rounded-full bg-primary/15 text-primary flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">{method}</p>
                    <p className="text-xs text-muted-foreground">{totals.count} transactions</p>
                  </div>
                  <p className="text-sm font-semibold text-foreground">
                    {currency.format(totals.total)}
                  </p>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div className="bg-card rounded-2xl p-5 border border-border">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xs uppercase tracking-wide text-muted-foreground">All transactions</h2>
          <span className="text-xs text-muted-foreground">{validExpenses.length} total</span>
        </div>
        {recentTransactions.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-4">No transactions yet</p>
        ) : (
          <div className="space-y-3">
            {recentTransactions.map((expense) => {
              const catInfo = getCategoryInfo(expense.category)
              const Icon = catInfo.icon

              return (
                <div key={expense.id} className="flex items-center gap-3">
                  <div className={cn("w-9 h-9 rounded-full flex items-center justify-center shrink-0", catInfo.color)}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">{expense.merchant}</p>
                    <p className="text-xs text-muted-foreground truncate">
                      {expense.category} · {spentForLabel(expense.spentFor)} · {formatDate(expense.date)}
                      {(expense.expectedCredit || 0) > 0
                        ? ` · 💳 ${currency.format(expense.expectedCredit!)} credit expected`
                        : ""}
                      {(expense.owedAmount || 0) > 0
                        ? expense.owedStatus === "Settled"
                          ? ` · 🤞 ${currency.format(expense.owedAmount!)} paid back`
                          : ` · 🤞 ${currency.format(expense.owedAmount!)} owed`
                        : ""}
                    </p>
                  </div>
                  <span className="text-sm font-semibold text-foreground">
                    {expense.amount === 0 ? "$0.00" : `-$${expense.amount.toFixed(2)}`}
                  </span>
                </div>
              )
            })}
            {visibleTransactionCount < validExpenses.length && (
              <button
                onClick={() => setVisibleTransactionCount((count) => count + 20)}
                className="w-full rounded-xl bg-secondary py-3 text-sm font-medium text-secondary-foreground transition-colors hover:bg-secondary/80"
              >
                Show 20 more ({validExpenses.length - visibleTransactionCount} remaining)
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
