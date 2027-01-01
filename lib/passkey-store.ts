// Passkey credential storage: one excluded marker page in the Notion
// expenses database (same trick as reminder markers). Public keys only —
// nothing secret lives here.
const NOTION_VERSION = "2022-06-28"
const MARKER = "passkey-credential"

export interface StoredPasskey {
  id: string
  publicKey: string // base64url
  counter: number
  transports?: string[]
}

function headers() {
  return {
    Authorization: `Bearer ${process.env.NOTION_API_KEY}`,
    "Notion-Version": NOTION_VERSION,
    "Content-Type": "application/json",
  }
}

async function findMarkerPage(): Promise<any | null> {
  const response = await fetch(
    `https://api.notion.com/v1/databases/${process.env.NOTION_DATABASE_ID}/query`,
    {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        page_size: 5,
        filter: { property: "Merchant", title: { equals: MARKER } },
      }),
    },
  )
  if (!response.ok) return null
  const data = await response.json()
  return data.results?.[0] || null
}

export async function loadPasskey(): Promise<StoredPasskey | null> {
  if (!process.env.NOTION_API_KEY || !process.env.NOTION_DATABASE_ID) return null
  const page = await findMarkerPage()
  const notes = (page?.properties?.Notes?.rich_text || [])
    .map((part: any) => part.plain_text || "")
    .join("")
  try {
    const parsed = JSON.parse(notes)
    return parsed?.id && parsed?.publicKey ? parsed : null
  } catch {
    return null
  }
}

export async function savePasskey(credential: StoredPasskey): Promise<void> {
  const properties = {
    Merchant: { title: [{ text: { content: MARKER } }] },
    Notes: { rich_text: [{ text: { content: JSON.stringify(credential) } }] },
    "Total Amount": { number: 0 },
    Category: { select: { name: "Other" } },
    "Payment Method": { select: { name: "Cash" } },
    Source: { select: { name: "ReminderLog" } },
    Pending: { checkbox: false },
    Excluded: { checkbox: true },
    "Review Status": { select: { name: "Reviewed" } },
    Date: { date: { start: new Date().toISOString().slice(0, 10) } },
  }
  const existing = await findMarkerPage()
  const url = existing
    ? `https://api.notion.com/v1/pages/${existing.id}`
    : "https://api.notion.com/v1/pages"
  const body = existing
    ? { properties }
    : { parent: { database_id: process.env.NOTION_DATABASE_ID }, properties }
  const response = await fetch(url, {
    method: existing ? "PATCH" : "POST",
    headers: headers(),
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error("Failed to save passkey")
}
