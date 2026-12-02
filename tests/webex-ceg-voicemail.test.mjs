import test from "node:test";
import assert from "node:assert/strict";
import { centralDateKey, normalizeCegWebexVoicemail, buildCegWebexDailyReport } from "../webex-voicemail-group/ceg-voicemail-adapter.mjs";

test("Central date handles late-night November voicemail and December DST", () => {
  assert.equal(centralDateKey("2026-11-17T05:55:53Z"), "2026-11-16");
  assert.equal(centralDateKey("2026-12-02T01:00:00Z"), "2026-12-01");
  assert.equal(centralDateKey("2026-07-02T04:00:00Z"), "2026-07-01");
});

test("CEG 9999 report includes only matching day and deduplicates", () => {
  const message = {
    groupName: "CEG Voicemail", groupExtension: "9999", location: "AMES-MAIN",
    webexMessageId: "webex-message-1", receivedAtUtc: "2026-12-02T01:00:00Z",
    callerName: "Example Caller", callerNumber: "+15155550123", durationSeconds: 35
  };
  const result = buildCegWebexDailyReport([message, message,
    {...message, webexMessageId:"webex-message-2",receivedAtUtc:"2026-12-02T06:00:00Z"}
  ], "2026-12-01");
  assert.equal(result.totalVoicemails, 1);
  assert.equal(result.totalDuration, 35);
  assert.equal(result.records[0].DestinationNumber, "9999");
  assert.equal(result.records[0].CallId, null);
});

test("reject other voicemail groups and unknown timestamps", () => {
  assert.throws(() => normalizeCegWebexVoicemail({
    groupExtension:"9997", receivedAtUtc:"2026-12-01T12:00:00Z",webexMessageId:"wrong"
  }), /other than extension 9999/);
  assert.throws(() => normalizeCegWebexVoicemail({
    groupExtension:"9999",webexMessageId:"missing-time"
  }), /Missing actual voicemail received timestamp/);
  assert.throws(() => normalizeCegWebexVoicemail({
    groupExtension:"9999",receivedAtUtc:"2026-12-01T12:00:00Z"
  }), /Missing verifiable voicemail source identifier/);
});
