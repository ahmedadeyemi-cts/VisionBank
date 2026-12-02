# CEG Webex voicemail (9999) — live test runbook (2026-12-02)

## Readiness established with read-only Webex API
- Exactly one Webex group identified: **CEG Voicemail**, extension **9999**, location **AMES-MAIN**, enabled.
- Internal storage is enabled, and `emailCopyOfMessage.enabled` is true.
- The destination of the voicemail copy is **VB_CEG_VM@visionbank.com** (verified by exact, case-insensitive match to Webex group settings).
- Do **not** edit mailbox settings, recipients, routing, organization-wide voicemail expiration or retention.
- The existing VisionBank email-reporting endpoint still uses the former Contact Center source. Do **not** use its Send Email button to represent a Webex 9999 test until the report ingestion source is migrated.

## Test A — deliver a voicemail to Webex and its existing email copy
**Call owner:** Any authorized caller with access to a phone capable of dialing Webex extension 9999.

1. Call extension `9999` from another Webex phone. If the extension does not route from that phone, an administrator should verify routing for the AMES-MAIN location; do not change routing without investigation.
2. Leave a short, identifiable voicemail (for example: "CEG 9999 test one, December 2, 2026") and hang up so Webex commits the recording.
3. **Webex** should automatically email a copy, with its recording attachment, to `VB_CEG_VM@visionbank.com`; no VisionBank Send Email button is necessary to cause this.
4. **Call center mailbox team** checks its mailbox for arrival, attachment, sender/caller number, timestamp, and readable playback. Note the Webex internal message count independently if accessible.
5. If the email never arrives, inspect Webex email-copy settings and mailbox delivery logs with the relevant administrators. Do not claim success without a received message.

## Test B — report-email migration (not yet ready)
1. Connect a verified read-only message feed from the team's existing mailbox or another supported Webex group message endpoint.
2. Normalize verified timestamp/caller/duration/group ID and deduplicate; preserve 9999-only filtering and CST/CDT boundaries.
3. Run a read-only dry-run preview from actual messages for the test day.
4. After accurate actual data is shown, manually trigger the VisionBank report to an authorized test recipient and verify the PDF.
5. Only then allow the existing 07:00 Central daily and monthly reporting schedules to use Webex instead of the legacy Contact Center source.

## Test C — 50-minute capacity protection (safe dry run only)
`cd ~/visionbank-webex-group-9999-20261202 && node --test tests/ceg-9999-capacity-planner.test.mjs`

The six simulation tests are not live mailbox integration. The cleanup planner is dry-run only. Do not enable automatic deletion until Webex supports a verified standalone voicemail-group message inventory and group-specific deletion. The read-only message and summary probes using the group's identifier returned HTTP 204 with no data.

## Handoff checklist
- [x] Webex group exists and is enabled
- [x] Internal voicemail storage and copy destination verified
- [x] Simulation tests passed
- [ ] Caller places test message on extension 9999
- [ ] Call center team confirms email and recording
- [ ] Existing email source made available through authorized integration
- [ ] Actual messages shown in VisionBank and PDF validated
- [ ] Safe group-only capacity actions supported and tested

No production changes to Webex voicemail, Cloudflare report scheduling or automatic deletion were made in this runbook.
