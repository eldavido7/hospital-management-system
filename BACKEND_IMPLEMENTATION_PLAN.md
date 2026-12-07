# Hospital Management System - Completed Backend Plan

## Project status

- **Status:** Complete.
- **Completed:** 2026-12-07.
- **Database:** Neon PostgreSQL through Prisma.
- **Runtime authority:** The application reads and writes live database state through authenticated Next.js Route Handlers and domain services.
- **Client state:** Zustand stores are bounded, cache-first views of server data. They do not contain mock operational records or simulated mutations.
- **Legacy cutover:** Legacy `lib/data` store, fixture, dummy inpatient, medicine, consumable, vaccine, lab, patient, and staff modules have been removed.
- **Demo seed:** Demo accounts, records, inventory, and catalogs exist only in explicit seed scripts. They are not runtime fallbacks or UI state.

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
