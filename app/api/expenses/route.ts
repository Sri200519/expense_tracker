import { NextResponse } from "next/server"

export const dynamic = 'force-dynamic'

const NOTION_QUERY_PAGE_SIZE = 100

export async function GET() {
  try {
    if (!process.env.NOTION_API_KEY || !process.env.NOTION_DATABASE_ID) {
      console.error("Missing Notion environment variables")
      return NextResponse.json(
        { success: false, error: "Notion integration is not configured" },
        { status: 500 }
      )
    }

    const results: any[] = []
    let startCursor: string | undefined

    do {
      const response = await fetch(`https://api.notion.com/v1/databases/${process.env.NOTION_DATABASE_ID}/query`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${process.env.NOTION_API_KEY}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          sorts: [
            {
              property: "Date",
              direction: "descending"
            }
          ],
          filter: {
            and: [
              {
                property: "Excluded",
                checkbox: { equals: false }
              },
              {
                property: "Total Amount",
                number: { is_not_empty: true }
              },
              {
                or: [
                  { property: "Total Amount", number: { greater_than: 0 } },
                  { property: "Expected Credit", number: { greater_than: 0 } },
                  { property: "Owed Amount", number: { greater_than: 0 } },
                ],
              }
            ]
          },
          page_size: NOTION_QUERY_PAGE_SIZE,
          ...(startCursor ? { start_cursor: startCursor } : {})
        })
      })

      const data = await response.json()

      if (!response.ok) {
        console.error("Notion API Error:", data)
        throw new Error(data.message || "Failed to query Notion")
      }

      results.push(...data.results)
      startCursor = data.has_more && data.next_cursor ? data.next_cursor : undefined
    } while (startCursor)

    const expenses = results.map((page: any) => {
      const properties = page.properties
      
      // Extract properties safely
      const dateStr = properties["Date"]?.date?.start || new Date().toISOString()
      const merchant = properties["Merchant"]?.title?.[0]?.plain_text || "Unknown"
      const amount = properties["Total Amount"]?.number
      const category = properties["Category"]?.select?.name || "Other"
      const paymentMethod = properties["Payment Method"]?.select?.name || "Card"
      const spentFor = properties["Spent For"]?.select?.name || null
      const pending = Boolean(properties["Pending"]?.checkbox)
      const owedAmount = properties["Owed Amount"]?.number || 0
      const owedStatus = properties["Owed Status"]?.select?.name || null
      const owedBy =
        properties["Owed By"]?.rich_text?.map((part: any) => part.plain_text || "").join("") || null

      return {
        id: page.id,
        date: new Date(dateStr),
        merchant,
        amount,
        category,
        paymentMethod,
        spentFor,
        pending,
        owedAmount,
        owedStatus,
        owedBy,
        expectedCredit: properties["Expected Credit"]?.number || 0,
        creditProgram:
          properties["Credit Program"]?.rich_text?.map((part: any) => part.plain_text || "").join("") || null,
        statementAmount: properties["Statement Amount"]?.number ?? null,
      }
    })

    // Tracking-only entries (wishlist / expected refunds / planned dates).
    // Best-effort: if the Source options do not exist yet, return none.
    let tracking: any[] = []
    try {
      const trackingResponse = await fetch(
        `https://api.notion.com/v1/databases/${process.env.NOTION_DATABASE_ID}/query`,
        {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${process.env.NOTION_API_KEY}`,
            "Notion-Version": "2022-06-28",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            sorts: [{ property: "Date", direction: "descending" }],
            filter: {
              or: ["Wishlist", "Refund", "DatePlan"].map((name) => ({
                property: "Source",
                select: { equals: name },
              })),
            },
            page_size: 100,
          }),
        },
      )
      const trackingData = await trackingResponse.json()
      if (trackingResponse.ok) {
        tracking = (trackingData.results || []).map((page: any) => {
          const properties = page.properties
          const notes =
            properties["Notes"]?.rich_text?.map((part: any) => part.plain_text || "").join("") || ""
          return {
            id: page.id,
            source: properties["Source"]?.select?.name || "",
            date: properties["Date"]?.date?.start || null,
            merchant: properties["Merchant"]?.title?.[0]?.plain_text || "Unknown",
            amount: properties["Total Amount"]?.number || 0,
            spentFor: properties["Spent For"]?.select?.name || null,
            status: (notes.match(/status:([a-z]+)/i)?.[1] || "waiting").toLowerCase(),
          }
        })
      }
    } catch {
      tracking = []
    }

    return NextResponse.json({
      success: true,
      expenses,
      tracking,
    }, {
      headers: {
        "Cache-Control": "no-store, max-age=0"
      }
    })
  } catch (error) {
    console.error("Error fetching expenses:", error)
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    )
  }
}
