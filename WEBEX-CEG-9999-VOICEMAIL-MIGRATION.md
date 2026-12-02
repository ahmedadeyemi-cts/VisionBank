# VisionBank migration: Webex Calling CEG voicemail group (9999)

Status: **Webex reporting deployed; 50-minute oldest-first internal mailbox capacity cleanup deployed with strict scope checks** (2026-12-02). The first scheduled capacity check succeeded at 2026-12-02T18:20:22.301Z, recording 5 seconds used, one voicemail, zero deletions and no error. Actual Webex DELETE permission at the 50-minute threshold is not yet exercised; legacy endpoints and fax reporting are intentionally unchanged.

## CEG 9999 internal voicemail capacity release — 2026-12-02

- Cloudflare `visionbank-security` version **`c0691116-e219-4752-a6eb-30915605b0c6`**, deployed at 100% traffic. Baseline rollback version: `355b2a00-5b16-4552-8790-31091f465672`.
- Scheduled cleanup task `ceg-9999-capacity` added to the existing 5-minute task runner; it does **not** change the organization-wide expiration policy and does **not** touch fax or legacy API endpoints.
- Requires exact, unique Webex group **CEG Voicemail**, extension **9999**, enabled; its current internal storage and email copy to `VB_CEG_VM@visionbank.com` must both be verified before deletion.
- Re-reads complete Webex voicemail group inventory before every individual deletion. At **3000 seconds / 50 minutes** or higher, deletes the oldest by received timestamp using the member-scoped voicemail DELETE endpoint, stopping when below 3000 seconds; maximum **12 deletions per 5-minute run**. Invalid metadata, duplicate IDs, ambiguous group identity, invalid pagination, missing copy settings, and upstream failures stop cleanup.
- The call center team's email copies are never touched. Existing reports remain Webex-sourced and email schedules remain unchanged.
- Read-only status endpoint: authenticated `GET /api/webex/voicemail-capacity`. It reports minutes, count, planned deletions and latest scheduled action without exposing caller details. An updated portal `voicemails-webex-capacity-20261202.js` adds a capacity panel, pending Render publishing at the time of this note.
- Simulated execution tested: 5s mailbox no deletion; 55min mailbox deletes two 5min messages leaving 45min; 100min mailbox reduces below threshold without crossing group scope; invalid group, email copy, duration and API responses fail closed.
- **Live test:** latest verified group held one message (5 seconds). No actual production deletion has occurred. The first actual Cloudflare scheduled-run receipt is confirmed as below-threshold (5s, one message, zero deletions); group-specific live DELETE permission at high utilization remains untested. Operational status should remain qualified until the first scheduled audit is observed.
- **Reporting caveat:** the current report reads retained Webex messages; metadata for messages deleted later is not yet archived, so historical report views may omit messages that were removed for capacity. Email copies remain with the call center team. Consider a policy-approved metadata archive before significant volume accumulates.

## Production completion — Webex only (2026-12-02)
- Current active Cloudflare Worker version: `ac8bbf33-8b5c-4870-9c4b-693e49d4078d`; immediate rollback baseline: `f9dac6ab-4a13-4131-af3b-cc0afdd8e02b`.
- `GET /api/voicemails/report`: always queries Webex CEG Voicemail extension 9999 for all ranges; no legacy report source fallback.
- `POST /api/voicemails/send-daily`: always queries Webex CEG 9999 and reuses the existing PDF/CSV and email functions; no legacy report source fallback.
- `sendScheduledVoicemailReport()`: now always queries Webex CEG 9999. Existing saved schedules, time windows, four recipients, PDF and CSV settings are unchanged.
- Webex empty mailbox response 204 is treated as an empty inventory rather than a fatal exception; other non-OK responses fail closed.
- Frontend continues to request `source=webex` (redundant but harmless). No Cloudflare deletion trigger was added.
- Verifications: deployed 25 modules, 41 bindings, 12 secrets; local syntax test and Webex fixture mapping passed; pre/post network route statuses equal. Remote requests still return 403 access restriction, so authenticated end-to-end PDF email delivery remains unconfirmed.
- Webex currently exposes voicemail-group records for 9999; metadata beyond retained voicemail may not remain available after a later cleanup. A separate reporting archive is advisable before enabling mailbox deletions.

## Live manual reporting release (2026-12-02)
- Cloudflare `visionbank-security` active version: `f9dac6ab-4a13-4131-af3b-cc0afdd8e02b`; baseline `b79e1406-8dbe-427a-b159-077872c23638` retained for rollback.
- Deployed optional `source=webex` on the existing `GET /api/voicemails/report` and `POST /api/voicemails/send-daily` endpoints, using the verified Webex API member group ID for 9999.
- Portal HTML now loads `voicemails-webex-9999-20261202.js?v=1`, automatically adds `source=webex` to manual report and Send Email requests, preserves current styling, PDF/CSV attachment code, existing four configured report recipients, and displays the Webex message ID in the Voicemail ID column (Call ID and Reference No. unavailable if not exposed).
- Current production Webex internal group contains one test message, duration 5s, created `2026-12-02T17:37:45.059Z`. Do not infer successful portal email delivery from an API record alone.
- The portal's manual **Today → Refresh Report → Send Email** workflow is now set to Webex, but automated daily/monthly scheduled report paths remain legacy until manual delivery is confirmed. No email was sent by this deployment action.
- API route status remained unchanged before and after deployment; remote command requests receive preexisting 403 due to access restrictions. Syntax and isolated mapping tests passed. 
- Neither internal voicemail nor the team's email copies were deleted or modified.


## Verified Webex configuration (read-only API; rechecked 2026-12-02)
- Webex Calling voicemail group: **CEG Voicemail**, extension **9999**, AMES-MAIN, enabled.
- Message storage is now **INTERNAL**, reflecting the user's latest change.
- **Email a copy of voicemail message is enabled**, destination **VB_CEG_VM@visionbank.com**, as configured by the user.
- Separate new-message notification remains disabled.
- Confirmed by Webex API GET /v1/telephony/config/voicemailGroups and GET /v1/telephony/config/locations/{locationId}/voicemailGroups/{id}.
- The actual email copy content and delivery have not yet been verified by authenticated access to the recipient mailbox.

## Current retention decision — 50-minute mailbox capacity trigger (2026-12-02)

**The previous 15-day auto-deletion request is superseded.** The current requirement is based on storage utilization, not message age.

- Target: Webex Calling **CEG Voicemail** at **AMES-MAIN**, extension **9999**, internal voicemail storage only.
- Cisco documentation states **100 minutes total mailbox capacity**; the operational cleanup threshold is **50 minutes** (3,000 seconds).
- At **50 minutes or above**, select the **oldest voicemail messages first**, continuing until projected usage is strictly below 50 minutes.
- No deletion occurs below 50 minutes. Check total stored recording durations, not the number of messages or their email delivery timestamps.
- Never delete or modify email copies sent to **VB_CEG_VM@visionbank.com**. The call center team maintains its own mailbox.
- Never touch other Webex users, voicemail groups, or organization-wide expiration settings. Do not delete/recreate group 9999.
- Current initial implementation is a **dry-run-only capacity planner**, not a scheduled Cloudflare deletion. Files: `webex-voicemail-group/ceg-9999-capacity-planner.mjs` and `tests/ceg-9999-capacity-planner.test.mjs`. It strictly verifies mailbox identity, group ID and extension, full authenticated inventory, message durations/timestamps, and produces an oldest-first candidate list without any delete code.
- **Live read-only API check:** the Webex group configuration API confirms extension 9999, but calls to `GET /telephony/voiceMessages/members/{groupId}/voiceMessages` and `GET /telephony/voiceMessages/members/{groupId}/summary` returned HTTP **204 with no message list or summary**. Those documented member APIs support people/workspaces/virtual lines and newer integrated features (hunt groups, queues, auto attendants), not necessarily standalone voicemail groups.
- Because complete message inventory and message ownership cannot currently be proven through the configured token, **automatic deletion remains disabled**. Never guess remaining capacity from email copies. Cisco-supported standalone voicemail group message listing/deletion must be validated first.
- **Test result:** 9 local Node tests passed for Central Time reporting adapter and oldest-first capacity planner on December 2, 2026. This does not constitute an authenticated live mailbox deletion test.

## Existing schedule configuration
 (Cloudflare KV, verified)
- Daily: **07:00 America/Chicago**, range **yesterday**, **PDF**, **4 recipients**, enabled.
- Monthly: **08:00 America/Chicago**, stored range **this-month** (worker may override this at runtime for monthly schedules), **PDF + CSV**, **4 recipients**, enabled.
- Keep recipients, timing, frequency, attachments and template unless specifically approved.
- Existing scheduling code runs via the deployed `visionbank-security` Cloudflare Worker. Do not turn off or flip until a Webex-only comparison can be executed.

## Existing report contract
From the PDF uploaded on 2026-12-02, the December 1 report showed:
- 1 voicemail; average and total duration 35 seconds; one record.
- Columns: Voicemail ID, Call ID, Caller Name, Caller Number, Called Number, Reference No., Duration, Created CST/CDT.
- Preserve VisionBank branding, summary cards, report time zone and the existing HTML, PDF, CSV, and portal layout.
- **Do not populate legacy Contact Center call IDs or reference numbers with invented values.** Use verified Webex IDs where available, otherwise indicate not available. For external email messages use the source email Message-ID for idempotency, not as a fabricated Webex call ID.

## Staged code
- `webex-voicemail-group/ceg-voicemail-adapter.mjs`: validates group 9999; filters by exact Central Time date; maps verified metadata to legacy columns; rejects missing timestamps/identifiers; deduplicates by message identity.
- `tests/webex-ceg-voicemail.test.mjs`: tests Central Standard/Daylight Time, exact group 9999, deduplication, invalid inputs. All 3 tests passed on 2026-12-02.
- Does not yet read customer mailbox, receive Webex events, or affect the live report.

## Next implementation steps and acceptance
1. Obtain authorized read-only integration to the **existing external mailbox** for CEG 9999 (or a mailbox-controlled forwarding rule), preferably with a source sample that includes the voicemail WAV attachment and message date. Do not expose mailbox credentials in GitHub.
2. Implement authenticated webhook/mailbox-ingestion into an isolated durable store (Cloudflare KV/D1 as appropriate), MIME parsing, source verification, attachment metadata, idempotent processing keyed by message source ID, retry/dead-letter logging, and encryption/retention controls.
3. Verify precise timestamp semantics and duration from a real Webex message. If caller identity/duration is absent, display unavailable rather than fabricating, and optionally reconcile with Webex calling detailed call-history data if authorized and the match is verifiable.
4. Add a *feature-flagged* Webex source backend returning the existing `/api/voicemails/report` schema. Preserve the legacy path for rollback.
5. Compare one Webex group 9999 recording against the new report, including near-midnight CST/CDT and multiple-day ranges. Confirm no other voicemail groups appear.
6. Reuse existing daily/monthly schedules and Brevo delivery, test PDF and CSV with authorized recipients, and then switch the source once authenticated end-to-end verification passes.
7. Do not modify `onenecklab.com` apex MX records. Cloudflare Email Routing currently reports unconfigured; a separate domain/subdomain or authorized mailbox connector needs verification before enabling inbound routing.

**Do not claim production migration complete until step 6 is verified.**
