// Safe, read-only 50-minute cleanup planner for Webex CEG voicemail group 9999.
// Deliberately exports NO delete operation. This module cannot modify a mailbox.
export const CEG_LIMIT_SECONDS = 100 * 60;
export const CEG_CLEANUP_TRIGGER_SECONDS = 50 * 60;

const validString = s => typeof s === "string" && s.trim().length > 0;
const validTime = s => typeof s === "string" && Number.isFinite(Date.parse(s));

/**
 * Produce an ordered plan, not a deletion.
 * An upstream authenticated integration MUST prove each message belongs
 * to the actual CEG 9999 group and provide a complete mailbox inventory.
 * Without that proof, fail closed.
 */
export function planCeg9999Cleanup({
  group,
  messages,
  inventoryComplete = false,
  sourceVerified = false,
  now = new Date().toISOString()
}) {
  if (!group || group.name !== "CEG Voicemail" ||
      String(group.extension) !== "9999" ||
      group.locationName !== "AMES-MAIN" || !validString(group.id)) {
    throw new Error("Mailbox identity mismatch: CEG 9999 / AMES-MAIN required");
  }
  if (!inventoryComplete || !sourceVerified) {
    throw new Error("Complete authenticated, verified group mailbox inventory required");
  }
  if (!validTime(now) || !Array.isArray(messages)) {
    throw new Error("Invalid inventory or evaluation time");
  }
  const seen = new Set();
  const normalized = messages.map(m => {
    if (!m || m.groupId !== group.id ||
        String(m.extension) !== "9999" ||
        !validString(m.id) || !validTime(m.receivedAtUtc) ||
        !Number.isFinite(m.durationSeconds) || m.durationSeconds <= 0 ||
        m.durationSeconds > 600) {
      throw new Error("Invalid or cross-group message; refusing to plan deletion");
    }
    if (Date.parse(m.receivedAtUtc) > Date.parse(now)) {
      throw new Error("Future-dated voicemail; refusing to plan deletion");
    }
    if (seen.has(m.id)) throw new Error("Duplicate message IDs in inventory");
    seen.add(m.id);
    return { id: m.id, receivedAtUtc: m.receivedAtUtc, durationSeconds: m.durationSeconds };
  });
  const totalSeconds = normalized.reduce((s, m) => s + m.durationSeconds, 0);
  const sorted = normalized.sort((a, b) =>
    Date.parse(a.receivedAtUtc) - Date.parse(b.receivedAtUtc) || a.id.localeCompare(b.id)
  );
  let remainingSeconds = totalSeconds;
  const planned = [];
  if (remainingSeconds >= CEG_CLEANUP_TRIGGER_SECONDS) {
    // A single message is removed only from the plan once the 50-minute trigger is hit.
    // Stop strictly below 50 minutes, leaving room for the next incoming message.
    for (const m of sorted) {
      if (remainingSeconds < CEG_CLEANUP_TRIGGER_SECONDS) break;
      remainingSeconds -= m.durationSeconds;
      planned.push(m);
    }
  }
  return Object.freeze({
    mode: "DRY_RUN_ONLY",
    group: { name: group.name, extension: "9999", locationName: group.locationName },
    limitSeconds: CEG_LIMIT_SECONDS,
    thresholdSeconds: CEG_CLEANUP_TRIGGER_SECONDS,
    usedSeconds: totalSeconds,
    projectedRemainingSeconds: remainingSeconds,
    plannedCount: planned.length,
    plan: planned,
    deletionEnabled: false,
    evaluatedAt: now
  });
}
