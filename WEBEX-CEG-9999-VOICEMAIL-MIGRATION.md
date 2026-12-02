# VisionBank migration: Webex Calling CEG voicemail group (9999)

Status: **staging adapter and tests completed; no live data-source switch** (2026-12-02).

## Verified Webex configuration (read-only API; rechecked 2026-12-02)
- Webex Calling voicemail group: **CEG Voicemail**, extension **9999**, AMES-MAIN, enabled.
- Message storage is now **INTERNAL**, reflecting the user's latest change.
- **Email a copy of voicemail message is enabled**, destination **VB_CEG_VM@visionbank.com**, as configured by the user.
- Separate new-message notification remains disabled.
- Confirmed by Webex API GET /v1/telephony/config/voicemailGroups and GET /v1/telephony/config/locations/{locationId}/voicemailGroups/{id}.
- The actual email copy content and delivery have not yet been verified by authenticated access to the recipient mailbox.

## Requested 15-day automatic retention rule — scoped to Webex internal group 9999 only
- **Confirmed user decision:** Only delete voicemail messages older than 15 days from the **Webex internal CEG Voicemail group mailbox, extension 9999, AMES-MAIN**.
- **Explicit exclusion:** Never purge, modify, or impose retention on the email copies delivered to **VB_CEG_VM@visionbank.com**. The call center team manages those messages independently.
- **Explicit exclusion:** Do not change voicemail retention for other Webex voicemail groups, users, locations, or the organization's calling retention policy.
- The general Control Hub voicemail expiration / Strict Deletion option documented by Cisco is organization-scoped, so it **must not be used** to fulfill this group-only request.
- Determine first whether an authorized Webex Calling API can list and delete voicemail messages **belonging to voicemail group 9999**, as opposed to user voicemail. Cisco's published user-level voice messaging delete API does not establish that a group-specific deletion operation is supported.
- If a supported group-specific API exists, implement daily scoped cleanup in dry-run mode, selecting only messages that are **strictly older than 15 × 24 hours** based on verified voicemail-received timestamps (or a clearly approved Central calendar-day policy). Guard group ID, location ID, and extension, apply deduplication, verify the message is not on legal/compliance hold, emit an audit record for each deletion, and only enable after safe verification.
- If no supported group-only deletion API exists, leave deletion disabled and obtain Cisco confirmation of the supported method; do not simulate deletion by deleting the entire voicemail group or changing other mailboxes.
- **No deletion has been enabled or executed.** Preserve all current call routing, email-copy settings, reporting portal, existing daily/monthly schedule, and their recipients.

## Existing schedule configuration (Cloudflare KV, verified)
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
