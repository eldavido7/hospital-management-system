# Backend implementation plan

> **Purpose:** This is the durable project brief and progress tracker for implementing a real backend for this app. In a future chat, read this file first, inspect the repository and current phase status, then continue from the first incomplete item. Update this document whenever scope/decisions change or a phase is completed. Do not infer that a phase is done merely because some code exists; record its completion evidence.

## Project status and handoff

- **Plan status:** Ready; implementation has not started.
- **Current phase:** Phase 0 — Workflow contract and baseline (not started).
- **Completed phases:** None.
- **Last reviewed:** 2026-12-05.
- **Product:** Existing Next.js 15 / React 18 / TypeScript hospital management app using Zustand and mock data.
- **Goal:** Make the existing department workflows persistent and reliable with Neon PostgreSQL + Prisma, preserve the existing role set and user-facing intent, and finish gaps such as inpatient care and injection handling.
- **Out of scope unless separately agreed:** Multiple hospitals inside one deployment, payment gateway integration, wholesale product redesign, replacing the frontend framework, or adding unrelated hospital modules.
- **Implementation progress rule:** At the start of implementation, change the current phase to `in progress`; mark individual phase items as they are finished; mark a phase `complete` only after its acceptance checks and dependent UI wiring are done. Record notable files/migrations, decisions, verification performed, and remaining blockers in a short progress log below. Keep unfinished phases and open decisions visible for a new chat.
- **Progress log:** No implementation work recorded yet.

## Decisions and scope

- One hospital per deployment. Each hospital gets its own Neon PostgreSQL database/configuration; no hospital or tenant discriminator is needed in the application schema.
- Use Prisma with Neon PostgreSQL. Seed demo patients, staff, catalog items, HMO providers, settings, and sample operational records because this installation is still pre-production.
- Payments are recorded by staff after an external physical POS/cash transaction. The app stores payment method, amount, reference, cashier, and timestamps; it does not charge cards or integrate a payment gateway.
- Preserve the current staff roles and intended department boundaries. Enforce those permissions on the server for every read and mutation, not only by hiding navigation.
- Keep Zustand as the client state/cache layer. It becomes a view of server-owned data and never the authority for clinical, financial, inventory, identity, or workflow decisions.
- Scope is to make existing features persist and behave consistently, and complete unfinished inpatient/injection work. Any workflow policy that cannot be inferred from the current app should be documented and settled before coding that workflow.

## Current implementation map

The UI has 61 route files spanning registration/patient records, appointments, billing and deposits, vitals, doctor queue, lab and test catalog, pharmacy and inventory, injection room, vaccination, HMO desk/claims, reports, settings/profile, and inpatient rooms/patients.

The central [store.ts](lib/data/store.ts) owns patient, visit, appointment, bill, lab request, HMO claim, staff, provider, department, and hospital-setting state. [storeext.ts](lib/data/storeext.ts) layers vaccination and consumable workflows on top. Separate in-memory stores cover [medicines](lib/data/medicines.ts), [consumables](lib/data/consumables.ts), and [vaccines](lib/data/vaccines.ts). Inpatient pages read static fixtures from [inpatient-dummy-data.ts](lib/data/inpatient-dummy-data.ts); the README explicitly says admission is not integrated with the central store.

### Strengths to retain

- The application already expresses real departmental workflows and handoffs, which is a useful basis for server use cases and permissions.
- Many records already carry useful domain details: itemized bills, lab parameter results and ranges, HMO item approvals, vaccine doses, stock levels, staff attribution, and patient visit history.
- Existing roles are explicit in [staff.ts](lib/data/staff.ts), and the app has enough screens to map the intended operational responsibilities.
- Zustand can remain useful for shared client cache and responsive UI while persistence and validation move behind server calls.

### Gaps to address

- Every store initializes from local mock generators or fixtures. Reloading resets operational edits, and separate stores can disagree about related records.
- `store.ts` mixes many domains and performs multi-record operations in client callbacks. Some related work is deferred with `setTimeout`; there is no database transaction, concurrency protection, or durable audit trail.
- Workflow state is sometimes encoded in free-form `Visit.diagnosis` prefixes (for example, “With Cash Point” / “With Laboratory”), with inconsistent string status values and `as any` casts elsewhere. Model explicit statuses and transitions.
- Patient records embed visits and multiple operational details, while bills, claims, prescriptions, lab requests, and appointments reference the same concepts separately. The backend needs normalized relations and clear ownership of each record.
- Bills permit arbitrary fields; billing, refund, deposit, balance, discount, HMO authorization, and inventory actions lack robust server-side invariants. A deposit is immediately paid and adjusts patient balance via separate client operations; cancellation/refund also directly changes balance.
- Pharmacy/injection workflows create bills and injection records on the client. Payment, dispensing, administration, and inventory deductions can be repeated or partially applied. Injection status/item statuses and vaccine sessions also overlap.
- HMO claim creation is partly triggered asynchronously and claim status is coupled to department flow. Define claim lifecycle and what approval/rejection permits before implementing these transitions.
- Medicines and consumables have stock counts but no stock movement ledger, lot/expiry tracking, reservation, or transaction-safe decrement. Vaccine stock has the same basic limitation.
- Inpatient room assignments, observations and treatment chart are static; admission, transfer, bed occupancy, inpatient orders, charging, and discharge do not form a persisted workflow.
- `context/auth-context.tsx` does not validate passwords and trusts a localStorage user object on reload. It is demo-only and cannot guard sensitive API actions.
- Reports currently derive from client data. They must use consistent server-side queries and clear definitions for date ranges, paid revenue, HMO claims, and cancelled/refunded items.
- There are client delays and debug logs in workflow screens. These should be replaced with pending/error UI around real requests; errors and audit events should be server-owned.

## Target architecture

1. **Database:** Neon PostgreSQL with Prisma schema/migrations. Use UUIDs (or cuid2) as internal primary keys; keep current human-readable IDs as unique display/reference codes generated safely on the server. Use `Decimal` for money, UTC timestamps for events, explicit enums for controlled states, foreign keys, unique constraints, and indexes for common queues/searches.
2. **Server boundary:** Next.js Route Handlers (or server actions where a form-only action is appropriate) call domain service functions. Validate request payloads with Zod. Route handlers authenticate the session, authorize role/resource, call a service, and return DTOs. Never expose Prisma from client components.
3. **Domain services:** Keep rules in focused services (`patients`, `appointments`, `billing`, `clinical`, `laboratory`, `pharmacy`, `injections`, `vaccinations`, `hmo`, `inpatient`, `reporting`, `admin`). Use Prisma interactive transactions for cross-record workflows, server-generated IDs/times, and unique/idempotency tokens for retryable commands.
4. **Client:** Replace synchronous store mutation assumptions with async API actions. Zustand holds fetched/cacheable data, loading/error states, and invalidation/refresh logic; it is not the source of truth. Do not persist protected clinical state to localStorage. Use server pagination/search rather than loading the entire hospital into one store.
5. **Authentication:** Replace demo login/localStorage trust with server-managed secure session cookies and password hashing (Argon2id or bcrypt), login/logout/session validation, inactive-user rejection, password reset/change, and role checks in every handler/service boundary. Seed demo accounts with documented temporary credentials and require password changes before real deployment.
6. **Audit/operations:** Record actor, action, entity, timestamp, and relevant before/after values for authentication/admin changes and sensitive clinical, financial, inventory, claim, admission, and discharge actions. Avoid copying unnecessary patient data into logs. Configure Neon pooled connection URL for runtime and direct URL for Prisma migrations as appropriate; keep secrets in environment configuration.

## Initial Prisma domain model

Model the following in normalized form; refine optional fields against current forms and reports during implementation.

- **Staff & configuration:** `StaffUser` (username unique, password hash, role, status, department, contact, timestamps), `Department`, `HospitalSettings`, `HmoProvider`, and any consultation/appointment settings. Role remains the app's current role enum.
- **Patient:** `Patient` demographic/contact data, patient type, optional HMO provider/policy data, staff-patient link, guardian and next-of-kin fields. Store allergies/history as related records or structured child records if separately editable/searchable; don't put an entire mutable chart in one JSON blob.
- **Care episode:** `Appointment` and `Visit` linked to patient and responsible staff, with explicit lifecycle status, reason/type, presenting complaint, history, exam, diagnosis, notes, vitals, and timestamps. Vitals should be timestamped/attributed observations, not a single overwritten object if repeat readings are possible. Keep doctor changes as audited assignments/changes.
- **Orders:** `Prescription` and `PrescriptionItem`; `LabRequest`, `LabRequestItem`, `LabResult`/`LabResultParameter`; `VaccinationOrder`/`VaccinationAdministration`; and a general `ServiceOrder` only if it cleanly represents common workflow state. Keep administered vaccine event distinct from appointment/order.
- **Billing:** `Bill`, immutable `BillItem` snapshots (description, quantity, unit amount, discount/tax as applicable), `Payment` records, and `PatientAccountTransaction` ledger entries for deposits, balance use, credits/refunds/adjustments. Retain bill lifecycle and cancellation reason. A payment can be recorded once and cannot silently overwrite another payment; model partial payment only if current workflow needs it.
- **HMO:** `HmoClaim`, `HmoClaimItem`, authorization/decision details, status history, and relation to source order/bill. Claim decision and service progression must be explicit and auditable.
- **Inventory:** `Medicine`, `Consumable`, `Vaccine`, categories and active flags; `InventoryMovement` ledger for receipts, dispensing, administration, returns, adjustments, and wastage. Add batches/expiry and stock reservations where operational rules require them; current demo tracks only aggregate stock.
- **Inpatient:** `Ward`, `Room`, `Bed`, `Admission`, `BedAssignment`/transfer history, `Observation`, `TreatmentOrder`, `TreatmentAdministration`, and `Discharge`. Link inpatient orders to prescriptions/lab/bills so inpatient activity uses the same pharmacy/lab/billing systems.
- **Audit:** `AuditEvent` plus workflow history records where staff need a readable timeline. Keep append-only history for financial/clinical decisions; correct records through amendments/cancellation rather than destructive deletes.

Important constraints: unique username, patient display ID, bill/reference ID, and any external payment reference scoped appropriately; no duplicate active occupancy of a bed; no negative stock without an explicit authorized adjustment policy; no payment against cancelled bills; no duplicate claim for the same source workflow; no duplicate administration for the same order item; and valid status transitions enforced in service code and where practical with database constraints.

## Implementation sequence

### Phase 0 — Workflow contract and baseline

- Convert current role navigation/access into a route/action permission matrix; verify intended read/write access for each role, especially manager, super admin, HMO admin, records officer, and cross-department patient lookup.
- Write explicit transition tables for appointment/visit, bill/payment/refund, lab order/result, prescription/dispense, injection, vaccine, HMO claim, admission/transfer/discharge. Resolve contradictions between README, UI, and stores before these rules are encoded.
- Inventory each screen's data needs, mutation entry point, and derived reports. Define date/time and currency conventions (the UI indicates ₦; use a consistent hospital-local timezone for business dates while storing instants in UTC).
- Define demo seed strategy: stable IDs, dependency order, fake credentials, reset/reseed approach, and a clear prohibition on using the included seed data in a real patient environment.

### Phase 1 — Foundation and server trust boundary

- Add Prisma, Neon environment variables, schema, migration workflow, singleton Prisma client, seed runner, and deployment notes.
- Add shared request/response validation, domain error handling, auth session, role authorization helpers, and audit-event infrastructure.
- Implement staff/admin configuration endpoints and authentication first; replace localStorage auth before exposing protected patient APIs.
- Add database constraints, indexes, server pagination conventions, and a development-only demo seed command.

### Phase 2 — Patient identity and outpatient visit entry

- Implement patient create/update/search/detail, robust duplicate checks, patient number allocation, staff-patient relationship, HMO details, and history views.
- Implement appointment scheduling/check-in/cancellation and explicit visit creation/queue placement. Avoid using patient `lastVisit` or a diagnosis prefix as workflow state; derive last visit from actual visits.
- Wire registration, search, patient profile/history, appointments, and dashboard to APIs. Keep user-facing UI semantics and layout unless workflow gaps require a change.

### Phase 3 — Financial ledger and cashier workflow

- Implement bill creation from consultation/orders, server totals, immutable item pricing snapshots, discounts, deposit accounts, manual payment recording, receipt references, cancellation and auditable refunds/credits.
- Make payment + bill status + patient account ledger + subsequent workflow handoff one transaction. Enforce idempotency and prevent duplicate cash collection when users retry.
- Preserve physical POS operations: cashier records method/reference after external payment; app does not claim the POS transaction itself succeeded.
- Wire cash point, payment history, deposit, receipts, billing dashboard, revenue reporting. Decide whether partial payments are needed; current UI appears to mark bills complete as a whole.

### Phase 4 — Clinical outpatient and laboratory

- Implement vitals recording, doctor queue, consultation notes/diagnoses, prescription creation, lab orders, doctor assignment changes, and encounter completion.
- Implement lab catalog CRUD, order billing/authorization, start/complete workflow, structured results and abnormal flags, result attribution, and return-to-doctor handoff.
- Define HMO versus cash authorization gates and who can release a service at each state. Persist each handoff as a state transition rather than a string prefix.
- Wire vitals, doctor queue, laboratory, test catalog, patient history. Keep access checks at record level and log amendments to results/diagnoses.

### Phase 5 — Pharmacy, consumables, injection room, vaccination

- Normalize prescriptions and bill/order line items so oral dispense and injection administration share a single source order without manufacturing unrelated duplicate bills.
- Implement inventory ledger and transaction-safe reservation/decrement at the explicitly chosen point in the flow; record who dispensed/administered and when. Add adjustment/return/wastage flows with permissions.
- Complete injection-room queue and administration records: eligibility/authorization, paid or approved status, route/site/dose, administrator, timestamps, notes, partial item completion, cancellation, and no duplicate administration. Resolve current mismatch among prescription status, bill destination, and nested `Visit.injectionData`.
- Implement vaccination eligibility/dose sequencing on the server, stock check/reservation, nurse approval or override with reason, payment/HMO authorization, administration, history, due dates, and stock movement. Distinguish a scheduled appointment from an actual administration.
- Wire pharmacy, medicine/consumable/vaccine management, injection room, vaccination schedule/manage/history. Make the backend authoritative against simultaneous users dispensing the last available stock.

### Phase 6 — HMO and inpatient completion

- HMO: implement claim creation once per source order, item-level review, approval codes/rejection reasons, processed-by/time, status history, service release/return behavior, and provider reports. Clarify whether claims are pre-service authorization, post-service claims, or both per service type; current code/docs mix these meanings.
- Inpatient: implement wards/rooms/beds, admission linked to an outpatient visit/referral, bed assignment and transfers, observations, treatment orders/administrations, inpatient billing cadence, discharge summary and bed release. All bed changes and charges must be transactional. Use existing dummy fixtures only as seed examples, not runtime source.
- Integrate inpatient pharmacy/lab/billing and reports. Replace `admit-patient-dialog` room fixture lookups with persisted availability and safe assignment.
- Wire HMO desk/report pages and inpatient dashboards/patient/room pages to the services.

### Phase 7 — Reports, cutover, and hardening

- Rebuild dashboard/reports from server queries with documented definitions, filters, pagination/export limits, and consistent treatment of refunds, deposits, HMO approvals, and cancelled bills.
- Remove mock generators from runtime initialization and all simulated delays/direct Zustand mutations. Keep only explicit seed fixtures.
- Exercise workflows across roles and concurrent requests; validate transaction rollback, duplicate retries, stock/bed contention, authorization failures, date boundaries, and audit completeness. Add integration tests as part of implementation sign-off.
- Prepare production configuration, migration/backup/restore instructions, seed disabled by default in production, error monitoring, and a deployment checklist. Deploy each hospital as a separately configured instance/database.

## Client migration pattern

For each screen: identify the query and command; add a typed API client; load server data with loading/empty/error states; submit validated commands; update or invalidate cached queries only after server success; show server validation/conflict errors; and remove direct store mutation. Preserve local UI state in Zustand, but keep clinical/billing data server-backed. For reports and queues, request filtered/paginated results instead of hydrating all records.

### Zustand store organization (required)

The current monolithic [store.ts](lib/data/store.ts) and cross-domain [storeext.ts](lib/data/storeext.ts) are transitional/demo structures. As backend integration proceeds, split client stores by department/domain so ownership is clear and changes are easier to review, debug, and maintain. At minimum, use focused stores/modules along these lines:

- `auth`: current authenticated user and session UI state only (server session remains authoritative).
- `patients` / `registration`: patient search/detail and registration-form state.
- `appointments`: appointment schedules and check-in UI state.
- `billing`: bill/payment history, cashier queues, deposit UI state.
- `vitals`: nursing queue and active vitals form state.
- `doctor`: doctor queue, encounter and order-entry UI state.
- `laboratory`: lab queue, catalog views, result-entry state.
- `pharmacy`: prescription queue, medicine and consumable catalog/inventory views.
- `injection-room`: administration queue and administration form state.
- `vaccinations`: vaccine catalog, schedule, dose history and vaccination workflow state.
- `hmo`: authorization/claims queues and review state.
- `inpatient`: ward/bed/admission/observation/treatment views.
- `reports`: report filters/results and export UI state.
- `settings` / `staff`: configuration and staff administration views.

The exact file names may follow the existing repository conventions, but there must not be a replacement all-app data store. Each store should have a narrow department/domain responsibility, use typed async API operations, handle pending/error state consistently, and expose selectors/actions only for its domain. Shared server data (such as patient identity shown in multiple departments) may be fetched/cached by a shared query/cache layer or a small shared patient cache; do not duplicate independently editable copies across department stores. Cross-department workflows belong in server services and are observed by each relevant store via refresh/invalidation. Keep component-only ephemeral form state local where practical rather than placing every input in Zustand. Remove legacy `useAppStore`/`useStoreExtension` usage incrementally as each department is migrated; delete the legacy stores only when all consumers have moved.

Suggested client organization (adapt during implementation without changing the requirement):

```text
lib/client/api/                 typed fetch wrappers and shared error handling
lib/client/stores/auth-store.ts
lib/client/stores/patient-store.ts
lib/client/stores/appointment-store.ts
lib/client/stores/billing-store.ts
lib/client/stores/vitals-store.ts
lib/client/stores/doctor-store.ts
lib/client/stores/laboratory-store.ts
lib/client/stores/pharmacy-store.ts
lib/client/stores/injection-room-store.ts
lib/client/stores/vaccination-store.ts
lib/client/stores/hmo-store.ts
lib/client/stores/inpatient-store.ts
lib/client/stores/report-store.ts
lib/client/stores/admin-store.ts
```

Avoid copying all API data into every store. Stores should keep only data needed by their screens, bounded/paginated result sets, active record IDs, and UI state; provide a clear invalidation/refresh strategy after mutations. Whether to use a query library alongside Zustand can be decided during Phase 1; regardless, per-department ownership and server authority are required.

## Phase tracker and acceptance gates

All phases begin **not started**. Update status here and in the relevant phase heading as work proceeds.

| Phase | Status | Completion gate |
|---|---|---|
| 0 — Workflow contract and baseline | Not started | Role/action matrix and workflow transition tables are documented; unresolved policies are listed and assigned to the relevant phase; seed/time/currency conventions are recorded. |
| 1 — Foundation and server trust boundary | Not started | Prisma/Neon migrations and seed path work; session auth and role checks are enforced server-side; audit/error/validation foundation exists; per-domain Zustand organization is established. |
| 2 — Patient identity and outpatient visit entry | Not started | Patient/appointment APIs persist and authorize correctly; registration, search, profile/history and appointment screens use server data; explicit queue/visit states replace diagnosis-prefix routing. |
| 3 — Financial ledger and cashier workflow | Not started | Bills, payments, deposits, refunds/credits and handoffs are transactional/audited; cash-point/history/deposit/receipt/report screens use server state; duplicate submissions are safe. |
| 4 — Clinical outpatient and laboratory | Not started | Vitals, encounters, doctor queue and lab request/result lifecycle persist with attribution and permissions; relevant screens use APIs and explicit statuses. |
| 5 — Pharmacy, consumables, injection room, vaccination | Not started | Inventory movements and all dispense/admin/vaccine workflows are transactional, idempotent and attributed; queues and catalog screens use APIs. |
| 6 — HMO and inpatient completion | Not started | Claim lifecycle is explicit and audited; admission/bed/transfer/observation/treatment/discharge works from persisted data and integrates with billing/orders. |
| 7 — Reports, cutover, and hardening | Not started | Reports use server queries; runtime mock initialization/simulated mutations are removed; operational/deployment docs and agreed verification are complete. |

Do not mark a phase complete until the gate is met, including all screen consumers named in that phase. When a phase is complete, record date, schema/API/UI areas changed, verification done, and any deferred items in the progress log.

## Decisions to confirm during implementation

The present clarification resolves deployment tenancy, mock seeding, payment gateway scope, and the high-level role set. There are no additional questions that block preparing or starting the backend foundation. These implementation-specific business rules are not reliably inferable from code and should be settled before the corresponding phase; keep the documented default if the user has no preference, but do not silently invent a high-impact clinical or financial rule:

1. Exact permission matrix by role, including who may view full patient history and who may amend/delete records.
2. HMO semantics: pre-authorization versus claim submission, item rejection consequences, and whether approved services count as receivables/revenue before settlement.
3. Whether cash bills can be paid partially, and precise balance/deposit/refund accounting rules.
4. Inventory lifecycle: when stock is reserved/decremented, whether batches/expiry are required, and return/wastage rules.
5. Injection prescription details required for safe administration and how route/site/dose are captured.
6. Inpatient billing cadence, bed model, discharge approvals, and treatment order workflow.
7. Production password provisioning/reset policy, session lifetime, and whether accounts need optional MFA.
8. Patient duplicate matching rules, mandatory demographics, retention/backup policy, and any local regulatory requirements.

These are implementation gates for specific workflows, not blockers to setting up the database/auth foundation. Resolve each at the start of its relevant phase, record the answer in `Decisions made during implementation` below, then revise the model/acceptance gates if necessary.

## Decisions made during implementation

None yet. Record date, decision, rationale, affected phases/schema/workflows, and whether it supersedes an earlier assumption. The decisions confirmed before implementation are listed in `Decisions and scope` and should not be re-asked.
