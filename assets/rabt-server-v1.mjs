// Download this module to your server. Import it only from server-side code.
// The caller owns consent, verified provider webhooks and durable retry IDs.
const reference = /^[a-zA-Z0-9_-]{1,80}$/
const label = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]{0,79}$/u
const stages = new Set(["widget", "agent", "handoff", "human"])

function check(value) {
  if (!value) throw new TypeError("Invalid Rabt event or configuration")
}
function matches(value, pattern) {
  return typeof value === "string" && pattern.test(value)
}
function fields(input, optional) {
  check(input && typeof input === "object" && !Array.isArray(input))
  check(Object.keys(input).every(key => ["id", "day", "consented", ...optional].includes(key)))
  const { id, day, consented } = input
  check(matches(id, reference) && consented === true)
  check(matches(day, /^\d{4}-\d\d-\d\d$/) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day && day >= "2000-01-01" && day <= new Date().toISOString().slice(0, 10))
  return { id, day, consented }
}

export function createRabt({ origin, key, local = false }) {
  check(typeof window === "undefined" && matches(key, /^[a-zA-Z0-9_-]{43}$/))
  const url = new URL(origin)
  check(url.origin === origin && (url.protocol === "https:" ||
    (local === true && url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port)))
  async function send(body) {
    const response = await fetch(origin + "/api/v1/measurement", {
      method: "POST", redirect: "error", credentials: "omit", cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { authorization: "Bearer " + key, "content-type": "application/json" },
      body: JSON.stringify(body),
    })
    if (response.status !== 204) {
      await response.body?.cancel()
      throw Object.assign(new Error("Rabt measurement rejected (" + response.status + ")"), { status: response.status })
    }
  }
  function visit(input) {
    const common = fields(input, ["channel", "campaign", "placement", "events"])
    const { channel, campaign, placement, events = { page_view: 1 } } = input
    check(matches(channel, label) && matches(campaign, label) && matches(placement, reference))
    check(events && typeof events === "object" && !Array.isArray(events))
    const entries = Object.entries(events)
    check(entries.length >= 1 && entries.length <= 16 && entries.every(([name, n]) =>
      /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(name) && Number.isInteger(n) && n > 0 && n <= 10000))
    return send({ visits: [{ ...common, channel, campaign, placement, context: { events: Object.fromEntries(entries) } }] })
  }
  function outcome(input, paid) {
    const common = fields(input, ["visitIds", "assistance", ...(paid ? ["status", "revenueMicros", "currency"] : ["goal"])])
    const { visitIds = [], assistance = [], currency, revenueMicros, status } = input
    check(Array.isArray(visitIds) && visitIds.length <= 32 && new Set(visitIds).size === visitIds.length &&
      visitIds.every(id => matches(id, reference)))
    check(Array.isArray(assistance) && assistance.length <= 4 && assistance.every(stage => stages.has(stage)) &&
      new Set(assistance).size === assistance.length && (!assistance.length || visitIds.length))
    if (paid) check(status === "paid" && matches(currency, /^[A-Z]{3}$/) &&
      Number.isSafeInteger(revenueMicros) && revenueMicros > 0 && revenueMicros <= 1e12)
    else check(["form_submitted", "registration", "lead"].includes(input.goal))
    const row = { ...common, ...(paid ? { goal: "purchase", currency, revenueMicros } : { goal: input.goal }) }
    return send(visitIds.length ? { receipts: [{ ...row, visitIds: [...visitIds], assistance: [...assistance] }] }
      : { confirmations: [row] })
  }
  return Object.freeze({ visit, form: input => outcome(input, false), payment: input => outcome(input, true) })
}
