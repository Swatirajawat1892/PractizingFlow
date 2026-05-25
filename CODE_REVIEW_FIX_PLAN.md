# Code Review — Fix Plan & Reference

**Document purpose:** Capture a production-oriented code review and a **safe remediation roadmap**. **Remediation entries** in the log below reflect code changes applied in-repo; all other sections remain planning guidance unless marked **RESOLVED**.

**Scope:** Primary focus on `PractizingDenialManagement` (especially `server/index.ts`, ticketing, charges, internal upload routes, Prisma/raw SQL). Secondary scope: `playwright-test-final` (HTTP API, BillingAuth client defaults, Temporal activities).

**Audience:** Engineers planning refactors without breaking current behavior.

---

## Remediation log (living document)

Phase 1 fixes are applied **incrementally** in the repo. Each entry records what changed; behavior and API contracts are preserved unless explicitly noted.

| # | Plan § | Change | Status | Date (approx.) |
|---|--------|--------|--------|----------------|
| 1 | **4.1** Top priority #1 | Removed hardcoded BillingAuth username, password, and cookie from `playwright-test-final/src/billing-auth-client.js`; credentials come from env only; documented in `.env.example`. Early return `{ ok: false, error }` when HTTP BillingAuth would run without username/password (unless `BILLING_AUTH_BEARER_TOKEN` is set). | **RESOLVED** | 2026-05-12 |
| 2 | **4.2**, **4.3** | Added `express-rate-limit` to `PractizingDenialManagement`: login, forgot-password, validate-reset-token, reset-password, change-password, and `POST /api/internal/tickets/by-workflow/:workflowId/attachments`. 429 responses use `{ message: string }` (same shape as other auth errors). Optional env caps documented in `.env.example`. Memory store only (per process). | **PARTIAL — Phase 1** | 2026-05-12 |
| 3 | **4.4** | Introduced `publicApiErrorDetail()` in `server/index.ts`: in **production** (`NODE_ENV=production`), client `error` fields and similar slots use a generic string (`"See server logs for details."`); in non-production, truncated detail is preserved for debugging. Applied across ticketing/attachment/CARC failure paths **and** remaining LLM/settings/denial-chat handlers and the global Express error middleware so raw `Error.message` / vendor JSON is not returned in prod. Full errors remain in server logs. | **PARTIAL — Phase 1** | 2026-05-12 |
| 4 | **4.5** | **Cookie hardening (Phase 1):** Centralized `AUTH_COOKIE_BASE` (`httpOnly`, `sameSite: "lax"`, `path: "/"`, `secure` in production) so **`clearCookie` uses the same attributes as `res.cookie`** (fixes cookies not clearing in prod when `Secure` is set). **Trust proxy:** `TRUST_PROXY` env wired via `app.set("trust proxy", …)` for correct `req.ip` / rate limiting behind nginx/ALB; documented in `.env.example`. Full CSRF tokens deferred. | **PARTIAL — Phase 1** | 2026-05-12 |
| 5 | **4.6** | **LLM upstream timeouts:** `llmUpstreamFetchSignal()` uses `AbortSignal.timeout` with **`LLM_UPSTREAM_FETCH_TIMEOUT_MS`** (default **120000**, clamped **5000–600000**). Applied to all OpenAI / Anthropic / Google `fetch` calls used by settings test, model list, `callLlmText`, generate-actions, and denial-chat. Documented in `.env.example`. | **PARTIAL — Phase 1** | 2026-05-12 |
| 6 | **5.1**, **Top priority #2** | **Attachment partial-failure (Phase 1):** After **`uploadToS3`** succeeds, if the **`SystemTicketAttachment` INSERT** fails, **`deleteFromS3`** runs (best-effort; failures logged) for both **`POST /api/tickets/:id/attachments`** and internal Playwright upload. Reduces orphan objects when the DB rejects the row. Does not cover presign failures after insert (row still valid). | **PARTIAL — Phase 1** | 2026-05-12 |
| 7 | **Phase 1 timeline** (“ops runbooks”) | **Operations env documentation:** Expanded **`.env.example`** with **S3** vars (ticket attachments), **`PLAYWRIGHT_UPLOAD_KEY`** + **`X-Playwright-Key`** note for internal upload route, **Temporal** client vars, and commented **Resend / `FROM_EMAIL`**, **`ANTHROPIC_API_KEY`**, **`GOOGLE_API_KEY`**. No application code changes. | **PARTIAL — Phase 1** | 2026-05-12 |
| 8 | **4.3** (secondary) | **Sidecar ops documentation:** Extended **`playwright-test-final/.env.example`** with **`PRACTIZING_API_URL`**, **`PRACTIZING_PLAYWRIGHT_KEY`** (must match main app **`PLAYWRIGHT_UPLOAD_KEY`**), and **`OHID_WORKFLOW_RUN_ID`** for ticket screenshot upload. No runtime code changes. | **PARTIAL — Phase 1** | 2026-05-12 |
| 9 | **3.3** | **Documentation alignment:** **§3.3** narrative and table updated to record **Phase 1 S3 compensation** on failed **`SystemTicketAttachment` INSERT** (see Remediation log **#6**). **`.env.example`:** documented optional **`DB_INSTANCE_NAME`** (see `server/sqldb.ts`). No application logic changes. | **PARTIAL — Phase 1** | 2026-05-12 |
| 10 | **Phase 1 timeline** (“ops runbooks”) | **`.env.example`:** Documented **`PUBLIC_APP_URL`** in ticket-link resolution order (**`server/ticketEmail.ts`**: `APP_PUBLIC_URL` → `PUBLIC_APP_URL` → `TICKET_EMAIL_APP_BASE_URL`). Noted **`LOCAL_DEV_AUTH`** is not read by current server/client code. No application logic changes. | **PARTIAL — Phase 1** | 2026-05-12 |
| 11 | **Phase 1 timeline** (“ops runbooks”) | **`.env.example` fix:** Ticket manager handoff env var corrected to **`TICKET_MANAGER_POSITION_IDS`** (matches **`server/tickets/ticketService.ts`**). The previous **`TICKET_HANDOFF_POSITION_IDS`** name was never read by the server. No application logic changes. | **PARTIAL — Phase 1** | 2026-05-12 |
| 12 | **3.4**, **Phase 1 timeline** | **`SESSION_SECRET`** in **`.env.example`:** noted as **unused** by current server (cookie auth is not express-session). **§3.4** updated: ticket attachments keep **S3 outside** DB transactions and use **§3.3 / log #6** compensation. No application logic changes. | **PARTIAL — Phase 1** | 2026-05-12 |
| 13 | **Phase 2** (§ refactor plan item 2) | **Router modularization (kickoff):** `GET /api/health` moved to **`server/routes/health.ts`** and mounted via **`app.use(healthRouter)`** in **`server/index.ts`**. Handler body unchanged (`{ status: "ok" }`). Further extractions deferred. | **PARTIAL — Phase 2** | 2026-05-12 |
| 14 | **1.1**, **Phase 2** | **Move-only:** `GET /api/debug/email/preview` → **`server/routes/debugEmailPreview.ts`** (`createDebugEmailPreviewRouter(requireAdmin)`). Same path, query parsing, HTML/JSON responses, **`requireAdmin`** gate. **Risk:** low. **Rollback:** delete **`app.use(createDebugEmailPreviewRouter(...))`**, restore inline **`app.get`**. **Verification:** `npx tsc --noEmit` OK; no `npm test` script. | **PARTIAL — Phase 2** | 2026-05-12 |
| 15 | **1.2** | **Type-only:** In **`mapFullUser`**, **`email`** now uses **`user.Email`** ( **`PZ_User`** already defines **`Email`**). Removed **`(user as any).Email`**. No runtime/API change. **Verification:** `npx tsc --noEmit` OK. | **PARTIAL — Phase 1/2** | 2026-05-12 |
| 16 | **1.2** | **Type-only:** **`mapUserRecord`** **`email`** and admin set-temp-password / forgot-password / reset-password handlers now use **`user.Email`** (and **`?? null`** / **`?? UserName`** where applicable) instead of **`(user as any).Email`**. No runtime/API change. **Verification:** `npx tsc --noEmit` OK. | **PARTIAL — Phase 1/2** | 2026-05-12 |
| 17 | **1.2** | **Type-only:** Removed redundant **`as any`** on **`prisma.pZ_User.findFirst`** **`where`** (forgot-password **`OR`** on **`Email`** / **`UserName`**), **`prisma.pZ_UserAuthentication.create`** **`data`**, and **`prisma.pZ_User.update`** **`data`** (reset-password). Prisma-generated types already accept these shapes. No runtime/API change. **Verification:** `npx tsc --noEmit` OK. | **PARTIAL — Phase 1/2** | 2026-05-12 |
| 18 | **1.2** | **Type-only:** Removed redundant **`as any`** on **`configPosition.create`** ( **`getOrCreatePositionId`** ), **`pZ_User.create`** (admin invite user), **`pZ_Role.create`** (two call sites), **`pZ_UserRole.create`**, **`pZ_UserRole.upsert`** **`create`/`update`**, and **`PZ_UserRole` fallback** **`update`/`create`** in **`PUT /api/users/:id`**. Left **`upsert`** **`where`** **`as any`** (composite-ID workaround unchanged). No runtime/API change. **Verification:** `npx tsc --noEmit` OK. | **PARTIAL — Phase 1/2** | 2026-05-12 |
| 19 | **1.2** | **Type-only:** Removed redundant **`as any`** on **`PATCH /api/users/:id/role`** (**`PZ_Role.create`**, **`PZ_UserRole` update/create**), **`/api/auth/validate-reset-token`** Prisma fallbacks (**`findFirst`** **`where`**), **`/api/auth/reset-password`** Prisma fallback (normalized **`where`** to **`Token` / `SmallToken` / `ExpiryDateTime`** filters), and **`/api/auth/change-password`** **`pZ_User.update`** **`data`**. No API/response change. **Verification:** `npx tsc --noEmit` OK. | **PARTIAL — Phase 1/2** | 2026-05-12 |
| 20 | **1.2** | **Type-only:** **`POST /api/auth/login`** **`findFirst`** **`where`** — removed **`as any`** ( **`OR`** + **`Active`** matches Prisma **`PZ_UserWhereInput`** ). **Charge notes API:** **`prisma.chargeNote`** instead of **`(prisma as any).chargeNote`**; **`create`** **`data`** cast removed; **`PATCH /api/charge-notes/:id`** uses **`Prisma.ChargeNoteUpdateInput`**. **Denial rules API:** **`prisma.denialRule`**; list filter **`where`** typed as **`Prisma.DenialRuleWhereInput`**. No API/response change. **Verification:** `npx tsc --noEmit` OK. | **PARTIAL — Phase 1/2** | 2026-05-12 |
| 21 | **1.2** | **Type-only:** **`GET /api/charges`** (paginated) and **`/api/charges/export`**: alternate query key **`reasoncode`** via **`req.query["reasoncode"]`**; **`where`** / **`/api/nopaymentsduebypatient`** filter use **`Prisma.ChargesReportDataWhereInput`**. **`GET /api/users`**: **`Prisma.PZ_UserWhereInput`** for **`where`** / **`and`** / **`statusFilters`**; **`where.AND = and`** (equivalent to prior merge because **`where.AND`** was unset before). **`GET /api/tickets`**: typed **`$queryRaw`** rows (no **`TicketId`/`UserId` `as any`**). **`GET /api/tickets/:id`**: **`ManagerIdsCsv`** via **`SystemTicket & { ManagerIdsCsv?: string | null }`** ( **`SystemTicket`** type import). Ticket assign PATCH: **`description`** from **`req.body`** via **`unknown`** narrow. **Verification:** `npx tsc --noEmit` OK. | **PARTIAL — Phase 1/2** | 2026-05-12 |
| 22 | **1.2** | **Type-only:** **`GET /api/carc`** / **`GET /api/rarc`** paginated branches: **`Prisma.ConfigAdjustmentReasonCodeWhereInput`** / **`Prisma.ConfigERARemarkCodesWhereInput`**. **`buildDenialsBaseWhere`** / **`buildBaseWhere`**: return **`Prisma.ChargesReportDataWhereInput`**; **`dosFilter`** **`Prisma.DateTimeNullableFilter`**; **`and`** arrays typed. **`GET /api/nopayments/search`**, **`/api/nopaymentsposted/search`**, **`/api/denials/search`**: composite **`where`** typed (no **`as any`**). **`/api/denials/summary`**: **`toDateValue`** takes **`unknown`**. **Verification:** `npx tsc --noEmit` OK. | **PARTIAL — Phase 1/2** | 2026-05-12 |
| 23 | **1.2** | **Type-only (Temporal):** **`messageFromUnknown`**, **`temporalHistoryRawEvents`**, **`temporalHistoryErrorForClient`** (`historyError` still passes through **`error`** unchanged). **`fetchTemporalHistoryRaw`** returns **`Promise<unknown>`**; sync loop / history route use **`unknown`** for **`historyResp`**. **`deriveTicketStateFromTemporalHistory`** and protobuf timestamp branch in **`safeIso`** avoid **`as any`** on events / **`seconds`/`nanos`**. Outer route **`catch (err: unknown)`**. **`getWorkflowExecutionHistory`** call keeps existing cast (gRPC typing gap). **Verification:** `npx tsc --noEmit` OK. | **PARTIAL — Phase 1/2** | 2026-05-12 |
| 24 | **1.2** | **Type-only (LLM):** **`callLlmText`** — **`vendorApiErrorMessage`**, **`openaiChatCompletionText`**, **`anthropicMessagesText`**, **`googleGenerateContentText`** parse **`r.json()`** as **`unknown`** with safe narrowing. Same error **`message`** / completion text extraction behavior for normal API shapes; no route or request/response contract change for callers of **`callLlmText`**. **Verification:** `npx tsc --noEmit` OK. | **PARTIAL — Phase 1/2** | 2026-05-12 |
| 25 | **1.2** | **Type-only:** **`mapDenialRuleRow`** takes **`DenialRule`** ( **`@prisma/client`** import). **`buildDenialsBaseWhere`** / **`buildBaseWhere`** take **`Request['query']`**. **`GET /api/denials/summary`**: **`actualWhere`** / **`patientRespWhere`** as **`Prisma.ChargesReportDataWhereInput`**. **`getRecoveryPotential`**: **`highPriorityOr`** as **`Prisma.ChargesReportDataWhereInput[]`**. No runtime/API change. **Verification:** `npx tsc --noEmit` OK. | **PARTIAL — Phase 1/2** | 2026-05-12 |
| 26 | **1.2** | **Type-only:** **`prismaClientErrorCode`**, **`prismaClientMetaSqlCode`** for **`P2025` / duplicate CARC** handling. Charge note **PATCH/DELETE**, **`POST /api/carc`** use **`catch (err: unknown)`**. **`normalizeLlmSettingsInput`** takes **`unknown`**. Google ListModels + denial-chat OpenAI error bodies use **`vendorApiErrorMessage`** + safe top-level **`message`**. **`openaiChatCompletionTotalTokens`**; denial chat uses **`openaiChatCompletionText`** / token helper; **`conversationHistory`** built from **`unknown[]`**. No API contract change. **Verification:** `npx tsc --noEmit` OK. | **PARTIAL — Phase 1/2** | 2026-05-12 |
| 27 | **1.2** | **Type-only:** Admin user create/reset JSON: **`AdminUserWriteResponse`** (**`ReturnType<typeof mapFullUser>`** + **`emailSent` / optional **`temporaryPassword`** / **`emailError`**). **`PUT /api/users/:id`** update **`data`** as **`Prisma.PZ_UserUncheckedUpdateInput`**. Password-reset paths: **`PasswordResetAuthRecord`**, typed **`$queryRaw`** rows (including debug **`allRecords`**); **`forgot-password`** **`createErr: unknown`**; **`validate-reset-token`** **`rawErr: unknown`**. **`PZ_UserAuthentication`** type import. No API shape change. **Verification:** `npx tsc --noEmit` OK. | **PARTIAL — Phase 1/2** | 2026-05-12 |
| 28 | **1.2**, **§3.1** | **Type-only:** **`getActiveLlmSettings`** — **`prisma.$queryRaw<LlmSettingsDbRow[]>`** replaces **`$queryRaw<any[]>`**; row type uses **`unknown`** per column (SQL Server runtime variance). **No** SQL text, defaults, or API response change. **Verification:** `npx tsc --noEmit` OK. | **PARTIAL — Phase 1/2** | 2026-05-12 |
| 29 | **1.3** | **BigInt JSON (no global mutation):** Removed **`BigInt.prototype.toJSON`** patch. Added **`server/jsonBigInt.ts`** (`expressJsonBigIntReplacer`, `jsonStringifyWithBigInt`, `jsonCloneWithBigInt`). **`app.set("json replacer", ...)`** so **`res.json` / `res.jsonp`** use the **same** number/string rules as before. Request logging and Temporal history **deep-clone** paths use the same replacer (avoids stringify throw). **Verification:** `npx tsc --noEmit`; `npx tsx script/verify-json-bigint.ts`. | **PARTIAL — Phase 1/2** (*prototype risk* addressed; per-route DTO mapping still optional) | 2026-05-12 |

---

# Updated Production Review (full reassessment: 2026-05-12)

*Verification: **Remediation log #1–#29** vs current tree. Evidence (2026-05-12): `server/index.ts` **~7785** lines; **`$queryRaw<any[]>`** — **3** call sites; **` as any`** — **4** hits in `server/index.ts` (`UserPassword` → `Buffer`, Express `rawBody`, webhook body shape, Temporal `getWorkflowExecutionHistory` option); `npx tsc --noEmit` and `npm run check` — **exit 0**. No `npm test` script in `package.json`.*

## Overall Issue Counts

*Methodology:* Counts map to the **22** discrete problem rows in **§1.1–§5.4** (one “Problem” table per subsection). Each row has one **primary** status after remediation.

| Type | Count |
| ------------------------------------ | ----- |
| Total Issues Identified Historically | 22 |
| Fully Resolved | 1 |
| Partially Resolved | 12 |
| Still Open | 9 |
| Critical Remaining | 0 |
| Major Remaining | 7 |
| Minor Remaining | 5 |

*Major/minor columns are a **risk-weighted rollup** of open/partial gaps (e.g. monolith surface, CSRF, keys, DB evidence), not a second partition of the 22 rows.*

**Status legend:** ✅ **FULLY RESOLVED** · 🟡 **PARTIALLY RESOLVED** · 🔴 **STILL OPEN** · ⬇️ **REDUCED SEVERITY**.

**Partition:** ✅ **§4.1** BillingAuth defaults removed (**#1**). 🟡 **Partial (12):** **§1.1** routers **#13–#14**; **§1.2** ⬇️ **#15–#29**; **§1.3** ⬇️ **#29** (BigInt via Express **`json replacer`**, no prototype); **§3.1** ⬇️ (typed raw SQL widely; **3** `any[]` left); **§3.3**, **§3.4**, **§5.1** S3 compensation **#6**; **§4.2–§4.6** limits/errors/cookie/trust/LLM **#2–#5**; **§4.5** cookie attrs + trust **partial** (full **CSRF** still deferred in same §). 🔴 **Still open (9):** **§1.4–§1.5**; **§2.1–§2.3**; **§3.2**; **§5.2–§5.4**. (**§1.1** monolith = **🟡** due to router kickoff only; **§1.2** = **🟡** with residual **`any`/`any[]`**.)

**Critical remaining = 0:** default sidecar secrets closed (**§4.1**). **§3.3** work remains **major** until presign/idempotency close.

## Score Summary

| Dimension | Previous | Current | Improvement | Severity |
| --------- | -------- | ------- | ----------- | -------- |
| Code Quality & Architecture | 4/10 | 5/10 | +1 | 🟡 MAJOR — `index.ts` ~**7785** lines; 2 small routers extracted |
| Performance & Optimization | 5/10 | 5/10 | — | 🟡 MAJOR — list caps / N+1 unproven globally |
| Database & Query Optimization | 5.5/10 | 5.5/10 | — | 🟡 MAJOR — **`$queryRaw<any[]>` (×3)**; indexes unverified |
| API Design & Security | 6/10 | 6.5/10 | +0.5 | 🟡 MAJOR — shared Playwright key, CSRF, scaled rate limits |
| Edge Cases & Resilience | 5/10 | 5.5/10 | +0.5 | 🟡 MAJOR — presign / retry / idempotency gaps |
| **Overall (indicative)** | **~5/10** | **~5.5/10** | **+0.5** | Phase **2–3** still needed for “hardened” bar |

*“Previous” = scores from **document v2.15** reassessment (post–#1–#13).*

### 1. Code Quality & Architecture

#### Fully resolved
- *(None at monolith / global-typing level.)*

#### Partially improved
- 🟡 **§1.1:** **#13** `server/routes/health.ts`; **#14** `server/routes/debugEmailPreview.ts` — **kickoff only**; **~7785** lines remain in **`server/index.ts`**.
- 🟡 **§1.3** ⬇️ **#29:** Global **`BigInt.prototype`** patch removed; **`json replacer`** + **`server/jsonBigInt.ts`** preserve response/logging/Temporal clone behavior.
- 🟡 **§1.2** ⬇️ **#15–#29:** Broad **type-only** cleanup; **`tsc` clean.** Residual: **3× `$queryRaw<any[]>`**, **`rawBody`**, **`UserPassword` Buffer**, **Temporal** client cast (verified in `server/index.ts`).

#### Still open
- 🔴 **§1.4–§1.5:** multer `@ts-expect-error`; sidecar file structure.

#### Recommended next step
- **Move-only** routers + smoke tests; narrow the **three** **`$queryRaw<any[]>`** rows to interfaces (**no** SQL or API change).

**Severity:** 🟡 **MAJOR** · 🟢 **MINOR** (multer / sidecar)

---

### 2. Performance & Optimization

#### Fully resolved
- *(None.)*

#### Partially improved
- 🟢 **MINOR (stability):** LLM **`AbortSignal.timeout`** (**#5**).

#### Still open
- 🔴 **§2.1–§2.3:** Unbounded lists, sequential multi-file pattern, N+1 not ruled out.

#### Recommended next step
- Staging measurement; **non-breaking** caps on hot GET routes.

**Severity:** 🟡 **MAJOR** until proven otherwise

---

### 3. Database & Query Optimization

#### Fully resolved
- *(None.)*

#### Partially improved
- 🟡 **§3.3 / §5.1:** **`deleteFromS3`** after failed **`SystemTicketAttachment` INSERT`** (**#6**) — **real** orphan reduction on that ordering.
- 🟡 **§3.1** ⬇️ many typed **`$queryRaw`** calls; **`$queryRawUnsafe`** + **3× `$queryRaw<any[]>`** remain outside **`getActiveLlmSettings`** (**#28** types **`LlmSettingsDbRow[]`**).

#### Still open
- 🔴 **§3.2** indexes / plans unverified.
- 🔴 **§3.3** presign-after-insert; full **idempotency**.

#### Recommended next step
- DBA/staging plans; type remaining **`any[]`** rows read-only.

**Severity:** 🟡 **MAJOR**

---

### 4. API Design & Security

#### Fully resolved
- ✅ **§4.1:** BillingAuth **secrets removed from source**; env-only (**#1**).

#### Partially improved
- 🟡 **§4.4:** **`publicApiErrorDetail`** (**#3**).
- 🟡 **§4.2 / §4.3:** Rate limits — auth + internal Playwright upload (**#2**); **memory** store.
- 🟡 **§4.5:** **`AUTH_COOKIE_BASE`** + **`clearCookie`**; **`TRUST_PROXY`** (**#4**).
- 🟢 **§4.6:** LLM timeouts (**#5**); **`.env.example`** (**#7–#12**).

#### Still open
- 🔴 **§4.5:** **CSRF** / cross-site POST threat model.
- 🔴 **§4.2:** Shared **`PLAYWRIGHT_UPLOAD_KEY`**; per-process limits at scale.

#### Recommended next step
- Threat-model doc for browser mutating requests; shared limiter **when** multi-instance (**no** JSON contract change).

**Severity:** 🟡 **MAJOR** (former **§4.1** critical item → **✅**)

---

### 5. Edge Cases & Resilience

#### Fully resolved
- *(None — batch idempotency incomplete.)*

#### Partially improved
- 🟡 **§5.1:** Attachment **S3** cleanup when **DB INSERT** fails after upload (**#6**).

#### Still open
- 🔴 Presign failures; retry **idempotency**; **§5.2** Temporal tuning; **§5.3**–**§5.4** date/null boundaries.

#### Recommended next step
- **Idempotency-Key** / reconciliation **design** before behavior-changing refactors.

**Severity:** 🟡 **MAJOR**

---

# Impact Analysis

| Category | Assessment |
| -------- | ---------- |
| **Production safety (runtime)** | **Material:** S3 compensation on attachment **`INSERT`** fail; LLM **timeouts**; **reduced** prod **`error`** detail on **covered** paths. **Groundwork:** env docs, **trust proxy**. |
| **Security** | **Material:** **§4.1** sidecar secret-in-source **eliminated**. **Reduced risk:** limits, cookies, sanitized errors. **Open:** **CSRF**, shared internal key, **in-memory** limits at scale. |
| **Maintainability** | **#15–#29** = **real** compile-time / serialization hygiene (no API change). **Debt:** **~7785**-line **`index.ts`**. |
| **Rollback safety** | Incremental changes; **type-only** PRs low risk. |
| **Operational stability** | Runbook + **timeouts** reduce long-tail vendor HTTP stalls. |

**Distinction:** **Real hardening** = no default BillingAuth; prod error shaping on covered routes; S3 delete on **defined** failure; LLM timeouts. **Groundwork / reduced risk** = limits, typings, docs. **Debt** = monolith, CSRF, shared key model, incomplete upload saga, unproven DB perf.

---

# Remaining High-Risk Areas

1. 🟡 **MAJOR:** Cookie-auth **without CSRF** (topology-dependent).
2. 🟡 **MAJOR:** **Playwright** shared key + **per-process** limits when scaled out.
3. 🟡 **MAJOR:** **Attachment** presign / retry / **idempotency**.
4. 🟡 **MAJOR:** **`server/index.ts`** size — review/merge cost.
5. 🟡 **MAJOR:** **DB** — indexes / N+1 / hot paths need evidence.

---

# Recommended Next Incremental Steps

*(Safest → riskiest — **no** rewrites, API breaking changes, or architecture replacement.)*

1. **Safest:** Staging **slow-query** + **orphan S3** audits; **monitor** auth + internal upload.
2. **Low risk:** More **move-only** routers; minimal HTTP **smoke** tests.
3. **Low–medium:** Narrow the **3** **`$queryRaw<any[]>`** results (read-only TS).
4. **Medium:** **Zod** on **one** route group — preserve status + JSON keys.
5. **Medium–high (when scaled):** Centralized or **edge** rate limiting — **no** handler contract change.
6. **Higher (design-first):** Upload **idempotency** + **reconciliation**; **CSRF** if threat model requires.

---

## Executive Summary

After **2026-05 remediation** (logs **#1–#29**), **security and runtime posture improved measurably**: BillingAuth **default secrets are removed** from the Playwright sidecar (**#1**); the main API **sanitizes many production error surfaces** (**#3**), adds **targeted rate limits** (**#2**), **cookie/trust-proxy** alignment (**#4**), **LLM upstream timeouts** (**#5**), **S3 compensation** when attachment metadata **INSERT** fails after upload (**#6**), **no global `BigInt.prototype` JSON patch** (**#29**), and a **large type-only / JSON-safety sweep** on `server/index.ts` (**#15–#29**, **`tsc` clean**) — **maintainability / refactor safety** without API changes. **Substantial debt remains**: **`server/index.ts` ~7785 lines**; **CSRF** and **shared Playwright key** design; **in-memory** rate limits at scale; **three** **`$queryRaw<any[]>`** pockets; **presign/idempotency** and **DB evidence** (indexes, N+1) still **measurement-driven**. **Phase 1** largely **partial or done**; **Phase 2** in progress (**health** + **debug** routers, typing sweep); **Phase 3** awaits staging metrics.

**This document** records historical findings, **post-remediation scores** (see **Updated Production Review** above), and incremental recommendations—**not** a mandate for a single rewrite.

---

## Risk Assessment

**Updated 2026-05-12** after remediation **#1–#29**. For narrative detail see **Updated Production Review** above.

| Area | Risk level | Primary concerns (current) |
|------|------------|------------------|
| Security & secrets | **Moderate** | ~~Default BillingAuth in sidecar source~~ **remediated**; **shared** `PLAYWRIGHT_UPLOAD_KEY`; **prod** `error` leakage **reduced** on many paths; **CSRF** still open; rotate historical secrets |
| Maintainability | **High** | **`index.ts` ~7785 lines**; **boundary validation** not systematic; **typing** improved (**#15–#29**) but monolith dominates |
| Data integrity | **Medium–High** | **Partial** S3 compensation on attachment INSERT fail; **presign / idempotency** still gaps |
| Operational | **Medium–Low** | LLM **timeouts** help; **trust proxy** + env docs help; **per-process** rate limits at scale |
| Performance | **Medium** | Unbounded / **unverified** list & N+1 patterns |

**Overall:** Suitable for **controlled** production with **compensating controls** (LB, secrets manager, monitoring). **Not** “fully hardened” until **Phase 2–3** debt (modularity, validation breadth, measured DB work) is reduced.

---

## Score Summary (Reference)

**Superseded by the dimension table under “Updated Production Review (full reassessment: 2026-05-12)” earlier in this document.** Historical pre-remediation snapshot:

| Dimension | Score (approx. pre-2026-05) |
|-----------|----------------------------|
| Code Quality & Architecture | 3/10 |
| Performance & Optimization | 5/10 |
| Database & Query Optimization | 5/10 |
| API Design & Security | 4/10 |
| Edge Cases & Resilience | 4/10 |
| **Overall** | **~4/10** |

---

## 1. Code Quality & Architecture

### 1.1 Monolithic `server/index.ts`

| Field | Content |
|-------|---------|
| **Problem** | A single module (~**7785** lines) combines routing, auth, business logic, raw SQL, file upload, AI proxy, and ticketing. |
| **Why it is risky** | Hard to test, review, or onboard; high merge conflict rate; hidden coupling; no clear module ownership. |
| **Suggested solution** | **Future:** Extract feature routers (`routes/tickets.ts`, `routes/charges.ts`, …) and thin `app.ts` that only mounts middleware and routers. Keep handlers delegating to existing services (`ticketService`, etc.) without changing API contracts initially. |
| **Example improvement snippet** *(reference only)* | `app.use("/api/tickets", ticketsRouter);` — each router imports only what it needs. |
| **Priority** | **Major** |

### 1.2 Pervasive `any` and `as any`

**Status: 🟡 PARTIALLY RESOLVED / ⬇️ REDUCED SEVERITY** — Remediation **#29** removed global **`BigInt.prototype`** JSON mutation (see **`server/jsonBigInt.ts`** + Express **`json replacer`**). Remediation **#15–#29** removed many other `as any` usages and tightened Prisma `WhereInput`, `unknown` narrowing, and Temporal/LLM parsing (**`tsc` clean**). **Residual (verified):** **`$queryRaw<any[]>`** (**3** call sites), Express **`rawBody`**, **`UserPassword` → `Buffer`**, **Temporal** `getWorkflowExecutionHistory` cast in `server/index.ts`.

| Field | Content |
|-------|---------|
| **Problem** | Large handlers historically used `any` / `as any` at Prisma and HTTP boundaries. **After #15–#29:** much of this is typed; **residual** pockets remain (see status paragraph above). |
| **Why it is risky** | Refactors silently break clients; invalid input reaches the DB; security and validation gaps. |
| **Suggested solution** | **Future:** At each route boundary, validate with Zod (or similar) and derive TypeScript types via `z.infer<>`. Replace `where: any` with typed Prisma `WhereInput` or a builder that returns a known shape. |
| **Example improvement snippet** *(reference only)* | `const BodySchema = z.object({ ticketId: z.coerce.number() }); const parsed = BodySchema.safeParse(req.body);` |
| **Priority** | **Major** |

### 1.3 Global `BigInt.prototype.toJSON` mutation

**Phase 1 (2026-05-12):** Global patch **removed** (Remediation log **#29**). Serialization uses **`app.set("json replacer", expressJsonBigIntReplacer)`** and **`server/jsonBigInt.ts`** helpers so API and logging keep **equivalent** bigint-to-JSON behavior **without** mutating `BigInt.prototype`.

| Field | Content |
|-------|---------|
| **Problem** | ~~Runtime patch of `BigInt.prototype.toJSON`~~ **Removed (#29).** Former approach forced process-wide JSON behavior. |
| **Why it is risky** | Affects **all** `JSON.stringify` in the process; can surprise libraries and third-party code; hard to reason about in multi-package deployments. |
| **Suggested solution** | **Phase 1 (applied):** Express **`json replacer`** + shared helpers (**`server/jsonBigInt.ts`**). **Future:** Optional per-route DTO mappers for stricter contracts. |
| **Example improvement snippet** *(reference only)* | `function mapCharge(row) { return { ...row, id: row.Id.toString() }; }` |
| **Priority** | **Minor** — prototype risk **mitigated** (#29); DTO mapping still optional |

### 1.4 Multer typing workaround (`@ts-expect-error`)

| Field | Content |
|-------|---------|
| **Problem** | TypeScript does not align default `multer` typings with v2’s `memoryStorage()` on the factory. |
| **Why it is risky** | Masks real type drift; future upgrades may hide breaks. |
| **Suggested solution** | **Future:** Add a small ambient module augmentation for `multer`, or use `import * as multer from "multer"` with accurate types if your toolchain supports it; remove `@ts-expect-error` once types match runtime. |
| **Example improvement snippet** *(reference only)* | `declare module "multer" { interface Multer { memoryStorage(): StorageEngine; } }` (verify against actual multer exports.) |
| **Priority** | **Minor** |

### 1.5 Playwright automation package structure (`playwright-test-final`)

| Field | Content |
|-------|---------|
| **Problem** | Large TS/JS files (e.g. OHID login, activities) mix UI automation, env parsing, and business rules. |
| **Why it is risky** | Same symptoms as monolith: hard to test business rules in isolation. |
| **Suggested solution** | **Future:** Keep pure functions (company match, MAGI rules) in small modules; keep Playwright steps thin—**without** changing current external behavior when splitting. |
| **Example improvement snippet** *(reference only)* | `import { needsResearch } from "./eligibility-rules.js";` from `ohid-login.ts`. |
| **Priority** | **Minor** |

---

## 2. Performance & Optimization

### 2.1 Unbounded lists and query patterns

| Field | Content |
|-------|---------|
| **Problem** | Not every list endpoint is proven to use pagination, narrow `select`, or caps. |
| **Why it is risky** | Memory spikes, slow responses, DB pressure under real data volume. |
| **Suggested solution** | **Future:** Inventory high-traffic GET routes; standardize `limit`/`cursor`, max caps, and required `select` fields. Add monitoring for slow queries. |
| **Example improvement snippet** *(reference only)* | `take: Math.min(Number(req.query.limit) || 50, 200)` |
| **Priority** | **Major** |

### 2.2 Sequential multi-file upload (S3 + DB per file)

| Field | Content |
|-------|---------|
| **Problem** | Internal attachment flow may upload and insert per file in a simple loop. |
| **Why it is risky** | Latency grows linearly with file count; ties up the event loop longer than necessary. |
| **Suggested solution** | **Future:** Optional bounded concurrency (e.g. small pool) for S3 uploads **if** load testing warrants it; preserve ordering/atomicity rules from DB section. |
| **Example improvement snippet** *(reference only)* | `import pLimit from "p-limit"; const limit = pLimit(3); await Promise.all(files.map(f => limit(() => upload(f))));` |
| **Priority** | **Minor** |

### 2.3 N+1 ORM patterns

| Field | Content |
|-------|---------|
| **Problem** | Loops that call Prisma (or raw SQL) per entity are not globally ruled out. |
| **Why it is risky** | Chatty DB, connection pool pressure, timeouts under concurrency. |
| **Suggested solution** | **Future:** Profile hot paths (tickets, charges, notifications); batch `findMany` + in-memory maps, or single SQL with JOINs where appropriate. |
| **Example improvement snippet** *(reference only)* | Collect `ids`, then `where: { id: { in: ids } }`, map by id. |
| **Priority** | **Major** |

---

## 3. Database & Query Optimization

### 3.1 Heavy `$queryRaw` / `$executeRaw` with loose typing

| Field | Content |
|-------|---------|
| **Problem** | Mix of `Prisma.sql`-tagged queries and **`$queryRaw<any[]>`** (**3** remaining in `server/index.ts` after **#28**, 2026-05-12); also `$queryRawUnsafe` usage. Many other raw calls are now typed. |
| **Why it is risky** | Any dynamic string concatenation into SQL is an injection risk; `any` hides row-shape bugs. |
| **Suggested solution** | **Future:** Prefer tagged templates + `Prisma.sql` exclusively; type result rows with interfaces; **never** interpolate unescaped user input into SQL strings. |
| **Example improvement snippet** *(reference only)* | `await prisma.$queryRaw<MyRow[]>(Prisma.sql`SELECT ... WHERE Id = ${id}`)` |
| **Priority** | **Major** |

### 3.2 Missing or unverified indexes

| Field | Content |
|-------|---------|
| **Problem** | Filtered/sorted columns in tickets, attachments, and workflow joins may lack indexes in SQL Server. |
| **Why it is risky** | Table scans, lock duration, timeouts as data grows. |
| **Suggested solution** | **Future:** Capture top slow queries in staging/prod; add indexes on `WHERE`/`JOIN`/`ORDER BY` columns; validate with execution plans. |
| **Example improvement snippet** *(reference only)* | `CREATE NONCLUSTERED INDEX IX_SystemTicketAttachment_TicketId ON dbo.SystemTicketAttachment(TicketId);` (exact DDL from DBA review.) |
| **Priority** | **Major** |

### 3.3 Multi-step writes: S3 + INSERT without transaction / compensation

**Phase 1 (2026-05-12):** Ticket attachment routes use **compensating `deleteFromS3`** if **`uploadToS3`** succeeds and **`INSERT`** fails (see Remediation log **#6** and **§5.1**). **Future:** outbox pattern, idempotency on client retries, presign-after-insert failures.

| Field | Content |
|-------|---------|
| **Problem** | Upload to object storage then insert metadata; partial failure can leave orphans or inconsistent state. |
| **Why it is risky** | Orphan S3 objects cost money; missing DB rows confuse users; retries may duplicate work without idempotency. |
| **Suggested solution** | **Phase 1 (applied for ticket attachments):** **`deleteFromS3`** after failed **`INSERT`** following **`uploadToS3`** (user + internal Playwright routes). **Future:** Outbox + worker; idempotency keys on **`POST`** retries where clients retry. |
| **Example improvement snippet** *(reference only)* | `const keys: string[] = []; try { ... keys.push(k); await insert... } catch { await Promise.all(keys.map(del)); throw e; }` |
| **Priority** | **Critical** |

### 3.4 Long-running transactions

**Phase 1 (2026-05-12):** Ticket attachment uploads do **not** hold a DB transaction across **S3**; **`uploadToS3`** runs, then **`INSERT`**; **`deleteFromS3`** on INSERT failure (Remediation log **#6**). **Future:** Review other routes for long transactions spanning I/O.

| Field | Content |
|-------|---------|
| **Problem** | Holding transactions open across HTTP + S3 calls increases lock contention. |
| **Why it is risky** | Blocks other writers; deadlocks under load. |
| **Suggested solution** | **Phase 1 (ticket attachments):** **S3 outside** any long DB transaction; compensating **S3 delete** on failed **`INSERT`** (see **§3.3**, log **#6**). **Future:** Keep all DB transactions short; avoid wrapping external I/O in **`$transaction`**. |
| **Example improvement snippet** *(reference only)* | Short `prisma.$transaction` only around `INSERT`/`UPDATE`, not `uploadToS3`. |
| **Priority** | **Major** |

---

## 4. API Design & Security

### 4.1 Hardcoded / default production-like credentials (`playwright-test-final`)

**Status: RESOLVED (Phase 1 — see Remediation log #1).**

| Field | Content |
|-------|---------|
| **Problem** | Default `BILLING_AUTH_*` and cookie strings in `billing-auth-client.js` (and similar) allow bypassing env configuration. |
| **Why it is risky** | Credential leak via repo clone; audit failure; accidental use in prod. |
| **Suggested solution** | **Future:** Remove defaults in production builds; require env vars; fail fast if missing; rotate any credentials ever committed; use secret manager in deployed environments. |
| **Example improvement snippet** *(reference only)* | `if (process.env.NODE_ENV === "production" && !process.env.BILLING_AUTH_USERNAME) throw new Error("BILLING_AUTH_USERNAME required");` |
| **Priority** | **Critical** |

### 4.2 Machine-to-machine routes (e.g. `x-playwright-key`)

**Phase 1 (2026-05-12):** Per-IP rate limit added on `POST .../attachments` (see Remediation log #2). Shared-key auth unchanged; multi-instance deployments still need a shared store / WAF for full coverage.

| Field | Content |
|-------|---------|
| **Problem** | Internal routes authenticate via a shared static key. |
| **Why it is risky** | Key compromise = full access to that capability; no per-caller identity; brute force unless rate-limited and monitored. |
| **Suggested solution** | **Future:** Rate limit these routes; rotate keys; consider mTLS or signed JWTs with short TTL; structured audit logs without sensitive payloads. |
| **Example improvement snippet** *(reference only)* | `rateLimit({ windowMs: 60_000, max: 30 })` applied only to `/api/internal/...` |
| **Priority** | **Major** |

### 4.3 Inconsistent rate limiting vs sidecar API

**Phase 1 (2026-05-12):** Main app now limits sensitive `POST /api/auth/*` mutations and internal Playwright upload (see Remediation log #2). Sidecar **`playwright-test-final`**: **`.env.example`** documents **`PRACTIZING_*`** and **`OHID_WORKFLOW_RUN_ID`** for ticket upload (Remediation log **#8**). Align rate limits operationally if needed.

| Field | Content |
|-------|---------|
| **Problem** | `playwright-test-final` `api-server.js` uses `express-rate-limit` in places; main server may not apply the same uniformly to login/sensitive POSTs. |
| **Why it is risky** | Credential stuffing, OTP abuse, DoS-by-design. |
| **Suggested solution** | **Future:** Standardize rate limits for auth, password reset, OTP ingest, and internal keys; align limits with UX (429 + Retry-After). |
| **Example improvement snippet** *(reference only)* | Mount `loginLimiter` on `/api/auth/*` routes. |
| **Priority** | **Major** |

### 4.4 Error responses leak internals

| Field | Content |
|-------|---------|
| **Problem** | Some handlers return `error` / message slices from `catch` blocks to the client. |
| **Why it is risky** | Information disclosure (paths, SQL fragments, config). |
| **Suggested solution** | **Phase 1 (applied):** `publicApiErrorDetail()` + stable `message` strings on high-risk routes; production never echoes raw exception or upstream body. **Future:** Optional stable `code` enum for clients; structured logging. |
| **Example improvement snippet** *(reference only)* | `res.status(500).json({ code: "ATTACHMENT_SETUP_FAILED", message: "Please try again later." });` |
| **Priority** | **Major** |

### 4.5 CSRF / cookie / CORS policy

**Phase 1 (2026-05-12):** Auth cookie options centralized; `clearCookie` matches `res.cookie`. Optional `TRUST_PROXY` for deployments behind a reverse proxy. **Future:** CSRF token or double-submit for cross-origin POSTs; SameSite `strict` only if navigation flows allow it.

| Field | Content |
|-------|---------|
| **Problem** | Session cookie + SPA patterns need explicit SameSite, CSRF strategy for mutating requests from browser. |
| **Why it is risky** | Cross-site request abuse if cookies are sent broadly. |
| **Suggested solution** | **Phase 1 (applied):** Matching `clearCookie` + `secure`/`httpOnly`/`sameSite`/`path`; `TRUST_PROXY` for reverse proxies. **Future:** CSRF token or double-submit cookie for cookie-auth POSTs from untrusted origins; document CORS if APIs are cross-site. |
| **Example improvement snippet** *(reference only)* | `cookie: { sameSite: "strict", secure: true }` |
| **Priority** | **Major** (depends on deployment topology) |

### 4.6 AI / LLM routes

**Phase 1 (2026-05-12):** All vendor LLM `fetch` calls use `AbortSignal.timeout` via `LLM_UPSTREAM_FETCH_TIMEOUT_MS` (see Remediation log #5). **Future:** Prompt/PHI policy enforcement; broader 429 handling.

| Field | Content |
|-------|---------|
| **Problem** | Downstream OpenAI dependency; `LLM_API_KEY` handling. |
| **Why it is risky** | Quota exhaustion, cost spikes, prompt injection if user text is echoed unchecked. |
| **Suggested solution** | **Phase 1 (applied):** Configurable **`LLM_UPSTREAM_FETCH_TIMEOUT_MS`** on all OpenAI / Anthropic / Google HTTP calls from `server/index.ts`. **Future:** Prompt review / input limits; cost dashboards; 429-specific UX. |
| **Example improvement snippet** *(reference only)* | `AbortSignal.timeout(25_000)` on `fetch` to OpenAI. |
| **Priority** | **Minor** |

---

## 5. Edge Cases & Resilience

### 5.1 Partial failure in batch operations

**Phase 1 (2026-05-12):** Ticket attachment routes: compensate S3 when INSERT fails after upload (Remediation log #6). **Future:** Full saga/idempotency for multi-file batches and presign failures.

| Field | Content |
|-------|---------|
| **Problem** | Multi-step flows (files, external APIs, DB) may succeed halfway. |
| **Why it is risky** | Inconsistent state, duplicate side effects on retry. |
| **Suggested solution** | **Phase 1 (applied):** Best-effort **`deleteFromS3`** if **`SystemTicketAttachment` INSERT** fails after **`uploadToS3`** (user + Playwright internal routes). **Future:** Idempotency keys, compensating actions, or saga-style logging; document retry semantics for Temporal activities. |
| **Example improvement snippet** *(reference only)* | `Idempotency-Key` header + stored hash of completed work. |
| **Priority** | **Major** |

### 5.2 Temporal / Playwright long-running activities

| Field | Content |
|-------|---------|
| **Problem** | Browser automation and external APIs fail intermittently. |
| **Why it is risky** | User-visible failures; support cost; stuck workflows. |
| **Suggested solution** | **Future:** Retry policies tuned per error type; heartbeat for long activities; clear `ApplicationFailure` non-retryable for bad input. |
| **Example improvement snippet** *(reference only)* | `retry: { maximumAttempts: 3, nonRetryableErrorTypes: ["BadInput"] }` (align with Temporal best practices.) |
| **Priority** | **Minor** |

### 5.3 Date and locale assumptions

| Field | Content |
|-------|---------|
| **Problem** | MM/DD/YYYY strings in eligibility and ATC payloads; server timezone implicit. |
| **Why it is risky** | Off-by-one-day bugs, DST edge cases, inconsistent parsing between services. |
| **Suggested solution** | **Future:** Single parsing module; store/process in UTC internally where possible; document “display format” vs “storage format.” |
| **Example improvement snippet** *(reference only)* | `parseUsMMDDToUtc(dateStr)` centralized in `src/dates/`. |
| **Priority** | **Minor** |

### 5.4 Null / empty input on boundaries

| Field | Content |
|-------|---------|
| **Problem** | Optional fields in multipart and JSON bodies may be missing. |
| **Why it is risky** | Runtime exceptions or silent wrong defaults. |
| **Suggested solution** | **Future:** Schema validation at entry; explicit 400 responses for missing required fields. |
| **Example improvement snippet** *(reference only)* | `if (!workflowId) return res.status(400).json(...)` (already present in places—extend consistently.) |
| **Priority** | **Minor** |

---

## Top Priority Fixes (Consolidated)

These are the **highest leverage** items; order may shift per team capacity.

1. ~~**Critical — Remove default secrets / production-like credentials from source** (`playwright-test-final` BillingAuth and similar); require environment configuration; rotate any exposed values; document secret handling for CI and production.~~ **DONE (Phase 1):** BillingAuth secrets removed from source; use `BILLING_AUTH_USERNAME` / `BILLING_AUTH_PASSWORD` or `BILLING_AUTH_BEARER_TOKEN`. **Action:** rotate credentials that ever appeared in git history.
2. **Critical — Harden multi-step attachment / storage flows** so partial failure does not leave permanent inconsistent state (compensation, idempotency, or transactional design where feasible). **Phase 1 (2026-05-12):** S3 delete after failed DB insert on ticket attachment uploads (see Remediation log #6). **Future:** presign/row cleanup, idempotency keys, broader transaction design.
3. **Major — Reduce `index.ts` surface and strengthen boundary validation** (routers + Zod) **without** changing API contracts in phase 1—move code only, preserve behavior.

---

## Recommended Future Refactor Plan

1. **Stabilize:** Add characterization tests or contract tests for the highest-traffic APIs **before** large moves.
2. **Modularize:** Extract routers from `server/index.ts` file-by-file; keep handler bodies identical initially (move-only PRs).
3. **Validate:** Introduce request/response schemas per route group; replace `any` incrementally.
4. **Secure:** Secrets, rate limits, error shaping, internal route hardening.
5. **Data:** Query audit (indexes, N+1, raw SQL review), then transactional/compensation patterns for multi-step writes.
6. **Observe:** Structured logging, metrics, slow-query logging in staging.

---

## Suggested Timeline

| Phase | Time horizon (indicative) | Focus | Outcome |
|-------|---------------------------|-------|---------|
| **Phase 1** | 1–2 sprints | Secret removal / env-only config; error response sanitization; rate limits on auth + internal routes; document ops runbooks | Reduced security exposure; predictable client errors |
| **Phase 2** | 2–4 sprints | Router extraction from `index.ts` (move-only); Zod on top 20 routes; attachment flow compensation | Maintainability up; fewer prod incidents from bad input |
| **Phase 3** | Ongoing | Index/query optimization; N+1 elimination where measured; optional BigInt serialization refactor; Temporal retry tuning | Scales under load; lower latency and cost |

*Timelines assume a small team; adjust based on release pressure and test coverage.*

---

## Multi-phase roadmap (execution status)

**Phase 1** — Largely addressed in the **Remediation log** (entries **#1–#12**, plus **#6** attachment compensation): secrets/env docs, rate limits, error sanitization, cookie/trust proxy, LLM timeouts, ops runbook updates. Items marked **PARTIAL** can be closed with further incremental PRs.

**Phase 1 (typing + JSON)** — **#15–#29:** `server/index.ts` improvements; **`tsc` / `npm run check`** passing; no API contract changes logged.

**Phase 2** — **In progress:** **`server/routes/health.ts`**, **`server/routes/debugEmailPreview.ts`** (**#13–#14**); **type-only sweep** **`#15–#29`** on `server/index.ts`. **Remaining:** further **move-only** routers; Zod at boundaries; presign/idempotency as approved.

**Phase 3** — **Not executed in code here:** Requires **staging/prod metrics** (slow queries, execution plans), index design with DBA review (**§3.2**), measured N+1 removal, optional **per-route BigInt DTO** mapping (global prototype issue addressed in **#29**), Temporal retry/heartbeat tuning (**§5.2**).

Full delivery of **Phase 2** and **Phase 3** as described in the timeline is **multi-sprint** work; the table above records what is **done vs. intentionally deferred**.

---

## Document Control

| Item | Value |
|------|--------|
| Version | 2.18 |
| Nature | Reference + **remediation log #1–#29** + **reassessment** (incl. **BigInt** via Express `json replacer`, **`server/jsonBigInt.ts`**, **`script/verify-json-bigint.ts`**) |
| Code changes | Applied only as listed in **Remediation log**; no obligation to implement from this file alone |

**End of document**
