// Weekly queue: charges still awaiting a Telegram reply get re-pushed
// once a week (Sundays, with the budget reminder) so they can be finished
// instead of rotting. Oldest first, capped per week.

export const WEEKLY_QUEUE_LIMIT = 15

const AWAITING_STATUSES = new Set(["Awaiting reply", "Notification not sent"])

/**
 * entries: [{ id, date, reviewStatus, excluded, pending, ... }]
 * Returns { queue, total } — queue is the oldest `limit` awaiting entries.
 */
export function selectAwaitingQueue(entries, limit = WEEKLY_QUEUE_LIMIT) {
  const awaiting = (entries || [])
    .filter(
      (entry) =>
        AWAITING_STATUSES.has(entry.reviewStatus) && !entry.excluded && !entry.pending,
    )
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
  return { queue: awaiting.slice(0, limit), total: awaiting.length }
}

export function formatQueueHeader(total, sent) {
  const lines = [
    `📥 Weekly queue: ${total} charge${total === 1 ? "" : "s"} still awaiting your reply.`,
  ]
  if (sent < total) {
    lines.push(`Sending the oldest ${sent} now — the rest come next Sunday.`)
  } else {
    lines.push("Reply to each one below to finish it.")
  }
  lines.push(
    "Tip: track an outside owe with \"owes kush 5\", settle one with \"settled kush 5\" — no reply needed.",
  )
  return lines.join("\n")
}

/**
 * "These people owe you" catch-up message.
 * entries: [{ owedBy, owedAmount, owedStatus, merchant, date }]
 * Returns null when nobody owes anything.
 */
export function formatOwedCatchup(entries) {
  const outstanding = (entries || []).filter(
    (entry) => entry.owedStatus === "Outstanding" && entry.owedAmount > 0,
  )
  if (outstanding.length === 0) return null
  const byPerson = new Map()
  for (const entry of outstanding) {
    const name = entry.owedBy || "Friends"
    const group = byPerson.get(name) || { total: 0, items: [] }
    group.total += entry.owedAmount
    group.items.push(entry)
    byPerson.set(name, group)
  }
  const total = outstanding.reduce((sum, entry) => sum + entry.owedAmount, 0)
  const lines = [`🤞 These people owe you $${total.toFixed(2)}:`]
  for (const [name, group] of [...byPerson.entries()].sort((a, b) => b[1].total - a[1].total)) {
    lines.push(`• ${name}: $${group.total.toFixed(2)}`)
    for (const item of group.items.sort((a, b) => String(a.date).localeCompare(String(b.date)))) {
      lines.push(`   – $${item.owedAmount.toFixed(2)} ${item.merchant || "owed"}${item.date ? ` (${item.date})` : ""}`)
    }
  }
  lines.push('Settle with "settled kush 5", or add one with "owes kush 5".')
  return lines.join("\n")
}
