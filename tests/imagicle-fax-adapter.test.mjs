import test from "node:test";
import assert from "node:assert/strict";
import {
  faxCalendarDay, normalizeImagicleFax, fetchImagicleFaxReport
} from "../imagicle-fax/report-adapter.mjs";

const fax = (id, date, extra = {}) => ({
  faxId: id, date, username: "administrator", status: "Completed",
  sender: { faxNumber: "1111", name: "Sender" },
  recipient: { faxNumber: "2222", name: "Recipient" }, ...extra
});
test("normalizes documented Imagicle faxList fields without inventing duration", () => {
  const row = normalizeImagicleFax(fax("test1", "2026-12-01T16:20:44.0000000"), "Inbound");
  assert.equal(row.id, "test1");
  assert.equal(row.reportDate, "2026-12-01");
  assert.equal(row.senderNumber, "1111");
  assert.equal(row.recipientNumber, "2222");
  assert.equal("duration" in row, false);
});
test("outbound sender is attributed to the fax's own username, not administrator", () => {
  const row = normalizeImagicleFax(
    fax("out-1", "2026-12-02T15:35:00", {
      username: "FG_4344_MAIN",
      status: "Sent",
      numberOfPages: 3,
      referenceNumber: "2026.0.00000298"
    }), "Outbound"
  );
  assert.equal(row.username, "FG_4344_MAIN");
  assert.equal(row.sentByUser, "FG_4344_MAIN");
  assert.equal(row.pages, 3);
  assert.equal(row.referenceNumber, "2026.0.00000298");
  assert.equal(row.durationSeconds, null);
});
test("does not misattribute outbound faxes when the API omits the owner", () => {
  const row = normalizeImagicleFax(fax("out-2", "2026-12-02T15:35:00", {
    username: undefined
  }), "Outbound");
  assert.equal(row.sentByUser, "");
  assert.equal(row.username, "");
});
test("Central Time conversion respects offset and preserves Imagicle local timestamp dates", () => {
  assert.equal(faxCalendarDay("2026-12-02T01:00:00Z"), "2026-12-01");
  assert.equal(faxCalendarDay("2026-12-01T16:20:44.0000000"), "2026-12-01");
});
test("reads inbound and outbound with padded date filter and deduplication", async () => {
  const requests = [];
  const result = await fetchImagicleFaxReport({
    username: "administrator", password: "fake", startDay: "2026-12-01",
    endDay: "2026-12-01", pageSize: 3,
    fetchImpl: async (url, options) => {
      requests.push({url, options});
      const direction = url.includes("/Inbound/") ? "inbound" : "outbound";
      const list = direction === "inbound"
        ? [fax("1", "2026-12-01T09:00:00"), fax("1", "2026-12-01T09:00:00"),
           fax("2", "2026-11-30T09:00:00")]
        : [fax("3", "2026-12-01T12:00:00")];
      const page = Number(new URL(url).searchParams.get("page"));
      return {ok:true,status:200,json:async()=>({faxList:page === 1 ? list : []})};
    }
  });
  assert.equal(result.count, 2);
  assert.equal(result.scope, "authenticated-user");
  assert.equal(requests.length, 3);
  assert(requests.every(r => r.url.includes("date=between%3A")));
  assert(requests.every(r => r.options.headers.Authorization.startsWith("Basic ")));
});
test("403 is an error, not zero faxes", async () => {
  await assert.rejects(fetchImagicleFaxReport({
    username: "administrator", password: "fake", startDay: "2026-12-01",
    endDay: "2026-12-01",
    fetchImpl: async () => ({ok:false,status:403})
  }), /HTTP 403/);
});
test("rejects unexpected response schema instead of reporting zero", async () => {
  await assert.rejects(fetchImagicleFaxReport({
    username: "administrator", password: "fake", startDay: "2026-12-01",
    endDay: "2026-12-01",
    fetchImpl: async () => ({ok:true,status:200,json:async()=>({items:[]})})
  }), /Unexpected Imagicle fax list schema/);
});
