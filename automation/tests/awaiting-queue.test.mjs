import assert from "node:assert/strict"
import test from "node:test"

import { formatQueueHeader, selectAwaitingQueue } from "../lib/awaiting-queue.mjs"

const entry = (date, reviewStatus = "Awaiting reply", extra = {}) => ({
  date, reviewStatus, excluded: false, pending: false, ...extra,
})

test("queue picks awaiting charges oldest first, skips reviewed/excluded/pending", () => {
  const { queue, total } = selectAwaitingQueue([
    entry("2027-01-05"),
    entry("2027-01-01", "Notification not sent"),
    entry("2027-01-02", "Reviewed"),
    entry("2027-01-03", "Awaiting reply", { excluded: true }),
    entry("2027-01-04", "Awaiting reply", { pending: true }),
  ])
  assert.equal(total, 2)
  assert.deepEqual(queue.map((item) => item.date), ["2027-01-01", "2027-01-05"])
})

test("queue caps at the weekly limit", () => {
  const entries = Array.from({ length: 20 }, (_, i) =>
    entry(`2027-01-${String(i + 1).padStart(2, "0")}`),
  )
  const { queue, total } = selectAwaitingQueue(entries)
  assert.equal(total, 20)
  assert.equal(queue.length, 15)
  assert.match(formatQueueHeader(total, queue.length), /oldest 15/)
})

test("empty queue", () => {
  assert.deepEqual(selectAwaitingQueue([]), { queue: [], total: 0 })
})
