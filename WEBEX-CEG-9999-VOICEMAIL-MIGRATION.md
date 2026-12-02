# VisionBank migration: Webex Calling CEG voicemail group (9999)

Status: **staging adapter and tests completed; no live data-source switch** (2026-12-02).

## Verified Webex configuration (read-only API)
- Webex Calling voicemail group: **CEG Voicemail**
- Extension: **9999**
- Location: **AMES-MAIN** (from Control Hub screenshot)
- Enabled: **true**
- Message storage type: **EXTERNAL**
- Existing external message delivery mailbox is on **visionbank.com**. Preserve the current mailbox and routing.
- Separate new-message notification: **disabled**.
- Separate email-copy setting: **disabled**.
- Webex API GET /v1/telephony/config/voicemailGroups succeeded and matched exactly one 9999 CEG group. GET /v1/telephony/config/locations/{locationId}/voicemailGroups/{id} succeeded.

**Implication:** Voicemail messages are already delivered to the configured external mailbox. Config APIs identify and configure the mailbox; they are not a proven source of individual group message details. Use a validated feed from that mailbox, not an inferred call-detail record. Do not change group routing/storage or enable a competing email destination before the existing mailbox is integrated and tested.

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
