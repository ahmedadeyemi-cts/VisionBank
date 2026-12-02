/**
 * Read-only adapter for Webex Calling shared voicemail group CEG / 9999.
 * This is a staging module; no production ingestion or email route is enabled.
 * Only accept verified mailbox metadata from an authenticated ingestion service.
 */
export const CEG_WEBEX_VOICEMAIL = Object.freeze({
  groupName: "CEG Voicemail",
  extension: "9999",
  location: "AMES-MAIN",
  timezone: "America/Chicago"
});

export function centralDateKey(timestamp) {
  const date = new Date(timestamp);
  if (!timestamp || Number.isNaN(date.getTime())) throw new Error("Invalid voicemail timestamp");
  const fields = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: CEG_WEBEX_VOICEMAIL.timezone,
      year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(date).map(x => [x.type, x.value])
  );
  return `${fields.year}-${fields.month}-${fields.day}`;
}

/** Translates a verified Webex voicemail message into the existing portal columns. */
export function normalizeCegWebexVoicemail(message) {
  if (String(message?.groupExtension ?? "").trim() !== "9999") {
    throw new Error("Refusing voicemail from a group other than extension 9999");
  }
  if (message.location && message.location !== "AMES-MAIN") {
    throw new Error("Refusing voicemail from a different Webex Calling location");
  }
  if (message.groupName && message.groupName !== "CEG Voicemail") {
    throw new Error("Refusing voicemail from a different Webex Calling group");
  }
  // Use the Webex message time, NOT email arrival time, to select reporting days.
  if (!message.receivedAtUtc) throw new Error("Missing actual voicemail received timestamp");
  const day = centralDateKey(message.receivedAtUtc);
  const messageId = String(message.webexMessageId || message.sourceEmailMessageId || "").trim();
  if (!messageId) throw new Error("Missing verifiable voicemail source identifier");
  const duration = message.durationSeconds == null ? null : Number(message.durationSeconds);
  if (duration !== null && (!Number.isFinite(duration) || duration < 0)) {
    throw new Error("Invalid voicemail duration");
  }
  return {
    Source: "webex-calling-voicemail-group",
    VoicemailId: messageId,
    WebexMessageId: message.webexMessageId || null,
    SourceEmailMessageId: message.sourceEmailMessageId || null,
    CallId: message.webexCallId || null,
    CallerName: message.callerName || null,
    CallerNumber: message.callerNumber || null,
    DestinationNumber: "9999",
    DestinationName: "CEG Voicemail",
    ReferenceNo: message.referenceNo || null,
    SecondsDuration: duration,
    CreationDateUtc: new Date(message.receivedAtUtc).toISOString(),
    CentralDate: day,
    Location: "AMES-MAIN"
  };
}

/** Deduplicate per group and generate an existing-format daily report data object. */
export function buildCegWebexDailyReport(messages, day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("Expected YYYY-MM-DD day");
  const seen = new Set();
  const records = [];
  for (const message of messages) {
    const record = normalizeCegWebexVoicemail(message);
    if (record.CentralDate !== day) continue;
    if (seen.has(record.VoicemailId)) continue;
    seen.add(record.VoicemailId);
    records.push(record);
  }
  const measured = records.filter(r => r.SecondsDuration !== null);
  const totalDuration = measured.reduce((sum, r) => sum + r.SecondsDuration, 0);
  return {
    success: true,
    source: "webex-calling",
    group: "CEG Voicemail",
    extension: "9999",
    range: day,
    startDate: day,
    endDate: day,
    timezone: CEG_WEBEX_VOICEMAIL.timezone,
    totalVoicemails: records.length,
    totalDuration: measured.length === records.length ? totalDuration : null,
    averageDuration: measured.length === records.length && records.length
      ? Math.round(totalDuration / records.length) : null,
    records
  };
}
