# VisionBank Fax Reporting — Imagicle Digital Fax Migration
Status: organization-wide web reporting verified; API `/Mine` scope still insufficient for all-users reporting; adapter staged (7 tests passed), production not switched (December 2, 2026).

## Decision
Imagicle Digital Fax replaces Alianza/Intermedia for fax reporting. Never interpret an Imagicle permission or network error as zero faxes. Do not use the retired provider as a fallback after migration.

## Verified tenant configuration
- Portal: https://visionbank-public.imagicle.cloud/fw/frame/main.htm
- REST base URL: https://visionbank-public.imagicle.cloud/fw/Apps/StoneFax/WebAPI/
- Authentication: HTTP Basic over HTTPS.
- Cloudflare Worker `visionbank-security` has `IMAGICLE_USERNAME` and `IMAGICLE_PASSWORD` configured (both currently `plain_text` bindings). After access works, move the password to an encrypted Cloudflare secret and confirm bindings are retained.
- Authenticated and unauthenticated GET requests from the authorized Mac both returned HTTP 403 from a CloudFront-served response; the portal landing page also returned CloudFront 403. This is **not evidence** that the API is enabled and accessible to Cloudflare. Determine whether the block comes from CloudFront access controls, tenant permissions, or the required API hostname.

## Documented APIs
- Inbound: `GET /fw/Apps/StoneFax/WebAPI/Faxes/Inbound/Mine`
- Outbound: `GET /fw/Apps/StoneFax/WebAPI/Faxes/Outbound/Mine`
- Parameters: `page` (>=1), `pageSize` (>=0), `date=between:YYYY-MM-DDT00:00:00;YYYY-MM-DDT23:59:59`.
- The actual example response field is `faxList` (lowercase f); individual records include `faxId`, `username`, `sender` (inbound), `recipient`, `status`, and `date`. Outbound also includes `subject`.
- The listing endpoints explicitly return **faxes owned by the authenticated user**. Logging in as `administrator` does not automatically mean `Mine` returns every bank fax. Imagicle's Digital Fax permissions have `Complete Management` and `Manage Department Faxes` roles; verify the supported organization-wide reporting API/scope with Imagicle before claiming comprehensive results.
- The list endpoints do **not** document fax duration or MOS; do not fabricate those fields in the new dashboard.

References:
- https://kbp.imagicle.com/ucxdf/get-inbound-faxes-list
- https://kbp.imagicle.com/ucxdf/get-outbound-faxes-list
- https://kbp.imagicle.com/ucxdf/fax-users-and-groups
- https://kbp.imagicle.com/ucxdf/product-integration-apis

## Staged implementation
- `imagicle-fax/report-adapter.mjs`: server-only authenticated inbound/outbound pagination, documented date filtering, validation, per-user scope label and explicit failure handling. No fax content is downloaded or stored.
- `tests/imagicle-fax-adapter.test.mjs`: simulated schema, date, pagination, HTTP 403 and invalid response checks. 5/5 tests passed.
- Local exploratory Worker patch is in the authorized Mac workspace `~/visionbank-imagicle-migration-20261202/patched-worker.js`; it has **not** been deployed. The current production fax portal still calls the old Alianza API, so its data must not be treated as current Imagicle results.
- Existing fax schedules are disabled (two saved schedules, zero enabled). Keep disabled until Imagicle data and recipient mapping are confirmed.

## Administrator global views confirmed (December 2, 2026)

The user provided authenticated Imagicle UCX screenshots showing **Global Inbox**, **Global Outbox**, **Reports**, and **Interactive Fax Detail Analysis**, all from the `administrator` login. These are screenshots of the web portal, **not proof that the `/Mine` REST endpoints return global records**.

- Global Inbox: **243 total** selected/visible in the screenshot, with user, status, caller/called numbers, pages, received date, reference number and server.
- Global Outbox: **59 total** selected/visible in the screenshot. Its **USER** column identifies the sending fax account (e.g. `FG_4344_MAIN`), separate from the `administrator` account used to log in; status includes Sent and Failed.
- Interactive Fax Detail Analysis on December 2: **six inbound attempts** in the visible date range: two Success and four Failed, including remote/local numbers, duration, pages, user and reference number. These observations are specific to the screenshot, not current API data.
- The new adapter preserves `username` and adds `sentByUser` for Outbound; it never substitutes `administrator` for a missing fax owner. Optional pages/reference fields are preserved only when provided; duration is not invented.
- The screenshots establish that organization-wide reporting data exists in the portal. **The current authenticated `Inbound/Mine` and `Outbound/Mine` Postman calls both return HTTP 200 with `{"faxList":[]}`**, demonstrating API access but **not global fax coverage**.
- Before production cutover, identify an Imagicle-supported **global report export, scheduled report delivery or global read-only API** for all users, and cross-check per-day counts and owner attribution with the interactive report. Never silently report the administrator's empty personal inbox as zero organization-wide faxes.
- Seven staged adapter tests passed including outbound sender identification and explicit no-owner behavior. No changes were deployed to the existing Fax Reports backend or its disabled schedules.

## Remaining steps
1. Imagicle or the platform administrator confirms the correct tenant REST hostname and whether CloudFront/WAF access must be allowed, and grants the appropriate Digital Fax permission scope.
2. Run a read-only request from Cloudflare against both `Inbound/Mine` and `Outbound/Mine`; verify HTTP 200 and real fax count/IDs for a known day.
3. Compare fax data for bank fax numbers and confirm whether `Mine` covers all intended users. If it does not, use a supported broader read-only reporting endpoint or authorized per-user aggregation.
4. Update the production fax portal and PDF/CSV templates to show actual Imagicle fields (ID, date, inbound/outbound, sender, recipient, status, subject), dropping legacy MOS/duration fields unless documented details provide them.
5. Cut over the existing backend report API and manual email path to Imagicle **without Alianza fallback** only once source validation passes. Run report/PDF/CSV regression checks before enabling any schedule. Keep a rollback version available.
6. Validate actual delivered report email and accuracy before enabling daily/monthly fax jobs.

Do not expose passwords or fax documents in source control or logs.
