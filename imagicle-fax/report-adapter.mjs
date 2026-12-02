/**
 * Imagicle Digital Fax read-only report adapter.
 * Source documentation: https://kbp.imagicle.com/ucxdf/get-inbound-faxes-list
 * Works server-side only; no credentials, faxes or documents are stored here.
 */
export const IMAGICLE_BASE_URL =
  "https://visionbank-public.imagicle.cloud/fw/Apps/StoneFax/WebAPI/Faxes";

const DIRECTIONS = Object.freeze(["Inbound", "Outbound"]);
const MS_DAY = 86400000;

function dayInChicago(timestamp) {
  if (typeof timestamp !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(timestamp)) {
    throw new Error("Imagicle fax timestamp is missing or invalid");
  }
  // Imagicle samples have no UTC offset. Preserve that calendar date unless
  // the tenant confirms which timezone its server uses for fax timestamps.
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp)) return timestamp.slice(0, 10);
  const time = Date.parse(timestamp);
  if (!Number.isFinite(time)) throw new Error("Invalid timestamp offset");
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(time).filter(p => ["year", "month", "day"].includes(p.type))
      .map(p => [p.type, p.value])
  );
}

export function faxCalendarDay(timestamp) {
  const result = dayInChicago(timestamp);
  return typeof result === "string"
    ? result
    : `${result.year}-${result.month}-${result.day}`;
}
function boundedDay(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      Number.isNaN(Date.parse(day + "T12:00:00Z"))) {
    throw new Error("Invalid fax report day");
  }
  return day;
}
function adjacentDay(day, delta) {
  return new Date(Date.parse(day + "T12:00:00Z") + delta * MS_DAY)
    .toISOString().slice(0, 10);
}
export function normalizeImagicleFax(fax, direction) {
  if (!DIRECTIONS.includes(direction) || !fax || typeof fax.faxId !== "string" ||
      !fax.faxId.trim() || !fax.date) throw new Error("Invalid Imagicle fax record");
  return {
    source: "Imagicle Digital Fax",
    id: fax.faxId,
    direction,
    date: fax.date,
    reportDate: faxCalendarDay(fax.date),
    // The user responsible for the fax, not the administrator API login.
    username: typeof fax.username === "string" ? fax.username : "",
    sentByUser: direction === "Outbound" && typeof fax.username === "string"
      ? fax.username : "",
    status: typeof fax.status === "string" ? fax.status : "Unknown",
    senderName: fax.sender?.name || "",
    senderNumber: fax.sender?.faxNumber || "",
    recipientName: fax.recipient?.name || "",
    recipientNumber: fax.recipient?.faxNumber || "",
    subject: fax.subject || "",
    // Optional fields only: never invent pages, duration or reference number.
    pages: fax.numberOfPages != null && Number.isFinite(Number(fax.numberOfPages))
      ? Number(fax.numberOfPages) : null,
    referenceNumber: typeof fax.referenceNumber === "string" ? fax.referenceNumber : "",
    durationSeconds: null
  };
}
export async function fetchImagicleFaxReport({
  username, password, startDay, endDay, fetchImpl = fetch, baseUrl = IMAGICLE_BASE_URL,
  pageSize = 100, maxPages = 100
}) {
  boundedDay(startDay); boundedDay(endDay);
  if (startDay > endDay) throw new Error("Fax report start is after end");
  if (!username || !password) throw new Error("Imagicle credentials not configured");
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 500 ||
      !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 100) {
    throw new Error("Invalid fax pagination limits");
  }
  // Credentials must be used server-side only. Injected authorization builder
  // supports Worker btoa and Node Buffer without logging either credential.
  const raw = username + ":" + password;
  const encoded = typeof btoa === "function" ? btoa(raw) : Buffer.from(raw).toString("base64");
  const authorization = "Basic " + encoded;
  const seen = new Set();
  const records = [];
  for (const direction of DIRECTIONS) {
    let complete = false;
    for (let page = 1; page <= maxPages; page++) {
      const url = new URL(baseUrl + "/" + direction + "/Mine");
      url.searchParams.set("page", String(page));
      url.searchParams.set("pageSize", String(pageSize));
      url.searchParams.set("date",
        `between:${adjacentDay(startDay, -1)}T00:00:00;${adjacentDay(endDay, 1)}T23:59:59`);
      const response = await fetchImpl(url.toString(), {
        method: "GET",
        headers: { Authorization: authorization, Accept: "application/json" }
      });
      if (!response.ok) throw new Error(
        `Imagicle ${direction} API returned HTTP ${response.status}`
      );
      const payload = await response.json();
      // The published response JSON example uses faxList for both directions.
      const batch = payload?.faxList;
      if (!Array.isArray(batch)) throw new Error("Unexpected Imagicle fax list schema");
      for (const fax of batch) {
        const item = normalizeImagicleFax(fax, direction);
        const key = direction + ":" + item.id;
        if (seen.has(key)) continue;
        seen.add(key);
        if (item.reportDate >= startDay && item.reportDate <= endDay) records.push(item);
      }
      if (batch.length < pageSize) { complete = true; break; }
    }
    if (!complete) throw new Error("Imagicle fax report might be truncated; refusing results");
  }
  return {
    success: true, provider: "Imagicle Digital Fax",
    scope: "authenticated-user",
    startDate: startDay, endDate: endDay, count: records.length, records
  };
}
