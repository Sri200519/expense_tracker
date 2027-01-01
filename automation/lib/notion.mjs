import { notionConfig } from "./config.mjs"
import { SPENT_FOR_OPTIONS } from "./spent-for.mjs"

const NOTION_VERSION = "2022-06-28"

function richText(content) {
  return content
    ? { rich_text: [{ type: "text", text: { content: String(content).slice(0, 2000) } }] }
    : { rich_text: [] }
}

function title(content) {
  return { title: [{ type: "text", text: { content: String(content || "Unknown").slice(0, 2000) } }] }
}

async function notionRequest(path, { method = "GET", body } = {}) {
  const { apiKey } = notionConfig()
  const response = await fetch(`https://api.notion.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Notion-Version": NOTION_VERSION,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  })

  const data = await response.json()
  if (!response.ok) {
    throw new Error(`Notion ${method} ${path} failed: ${data.message || `HTTP ${response.status}`}`)
  }
  return data
}

export async function ensureExpenseSchema() {
  const { databaseId } = notionConfig()
  const database = await notionRequest(`/databases/${databaseId}`)
  const existing = database.properties || {}
  const additions = {}

  if (!existing["Statement Amount"]) additions["Statement Amount"] = { number: { format: "dollar" } }
  if (!existing["Plaid Transaction ID"]) additions["Plaid Transaction ID"] = { rich_text: {} }
  if (!existing["Plaid Account ID"]) additions["Plaid Account ID"] = { rich_text: {} }
  if (!existing["Plaid Item"]) additions["Plaid Item"] = { rich_text: {} }
  if (!existing.Source) {
    additions.Source = {
      select: { options: [{ name: "Plaid", color: "blue" }, { name: "Manual", color: "gray" }, { name: "Wishlist", color: "purple" }, { name: "Refund", color: "green" }, { name: "DatePlan", color: "pink" }, { name: "ReminderLog", color: "gray" }] },
    }
  }
  if (!existing.Pending) additions.Pending = { checkbox: {} }
  if (!existing.Excluded) additions.Excluded = { checkbox: {} }
  if (!existing["Category Needs Review"]) additions["Category Needs Review"] = { checkbox: {} }
  if (!existing["Review Status"]) {
    additions["Review Status"] = {
      select: {
        options: [
          { name: "Awaiting reply", color: "yellow" },
          { name: "Reviewed", color: "green" },
          { name: "Notification not sent", color: "gray" },
        ],
      },
    }
  }
  const sourceOptions = existing.Source?.select?.options || []
  const missingSources = ["Wishlist", "Refund", "DatePlan", "ReminderLog"].filter(
    (name) => !sourceOptions.some((option) => option.name === name),
  )
  if (existing.Source && missingSources.length > 0) {
    additions.Source = {
      select: {
        options: [
          ...sourceOptions.map(({ name, color }) => ({ name, color })),
          ...missingSources.map((name) => ({ name, color: "default" })),
        ],
      },
    }
  }
  if (!existing["Owed By"]) additions["Owed By"] = { rich_text: {} }
  if (!existing["Expected Credit"]) additions["Expected Credit"] = { number: { format: "dollar" } }
  if (!existing["Credit Program"]) additions["Credit Program"] = { rich_text: {} }
  if (!existing["Telegram Message ID"]) additions["Telegram Message ID"] = { number: {} }
  if (!existing["Telegram User Message ID"]) additions["Telegram User Message ID"] = { number: {} }
  if (!existing["Owed Amount"]) additions["Owed Amount"] = { number: { format: "dollar" } }
  if (!existing["Owed Status"]) {
    additions["Owed Status"] = {
      select: {
        options: [
          { name: "Outstanding", color: "yellow" },
          { name: "Settled", color: "green" },
        ],
      },
    }
  }
  const spentForOptions = existing["Spent For"]?.select?.options || []
  const missingSpentFor = SPENT_FOR_OPTIONS.filter(
    (option) => !spentForOptions.some((existingOption) => existingOption.name === option.value),
  )
  if (!existing["Spent For"]) {
    additions["Spent For"] = {
      select: {
        options: SPENT_FOR_OPTIONS.map((option) => ({ name: option.value, color: "default" })),
      },
    }
  } else if (missingSpentFor.length > 0) {
    additions["Spent For"] = {
      select: {
        options: [
          ...spentForOptions.map(({ name, color }) => ({ name, color })),
          ...missingSpentFor.map((option) => ({ name: option.value, color: "default" })),
        ],
      },
    }
  }

  const paymentOptions = existing["Payment Method"]?.select?.options || []
  const missingPaymentOptions = ["Capital One", "American Express", "Venmo", "Card", "Cash"].filter(
    (name) => !paymentOptions.some((option) => option.name === name),
  )
  if (existing["Payment Method"] && missingPaymentOptions.length > 0) {
    additions["Payment Method"] = {
      select: {
        options: [
          ...paymentOptions.map(({ name, color }) => ({ name, color })),
          ...missingPaymentOptions.map((name) => ({ name, color: "default" })),
        ],
      },
    }
  }

  const categoryOptions = existing.Category?.select?.options || []
  const expectedCategories = ["Food", "Shopping", "School", "Transport", "Entertainment", "Paraphernalia", "Groceries", "Gifts", "Other"]
  const missingCategories = expectedCategories.filter(
    (name) => !categoryOptions.some((option) => option.name === name),
  )
  if (existing.Category && missingCategories.length > 0) {
    additions.Category = {
      select: {
        options: [
          ...categoryOptions.map(({ name, color }) => ({ name, color })),
          ...missingCategories.map((name) => ({ name, color: "default" })),
        ],
      },
    }
  }

  if (Object.keys(additions).length > 0) {
    await notionRequest(`/databases/${databaseId}`, {
      method: "PATCH",
      body: { properties: additions },
    })
  }

  return Object.keys(additions)
}

export async function listPlaidExpenses() {
  const { databaseId } = notionConfig()
  const pages = []
  let cursor

  do {
    const body = {
      page_size: 100,
      filter: { property: "Plaid Transaction ID", rich_text: { is_not_empty: true } },
    }
    if (cursor) body.start_cursor = cursor

    const data = await notionRequest(`/databases/${databaseId}/query`, { method: "POST", body })
    pages.push(...data.results)
    cursor = data.has_more ? data.next_cursor : undefined
  } while (cursor)

  return pages
}

// Every page reachable from Telegram: Plaid review prompts plus manual
// cash expenses added by messaging the bot. Used to match replies and to
// make cash entry idempotent across hourly runs.
export async function listTelegramExpenses() {
  const { databaseId } = notionConfig()
  const pages = []
  let cursor

  do {
    const body = {
      page_size: 100,
      filter: {
        or: [
          { property: "Telegram Message ID", number: { is_not_empty: true } },
          { property: "Telegram User Message ID", number: { is_not_empty: true } },
        ],
      },
    }
    if (cursor) body.start_cursor = cursor

    const data = await notionRequest(`/databases/${databaseId}/query`, { method: "POST", body })
    pages.push(...data.results)
    cursor = data.has_more ? data.next_cursor : undefined
  } while (cursor)

  return pages
}

// Every expense that counts toward a budget: reviewed/manual amounts only,
// never excluded rows and never charges that are still pending.
export async function listBudgetExpenses() {
  const { databaseId } = notionConfig()
  const pages = []
  let cursor

  do {
    const body = {
      page_size: 100,
      filter: {
        and: [
          { property: "Excluded", checkbox: { equals: false } },
          { property: "Pending", checkbox: { equals: false } },
          {
            or: [
              { property: "Total Amount", number: { greater_than: 0 } },
              { property: "Owed Amount", number: { greater_than: 0 } },
            ],
          },
        ],
      },
    }
    if (cursor) body.start_cursor = cursor

    const data = await notionRequest(`/databases/${databaseId}/query`, { method: "POST", body })
    pages.push(...data.results)
    cursor = data.has_more ? data.next_cursor : undefined
  } while (cursor)

  return pages.map((page) => ({
    id: page.id,
    amount: pageNumber(page.properties?.["Total Amount"]) || 0,
    date: page.properties?.Date?.date?.start || "",
    category: pageSelect(page.properties?.Category) || "Other",
    spentFor: pageSelect(page.properties?.["Spent For"]) || null,
    merchant: pageText(page.properties?.Merchant),
    owedAmount: pageNumber(page.properties?.["Owed Amount"]) || 0,
    owedStatus: pageSelect(page.properties?.["Owed Status"]) || null,
    owedBy: pageText(page.properties?.["Owed By"]) || null,
    expectedCredit: pageNumber(page.properties?.["Expected Credit"]) || 0,
    creditProgram: pageText(page.properties?.["Credit Program"]) || null,
    statementAmount: pageNumber(page.properties?.["Statement Amount"]),
    notes: pageText(page.properties?.Notes),
  }))
}

export function pageText(property) {
  if (!property) return ""
  const values = property.rich_text || property.title || []
  return values.map((value) => value.plain_text || "").join("")
}

export function pageSelect(property) {
  return property?.select?.name || ""
}

export function pageNumber(property) {
  return typeof property?.number === "number" ? property.number : null
}

export function pageCheckbox(property) {
  return Boolean(property?.checkbox)
}

export function paymentMethodForItem(itemLabel) {
  return itemLabel === "Venmo" ? "Venmo" : "Card"
}

export function plaidTransactionId(page) {
  return pageText(page.properties?.["Plaid Transaction ID"])
}

export function telegramMessageId(page) {
  return pageNumber(page.properties?.["Telegram Message ID"])
}

export function transactionProperties({
  transaction,
  account,
  itemLabel,
  category,
  categoryNeedsReview = false,
  excluded = false,
  preservePersonalAmount = false,
  includeNotes = true,
  spentFor = null,
  personalAmount = null,
  expectedCredit = null,
}) {
  const merchant = transaction.merchant_name || transaction.name || "Unknown"
  const pfc = transaction.personal_finance_category
  const accountName = account?.official_name || account?.name || itemLabel
  const mask = account?.mask ? ` ••••${account.mask}` : ""
  const notes = [
    pfc?.primary ? `Plaid category: ${pfc.primary}` : null,
    pfc?.detailed ? `Plaid detail: ${pfc.detailed}` : null,
    accountName ? `Account: ${accountName}${mask}` : null,
  ]
    .filter(Boolean)
    .join(" | ")

  const properties = {
    Date: { date: { start: transaction.date } },
    Merchant: title(merchant),
    "Statement Amount": { number: transaction.amount },
    Category: { select: { name: category } },
    "Category Needs Review": { checkbox: Boolean(categoryNeedsReview) },
    "Payment Method": { select: { name: paymentMethodForItem(itemLabel) } },
    "Plaid Transaction ID": richText(transaction.transaction_id),
    "Plaid Account ID": richText(transaction.account_id),
    "Plaid Item": richText(itemLabel),
    Source: { select: { name: "Plaid" } },
    Pending: { checkbox: Boolean(transaction.pending) },
    Excluded: { checkbox: Boolean(excluded) },
    "Auto-Detected": { checkbox: true },
  }

  if (spentFor) properties["Spent For"] = { select: { name: spentFor } }
  if (expectedCredit) {
    properties["Expected Credit"] = { number: expectedCredit.credit }
    properties["Credit Program"] = richText(expectedCredit.program.id)
  }
  if (!preservePersonalAmount) {
    properties["Total Amount"] = { number: excluded ? 0 : personalAmount }
  }
  if (includeNotes && notes) properties.Notes = richText(notes)
  return properties
}

export async function createExpense(properties) {
  const { databaseId } = notionConfig()
  return notionRequest("/pages", {
    method: "POST",
    body: { parent: { database_id: databaseId }, properties },
  })
}

export async function updateExpense(pageId, properties) {
  return notionRequest(`/pages/${pageId}`, { method: "PATCH", body: { properties } })
}

export async function archiveExpense(pageId) {
  return notionRequest(`/pages/${pageId}`, { method: "PATCH", body: { archived: true } })
}

export async function markNotification(pageId, messageId) {
  return updateExpense(pageId, {
    "Telegram Message ID": { number: messageId },
    "Review Status": { select: { name: "Awaiting reply" } },
  })
}

export async function markNotificationMissing(pageId) {
  return updateExpense(pageId, {
    "Review Status": { select: { name: "Notification not sent" } },
  })
}

export async function applyPersonalReview(pageId, amount, category, existingNotes, spentFor = null, owed = null, credit = null) {
  const categoryLine = category ? ` | Category confirmed: ${category}` : ""
  const spentForLine = spentFor ? ` | Spent for: ${spentFor}` : ""
  const reviewLine = `Your share confirmed from Telegram: $${amount.toFixed(2)}${categoryLine}${spentForLine}`
  const notes = existingNotes ? `${existingNotes}\n${reviewLine}` : reviewLine
  const properties = {
    "Total Amount": { number: amount },
    "Review Status": { select: { name: "Reviewed" } },
    "Category Needs Review": { checkbox: false },
    Excluded: { checkbox: false },
    Notes: richText(notes),
  }
  if (category) properties.Category = { select: { name: category } }
  if (spentFor) properties["Spent For"] = { select: { name: spentFor } }
  if (owed) {
    properties["Owed Amount"] = { number: owed.owedAmount }
    properties["Owed Status"] =
      owed.owedAmount > 0 ? { select: { name: "Outstanding" } } : { select: null }
    properties["Owed By"] = richText(owed.owedAmount > 0 ? owed.owedBy || "" : "")
  }
  if (credit) {
    properties["Expected Credit"] = { number: credit.credit }
    properties["Credit Program"] = richText(credit.program.id)
  }
  return updateExpense(pageId, properties)
}

export async function excludeExpense(pageId, existingNotes) {
  const exclusionLine = "Excluded from expenses from Telegram: your share was 0."
  const notes = existingNotes ? `${existingNotes}\n${exclusionLine}` : exclusionLine
  return updateExpense(pageId, {
    "Total Amount": { number: 0 },
    "Review Status": { select: { name: "Reviewed" } },
    "Category Needs Review": { checkbox: false },
    Excluded: { checkbox: true },
    Notes: richText(notes),
  })
}

export async function markAutoSaved(pageId, messageId) {
  return updateExpense(pageId, {
    "Telegram Message ID": { number: messageId },
    "Review Status": { select: { name: "Reviewed" } },
  })
}

export async function createManualExpense({
  date,
  merchant,
  amount,
  category,
  spentFor,
  owed,
  telegramUserMessageId,
}) {
  const properties = {
    Date: { date: { start: date } },
    Merchant: title(merchant),
    "Total Amount": { number: amount },
    Category: { select: { name: category } },
    "Payment Method": { select: { name: "Cash" } },
    Source: { select: { name: "Manual" } },
    Pending: { checkbox: false },
    Excluded: { checkbox: false },
    "Review Status": { select: { name: "Reviewed" } },
    "Telegram User Message ID": { number: telegramUserMessageId },
    Notes: richText("Added from Telegram cash entry."),
  }
  if (spentFor) properties["Spent For"] = { select: { name: spentFor } }
  if (owed?.owedAmount > 0) {
    properties["Owed Amount"] = { number: owed.owedAmount }
    properties["Owed Status"] = { select: { name: "Outstanding" } }
    if (owed.owedBy) properties["Owed By"] = richText(owed.owedBy)
  }
  return createExpense(properties)
}

export async function settleOwed(pageId, existingNotes, settlementLine) {
  const notes = existingNotes ? `${existingNotes}\n${settlementLine}` : settlementLine
  return updateExpense(pageId, {
    "Owed Status": { select: { name: "Settled" } },
    Notes: richText(notes),
  })
}

// Tracking-only pages (wishlist / expected refunds / planned dates). They are
// Excluded so they never count toward budgets until converted by a reply.
export async function listTrackingExpenses() {
  const { databaseId } = notionConfig()
  const pages = []
  let cursor
  do {
    const body = {
      page_size: 100,
      filter: {
        or: ["Wishlist", "Refund", "DatePlan"].map((name) => ({
          property: "Source",
          select: { equals: name },
        })),
      },
    }
    if (cursor) body.start_cursor = cursor
    const data = await notionRequest(`/databases/${databaseId}/query`, { method: "POST", body })
    pages.push(...data.results)
    cursor = data.has_more ? data.next_cursor : undefined
  } while (cursor)
  return pages.map((page) => ({
    id: page.id,
    source: pageSelect(page.properties?.Source),
    amount: pageNumber(page.properties?.["Total Amount"]) || 0,
    date: page.properties?.Date?.date?.start || "",
    merchant: pageText(page.properties?.Merchant),
    category: pageSelect(page.properties?.Category) || "Other",
    spentFor: pageSelect(page.properties?.["Spent For"]) || null,
    notes: pageText(page.properties?.Notes),
    telegramMessageId: pageNumber(page.properties?.["Telegram Message ID"]),
    telegramUserMessageId: pageNumber(page.properties?.["Telegram User Message ID"]),
  }))
}

export async function createTrackingExpense({ source, date, merchant, amount, category, spentFor, telegramUserMessageId, notes }) {
  const properties = {
    Date: { date: { start: date } },
    Merchant: title(merchant),
    "Total Amount": { number: amount },
    Category: { select: { name: category || "Other" } },
    "Payment Method": { select: { name: "Cash" } },
    Source: { select: { name: source } },
    Pending: { checkbox: false },
    Excluded: { checkbox: true },
    "Review Status": { select: { name: "Reviewed" } },
    "Telegram User Message ID": { number: telegramUserMessageId },
    Notes: richText(notes || "status:waiting"),
  }
  if (spentFor) properties["Spent For"] = { select: { name: spentFor } }
  return createExpense(properties)
}

// Send-once markers so backup cron times never double-send a reminder.
export async function getReminderMarker(key) {
  const { databaseId } = notionConfig()
  const data = await notionRequest(`/databases/${databaseId}/query`, {
    method: "POST",
    body: {
      page_size: 10,
      filter: {
        and: [
          { property: "Source", select: { equals: "ReminderLog" } },
          { property: "Merchant", title: { equals: key } },
        ],
      },
    },
  })
  const page = data.results?.[0]
  if (!page) return null
  return { id: page.id, value: pageText(page.properties?.Notes) }
}

export async function setReminderMarker(key, value, date) {
  const existing = await getReminderMarker(key)
  if (existing) {
    return updateExpense(existing.id, {
      Notes: richText(value),
      Date: { date: { start: date } },
    })
  }
  return createExpense({
    Date: { date: { start: date } },
    Merchant: title(key),
    "Total Amount": { number: 0 },
    Category: { select: { name: "Other" } },
    "Payment Method": { select: { name: "Cash" } },
    Source: { select: { name: "ReminderLog" } },
    Pending: { checkbox: false },
    Excluded: { checkbox: true },
    "Review Status": { select: { name: "Reviewed" } },
    Notes: richText(value),
  })
}
