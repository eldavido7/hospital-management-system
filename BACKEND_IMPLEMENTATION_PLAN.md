# Backend implementation plan

> **Purpose:** This is the durable project brief and progress tracker for implementing a real backend for this app. In a future chat, read this file first, inspect the repository and current phase status, then continue from the first incomplete item. Update this document whenever scope/decisions change or a phase is completed. Do not infer that a phase is done merely because some code exists; record its completion evidence.

## Project status and handoff

- **Plan status:** Implementation in progress.
- **Current phase:** Phase 4 - Clinical outpatient and laboratory (ready to start; not started).
- **Completed phases:** Phase 0 - Workflow contract and baseline; Phase 1 - Foundation and server trust boundary; Phase 2 - Patient identity and outpatient visit entry (completed 2026-12-05); Phase 3 - Financial ledger and cashier workflow (completed 2026-12-06).
- **Last reviewed:** 2026-12-06.
- **Product:** Existing Next.js 16 / React 19 / TypeScript hospital management app using Zustand and mock data.
- **Goal:** Make the existing department workflows persistent and reliable with Neon PostgreSQL + Prisma, preserve the existing role set and user-facing intent, and finish gaps such as inpatient care and injection handling.
- **Out of scope unless separately agreed:** Multiple hospitals inside one deployment, payment gateway integration, wholesale product redesign, replacing the frontend framework, or adding unrelated hospital modules.
- **Implementation progress rule:** At the start of implementation, change the current phase to `in progress`; mark individual phase items as they are finished; mark a phase `complete` only after its acceptance checks and dependent UI wiring are done. Record notable files/schema changes, decisions, verification performed, and remaining blockers in a short progress log below. Keep unfinished phases and open decisions visible for a new chat.
- **Progress log:** 2026-12-05 Completed Phase 0 by inspecting sidebar role visibility, app route/store consumers, README patient flow, and current state/status types. No application/backend code changed. Contract and policy gates are documented in Phase 0 below.
- **Progress log:** 2026-12-05 — Started Phase 1. The user provided the single Neon pooled `DATABASE_URL`; a random `SESSION_SECRET` was generated in the ignored `.env`. Seed credentials are defined in `prisma/seed.ts`. The user ran `npm install` and `npm run db:setup`; Prisma Client generation and `db push` completed. The first seed attempt failed with `P2028`; after replacing the long interactive transaction with idempotent writes, the user confirmed the seed succeeded. The local URL SSL mode now uses explicit `verify-full`. The user removed `.env.example` and chose to keep only `.env`.
- **Progress log:** 2026-12-05 — Applied the cache-first Zustand rule to completed auth/admin/profile/settings work: auth session restoration and admin data loads are deduplicated and cached in memory; admin cache is cleared on login/logout; admin mutations update cache only after API success; profile password changes now go through the auth store. Added the required fetch-once, mutation, and cache invalidation contract below for all upcoming department migrations. No build/tests/server/database commands run for this follow-up.
- **Progress log:** 2026-12-05 — Started Phase 2. Confirmed patient registration/search/profile and appointment screens still consume mock-backed `useAppStore`; inspected their current fields, validation, duplicate-phone behavior, and appointment actions. User confirmed existing rules, roles, and workflow semantics are to be preserved; the legacy store and screens are the behavior contract, with backend work correcting implementation quirks rather than redesigning the product. Patient, appointment, and visit schema/API work is underway.

- **Progress log:** 2026-12-05 - Phase 2 completion audit rejected the prior completion claim. Static review found duplicate `patientId` schema keys, duplicate `patientId` variable declarations, and duplicate `patientId` update properties in `app/api/appointments/[appointmentNumber]/route.ts`; patient deletion is a hard delete although the client action is named `archivePatient`; patient profile/history still reads bills and HMO claims from legacy `useAppStore` while the patient DTO returns empty bills and zero balance; and appointment mutations accept inactive doctors at the API boundary. The plan tracker has been corrected to keep Phase 2 in progress. No build/typecheck/test/server/database commands were run.
- **Progress log:** 2026-12-05 - Applied the Phase 2 audit corrections: removed appointment route duplicates; added patient soft-archive schema/API behavior and active-record filtering; excluded inactive doctors from appointment options and server-side assignment; removed legacy billing/claim data from patient details, replaced it with a clear Phase 3 deferral, and removed legacy bill/vaccine-store reads from appointment scheduling. Vaccination booking is visibly deferred to Phase 5 until its persistent catalog and eligibility rules exist. Added hospital-local calendar/DST validation. User ran Prisma Client generation and Neon `db push` for `archivedAt`. Assistant ran `npx.cmd tsc --noEmit` successfully across the full project and `git diff --check` successfully. No tests, build, server, or database commands were run by the assistant. Phase 2 is complete; dashboard financial charts/stats remain Phase 7 and billing/clinical handoffs remain Phases 3-6.

## Decisions and scope

- One hospital per deployment. Each hospital gets its own Neon PostgreSQL database/configuration; no hospital or tenant discriminator is needed in the application schema.
- Use Prisma with Neon PostgreSQL. Seed demo patients, staff, catalog items, HMO providers, settings, and sample operational records because this installation is still pre-production.
- **Schema workflow (user requirement):** use `prisma generate` and `prisma db push`; never use Prisma Migrate or create migration files. With Prisma 7, keep CLI config in `prisma.config.ts`; the app uses the pooled Neon URL at runtime and derives the direct hostname from that same `DATABASE_URL` for `db push`. No `DIRECT_URL` variable is used.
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
- Workflow state is sometimes encoded in free-form `Visit.diagnosis` prefixes (for example, Ã¢â‚¬Å“With Cash PointÃ¢â‚¬Â / Ã¢â‚¬Å“With LaboratoryÃ¢â‚¬Â), with inconsistent string status values and `as any` casts elsewhere. Model explicit statuses and transitions.
- Patient records embed visits and multiple operational details, while bills, claims, prescriptions, lab requests, and appointments reference the same concepts separately. The backend needs normalized relations and clear ownership of each record.
- Bills permit arbitrary fields; billing, refund, deposit, balance, discount, HMO authorization, and inventory actions lack robust server-side invariants. A deposit is immediately paid and adjusts patient balance via separate client operations; cancellation/refund also directly changes balance.
- Pharmacy/injection workflows create bills and injection records on the client. Payment, dispensing, administration, and inventory deductions can be repeated or partially applied. Injection status/item statuses and vaccine sessions also overlap.
- HMO claim creation is partly triggered asynchronously and claim status is coupled to department flow. Define claim lifecycle and what approval/rejection permits before implementing these transitions.
- Medicines and consumables have stock counts but no stock movement ledger, lot/expiry tracking, reservation, or transaction-safe decrement. Vaccine stock has the same basic limitation.
- Inpatient room assignments, observations and treatment chart are static; admission, transfer, bed occupancy, inpatient orders, charging, and discharge do not form a persisted workflow.
- The home and login routes must wait for the initial server-session check before redirecting or displaying the login form; otherwise a valid HTTP-only session cookie can be mistaken for an unauthenticated session.
- Reports currently derive from client data. They must use consistent server-side queries and clear definitions for date ranges, paid revenue, HMO claims, and cancelled/refunded items.
- There are client delays and debug logs in workflow screens. These should be replaced with pending/error UI around real requests; errors and audit events should be server-owned.

## Target architecture

1. **Database:** Neon PostgreSQL with a Prisma schema synchronized using `prisma db push` (no migrations). Use UUIDs (or cuid2) as internal primary keys; keep current human-readable IDs as unique display/reference codes generated safely on the server. Use `Decimal` for money, UTC timestamps for events, explicit enums for controlled states, foreign keys, unique constraints, and indexes for common queues/searches.
2. **Server boundary:** Next.js Route Handlers (or server actions where a form-only action is appropriate) call domain service functions. Validate request payloads with Zod. Route handlers authenticate the session, authorize role/resource, call a service, and return DTOs. Never expose Prisma from client components.
3. **Domain services:** Keep rules in focused services (`patients`, `appointments`, `billing`, `clinical`, `laboratory`, `pharmacy`, `injections`, `vaccinations`, `hmo`, `inpatient`, `reporting`, `admin`). Use Prisma interactive transactions for cross-record workflows, server-generated IDs/times, and unique/idempotency tokens for retryable commands.
4. **Client:** Replace synchronous store mutation assumptions with async API actions. Zustand holds fetched/cacheable data, loading/error states, and invalidation/refresh logic; it is not the source of truth. Do not persist protected clinical state to localStorage. Use server pagination/search rather than loading the entire hospital into one store.
5. **Authentication:** Replace demo login/localStorage trust with server-managed secure session cookies and password hashing (Argon2id or bcrypt), login/logout/session validation, inactive-user rejection, password reset/change, and role checks in every handler/service boundary. Seed demo accounts with documented temporary credentials and require password changes before real deployment.
6. **Audit/operations:** Record actor, action, entity, timestamp, and relevant before/after values for authentication/admin changes and sensitive clinical, financial, inventory, claim, admission, and discharge actions. Avoid copying unnecessary patient data into logs. Use the Neon pooled `DATABASE_URL` at runtime and derive its direct host in Prisma CLI config for `db push`; keep credentials and `SESSION_SECRET` in environment configuration.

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

### Phase 0 — Workflow contract and baseline — **COMPLETE (2026-12-05)**

- [x] Record current sidebar role visibility as the intended access baseline, explicitly distinguished from server authorization.
- [x] Document workflow lifecycle starting points and unresolved business-rule gates.
- [x] Inventory route families, store ownership, cross-domain workflows, and reporting surfaces.
- [x] Record deployment, seed, payment, currency, and time assumptions from user decisions and repository context.
- [x] Confirm no app/backend implementation was required in Phase 0; proceed to Phase 1.

**Completion evidence:** Inspected `components/layout/sidebar.tsx`, `context/auth-context.tsx`, `components/layout/main-layout.tsx`, app routes/store consumers, domain types, and README workflows. The sidebar filters links by role, but there is no server authorization or complete route/action policy. Policy questions remain assigned to later phases below.

#### Existing navigation baseline (visibility only; not security)

| Screen               | Roles currently shown the link                       |
| -------------------- | ---------------------------------------------------- |
| Dashboard            | All current roles                                    |
| Patients list/search | All current roles                                    |
| Patient registration | super_admin, manager, registration, hmo_desk         |
| Appointments         | super_admin, manager, registration, doctor, hmo_desk |
| Billing              | super_admin, manager, cash_point                     |
| Vitals               | super_admin, manager, vitals                         |
| Doctor queue         | super_admin, manager, doctor, vitals                 |
| Injection room       | super_admin, manager, injection_room                 |
| Laboratory           | super_admin, manager, lab                            |
| Pharmacy             | super_admin, manager, pharmacist                     |
| HMO desk             | super_admin, manager, hmo_desk                       |
| Reports              | super_admin, manager, records_officer, hmo_admin     |
| Settings             | super_admin, manager                                 |
| Vaccinations         | super_admin, manager, registration                   |
| Inpatient            | super_admin, manager, injection_room, doctor         |

Current role enum: `super_admin`, `manager`, `registration`, `cash_point`, `vitals`, `doctor`, `injection_room`, `lab`, `pharmacist`, `hmo_desk`, `hmo_admin`, `records_officer`. Individual pages add or hide some controls, but there is no comprehensive action matrix. Phase 1 must implement server-side checks. Sidebar visibility does not define access to clinical/financial fields or patient detail. Settings appears to manage staff, providers/departments, and hospital settings, so each action requires its own permission decision.

#### Workflow contract baseline

These are inferred backend lifecycle starting points, not approved clinical/financial policy. Persist explicit statuses and validate transitions on the server. Resolve listed policy gates before implementing the affected transition.

| Domain                    | Proposed lifecycle / handoff                                                                                                                                                                                                   | Gap or policy gate                                                                                                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Appointment and visit     | Appointment `scheduled -> checked_in/in_progress -> completed`, or `cancelled`. Check-in creates/links a visit. Visit advances through authorization/payment, vitals, doctor queue, orders/follow-up, completion/cancellation. | Current status casing is inconsistent; visit location is often encoded in diagnosis text. Confirm walk-in creation and cancellation/refund permissions.                                 |
| Cash consultation billing | `pending -> paid` when staff records an external payment; cancel before payment or perform an audited reversal after payment. Record method, reference, cashier, time.                                                         | No gateway. Partial payment and refund/credit rules are Phase 3 gates. Current balance adjustment is separate from bill status.                                                         |
| Deposit/balance           | Deposit creates account credit; using credit creates debit; refund/correction creates ledger entries rather than overwriting balance.                                                                                          | Current deposit marks a bill paid and separately increments a number. Confirm partial/full balance usage and refund/adjustment authority in Phase 3.                                    |
| HMO                       | One claim per source order/bill, item decisions `pending -> approved/rejected`, claim history, and explicit source workflow release/return.                                                                                    | Code/docs mix pre-service authorization and post-service claim. Resolve per-service meaning, rejection consequences, and receivable/revenue versus actual settlement in Phase 6.        |
| Laboratory                | Request `ordered -> awaiting_payment_or_HMO -> authorized -> in_progress -> completed`, or `cancelled`; results attributed per test/parameter; completion returns encounter to doctor.                                         | Existing statuses are `pending/billed/in_progress/completed`; payment and transitions spread across UI/store. Confirm HMO gate and whether completed results may be amended in Phase 4. |
| Pharmacy                  | Prescription `ordered -> awaiting_payment_or_HMO -> authorized -> dispensing -> completed`, or `cancelled`; each item has dispense quantity/status and inventory movement.                                                     | Bill/prescription states overlap; oral and injection paths differ. Resolve reservation/decrement, partial dispense/backorder, return/expiry in Phase 5.                                 |
| Injection administration  | Authorized items queue, then `queued -> in_progress -> administered`, or `cancelled/not_administered`; capture actor, time, dose, route/site, notes. Prevent duplicate administration.                                         | `Visit.injectionData`, bill destination, prescription and vaccine session overlap; fields are inconsistent. Decide required fields and stock decrement point in Phase 5.                |
| Vaccination               | Appointment/order and dose eligibility -> nurse review/override -> payment or HMO authorization -> administration event -> dose history/next due date. Appointment/order and administration are distinct records.              | Eligibility is client-side; override policy, dose interval/age calculation, government supply, and stock handling are Phase 5 gates.                                                    |
| Inpatient                 | Admission request -> bed assigned/admitted -> active stay with observations/orders/administrations/transfers -> discharge pending/approved -> discharged and bed released. Assignment intervals cannot overlap.                | Runtime pages use fixtures. Resolve ward/bed model, billing cadence, admission/discharge authority and outpatient link in Phase 6.                                                      |
| Inventory                 | Receipt/adjustment/dispense/administer/return/wastage recorded as movements; quantity updated transactionally and nonnegative by default.                                                                                      | Current catalogs store aggregate stock only. Batch/expiry and adjustment/return/wastage permissions are Phase 5 gates.                                                                  |
| Reports                   | Server-derived using explicit hospital-local date ranges; distinguish receipts, deposits, refunds, HMO approvals and actual settlements.                                                                                       | Current reports derive from client state. Definitions depend on Phase 3 and 6 decisions; implementation is Phase 7.                                                                     |

#### Phase 0 conventions and inventory

- One hospital per deployment/database; deployments do not share patient data.
- Seed deterministic, obviously fictional demo records for development. Production seed must be deliberate and must never accidentally load demo patients into a real installation.
- Staff records external physical POS/cash/transfer payments. Do not integrate a payment gateway or imply the app itself processed a POS transaction.
- UI currency is Nigerian naira (`NGN`, â‚¦). Use exact decimal/minor-unit money representation, not floating point. Store event instants in UTC and use a configured hospital-local timezone for business dates. Africa/Lagos is the current workspace context, not yet a persisted hospital setting.
- Routes cover patient register/search/detail; appointments and consultation edits/upgrades; billing/cash point/payment history/deposit/receipts; vitals/doctor queue; laboratory/catalog; pharmacy/medicine/consumables; injection room; vaccinations; HMO desk/reports; inpatient dashboard/patients/rooms; dashboard/settings/profile.
- State ownership today: `store.ts` has patients/visits/appointments/bills/lab/HMO/staff/config; `storeext.ts` layers vaccination/consumable workflows; medicine, consumable and vaccine stores are separate; inpatient pages use static fixtures. Target is backend authority plus focused department Zustand stores.
- High-risk multi-record transactions: check-in with visit/bill creation; payment with workflow release; deposit/refund with account ledger; lab completion with encounter update; prescription billing/dispensing with stock; injection/vaccine administration with stock/history; HMO decision with source order transition; admission/transfer/discharge with bed occupancy/charges.

### Phase 1 — Foundation and server trust boundary — **COMPLETE (2026-12-05)**

- [x] Add Prisma 7 schema/configuration and `db push`/`generate` scripts; Prisma Migrate is excluded by user requirement.
- [x] Configure one Neon `DATABASE_URL`, pooled for runtime; derive the direct hostname from its pooled hostname for Prisma CLI schema push. A separate `DIRECT_URL` is not used.
- [x] Add a Prisma Client singleton using the Prisma 7 PostgreSQL driver adapter.
- [x] Add bcrypt password hashing, signed opaque database-backed sessions, secure HTTP-only cookie options, login/session/logout endpoints, inactive-user rejection, and server role checks.
- [x] Replace localStorage-based login/session trust with the auth API and dedicated auth Zustand store.
- [x] Add password/profile update endpoints and wire the profile screen to them; password changes revoke sessions.
- [x] Add Zod request validation, shared API errors, Prisma unique-conflict mapping, permission baseline, and audit-event model/writer.
- [x] Add staff, department, HMO-provider and hospital-settings admin endpoints, admin Zustand store, and wire settings screen to the backend.
- [x] Add repeatable, production-guarded demo seed for staff accounts, departments, HMO providers and hospital settings. Demo login is `admin` / `Demo123!`; seeded staff usernames share that demo-only password.
- [x] Use the local ignored `.env` for the user-provided DB URL, generated session secret and hospital timezone. The user chose not to keep an `.env.example`; credentials are not copied into documentation.
- [x] Add matching Prisma 7 driver-adapter/pg dependencies to the lockfile; the user ran `npm install`.
- [x] Run `prisma generate` and `prisma db push` against the configured Neon database; the user reported `db:setup` reached the seed command, which establishes these steps succeeded.
- [x] Run the demo seed successfully against the configured Neon database after removing the long interactive transaction.
- [x] Establish auth/admin Zustand stores and document per-department ownership/naming; add each remaining department store alongside its API and screen migration in Phases 2–7.

**Completion evidence:** `npx prisma validate` passed; the user reports `npm install`, Prisma Client generation, `prisma db push`, and the corrected demo seed succeeded. The first seed attempt failed with Prisma `P2028`; removing the long interactive transaction resolved it. The SSL alias warning was addressed by using `sslmode=verify-full`. Build/typecheck and server startup were not run.

### Phase 2 - Patient identity and outpatient visit entry (**COMPLETE 2026-12-05**)

- [x] Implement patient create/update/search/detail, server-assigned patient numbers, duplicate checks, staff-patient relationship, and HMO details.
- [x] Persist appointment scheduling, edits, check-in, cancellation, walk-in creation, and explicit visit status transitions; check-in/visit writes are transactional.
- [x] Wire registration/search/detail/history, appointments, and dashboard queue to typed APIs and cache-first domain stores. Cross-domain patient cache invalidation runs after visit-affecting appointment commands.
- [x] Remove duplicate appointment route declarations; appointment create/update now reject inactive doctors, and options expose active doctors only.
- [x] Add soft archive semantics that retain patient, visit, and appointment rows; active search/detail/update and new appointment assignment exclude archived records; user ran `prisma generate` and `prisma db push` for the schema change.
- [x] Patient profile/history uses patient and appointment APIs/stores only. Billing history is explicitly deferred to Phase 3, HMO claims to Phase 6; diagnosis/vitals are shown only when persisted, with clinical completion deferred to Phase 4.
- [x] Remove runtime legacy billing-store access from the Phase 2 appointment screen. Vaccination appointment selection is explicitly deferred until Phase 5 provides persistent vaccine catalog and dose eligibility data.
- [x] Add patient and appointment Zustand stores with cache-first loads and route mutations through store actions; clear user-scoped caches on identity/session changes.
- [x] Preserve role checks and add active-doctor validation for appointment create/update; reject invalid calendar dates and nonexistent hospital-local times.
- [x] Reconcile schema/API/UI and plan evidence; `npx.cmd tsc --noEmit` passed across the full project and `git diff --check` passed.

### Phase 3 - Financial ledger and cashier workflow (**COMPLETE 2026-12-06**)

#### Audited workflow and established behavior

- Bills currently support consultation, pharmacy, laboratory, medication, deposit, vaccination, and other itemized types; statuses include pending, paid, cancelled, HMO pending, billed, and dispensed. The Prisma schema has no financial models yet.
- Cashier UI accepts cash, card, bank transfer, or patient account balance. Card/transfer require a reference; cash gets an internally generated reference. Payment is currently all-or-nothing. Preserve that behavior; do not implement partial payments unless the user changes scope.
- Staff patient discount is configured in hospital settings and applied at checkout using the current configured percentage. The server must calculate and persist the actual discounted amount; the client must not supply totals or discount authority.
- Deposits are intended for cash patients, immediately create account credit, and the form offers cash/card/transfer. The current mock action incorrectly hardcodes cash and splits the bill from the patient balance update; the backend must record the selected method and post both atomically.
- Paid consultation cancellation currently describes a full refund to patient account balance. The cashier bill screen only cancels pending bills; it does not offer a refund for paid bills. Resolve the refund destination below before implementing reversal behavior.
- Phase 2 appointment/visit creation has no bill relation or consultation invoice creation. Phase 3 must connect a cash walk-in consultation to a pending invoice and advance the visit to vitals only after successful payment. HMO visit authorization remains owned by Phase 6; do not treat HMO approval as a cash payment or settlement.
- Existing billing surfaces to migrate: `/billing` including `CashPointDashboard`, `/billing/deposit`, `/billing/payment-history`, receipt modal, consultation edit/upgrade routes, and patient detail payment history. Appointment walk-in invoice creation and paid visit handoff must integrate with Phase 2 APIs. Dashboard revenue charts/reports remain Phase 7.

#### Phase 3 implementation checklist

- [x] Audit current bill fields, payment methods, all-or-nothing payment behavior, staff discount, deposit form, cancellation affordances, cashier/history/receipt screens, visit handoff, and role visibility.
- [x] Confirm paid-service cancellation/refund destination with the user and record the rule below: cancellation credits the patient's account balance; do not represent it as a cash/POS refund.
- [x] Define Prisma financial models and relations: bill, immutable bill item price/description snapshots, payment/receipt, patient account ledger, cancellation/refund/credit linkage, source order/visit references, indexes, uniqueness, and audit attributes. Use Decimal for all money. Keep multiple invoices per visit possible where orders require it. The user confirmed Neon `db push` succeeded.
- [x] Implement server pricing and invoice creation for cash walk-in/check-in consultation, using authoritative hospital settings and staff eligibility. Persist invoice and visit linkage atomically; pending appointment scheduling alone does not create a bill.
- [x] Implement payment recording as an authenticated, role-checked, Zod-validated, idempotent command. Recalculate discount and amount due server-side; record method/reference/cashier/time; reject stale state or already-settled bills. Idempotent retry returns the existing settled bill.
- [x] Implement account deposits and balance use through append-only ledger entries with a maintained current balance, conditional debit protection, and one transaction with payment/bill state. Balance cannot go negative.
- [x] Implement pending-bill cancellation and the confirmed paid-service cancellation credit path with reason, actor, timestamp, immutable original payment, cancellation idempotency, and audit event. Never delete or rewrite a completed payment to represent a refund. Deposit-bill cancellation is explicitly rejected because it would reverse an already credited deposit without a separately defined adjustment workflow.
- [x] Add typed DTOs, domain service, authenticated Route Handlers, narrow permission checks, and per-department cache-first billing store. Settled mutations update the store only from server responses; payment/account/patient-history caches are invalidated on write.
- [x] Wire every listed Phase 3 screen to APIs/store: cashier/dashboard, deposits, payment history/receipt, patient billing history, and consultation edit/upgrade. Remove stale Phase 3 deferral text; server remains authoritative for discount and totals.
- [x] Add idempotency keys for payment/deposit/cancellation, conditional bill settlement, conditional account debit, atomic receipt counters, and audit events for payment/deposit/cancellation/credit; bind retries to original request details and make paid-bill cancellation conditional to prevent concurrent duplicate credits.
- [x] Reconcile the schema against Neon after the user's `prisma db push` (never migrate). A rollback-only live database smoke test passed deposit creation/retry, account-balance bill payment/retry, consultation upgrade and adjustment payment, downgrade credit/retry, paid cancellation/retry with original payment preserved, and pending consultation replacement. All test writes were rolled back.
- [x] Verify billing-list/payment-history filtering and pagination through authenticated production API requests. Verify Neon concurrent first-counter upserts return distinct values, concurrent consultation edits create only one active replacement bill, and concurrent payment attempts settle exactly once; remove temporary smoke-test records afterward.

#### Confirmed policy for this phase

- No partial bill payments; preserve the existing whole-bill settlement UI.
- Physical POS/cash is external. Staff manually record the payment and any reference; no payment gateway.
- Deposits are account credit for cash patients; the selected cash/card/transfer method must be recorded.
- Staff discounts use the existing hospital setting and staff eligibility rule; server owns calculation.
- Cancelling a paid bill credits the patient's account balance; staff do not record this as a cash/POS refund. The original payment remains immutable and the credit is a separate audited ledger transaction.

### Phase 4 Clinical outpatient and laboratory

- Implement vitals recording, doctor queue, consultation notes/diagnoses, prescription creation, lab orders, doctor assignment changes, and encounter completion.
- Implement lab catalog CRUD, order billing/authorization, start/complete workflow, structured results and abnormal flags, result attribution, and return-to-doctor handoff.
- Define HMO versus cash authorization gates and who can release a service at each state. Persist each handoff as a state transition rather than a string prefix.
- Wire vitals, doctor queue, laboratory, test catalog, patient history. Keep access checks at record level and log amendments to results/diagnoses.

### Phase 5 Pharmacy, consumables, injection room, vaccination

- Normalize prescriptions and bill/order line items so oral dispense and injection administration share a single source order without manufacturing unrelated duplicate bills.
- Implement inventory ledger and transaction-safe reservation/decrement at the explicitly chosen point in the flow; record who dispensed/administered and when. Add adjustment/return/wastage flows with permissions.
- Complete injection-room queue and administration records: eligibility/authorization, paid or approved status, route/site/dose, administrator, timestamps, notes, partial item completion, cancellation, and no duplicate administration. Resolve current mismatch among prescription status, bill destination, and nested `Visit.injectionData`.
- Implement vaccination eligibility/dose sequencing on the server, stock check/reservation, nurse approval or override with reason, payment/HMO authorization, administration, history, due dates, and stock movement. Distinguish a scheduled appointment from an actual administration.
- Wire pharmacy, medicine/consumable/vaccine management, injection room, vaccination schedule/manage/history. Make the backend authoritative against simultaneous users dispensing the last available stock.

### Phase 6 HMO and inpatient completion

- HMO: implement claim creation once per source order, item-level review, approval codes/rejection reasons, processed-by/time, status history, service release/return behavior, and provider reports. Clarify whether claims are pre-service authorization, post-service claims, or both per service type; current code/docs mix these meanings.
- Inpatient: implement wards/rooms/beds, admission linked to an outpatient visit/referral, bed assignment and transfers, observations, treatment orders/administrations, inpatient billing cadence, discharge summary and bed release. All bed changes and charges must be transactional. Use existing dummy fixtures only as seed examples, not runtime source.
- Integrate inpatient pharmacy/lab/billing and reports. Replace `admit-patient-dialog` room fixture lookups with persisted availability and safe assignment.
- Wire HMO desk/report pages and inpatient dashboards/patient/room pages to the services.

### Phase 7 Reports, cutover, and hardening

- Rebuild dashboard/reports from server queries with documented definitions, filters, pagination/export limits, and consistent treatment of refunds, deposits, HMO approvals, and cancelled bills.
- Remove mock generators from runtime initialization and all simulated delays/direct Zustand mutations. Keep only explicit seed fixtures.
- Exercise workflows across roles and concurrent requests; validate transaction rollback, duplicate retries, stock/bed contention, authorization failures, date boundaries, and audit completeness. Add integration tests as part of implementation sign-off.
- Prepare production configuration, schema-sync (`db push`)/backup/restore instructions, seed disabled by default in production, error monitoring, and a deployment checklist. Deploy each hospital as a separately configured instance/database.

## Client migration pattern

For each screen: identify the query and command; add a typed API client; load server data with loading/empty/error states; submit validated commands; update or invalidate cached queries only after server success; show server validation/conflict errors; and remove direct store mutation. Preserve local UI state in Zustand, but keep clinical/billing data server-backed. For reports and queues, request filtered/paginated results instead of hydrating all records.

**Fetch-once/cache-first rule (required for every migrated page):** A page asks its domain Zustand store to load data, but that action must make no network request when the requested data is already loaded. Deduplicate concurrent first loads, track loading/error/loaded state (and support retry after failure), and expose an explicit refresh/invalidation path when freshness is needed. Remounting or revisiting a page must reuse the cached result rather than refetching unconditionally. Route components must read and render the store data, not issue their own API calls. All create/edit/delete/status/other commands must go through the domain store action: send the command to the backend, then update the corresponding cached state from the server response only after success; on failure preserve the prior cache and surface the error. When a mutation affects data shown by another domain store, invalidate or refresh that store through a defined mechanism. Clear user-scoped caches when the authenticated identity changes or the session ends. Keep this cache in memory only; do not persist protected records to localStorage.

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

## Phase-by-phase implementation instructions

### Rules for every implementation phase

1. Read this plan, the current phase's screen(s), the associated legacy store actions/types, the existing Prisma schema, nearby API handlers/services, permissions, and `AGENTS.md` before changing code. Read the installed Next.js guide for the specific API being changed before writing Next.js code.
2. **Legacy stores are behavior references and migration blueprints only.** `lib/data/store.ts`, `lib/data/storeext.ts`, and the old medicine/consumable/vaccine stores may be inspected to learn existing workflows, fields, labels, and edge cases. Do not use their mock records as production data, add new real-workflow mutations to them, or fall back to their data when an API/store is empty or fails. A migrated screen must use its domain API and domain Zustand store for server data. Type-only imports from legacy files are transitional; prefer DTO/domain types in `lib/client/types/` as a domain is migrated.
3. Complete one domain slice at a time: Prisma model/constraints/indexes; `prisma generate` plus `prisma db push` (never Prisma Migrate); server DTO and domain service; Zod request validation; authenticated/authorized Route Handlers; focused Zustand store; then screen wiring and loading/empty/error states. Never expose Prisma or server modules to client code.
4. The database is authoritative. Route Handlers must authenticate, check the exact role and resource permissions, validate input, enforce state transitions/invariants, and return minimal typed DTOs. Put cross-record business rules in `lib/server/<domain>.ts`; use transactions for atomic workflows and audit sensitive changes. Do not trust role, price, total, identity, status, timestamps, or other business facts supplied by the browser.
5. **Cache-first client contract:** each domain store owns a bounded cache, loaded/loading/error state, request deduplication, and explicit refresh/invalidation. Revisit uses existing cached data; mutations go through store actions, call the backend, then update cache from the server response only after success. Failed writes leave cache unchanged. Clear user-scoped caches on identity change/logout. Keep ephemeral form state local; never persist protected records to localStorage.
6. When a screen combines domains, each domain still uses its own backend/store. Do not keep an unmigrated domain working by reading its legacy mock store from an otherwise migrated page. Move that domain slice into its owning phase, or clearly show it as unavailable until its backend phase is done. Do not mark a screen/phase complete while a user-visible path still silently reads/writes mock data.
7. Preserve existing roles, UI purpose, and established workflow semantics unless a documented gap requires correction. If requirements conflict or policy is unclear, record the concrete question and defer only the affected workflow; do not invent a business rule. Keep patient data minimal in DTOs and audit metadata.
8. Update the phase checklist and progress log as work happens: files/schema/API/UI changes, commands actually run and by whom, results, and pending user-run `generate`/`db push`/verification. A written implementation or a claimed command is not acceptance evidence. Do not run long-lived servers or broad verification commands without coordinating with the user; do not use Prisma Migrate.
9. **Loading must represent request completion, not whether result arrays contain rows.** Give each resource an explicit loaded/has-fetched state that becomes true after a successful empty response as well as a non-empty one. Keep a page loader visible until all required initial requests settle, or use separate loaders for independent page areas. For concurrent requests, wait for every required request to settle before ending loading; show errors with a retry path rather than leaving a spinner or silently presenting empty results. After a load promise resolves, verify that the corresponding store resource actually published its loaded marker; if cache invalidation prevented publication, retry against the current cache generation or show a retryable error. Reuse cached data on revisits, and make retries user-driven or otherwise bounded so failed or empty requests cannot create effect/refetch loops. Apply this to every migrated page and include loading, empty, and error states in its acceptance review.

### Phase 0 - Workflow contract and baseline

Inspect the existing UI, roles, route visibility, store actions, types, README, and cross-department handoffs before backend work. Record current behavior and explicit state transitions. List conflicting or missing policies as gates for the phase that owns them. Do not change product behavior or backend code as a substitute for resolving the workflow contract.

### Phase 1 - Foundation and server trust boundary

Keep one hospital per deployment/database. Set up Prisma 7 + Neon using the configured `DATABASE_URL`, adapter/client, schema, `prisma.config.ts`, and demo seed. Use `prisma generate` and `prisma db push`; never create migration files or require `DIRECT_URL`. Centralize auth/session, role checks, Zod/error handling, audit helpers, DTO conventions, and the first small auth/admin API/store slice. Seed only fake demo data; keep secrets out of source except the explicitly approved demo login credentials.

### Phase 2 - Patient identity and outpatient visit entry

Make patient identity, registration, search/detail, appointments, check-in and initial visit creation durable. Allocate human-facing patient/appointment/visit numbers on the server; normalize phone identity and protect duplicate checks against concurrent registrations. Keep archived patient rows and their appointments/visits; exclude archived people from active search and new appointment assignment. Appointment check-in and visit creation are one transaction, with explicit statuses and hospital-local date/time conversion. Verify every route role and active doctor/patient assignment server-side. Patient pages use patient/appointment stores only; financial history stays explicitly unavailable until Phase 3, and diagnosis/vitals/clinical records stay owned by Phase 4. Do not accept client-supplied vaccine catalog snapshots; reject vaccination scheduling until Phase 5 supplies the persistent catalog and eligibility rules. Do not render mock financial/clinical records or placeholders that imply real history.

### Phase 3 - Financial ledger and cashier workflow

Implement bills, line-item price snapshots, payments, deposits, credits/refunds, receipts, and balance ledger in Prisma/domain services. Use Decimal and calculate totals/discounts on the server. Record that the cashier manually confirms payment after the physical POS/cash transaction; there is no gateway. Make payment, bill state, ledger entries, and permitted workflow handoff atomic; add idempotency/concurrency protection and audit reversals. Wire each billing view to a billing store; remove migrated billing actions and mock data from legacy stores. Preserve or resolve partial-payment/refund/HMO policy gates before coding them.

### Phase 4 - Clinical outpatient and laboratory

Persist vitals, encounter notes/diagnoses, assignments, prescriptions, lab requests/results, attribution, abnormal flags, and explicit queue transitions. Keep authored clinical facts immutable/audited where appropriate. Laboratory order authorization/payment must call the owning billing/HMO workflow rather than changing payment state in a clinical store. Use bounded queues and focused vitals/doctor/laboratory stores; keep chart/visit DTOs scoped to the authorized viewer. Replace diagnosis-prefix routing with persisted state transitions; migrate patient history to display only fields actually persisted.

### Phase 5 - Pharmacy, consumables, injection room, and vaccination

Persist catalogs, batches/expiry, stock ledger movements, prescriptions, dispensing, injection administrations, vaccine schedules/doses, and responsible staff. Deduct inventory and record a dispense/administration exactly once within transactional, retry-safe commands; distinguish prescribed, paid/authorized, prepared, administered, and completed states. Validate stock and dosage/quantity inputs on the server. Separate pharmacy, injection-room, and vaccination stores while coordinating shared inventory through services and cache invalidation. Do not simulate administrations or inventory deductions with client timers/store callbacks.

### Phase 6 - HMO and inpatient completion

Implement HMO authorization/claim lifecycle with decisions, attribution, source links, audit history, and explicit return/release states; distinguish authorization, submitted claims, approved amounts, and actual settlement. Implement admissions, wards/beds, transfers, observations, treatment orders, billing links, and discharge. Prevent double-booking beds with database constraints/transactions and record who performed each clinical/admin action. Use dedicated HMO and inpatient stores; never infer occupancy or claim status from client state.

### Phase 7 - Reports, cutover, and hardening

Rebuild dashboards/reports from authorized database queries and documented definitions, hospital-local date ranges, and server-side filters/pagination. Remove legacy mock-store runtime use, fixtures, simulated delays, and duplicate state after all screens have migrated; retain demo fixtures only in seed/development tools. Review role coverage, sensitive DTO exposure, concurrency/idempotency, backup/restore, deployment config, and all phase deferrals. Perform agreed integration/type/build verification and record exact results before final acceptance.

## Phase tracker and acceptance gates

Phases 0-3 are complete; Phase 4 is **ready to start**; Phases 5-7 remain **not started**. Update status here and in the relevant phase heading as work proceeds.

| Phase                                                | Status                    | Completion gate                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 Workflow contract and baseline                     | **Complete (2026-12-05)** | Role/navigation baseline and workflow transition starting points are documented; unresolved policies are assigned to relevant phases; seed/time/currency conventions and app inventory are recorded.                                                                                                                                                                                                                                                                                                 |
| 1 — Foundation and server trust boundary             | **Complete (2026-12-05)** | Prisma 7 schema sync via `db push`, driver adapter and demo seed succeeded; session/profile auth and admin endpoints are wired; role checks and audit/error/validation foundation exist; auth/admin Zustand stores establish the pattern.                                                                                                                                                                                                                                                            |
| 2 - Patient identity and outpatient visit entry      | **Complete (2026-12-05)** | Patient/appointment APIs, cache-first stores and screens are reconciled; archive schema was synced by user with `prisma generate`/`prisma db push`; full-project `npx.cmd tsc --noEmit` and `git diff --check` passed. Billing, HMO claims, clinical data, and vaccination catalog remain explicitly assigned to later phases.                                                                                                                                                                       |
| 3 Financial ledger and cashier workflow              | **Complete (2026-12-06)** | Financial policy, schema, services, authenticated APIs, cache-first store, and all listed screens are implemented. User confirmed Neon `db push`; rollback-only live DB smoke passed deposit/payment/balance/consultation/cancellation/retry flows; authenticated production API filtering/pagination passed; concurrent counter, consultation-edit, and payment tests passed with temporary records cleaned up. Prisma validation, full TypeScript check, production build, and diff checks passed. |
| 4 Clinical outpatient and laboratory                 | **Ready to start**        | Vitals, encounters, doctor queue and lab request/result lifecycle persist with attribution and permissions; relevant screens use APIs and explicit statuses.                                                                                                                                                                                                                                                                                                                                         |
| 5 Pharmacy, consumables, injection room, vaccination | Not started               | Inventory movements and all dispense/admin/vaccine workflows are transactional, idempotent and attributed; queues and catalog screens use APIs.                                                                                                                                                                                                                                                                                                                                                      |
| 6 HMO and inpatient completion                       | Not started               | Claim lifecycle is explicit and audited; admission/bed/transfer/observation/treatment/discharge works from persisted data and integrates with billing/orders.                                                                                                                                                                                                                                                                                                                                        |
| 7 Reports, cutover, and hardening                    | Not started               | Reports use server queries; runtime mock initialization/simulated mutations are removed; operational/deployment docs and agreed verification are complete.                                                                                                                                                                                                                                                                                                                                           |

Do not mark a phase complete until the gate is met, including all screen consumers named in that phase. When a phase is complete, record date, schema/API/UI areas changed, verification done, and any deferred items in the progress log.

## Decisions to confirm during implementation

The present clarification resolves deployment tenancy, mock seeding, payment gateway scope, and the high-level role set. There are no additional questions that block preparing or starting the backend foundation. These implementation-specific business rules are not reliably inferable from code and should be settled before the corresponding phase; keep the documented default if the user has no preference, but do not silently invent a high-impact clinical or financial rule:

1. Exact permission matrix by role, including who may view full patient history and who may amend/delete records.
2. HMO semantics: pre-authorization versus claim submission, item rejection consequences, and whether approved services count as receivables/revenue before settlement.
3. Cash bills are paid all at once. Deposits credit cash-patient accounts, balance use is a ledger debit, and cancelling a paid service bill credits the account while preserving the original payment. Deposit cancellation stays blocked until an explicit correction workflow is defined.
4. Inventory lifecycle: when stock is reserved/decremented, whether batches/expiry are required, and return/wastage rules.
5. Injection prescription details required for safe administration and how route/site/dose are captured.
6. Inpatient billing cadence, bed model, discharge approvals, and treatment order workflow.
7. Production password provisioning/reset policy, session lifetime, and whether accounts need optional MFA.
8. Patient duplicate matching rules, mandatory demographics, retention/backup policy, and any local regulatory requirements.

These are implementation gates for specific workflows, not blockers to setting up the database/auth foundation. Resolve each at the start of its relevant phase, record the answer in `Decisions made during implementation` below, then revise the model/acceptance gates if necessary.

## Decisions made during implementation

- **Progress log:** 2026-12-06 - Follow-up review found that repeated doctor upgrades could compare against only the latest adjustment invoice. Consultation changes now use the aggregate of settled consultation invoices for the visit, route pending adjustments to the upgrade/downgrade flow when prior payment exists, and credit only the true overpayment. The upgrade screen displays that aggregate paid amount. `npx.cmd tsc --noEmit`, `npx.cmd prisma validate`, and `git diff --check` passed after this correction.

- **Progress log:** 2026-12-06 - Resumed the interrupted Phase 3 implementation. The stopping point was after the primary billing UI migration, before consultation edit/upgrade migration and post-generation verification. Migrated both consultation screens to appointment/billing stores and authenticated APIs; aligned upgrade/downgrade preview amounts with the applied staff discount and actual amount paid; replaced stale Phase 3 patient-detail deferrals and made deposit balance display use the server account value with a retry path. Added request-detail checks to idempotent payment/deposit/cancellation/consultation retries, guarded billing cache writes across identity changes, invalidated patient/payment-history caches after billing mutations, and made paid-bill cancellation a conditional state transition to prevent concurrent duplicate credits. Ran `npm.cmd run db:generate`, `npx.cmd prisma validate`, `npx.cmd tsc --noEmit`, and `git diff --check`; all passed. No tests, production build, server, or Neon database command was run. Remaining acceptance gates: user-run `prisma db push`, then verify payment/deposit/balance/cancellation/consultation workflows, filtering/pagination, retries, and concurrent counters/writes against the synced database before marking Phase 3 complete. Phase 4 has not been started.
- **Progress log:** 2026-12-06 - Resumed the interrupted Phase 3 implementation. The stopping point was after the primary billing UI migration, before consultation edit/upgrade migration and post-generation verification. Migrated both consultation screens to appointment/billing stores and authenticated APIs; aligned upgrade/downgrade preview amounts with the applied staff discount and actual amount paid; replaced stale Phase 3 patient-detail deferrals and made deposit balance display use the server account value with a retry path. Added request-detail checks to idempotent payment/deposit/cancellation/consultation retries, guarded billing cache writes across identity changes, invalidated patient/payment-history caches after billing mutations, and made paid-bill cancellation a conditional state transition to prevent concurrent duplicate credits. Ran `npm.cmd run db:generate`, `npx.cmd prisma validate`, `npx.cmd tsc --noEmit`, and `git diff --check`; all passed. User then confirmed Neon `prisma db push` succeeded. A temporary rollback-only Neon workflow smoke test passed deposit/retry, balance payment/retry, upgrade and adjustment payment, downgrade credit/retry, paid cancellation/retry with immutable payment, and pending consultation edit; all test writes rolled back. The temporary smoke script was removed. Remaining Phase 3 gates: exercise billing/payment-history filtering and pagination, and verify concurrent first-counter/concurrent-write behavior against Neon. Phase 4 has not been started.
- **Progress log:** 2026-12-06 - Completed Phase 3 after the user confirmed Neon `prisma db push` succeeded. Migrated consultation edit/upgrade screens to appointment/billing stores and authenticated APIs; aligned discounted upgrade/downgrade previews with server pricing and aggregate paid totals; removed stale Phase 3 patient-detail deferrals; made deposit balance display use the server account value with retry; added request-detail checks for idempotent retries, identity-safe cache writes/invalidation, and conditional paid-bill cancellation. A rollback-only live Neon smoke test passed deposit/retry, balance payment/retry, consultation upgrade and adjustment payment, downgrade credit/retry, paid cancellation/retry with immutable original payment, and pending consultation edit; every test write rolled back. Authenticated requests against the production server passed billing-list/payment-history filtering and pagination checks. A separate Neon concurrency test verified simultaneous first-counter upserts yielded distinct sequential values, concurrent consultation edits produced only one active replacement bill, and competing payments settled exactly once; its UUID-scoped patient, bills, visit, appointment, audit events, payment, and test counter were cleaned up. Added a compare-and-set on consultation appointment changes so competing edits cannot both create adjustments or credits. `npx.cmd prisma validate`, `npx.cmd tsc --noEmit`, `npm.cmd run build`, and `git diff --check` all passed. Phase 4 is ready to start but has not been started.
- **Progress log:** 2026-12-06 - Fixed an auth redirect race where the home route sent users to login before the initial `/api/auth/me` request could restore their session. Home and login now wait for the session check; a valid HttpOnly cookie redirects to the dashboard, while a missing/expired session proceeds to login. Authenticated API requests slide the 12-hour database session expiry, and `/api/auth/me` renews the cookie; the client refreshes on focus and every six hours while signed in. All app pages use the authenticated layout except the home/login entry routes; all protected API routes enforce session checks, while the login, session-check, and logout endpoints remain the expected public auth flows. Session persistence remains in the signed, expiring, database-backed cookie rather than localStorage.

2026-12-05 — Preserve existing application roles, access boundaries, and user-facing workflow behavior when adding persistence. Treat the legacy Zustand stores and existing screens as the behavior reference; correct implementation quirks without product redesign.

2026-12-05 — User ran `npm install` and `npm run db:setup`; Prisma Client generation and `db push` completed. Initial seed failed with `P2028` while starting a long interactive transaction; seed was changed to idempotent upserts without that transaction, and the user confirmed the seed succeeded. The local Neon URL now explicitly uses `sslmode=verify-full`.

2026-12-05 — User specified Prisma schema management must use `prisma generate` and `prisma db push`, never Prisma Migrate. User uses one Neon `DATABASE_URL`; Prisma CLI derives the direct hostname from the pooled hostname, so there is no `DIRECT_URL`. The user chose a public demo seed password in `prisma/seed.ts` rather than an environment variable. User upgraded packages; implementation targets Next.js 16.5.0 and Prisma 7.10.1 in `package.json`. User removed `.env.example` and wants only the real ignored `.env`.

- **Progress log:** 2026-12-05 - Completed the Phase 2 audit corrections and verification. User ran `prisma generate` and Neon `prisma db push` for the `archivedAt` schema change. Ran `npx.cmd tsc --noEmit` successfully across the full project and `git diff --check` successfully. Fixed the reported type errors, including Phase 2 request definite-assignment and appointment/calendar types, plus current package API/type mismatches in date pickers, charts, resizable panels, auth role exports, sidebar mobile hook, vitals callbacks, consumable descriptions, and legacy patient fixture typing. No tests, build, server, or database commands were run by the assistant. Dashboard financial charts/stats remain Phase 7; billing and later clinical handoffs remain Phases 3-6.

- **Progress log:** 2026-12-05 - Added consistent request-completion loading behavior to the currently API-backed patient search/registration/detail, appointment, dashboard queue, and settings experiences. Concurrent initial loads wait for all required requests to settle; errors show retry controls; successful empty arrays count as loaded and render empty states. Added shared `components/ui/page-loading.tsx`, made the admin store wait for all four requests before reporting completion, and added loading feedback to patient search suggestion areas. The universal page-migration rule above requires the same loading/empty/error and no-refetch-loop handling in every future phase. `npx.cmd tsc --noEmit` and `git diff --check` passed. No tests, build, server, or database commands were run for this change.
- **Progress log:** 2026-12-05 - Fixed a cache-generation race that could leave Settings stuck on `Preparing administration data...`: an admin request invalidated while in flight previously resolved without publishing `isLoaded`. The admin store now re-requests after invalidation, and Settings detects an idle-but-unloaded state and offers retry instead of spinning indefinitely. Added post-load store-state checks to patient registration, patient details, appointments, and dashboard queue so a settled request that did not publish data becomes a retryable error rather than a false empty screen. `npx.cmd tsc --noEmit` and `git diff --check` passed. No runtime server/browser session, tests, build, or database commands were run.
- **Progress log:** 2026-12-06 - Phase 3 implementation started. Added Prisma bill/item/payment/receipt/account-ledger models and an idempotent cancellation key. Added server billing services and authenticated billing routes for dashboard/list/detail, whole-bill payment, deposits, account history, and patient billing history. Cash walk-in/check-in creates a consultation invoice atomically; payment advances a cash visit to vitals. Migrated the cashier page/dashboard, deposit form, payment-history/receipt modal, and patient detail payment history to the billing API/store. Client payment actions now update Zustand only from server results; payment and cancellation requests use idempotency keys. Fixed the paid-today query to use paidAt. User confirmed paid-bill cancellation credits patient balance; original payment remains unchanged. Still pending: consultation edit/upgrade screens, full post-generate typecheck and fixing any errors, user-run Prisma generate/db push, and workflow verification. Assistant ran `npx.cmd tsc --noEmit`; it failed because generated Prisma Client predates the new billing models, and surfaced two client issues that were corrected (payment-history total and deposit select callback). Re-run after user generates the client. No tests, build, server, or database commands were run by the assistant.
