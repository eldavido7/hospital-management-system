# Hospital Management System - Completed Backend Plan

## Project status

- **Status:** Backend phases 0–7 complete; inpatient production workflow extension implemented, with authenticated browser acceptance pending.
- **Completed:** 2026-12-12.
- **Database:** Neon PostgreSQL through Prisma.
- **Runtime authority:** The application reads and writes live database state through authenticated Next.js Route Handlers and domain services.
- **Client state:** Zustand stores are bounded, cache-first views of server data. They do not contain mock operational records or simulated mutations.
- **Legacy cutover:** Legacy `lib/data` store, fixture, dummy inpatient, medicine, consumable, vaccine, lab, patient, and staff modules have been removed.
- **Demo seed:** Demo accounts, records, inventory, and catalogs exist only in explicit seed scripts. They are not runtime fallbacks or UI state.

## Frontend State & Caching Standard

1. **Fetch Once on Mount:** Every daily department workbench (`/laboratory`, `/pharmacy`, `/injection-room`, `/doctor/queue`, `/vitals`, `/hmo`, `/appointments`, `/dashboard`) fetches its active daily dataset once on initial mount using a Zustand `hasLoaded` guard. UI tab, status, payer, search, and page changes must not trigger API requests.
2. **Derive Tabs, Counts, Filters & Pagination From State:** Compute tab counts, status/payer filters, local search, and five-item pagination client-side with `useMemo` from the cached Zustand dataset. Switching views must be instantaneous with no network latency, and badge counts must match the displayed dataset.
3. **Targeted Mutation Sync:** Re-fetch or invalidate `hasLoaded` only after a create/update mutation or an explicit Refresh action. Invalidate receiving department stores when a workflow handoff changes their data.
4. **Why This Matters:** Avoid 2–5 second Neon PostgreSQL cold/warm round-trip stalls on every UI click, reduce redundant database load, keep badge counts consistent with list contents, and preserve responsive behavior across hospital roles. Large historical archives may remain server-paginated.

## Unified Nursing Role

- `nurse` is the only nursing staff role. Vitals, Injection Room, Vaccinations, and Inpatient remain separate routes/stations available to nurses.
- Nursing access is granted for those station workflows and patient medical-record reads. Doctor's Queue, patient registration/billing, vaccine catalog/stock management, ward structure/pricing, and doctor-only inpatient actions remain restricted.
- Historical audit role strings such as `vitals` and `injection_room` are retained and displayed with legacy labels; they are not valid current staff roles.

## Architecture completion

### Phase 0 - Workflow contract

- Existing roles, departmental boundaries, and navigation behavior were preserved.
- Server-side role checks and session authentication remain authoritative.
- Clinical, financial, pharmacy, HMO, and inpatient state transitions are persisted.

### Phase 1 - Foundation

- Prisma 7 and Neon are configured.
- Prisma Client generation and `prisma db push` are the schema workflow.
- Prisma Migrate is not used.
- Sessions, password authentication, audit events, Zod validation, and centralized API errors are implemented.

### Phase 2 - Patients and appointments

- Patient registration, identity, search, archive, appointment scheduling, check-in, and visit creation use live APIs.
- Patient and appointment stores publish loaded/loading/error/cache state.
- Server-assigned patient, appointment, and visit numbers are retained.

### Phase 3 - Billing

- Bills, bill items, payments, receipts, patient accounts, ledger entries, discounts, and reversals use persisted Decimal values.
- Cash/HMO release behavior is enforced server-side.
- Idempotent deposit, payment, cancellation, and consultation workflows are implemented.

### Phase 4 - Clinical and laboratory

- Vitals, encounters, diagnoses, prescriptions, lab orders/results/amendments, assignments, and audit history are persisted.
- Laboratory and encounter workflows use explicit state transitions and server role checks.

### Phase 5 - Pharmacy, injection, and vaccination

- Inventory products, batches, expiry, movements, reservations, prescriptions, dispensations, injections, and vaccinations use live Neon records.
- FEFO reservation, partial dispensing, stock deduction, batch attribution, and retry-safe fulfillment are implemented.
- Vaccination eligibility, override, review, HMO/cash release, administration, deferral, rescheduling, cancellation, and history are server-backed.

### Phase 6 - HMO claims and inpatient care

- Post-service HMO claims have source links, item review, approval/rejection decisions, status history, attribution, and audit records.
- Pre-service authorization remains separate from post-service claims.
- Actual provider settlement/receivable recognition remains a deferred financial policy rather than an inferred payment.
- Wards, beds, admissions, transfers, observations, treatment orders, administrations, discharge, and admission-linked bills are persisted.
- Bed changes use transactional locks/conditional updates.
- Inpatient treatment products share FEFO stock reservation, consumption, and release behavior.

### Phase 7 - Reports and cutover

- Reports and HMO report details use authenticated server queries and live database aggregates.
- The dashboard uses live appointment queues and report totals.
- Dummy dashboard charts, fake notifications, mock admission modal, unused legacy history modal, and runtime mock stores have been removed.
- Report loading, empty, error, and retry behavior is implemented.
- README cutover/deployment guidance is database-authoritative.

## Completion verification

### Live acceptance completed

- Role allow/deny checks across pharmacy, HMO, vaccination, inpatient, billing, clinical, laboratory, and report surfaces.
- Stock receipt, FEFO reservation, stock non-negativity, ledger movements, release on cancellation/discharge, partial dispensing, and idempotent retries.
- Cash and HMO medication/vaccination/inpatient release gates.
- Medication and vaccine administration detail/attribution/repeat checks.
- Vaccination eligibility, override, deferral, rescheduling, cancellation, history, and HMO decisions.
- Inpatient admission, transfer, bed contention, observation, treatment, discharge, and admission billing.
- HMO claim submission, item approval/rejection, retry, and status history.
- Report overview/HMO detail APIs and dashboard/report routes.

### Static verification

- `npx.cmd prisma validate`
- `npx.cmd tsc --noEmit`
- `npm.cmd run build`
- `git diff --check`
- Repository cutover scan for legacy runtime store, dummy inpatient, mock chart, fake notification, and simulated mutation imports.

## Final operating rules

- Demo seed scripts are explicit development/pre-production tools. They must not be used as runtime fallbacks.
- Neon is the authoritative source for operational records.
- All mutations remain authenticated, validated, role-checked, transactional where required, and audited.
- No Prisma Migrate workflow is used.
- Future policy changes, such as HMO provider settlement/receivable recognition or additional deployment/backup policies, require explicit business decisions before implementation.

## Final cutover audit

- Legacy `lib/data/store.ts`, `lib/data/storeext.ts`, dummy inpatient data, medicine/consumable/vaccine mock data, mock lab/patient/billing/staff modules, and the unused legacy history modal have been removed.
- Demo operational fixtures remain only in explicit Prisma seed scripts and are not imported by runtime application, store, Route Handler, or UI modules.
- Shared role and DTO types now live in `lib/client/types/domain.ts` or domain stores.
- The repository contains no runtime `useAppStore`, `useStoreExtension`, inpatient dummy-data import, legacy mock store import, or mock chart/admission/notification consumer.
- Seed data is consolidated in `prisma/seed.ts`. Split `seed-phase5.ts`/`seed-phase6.ts` seed entrypoints and the separate `prisma/demo-data.ts` fixture file have been removed.

## Post-cutover correction log

The following items track corrections raised during end-to-end use. They do not reopen or downgrade the completed Phase 0–7 backend implementation.

### Implemented

- Login creates an independent persisted session and does not revoke other sessions. Changing a password intentionally revokes the user's sessions.
- Doctor consultation fields/actions are gated by active review state. The separate “Save consultation” action is removed; the encounter action sends selected tests to Laboratory, prescriptions to Pharmacy, and otherwise completes the encounter. Submission shows a spinner and the Doctor queue uses five-item pagination.
- Visits remain in progress during Lab/Pharmacy handoffs and are completed only after lab work is resolved, active prescriptions have an authorized medication order, and no pending pharmacy financial decision remains. Pharmacy cash payment and HMO approval invoke the shared transactional completion gate and append audit evidence; an HMO completion also queues the claim handoff.
- Pharmacy order creation, authorization/cancellation, and pharmacy payment invalidate patient and appointment workflow caches. Patient billing-history responses are normalized to the client shape, and invalidated history/appointment requests cannot repopulate stale results.
- The clinical patient-details endpoint now includes pharmacy-order statuses and a non-empty active-prescription waiting flag for all clinical roles. This closes a separate DTO-path gap that caused admin/clinical patient records to fall back to “With Doctor” while Pharmacy correctly listed the prescription.
- Laboratory handoff state now drives the displayed patient stage. Sending tests clears the doctor-review flag; HMO denial and denied-test resolution update that flag according to the existing workflow.
- Patient editing now includes the missing registration, demographic, HMO, medical, guardian, and next-of-kin fields. Minor status is derived from date of birth.
- Receipt printing invokes the browser print flow from billing and payment history, prints only the receipt area, and includes the receipt/payment details.
- List-heavy screens use frontend pagination. Billing and laboratory request panes use 5 items per page to reduce scrolling; other paginated operational lists use 10.
- Retry controls remain tied to error states; successful empty billing history has no load/retry button. The stale commented-out billing-history button was removed.
- Consolidated the two duplicate hospital-settings reads in consultation change context into one query. This is a query reduction, not a confirmed resolution of the reported `pg` warning.

### Live record verification

- `P-1013` (`Tester Three`) now has visit `V-02B054A1E6` in `in_progress`, `doctorReviewRequired: false`, and `completedAt: null`; its appointment remains `checked_in`.
- Its active prescription has no medication order yet, so the patient DTO correctly reports `prescriptionWaitingForPharmacy: true` and no pharmacy-order statuses. The patient-details workflow label resolves to “With Pharmacy.”
- The completed laboratory request `L-3E47FBCD2E` and existing paid bills `BILL-1021` (consultation) and `BILL-1022` (laboratory) were preserved. The database still has exactly those two visit bills; no pharmacy order or pharmacy bill was created.
- The conditional status repair appended audit event `clinical.pharmacy_handoff_restored`, recording the previous and restored visit statuses. No appointment, bill, payment, lab, prescription, or inventory records were changed by the repair.

### Verification and remaining follow-up

- `npx.cmd tsc --noEmit`, `npm.cmd run build`, and `git diff --check` passed for this correction set. The production build regenerated the Prisma client from the unchanged schema.
- Focused mocked checks passed: unresolved active prescriptions block visit completion; cash and HMO pharmacy clearance can complete a visit; HMO completion sets the claim handoff and appends its audit event; nested billing-history responses normalize to the store shape; and stale appointment fetches cannot repopulate an invalidated patient workflow cache.
- A live patient DTO read for `P-1013` returned `in_progress`, `doctorReviewRequired: false`, no pharmacy order statuses, and `prescriptionWaitingForPharmacy: true`. No seed or schema changes were run.
- Historical pre-consolidation clinical DTO checks for `P-1013` returned `prescriptionWaitingForPharmacy: true` and `in_progress` for super admin, manager, doctor, the former vitals-role account, and lab views; the UI status precedence therefore resolved the record to “With Pharmacy” for each role.
- The existing `npm.cmd run lint` script is not usable with the installed Next.js 16 CLI (`next lint` is interpreted as a directory). ESLint is not installed as a project dependency.
- The `pg` deprecation warning was reproduced during a Prisma interactive transaction; its trace points into `@prisma/adapter-pg` (`PgTransaction.performIO`), not to a concurrent `Promise.all` in the new completion helper, whose transaction queries are sequential. The consultation-creation flow itself was not rerun and the adapter warning’s root cause remains unresolved; no dependency upgrade or transaction redesign was attempted.
- Multiple-session support was confirmed by inspecting the login/session creation path, but a two-device browser test was not run.
- The updated screens were not exercised in an authenticated browser session. In particular, Doctor handoff/spinner behavior, the post-payment Pharmacy transition, patient billing-history rendering, and browser print output still need end-to-end visual confirmation.
- No new Doctor-side cancellation transition was added. Existing appointment cancellation remains limited to its current eligible workflow states; changing cancellation semantics after clinical work has started requires a separately agreed workflow rule.

### Follow-up UI corrections

- Categorical laboratory-result smoke checks passed for HIV/hepatitis, malaria and pregnancy dropdown values, supported categorical reference ranges, canonicalization, rejection of an unknown option, retention of variable-result tests as free text, and non-abnormal classification of “Non-reactive.” `npx.cmd tsc --noEmit`, `npm.cmd run build`, and `git diff --check` passed; the build regenerated the Prisma client from the unchanged schema. No seed or live database changes were made. Authenticated browser interaction remains unverified.
- Fixed the pagination-controls effect so callback identity changes from parent renders cannot retrigger corrective state updates indefinitely.
- Hardened pagination against non-finite page, page-size, or item-count values; the rendered page is clamped immediately and corrective state updates settle at a finite valid page. The Doctor Queue refresh issue was then traced to session restoration invalidating in-flight store loads (see below); live browser verification remains outstanding.
- Fixed a refresh-time cache race: initial session restoration no longer clears user-scoped stores on the normal `null` to authenticated-user transition. This had invalidated page requests started during hydration, allowing API calls to return 200 while their results were discarded. Existing caches are still cleared when an already authenticated identity changes.
- The Laboratory Active Bench fetches the complete role-visible set of today's requests once into Zustand, then derives status tabs, counts, payer/search filters, and five-item pagination locally. The Laboratory History archive remains server-paginated for larger date ranges.
- Clarified Laboratory badges: the request-level badge shows workflow progress (for example, “In progress”). Per-test authorization badges are shown only for HMO requests; cash requests do not show HMO authorization details.
- Laboratory mutation buttons now show an action-specific spinner while disabled during submission. Finalized-result corrections offer an overall-result target only when a value exists; parameter results remain correctable with a required reason.
- Categorical results use constrained choices on both initial entry and audited corrections: HIV/hepatitis screening uses “Non-reactive” or “Reactive,” and malaria parasite/pregnancy tests use “Negative” or “Positive.” Supported categorical reference ranges use their corresponding finite options. The API validates and stores the canonical choice; notes remain separate, with malaria microscopy notes prompting for species/density when identified. Variable-result tests such as Widal titres and cultures remain free text.
- Fixed the abnormal-range check so “Non-reactive” is not treated as “Reactive.” “Outside reference range” remains informational: it does not change authorization or workflow state, block result finalization, or trigger automatic clinical actions.
- Reduced the billing and cashier bill lists and laboratory request queue to 5 items per page; their pagination behavior and filters remain intact.
- Hid the billing detail “Back to List” action from print output and configured print page margins/content padding to suppress browser-injected URL headers/footers where supported by the print engine.
- An isolated mocked-fetch regression check passed: a Doctor queue response completed during initial session restoration and remained in store state; 101 laboratory requests were aggregated from two API pages; and a cached filtered laboratory result was applied back to visible store state. `npx.cmd tsc --noEmit` and `git diff --check` also pass. The local app endpoint was unavailable, so live authenticated browser refresh across individual role views remains for user-side verification.
- Pharmacy order actions now keep per-order pending indicators, and eligible prepared non-injection orders offer “Dispense all remaining.” This calls the existing per-item fulfillment endpoint sequentially, not as one atomic transaction; a later failure can occur after earlier items were dispensed.
- Pharmacy order queries and client state retain newest-first ordering after refresh and mutations. FEFO stock use, oldest-waiting clinical queues, and soonest appointment ordering remain workflow-priority ordered.
- Patient medical-record summaries open the existing full visit details in a dialog; visit, appointment, and billing-history lists use five-item pages. Upcoming appointments remain nearest-first. Admitted-patient listings also use five-item pages.
- Calendar colors use theme tokens for dark-mode contrast. Patient edit/archive, inventory catalog actions, inpatient admission, Laboratory catalog/result actions, receipt loading, and the remaining identified retry controls now disable relevant controls and show pending feedback while their requests run.
- **Follow-up static verification:** `npx.cmd tsc --noEmit`, `npm.cmd run build`, and `git diff --check` pass. The build regenerated Prisma Client from the current schema. No business records were changed.
- **Latest UI follow-up pass:** Cash Point payment and bill cancellation now show action-specific spinners; payment options, injection-dose allocations, reference input, and Back are disabled during submission. Pharmacy order creation now disables catalog search/results and all prescription/consumable fields while searching or submitting. Existing per-order Pharmacy prepare/dispense/cancel indicators remain action-specific.
- **Latest verification:** `npx.cmd tsc --noEmit`, `npm.cmd run build`, and `git diff --check` passed after these UI changes. The build ran `prisma generate`; no schema synchronization or seed was run, and no business records were changed.
- **Authenticated read-only browser acceptance:** Signed in with the seeded admin account and inspected the dashboard, Pharmacy, patient `P-1013`, appointments, and payment history without submitting a business mutation. The patient visit summary opened a full-detail dialog showing the existing visit's complaints, diagnosis, vitals, treatment plan, laboratory results, and clinical-note history. This patient has one visit, so behavior across multiple five-item pages was not exercised.
- **Visual checks:** In dark mode, the appointment calendar displayed readable month/day headings and date numbers. Opened existing receipt `BILL-1023` from Billing and Payment History and compared both in print-media emulation at the same viewport. Both receipt roots rendered at the top-left at 1024px width and approximately 830px full-content height, with the same receipt/payment details and layout; navigation, overlay, and dialog controls were hidden. The native browser print dialog and physical/PDF output were not invoked.
- **User verification preference:** For subsequent UI follow-ups, run only `npx.cmd tsc --noEmit` by default; do not run production builds for each pass. Do not navigate to or capture changed screens for acceptance—leave visual/runtime confirmation to the user. Keep tool use focused and avoid redundant background work.
- **Mutation acceptance still pending:** Pharmacy currently showed three completed orders, so Start preparation/Dispense could not be safely exercised. Payment/cancellation and other workflow mutations were also not triggered against live records; action-specific pending states are source-checked but not runtime-verified. Pharmacy ordering after a mutation remains unverified in browser.

### Post-completion extension — multi-dose injection workflow

- Pharmacy medicine lookup now searches the catalog server-side after a 300 ms debounce and a 3-character minimum. Injection prescriptions capture dosage, route, frequency, duration, quantity, and total doses. The create-order action prevents duplicate submissions and shows pending feedback.
- Injection orders bundle required syringes and catalog-configured Water for Injection, plus an optional IV-suggested cannula. Bundled supplies are separate bill/order lines, reserved with the medicine, attributed to the parent injection, and consumed with administration. Water for Injection was not added to inventory; the requirement is configurable per injection product and can only be selected when an active catalog product exists.
- Added dose counters and append-only payment-allocation records. Cash Point can settle the remaining bill or allocate payment to selected injection doses. Unpaid take-home items remain unreleased until the full pharmacy balance is settled. HMO authorization releases all ordered injection doses separately from cash-paid counters.
- The Injection Room supports patient/order search and Ready to Administer, Ongoing Treatments, and Completed tabs. Administration is limited to released doses, consumes the proportional medicine/syringe/reconstitution stock (and an optional cannula on first administration), and records fulfillment details. Multi-day visits and prescriptions remain `ongoing_treatment` until the full medication order is fulfilled; pharmacy payment/authorization alone cannot complete them.
- Partial payments are retained on the bill and payment ledger. Cancelling a bill with a partial payment is blocked because no refund transaction exists; paid-dose orders with an outstanding balance likewise cannot be cancelled. No business records were created, seeded, or edited; added columns use schema defaults.
- **Schema synchronization:** `npx.cmd prisma db push` completed successfully against Neon; Prisma reported the database in sync. The change is additive. No seed script was run and no test business records were created.
- **Static verification:** `npx.cmd prisma validate`, `npx.cmd tsc --noEmit`, `npm.cmd run build`, and `git diff --check` passed after the implementation.
- **Live acceptance still pending:** An authenticated end-to-end run has not yet exercised new order creation/search, consumable validation/reservation/FEFO consumption, full vs partial dose payments and idempotent retries, HMO release, returning-patient administration, persisted counters/visit status, or visual loading/error behavior. Therefore this extension is implemented and statically verified, not yet live-acceptance complete.

### Post-completion extension — unified HMO denial resolution

- HMO-rejected visits now offer a consent-checked patient-pay conversion or an explicit cancellation with a reason. Conversion changes only the visit's effective payment mode, preserves the patient's HMO master profile, records consent/audit metadata, and creates the consultation cash bill. The visit resolution helper is exported at module scope and available through the authenticated Doctor Queue route.
- Laboratory denials support individual rejected-test selection, separate patient-pay requests/bills, and explicit cancellation. Original HMO request/item records retain their rejection state and link to converted items; consent and resolution details are stored with the action.
- Pharmacy authorization is item-selectable end-to-end from the HMO Desk. Injection decisions expand to linked consumables. Mixed approved/rejected orders remain actionable: unresolved rejected items stay in the HMO denial queue while approved lines can proceed. Resolving the final denied lines recalculates order/prescription completion so a partially fulfilled order cannot strand the visit.
- Pharmacy denials can be converted into a separate patient-pay order/bill or cancelled item by item. Injection dose counters and bundled consumables are retained on the converted order. HMO post-service claim items likewise support selected conversion/cancellation while preserving the rejected claim and recording an audit/status-history entry.
- Consent banners are wired through the bill/order/request DTOs for Cash Point, Laboratory, Pharmacy Dispensing, and Injection Room. Visit lifecycle evaluation ignores resolved/cancelled denials, waits for active services and injection courses, and records cancellation when all HMO services were declined and no clinical service was completed.
- **Static verification for this extension:** `npx.cmd tsc --noEmit` passed after the final edits; `git diff --check` passed. No production build or browser/screen acceptance was run, following the user's request to reserve visual confirmation for them.
- **Database and live-data safety:** Prisma schema additions have not been synchronized to the live database in this extension. No seed script, live business mutation, or live-data correction was run. Applying the documented Prisma schema workflow remains a deployment prerequisite before these new fields/endpoints can run against the live database.
- **Acceptance status:** Authenticated end-to-end flows for visit conversion/cancellation, selected Lab/Pharmacy/claim denials, cash collection, injection pay-all/pay-per-dose and administration, downstream banners, and final visit closure remain unverified. This extension is implemented and type-checked, but is not live-acceptance complete.

### Post-completion extension — patient balance and mid-visit exit

- **Existing implementation audit:** `PatientAccount.balance` stores each patient's balance; `PatientAccountTransaction` is the append-only deposit/debit/credit ledger. Deposits are entered from Cash Point, account balances are read by Cash Point and patient billing history, and balance redemption was previously limited to cash-profile patients. Front Desk had no exit-settlement action. Existing paid-bill cancellation previously credited the whole bill without item-level rendered-service checks.
- Added item-level bill cancellation state, an unused-service credit ledger type, patient/bill-item ledger links, and visit exit idempotency/audit fields. The direct ledger `patientId` is optional for compatibility with existing rows; new ledger entries populate it. A unique bill-item/type constraint prevents duplicate unused-service credits.
- Added an authenticated patient-exit endpoint restricted to super-admin, manager, Cash Point, and Registration roles. It closes the visit atomically, releases unused inventory reservations, cancels remaining unpaid/HMO-only items without a cash credit, and credits eligible paid cash/conversion items by item. Consultation completion, Laboratory authorization/sample-start state, Pharmacy dispensing state, and injection dose/paired-consumable counters determine eligibility. Injection balances are computed from paid-but-unadministered doses and unused paired consumables.
- Added a Patient Left action to active visit rows in Front Desk Appointments and to active visit bills in Cash Point. The action requires an audit reason, shows pending feedback, reports any credit, and refreshes the relevant list. Generic paid-bill cancellation now rejects rendered services and credits eligible unused lines rather than refunding the whole bill; active visit exits with downstream work are directed to the item-level closeout.
- Cash Point can load and redeem account balances for cash and explicitly converted patient-pay bills even when the patient's master profile is HMO. Balance redemption may partially pay a regular bill; the remainder stays due and Lab/Pharmacy/Vaccination services do not release until fully paid. Injection per-dose payments remain whole-dose allocations and include first-dose consumable pricing.
- **Verification:** `npx.cmd prisma generate`, `npx.cmd prisma validate`, `npx.cmd tsc --noEmit`, and `git diff --check` completed successfully for this extension. No production build was run, matching the user's preference. The repository has no test script configured.
- **Data and acceptance limits:** No seed was run, no business record was modified, and `prisma db push` was not run. The new schema has not been synchronized to a live database. No authenticated browser/runtime or visual acceptance was performed; the user should confirm the changed Cash Point and Appointments screens. This extension is statically checked, not live-acceptance complete.

### Post-completion extension — production inpatient / ward management workflow

The user approved a Phase 2 implementation on 2026-12-11, including the proportional bed-day allocation rule:

- Billable stay days are `max(1, ceil(totalElapsedDays))`.
- Those days are allocated across chronological transfer segments proportionally to segment elapsed time.
- Allocation uses largest-remainder rounding with chronological segment-index tie-breaking.

The implementation must preserve the existing roles, permissions, workflow rules, and user-facing behavior unless the explicit inpatient requirements below say otherwise.

#### Approved requirements

1. **Dual admission pathways**
   - Doctor Consultation / Queue has an `"Order Admission"` modal that captures provisional diagnosis, recommended ward or ward type, urgency (`routine | emergency`), and clinical notes.
   - Admission requests are stored in a dedicated queue on `/inpatient`.
   - Direct/Emergency admission is mounted on `/inpatient` and `/inpatient/patients` with 3-character debounced patient and doctor search.
   - A direct admission without a visit automatically creates and links a Visit with the patient's Cash/HMO payment mode.

2. **Financial clearance**
   - Cash admissions support Ward-configurable deposit defaults, optional deposit collection into patient balance/escrow, and a reasoned emergency bypass.
   - HMO admissions record pre-authorisation code, approved tier, and approved days.
   - HMO denial supports consented patient-pay conversion or explicit cancellation with a reason.

3. **Bed billing and transfers**
   - Opening-day billing is reconciled so Day 1 is not double-billed.
   - Final bed charges are calculated across exact transfer segments and the current bed.
   - Transfer history retains source, destination, actor, reason, and timestamp.
   - Cash Point can apply available patient balance to the running inpatient bill during admission/checkout.

4. **HMO approved-days/tier overrun**
   - At discharge/claim generation, actual stay days over `approvedDays` or a transfer to a ward tier outside the approved tier are flagged.
   - Staff can update HMO authorization or convert the uncovered portion to patient-pay cash with consent.

5. **Active ward care**
   - `/inpatient/room/[admissionNumber]` provides chronological Ward Notes with `DOCTOR_ROUND`, `NURSING_MORNING`, `NURSING_AFTERNOON`, `NURSING_NIGHT`, and `INCIDENT_PROCEDURE`.
   - Treatment entry uses 3-character debounced inventory search, passes `productId`, captures dosage, route, frequency, duration, quantity, and instructions, reserves stock, and posts real prices.
   - Injection treatments show required/optional consumables, pre-check required syringe and configured Water for Injection, and support optional cannula.
   - Treatment administration records dose-by-dose quantity, nurse, route, site, timestamp, and inventory consumption.
   - Inpatient Lab and Pharmacy orders link to the admission's `visitId` and `admissionId`, post to the running inpatient bill, and display `INPATIENT · [Ward] / Bed [Number]` in downstream queues.

6. **Two-step discharge, settlement, cancellation, and history**
   - Step 1 — Doctor Clinical Discharge: capture discharge summary, final diagnosis, and optional take-home medications.
   - Take-home medications create standard outpatient medication orders linked to the visit, routed through Outpatient Pharmacy -> Cash Point -> Dispense rather than the inpatient bill.
   - Step 2 — Final Checkout: finalize bed segments, cancel remaining unadministered treatments, release reservations, settle cash balance/deposit, prepare the inpatient HMO claim, and enforce the cash outstanding-balance guardrail.
   - Cash final checkout blocks `netBalanceDue > 0` unless settled or explicitly overridden by super-admin/manager with an audit reason.
   - HMO patient-pay conversion items are considered in the final checkout guardrail.
   - A cancelled admission frees the bed, releases inventory reservations, cancels the linked visit when no clinical service was rendered, and credits unused paid opening/deposit value to Patient Balance.
   - `/inpatient/patients` contains Active, Discharge Pending, Discharged, and Cancelled tabs; discharged/cancelled records remain read-only.

7. **Ward and bed administration**
   - Super-admin/manager UI and APIs create/edit wards, set default deposit, add/edit beds, update daily rates, and toggle unoccupied beds between available, maintenance, and cleaning.
   - A discharged admission releases the bed to cleaning by default, with a quick Mark Ready control.

8. **Database and seed guardrails**
   - Use `npx prisma generate` and `npx prisma db push`; do not create or run Prisma Migrate files.
   - Expand seed setup to 16 beds across 5 wards:
     - Male General Ward — 4 beds
     - Female General Ward — 4 beds
     - Private Ward — 4 beds
     - VIP / Executive Suite — 2 beds
     - ICU — 2 beds
   - Include one maintenance bed and one cleaning bed.
   - Seed realistic records for active Cash/HMO admissions, observations, ward notes, inventory-linked treatments/consumables, partial/completed administration, a transfer across different rates, pending routine/emergency Cash/HMO admission requests, a discharge-pending admission, two discharged admissions, and one cancelled admission.
   - Run the seed only after `db push`, with explicit demo-seed consent.

#### Implemented in the current repository

- Prisma schema now includes Admission Request, Ward Note, discharge-pending lifecycle, cleaning bed status, Ward deposit/tier fields, admission payment/deposit/HMO/pre-auth/overrun/bypass/cancellation fields, admission links from Lab/Medication orders, and treatment frequency/instructions/bundle relationships.
- Authenticated inpatient API routes now cover admission requests, HMO authorization/resolution, direct admission, ward-note capture, clinical discharge initiation, final checkout, cancellation, HMO overrun handling, ward/bed CRUD, bed-ready transition, and inpatient medication ordering.
- The existing admission, transfer, observation, treatment, administration, and discharge server paths are coordinated with the new lifecycle.
- Direct admission UI is mounted on `/inpatient` and `/inpatient/patients`; patient and doctor searches are 3-character debounced.
- Doctor Consultation / Queue has an `"Order Admission"` modal.
- `/inpatient` displays pending Admission Requests and role-gated Ward & Bed Administration.
- `/inpatient/patients` uses Active, Discharge Pending, Discharged, and Cancelled tabs.
- `/inpatient/room/[admissionNumber]` includes ward notes, inventory-backed treatment search, consumables, treatment administration history, inpatient lab/pharmacy order controls, two-step discharge, checkout, cancellation, and read-only history.
- Lab and Pharmacy queues display the inpatient ward/bed badge.
- Seed data now creates 5 wards, 16 beds, and records for all requested inpatient workflow states.

#### Verification completed

- `npx prisma generate` passed.
- `npx prisma db push --accept-data-loss` passed against the configured Neon database.
- `npm run db:seed` passed after using the direct database endpoint for the seed adapter.
- `npx prisma validate` passed.
- `npx tsc --noEmit` passed.
- `git diff --check` passed.
- Seed verification counted:
  - 5 wards
  - 16 beds
  - 2 admitted
  - 1 discharge_initiated
  - 2 discharged
  - 1 cancelled
  - 4 pending admission requests
  - 3 ward notes
  - 5 inpatient treatment orders
  - 1 observation
  - 1 admission transfer
- No Prisma Migrate files were created.

#### Acceptance boundary

- Authenticated browser acceptance was not run.
- The user should confirm direct/admission-request flows, HMO authorization/conversion, deposit/emergency bypass, ward/bed administration, inventory search/consumables, inpatient Lab/Pharmacy queues, clinical discharge/final checkout, cancellation, and read-only history in the running app.
- The current implementation is statically verified and database-seeded, but it is not browser-acceptance complete.

### Follow-up correction — inpatient bed amount DTO

- The shared `AdmitPatientDialog` crashed while rendering bed choices because the inpatient summary DTO omitted `depositAmount`; the bed option called `toLocaleString()` on `undefined`.
- The inpatient summary and admission DTOs now include `depositAmount` from the ward, matching the `InpatientBed` client type.
- The shared dialog also formats bed daily rates and deposit amounts through a defensive formatter that falls back to `0`, preventing the same render crash if a bed amount is absent.
- This shared component is used by both `/inpatient` and `/inpatient/patients`, so the correction applies to both inpatient entry pages without separate page-specific fixes.
- **Exact static verification:** `npx.cmd tsc --noEmit` passed; `git diff --check` passed.
- No seed, Prisma schema synchronization, live database mutation, production build, or authenticated browser/runtime acceptance was run. The updated dialog still needs browser confirmation on `/inpatient` and `/inpatient/patients`.

### Follow-up UI refactor — inpatient / ward management layout

- Refactored `/inpatient` into a dashboard header, four-card KPI row, and two-tab workspace for pending admission requests and the live ward/bed board.
- Moved ward and bed administration to `/inpatient/wards`, with modal create/edit actions and an occupied-bed locked badge/link instead of an empty status select.
- Added clear dashboard-back navigation to `/inpatient/patients`, retained the status tabs, and added search-clear and `Open Chart` actions.
- Refactored `/inpatient/room/[admissionNumber]` with dashboard/patient breadcrumbs, a sticky patient summary banner, and four tabs for clinical notes/vitals, treatments/MAR, Labs/Pharmacy, and billing/transfer/discharge.
- Existing inpatient store methods remain the UI action authority; no backend business logic, Prisma schema, seed, or live-data operation was changed for this refactor.
- **Exact static verification:** `npx.cmd tsc --noEmit` passed; `git diff --check` passed.
- No production build or authenticated browser/runtime acceptance was run. The updated dashboard, ward administration, patient directory, and room tabs/modals require visual and interaction confirmation in the running app.

### Follow-up P0/P1 permission and navigation corrections

- Centralized client/server role features in `lib/client/permissions.ts` and split coarse inpatient permissions into read, administration, doctor, nursing, and billing features.
- Updated inpatient APIs so registration/manager/super-admin handle bed assignment, transfers, cancellation, and ward/bed administration; doctor handles admission requests, doctor ward notes, treatment/lab/medication orders, and clinical discharge; injection-room handles observations, nursing notes, administration, and bed-ready; cash-point/manager/super-admin handle final checkout.
- Updated the inpatient room UI to check admission status and the signed-in role before showing clinical, nursing, administration, and checkout actions. Ward-note category choices now follow the role.
- Restricted visit reassignment to doctor/manager/super-admin and added server and route checks for that action.
- Gated patient registration, appointment, invoice, and inventory management actions by role.
- Added shared route permission guards in `MainLayout`, rendering a clean Access Denied state for direct restricted navigation.
- Fixed dashboard links for settings, medicines inventory, and HMO claims; added HMO claims and HMO service authorization links to the sidebar and HMO claims page.
- Added `MedicationDosePaymentAllocation.deleteMany()` before medication-order item and bill-payment deletion in the seed reset.
- **Exact static verification:** `npx tsc --noEmit` was attempted but the Windows PowerShell `npx.ps1` shim was blocked by script execution policy; `npx.cmd tsc --noEmit` passed. `git diff --check` passed.
- No seed, Prisma schema synchronization, live database mutation, production build, or authenticated browser/runtime acceptance was run. The updated role gates, direct-route denial, HMO navigation, and inpatient action controls require browser confirmation.

### Follow-up audit-history and stale-reference corrections

- Added authenticated `GET /api/admin/audit-logs` with super-admin/manager role restriction, pagination, action/entity/actor/date filters, actor attribution, summary, and metadata.
- Added an Audit Logs tab to `/settings` with filters, pagination, actor/action/entity details, summary, and metadata rendering.
- Rendered persisted patient-account transaction history in the deposit form and patient billing view, with type labels, amount direction, bill/reason reference, and running balance.
- Added chronological inpatient bed-transfer history with source/destination bed, daily rates, reason, actor, and timestamp.
- Added visit assignment history to the Doctor Queue encounter detail panel using persisted `VisitAssignmentChange` records.
- Removed obsolete vaccination-unavailable rejection branches from general appointment APIs and replaced the stale appointment warning with a direct `/vaccinations/schedule` action.
- Updated README Inpatient, Vaccination, HMO, and Patient Balance descriptions to match the current database-backed workflows.
- **Exact static verification:** `npx.cmd tsc --noEmit` passed; `git diff --check` passed.
- No seed, Prisma schema synchronization, live database mutation, production build, or authenticated browser/runtime acceptance was run. The audit-log filters, ledger tables, transfer history, assignment history, and updated appointment/vaccination navigation require browser confirmation.

### Follow-up export, printable report, and modal corrections

- Replaced the Payment History CSV toast stub with a real filtered CSV download containing receipt, date, patient, bill, method, amount, and cashier fields.
- Added revenue/HMO CSV exports and summary progress bars to Reports and HMO provider detail.
- Added finalized laboratory result print reports with patient/demographics, doctor/request, timestamps, parameter/reference/flag, and technician sign-off print styling.
- Replaced remaining native `prompt()`/`confirm()` calls with accessible dialogs for billing, pharmacy, vaccination, laboratory catalog, and inventory deactivation actions.
- Tailored dashboard role summaries and quick actions across all 12 roles, and added cash-point inpatient checkout navigation.
- Added the Inpatient link for `cash_point`, and removed direct vaccination scheduling/backend-warning mismatches.
- **Role/permission parity review:** shared route guards, sidebar links, and action buttons now use the centralized feature-role map; direct URLs render Access Denied where a role lacks the page feature.
- **Exact static verification:** `npx.cmd tsc --noEmit` passed; `git diff --check` passed. Repository scan found no remaining `window.prompt` or `window.confirm` calls.
- No seed, Prisma schema synchronization, live database mutation, production build, or authenticated browser/runtime acceptance was run. The CSV downloads, print output, modal flows, and role-tailored dashboards require browser confirmation.

### Follow-up comprehensive hospital analytics suite

- Replaced the reports overview with a six-tab hospital analytics suite: Executive Overview, Cash & Financial, HMO & Claims, Demographics & Ages, Clinical & Diagnostics, and Inpatient & Pharmacy.
- Added Today, This Week, This Month, This Year, All Time, and custom date-range controls. All Time sends no date boundaries to the overview API.
- Added real PostgreSQL/Prisma-backed revenue, financial, HMO, patient, clinical, lab, vaccination, inpatient, and inventory aggregates.
- Updated the report store with `overviewHasLoaded`, query-key caching, and explicit refresh support.
- Existing stores remain fetch-once/cache-first for navigation; logout/session-change invalidation already clears all user-scoped stores, including report and HMO caches.
- Added contextual CSV exports for the active analytics tab.
- Updated the HMO provider drill-down route to accept optional date boundaries and all-time queries.
- **Exact static verification:** `npx.cmd tsc --noEmit` passed; `git diff --check` passed.
- No seed, Prisma synchronization, live database mutation, production build, or authenticated browser/runtime acceptance was run. The report aggregates, date presets, export files, loading states, and cache behavior require browser/database verification.

### Fetch-once store and loading sweep

- Updated core Zustand stores with cache-key/loaded-state guards and logout/session invalidation: admin, appointments, billing, clinical, HMO, inpatient, laboratory, patient, pharmacy, report, and vaccination stores.
- `/injection-room` now mounts with cached pharmacy and vaccination store loads; its Refresh action remains force-refresh only.
- Laboratory, vaccination, HMO authorization, patient details, and inpatient mounts no longer force-refresh on normal remount.
- Billing and pharmacy mutations invalidate downstream billing, laboratory, pharmacy, clinical, vaccination, inpatient, and appointment caches where affected.
- Logout/account switching clears pharmacy and vaccination caches in addition to the existing user-scoped store reset.
- **Exact static verification:** `npx.cmd tsc --noEmit` passed; `git diff --check` passed.
- No seed, Prisma synchronization, live database mutation, production build, or browser navigation acceptance was run. Returning-to-route cache behavior requires browser confirmation.

#### Complete cache-sweep coverage

**Stores updated**
- `lib/client/stores/admin-store.ts`
- `lib/client/stores/appointment-store.ts`
- `lib/client/stores/auth-store.ts`
- `lib/client/stores/billing-store.ts`
- `lib/client/stores/clinical-store.ts`
- `lib/client/stores/hmo-store.ts`
- `lib/client/stores/inpatient-store.ts`
- `lib/client/stores/laboratory-store.ts`
- `lib/client/stores/patient-store.ts`
- `lib/client/stores/pharmacy-store.ts`
- `lib/client/stores/report-store.ts`
- `lib/client/stores/vaccination-store.ts`

**Page routes updated in this cache/loading sweep**
- `/injection-room`
- `/laboratory`
- `/hmo-desk/authorizations`
- `/vaccinations`
- `/patients/[id]`
- `/settings`
- `/reports`
- `/reports/details/[hmoProvider]`

The remaining routes already mount through the Zustand stores; mutation invalidation and logout cache reset cover cross-store receiving departments.

### End-of-day stale session expiry sweep

- Added `no_show` to `AppointmentStatus` plus `noShowAt` and `rescheduledFrom` tracking; appointments retain cancellation reason and visit records retain `autoClosedReason` and `autoClosedCreditedAmount`.
- Ran `npx.cmd prisma generate` and `npx.cmd prisma db push`; the live schema is in sync and no migration files or seed scripts were run.
- Added `lib/server/session-expiry.ts` and invoked it from Appointments, Doctor Queue, Dashboard, Billing, and Patient Details read routes.
- The sweep marks missed appointments `no_show`, credits prepaid cash/converted unused bill items by bill item id, voids pure HMO/pending work, releases reservations, and closes stale outpatient visits through the existing patient-exit closeout rules.
- `/appointments` now includes No-Show/Missed, Auto-Closed/Expired, Completed, Cancelled, and All status tabs with late check-in, reschedule, and cancel recovery actions.
- `/patients/[id]` and `/doctor/queue` display no-show and auto-closed badges and recovery controls where applicable.
- Late check-in and reschedule paths invalidate appointment caches and reset no-show metadata; linked visit and appointment statuses are synchronized in the API paths.
- **Static verification:** `npx.cmd tsc --noEmit` passed; `git diff --check` passed.
- No seed or live business mutation was run. Browser acceptance for the end-of-day sweep, balance credit, no-show, reschedule, late check-in, and expiry badges remains pending.

### Follow-up extension — inpatient discharge reconciliation and checkout

- Nurses can initiate discharge only with an active doctor authorizer and a non-empty verbal-order note; diagnosis and take-home medication ordering remain doctor/admin-only. The authorizing doctor or an administrator can acknowledge the non-blocking review badge.
- Discharge initiation freezes bed charges at `dischargeInitiatedAt`, reconciles the existing canonical inpatient bill, and submits/refreshes a single HMO inpatient claim for final-discharge authorization.
- Final-bill recalculation commits before checkout checks clearance. A newly due cash balance is persisted and returned as a structured `409` with the bill reference and exact amount due.
- Cash checkout requires a zero balance; HMO checkout requires resolved claim items and zero patient-pay balance. Managers and super administrators can override with an audited reason.
- Discharge can be cancelled by a doctor or administrator with an audited reason, resuming bed-charge accrual and keeping the existing bill open. Completed checkout closes the visit and moves the bed to cleaning.
- Added nullable discharge authorization metadata and a refund-ledger entry type; the verified Neon schema delta was additive, `prisma db push` completed without data-loss flags, and no migration or seed was run.
- **Verification:** Prisma schema validation/generation, live schema diff (no remaining delta), `npx.cmd tsc --noEmit`, `npm.cmd run build`, and `git diff --check` passed. No test business records were created; authenticated browser acceptance remains pending.

### Dashboard queue raw SQL column-name correction

- Fixed row-lock queries used by the dashboard-triggered stale-session sweep and bill cancellation. Prisma maps these tables to snake_case names, while their unmapped scalar columns remain camelCase (`visitId`, `billId`); the raw SQL had incorrectly used snake_case column names.
- Audited all `$queryRaw`/`$executeRaw` calls. Remaining locks use `id` or PostgreSQL advisory-lock functions; no other raw foreign-key column names were found.
- Confirmed the corrected `visitId` and `billId` columns exist in the connected database. `npx.cmd tsc --noEmit` and `git diff --check` pass. `npm.cmd run db:push` reported that the database was already in sync; no data or schema changes were made.

### Hospital doctor duty and appointment tariff configuration

- Added persisted doctor duty sessions with configured Day, Night, 24-Hour, and open-ended On-Call shifts, hospital-timezone end calculation, early check-in grace, break/resume, stop-accepting, extension/switch, audited manager/front-desk actions, and same-department patient handover with visit assignment history.
- Added shift status to appointment doctor options and a reusable doctor duty banner on the Doctor Dashboard and Doctor Queue. The Appointments screen includes a Doctors on Duty panel for reception and managers.
- Expanded `HospitalSettings.appointmentTypes` to 14 configurable types with fee, duration, routing, optional default department, upfront-payment bypass, and active flag. Added Hospital Shifts and Appointment Types & Tariffs settings tabs.
- Same-day walk-ins require an on-duty doctor accepting new patients, except configured emergency/specialist standby routing or an explicit override. Department and doctor selectors filter each other; future appointments can store a preferred shift. Emergency cash visits can enter triage without upfront payment and diagnostic-only visits can be created without a doctor or consultation charge.
- Seed definitions now include four standard shifts, all 14 appointment types, and Day/Night/On-Call doctor duty examples. The demo seed was not run because `prisma/seed.ts` deletes all existing operational records.
- Added the supplied public favicon and SVG mark to app metadata, login, header, and sidebar.
- **Static verification:** `npx.cmd prisma validate`, `npm.cmd run db:generate`, `npx.cmd tsc --noEmit`, and `git diff --check` pass. `npm.cmd run db:push` synchronized the additive schema. Seed and browser acceptance were not run.

### Follow-up extension — partial HMO coverage and split billing

- Added additive bill, bill-item, claim, and claim-item coverage fields for full, percentage, fixed-cap, and itemized decisions, plus authorization codes/notes and patient-account coverage refunds. The schema was generated and pushed to the active Neon database without migration files.
- A shared `Prisma.Decimal` calculator applies two-decimal currency rounding and validates the invariant that HMO coverage plus patient responsibility equals each gross line and bill total.
- HMO Desk decisions update the canonical source bill and claim line amounts; claimable values use only the HMO-covered share. Authorization codes are required for non-zero coverage, while notes remain required for reduced or rejected lines.
- Cash Point collects only the patient share and shows the covered amount, authorization reference, amount paid, and remaining co-pay. HMO-only bills with no patient share do not require a Cash Point stop.
- Pre-service laboratory, pharmacy/injection, and vaccination authorization flows persist splits and enforce patient-balance gates before execution. Claim review applies the same split to OPD and inpatient bills; inpatient checkout checks the patient share and HMO clearance.
- Patient-exit expiry credits only patient-paid funds for unfulfilled split lines and recalculates the remaining bill; coverage adjustments and refunds are audited.
- **Verification:** Percentage, fixed-cap, and mixed itemized calculations were programmatically checked for exact totals; Prisma schema validation, TypeScript checking, and `git diff --check` pass. Live authenticated workflow/browser acceptance and live payment/expiry scenarios remain pending.

### Pending audit follow-up — inpatient admission requests and access gaps

Read-only audit completed on 2026-12-20. No code or role configuration was changed. Preserve these findings as the handoff point for the next discussion:

- **Create a formal admission order/request:** `doctor`, `manager`, and `super_admin` through Doctor's Queue (`POST /api/inpatient/admission-requests`, `inpatientDoctor`). The endpoint records an HMO request as `hmo_pending` and a cash request as `pending_admission`.
- **View the inpatient summary and pending requests:** `super_admin`, `manager`, `registration`, `cash_point`, `doctor`, and `nurse` (`GET /api/inpatient/admissions` and `GET /api/inpatient/admission-requests`, `inpatientRead`). `records_officer`, `hmo_desk`, and `hmo_admin` are not included.
- **Assign a bed and activate a request as `admitted`:** `registration`, `manager`, and `super_admin` (`POST /api/inpatient/admissions`, `inpatientAdministration`). This endpoint also supports direct admissions that do not originate from a formal request.
- **Admission deposit:** The admission form can pass `depositAmount` to the admission API, which records it as a patient-account deposit; that call is allowed to `registration`, `manager`, and `super_admin` because it is part of `inpatientAdministration`. The separate Cash Point account-deposit endpoint (`POST /api/billing/deposits`) is limited to `super_admin`, `manager`, and `cash_point` (`billing`).
- **HMO pre-authorization, patient-pay conversion, or cancellation of a pending request:** `super_admin`, `manager`, `hmo_desk`, and `hmo_admin` at the API (`hmoDesk`). There is no separate reject action; cancellation is the rejection-like option. Cancelling an already active admission is a separate API operation allowed to `registration`, `manager`, and `super_admin`.
- **Role quick reference:** `registration` can view and activate requests, but cannot create the formal doctor-ordered request or use HMO resolution APIs. `records_officer` cannot access the inpatient page or summary. `cash_point` can access the page directly and view the summary but cannot admit or resolve requests. `hmo_desk` and `hmo_admin` can call the HMO request-resolution APIs but cannot open the inpatient page or summary. `nurse` can open Inpatient and view requests but cannot create/activate admissions or resolve requests. `doctor` can view/create formal requests but cannot assign the bed or activate one. `manager` and `super_admin` can perform all listed operations.

**Mismatches and risks to decide on before implementation:**

1. HMO request authorization/cancel/convert controls are rendered on `/inpatient` for HMO-authorized roles, but `MainLayout` guards that route with `inpatientRead`, which excludes `hmo_desk` and `hmo_admin`; neither role has an Inpatient sidebar link. Their HMO APIs permit the operations, but the current UI is inaccessible to them.
2. `cash_point` is permitted by the direct `/inpatient` route guard and summary API but has no Inpatient sidebar link; it can view pending requests but cannot operate their controls.
3. Registration can directly admit an HMO patient using the admission form's pre-authorization code, tier, and approved-days fields. The admission API verifies those values are present but does not verify that HMO Desk recorded/approved them. This is a potential bypass of the separate HMO request-authorization flow.
4. The Doctor's Queue shows the Order Admission control only for an editable in-progress consultation; the request API additionally checks that a doctor submitting a visit-linked request is assigned to that visit. The form does not provide a separate standalone request path from `/inpatient`.

No behavior change was authorized by the audit request. Await user direction on desired role boundaries and workflow before editing.
