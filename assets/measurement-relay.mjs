// Install on your own server as app/api/rabt/collect/route.js. See measurement-guide.txt.
const empty = status => new Response(null, { status })
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
function httpsOrigin(value) {
  const url = new URL(value)
  if (url.protocol !== "https:" || url.origin !== value) throw new Error("Expected an HTTPS origin")
  return url
}

function dimensions(ua) {
  if (!ua) return {}
  const browser = /Edg[A-Za-z]*\//.test(ua) ? "Edge" : /Firefox|FxiOS/.test(ua) ? "Firefox"
    : /Chrome|CriOS/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "Other"
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad|iPod/.test(ua) ? "iOS"
    : /Windows/.test(ua) ? "Windows" : /Macintosh/.test(ua) ? "macOS"
    : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "Other"
  const device = /iPad|Tablet|Android(?!.*Mobile)/i.test(ua) ? "Tablet"
    : /Mobi|iPhone|iPod/i.test(ua) ? "Mobile" : os === "Other" ? undefined : "Desktop"
  return { browser, os, device }
}

function visit(row, site, ua, campaigns, pages) {
  if (row?.consented !== true || typeof row.id !== "string" || !uuid.test(row.id)) return
  const today = Date.now()
  if (![today, today - 86400000].some(time => row.day === new Date(time).toISOString().slice(0, 10))) return
  const input = row.context
  if (input?.events?.page_view !== 1) return
  const context = { site, ...dimensions(ua), events: { page_view: 1 } }
  if (typeof input.sessionStart === "boolean") context.sessionStart = input.sessionStart
  if (typeof input.page === "string" && /^\/[a-zA-Z0-9_/-]{0,99}$/.test(input.page) && pages.includes(input.page))
    context.page = input.page
  for (const metric of ["lcp", "inp", "cls"]) {
    const value = input.vitals?.[metric]
    if (Number.isFinite(value) && value >= 0 && value <= (metric === "cls" ? 1000 : 3600000)) {
      context.vitals ??= {}
      context.vitals[metric] = value
    }
  }
  const match = campaigns.find(item => ["channel", "campaign", "placement"].every(
    key => typeof item?.[key] === "string" && item[key] === row[key],
  ))
  const { channel, campaign, placement } = match || { channel: "Unattributed", campaign: "Website", placement: "page" }
  return { id: row.id, day: row.day, consented: true, channel, campaign, placement, context }
}

export async function POST(request) {
  const key = process.env.RABT_MEASUREMENT_KEY
  let site, dashboard, campaigns, pages
  try {
    const local = process.env.NODE_ENV === "development" &&
      process.env.RABT_DASHBOARD_ORIGIN === "http://127.0.0.1:3197" &&
      /^http:\/\/localhost:[1-9][0-9]{0,4}$/.test(process.env.RABT_SITE_ORIGIN)
    site = local ? new URL(process.env.RABT_SITE_ORIGIN) : httpsOrigin(process.env.RABT_SITE_ORIGIN)
    dashboard = local ? new URL(process.env.RABT_DASHBOARD_ORIGIN) : httpsOrigin(process.env.RABT_DASHBOARD_ORIGIN)
    campaigns = JSON.parse(process.env.RABT_CAMPAIGNS || "[]")
    pages = JSON.parse(process.env.RABT_PUBLIC_PAGES || "[]")
    if (!Array.isArray(campaigns) || !Array.isArray(pages) || !/^[a-zA-Z0-9_-]{43}$/.test(key)
      || !/^[a-z0-9][a-z0-9.-]{0,79}$/.test(site.hostname) || /(?:\d+\.){3}\d+/.test(site.hostname)) return empty(503)
  } catch { return empty(503) }
  const headers = request.headers
  if (request.method !== "POST" || headers.get("origin") !== site.origin
    || headers.get("x-rabt-measurement") !== "1" || headers.get("content-type") !== "application/json") return empty(403)
  let row
  try {
    const reader = request.body.getReader()
    const bytes = new Uint8Array(4096)
    let size = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (size + value.length > bytes.length) {
        await reader.cancel()
        return empty(413)
      }
      bytes.set(value, size)
      size += value.length
    }
    row = JSON.parse(new TextDecoder().decode(bytes.subarray(0, size)))
  } catch { return empty(400) }
  const record = visit(row, site.hostname, headers.get("user-agent"), campaigns, pages)
  if (!record) return empty(400)
  try {
    const response = await fetch(dashboard.origin + "/api/v1/measurement", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify({ visits: [record] }),
    })
    return empty(response.status === 204 ? 204 : 502)
  } catch { return empty(502) }
}
