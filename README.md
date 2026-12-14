# Hospital Management System

This project is a comprehensive Hospital Management System designed to streamline hospital operations, enhance patient care, and improve overall efficiency. It covers various aspects of hospital management, from patient registration and appointment scheduling to billing, laboratory test management, pharmacy operations, injection administration, vaccination, and HMO claim processing.

## Features

- **Patient Management**:
  - Register new patients with detailed personal and medical information.
  - Search and view existing patient records.
  - Track visit history, account balances, and append-only patient-account transactions.

- **Appointment Scheduling**:
  - Schedule and manage general consultations and procedures.
  - Configure 14 appointment/consultation types with fees, departments, routing targets, and emergency payment bypass rules.
  - Doctors check in to configurable day, night, 24-hour, or open-ended on-call duty; same-day routing respects duty and queue availability.
  - Vaccinations use the dedicated `/vaccinations/schedule` workflow with eligibility, review, payment/HMO authorization, and administration.
  - View and manage daily and upcoming appointments.
  - Check-in patients and manage doctor queues.

- **Billing and Payments**:
  - Generate itemized bills for services, medications, injections, and consumables.
  - Process payments via multiple methods (cash, card, transfer, balance).
  - Track payment history and patient deposit balances.

- **Laboratory Management**:
  - Manage lab tests, including creation, payment, result entry, and report generation.
  - Track test history and send results to doctors.

- **Pharmacy Operations**:
  - Manage medicine inventory and categories (e.g., injections).
  - Generate prescriptions, attach consumables, and split injection vs oral medication workflows.
  - Send injection items to the Injection Room and complete dispensing for others.

- **HMO Claim Processing**:
  - Manage claims for HMO patients with approval flow, status tracking, and reporting.

- **Injection Room Management**:
  - Receive and administer paid injection requests from Pharmacy.
  - Record administration and mark completion.
  - View all past injection records.

- **Vaccination Management**:
  - Schedule Initial, Review, Subsequent, or One-off doses through `/vaccinations/schedule`.
  - Eligibility is checked against age, dose history, required-dose count, and interval rules.
  - Clinical review, cash payment or HMO authorization, stock reservation, and Injection Room administration are persisted.
  - Vaccination history, dose completion, deferral, rescheduling, cancellation, and batch attribution are tracked.

- **Consumable Management**:
  - Consumables (e.g., syringes, IV bags) are billed separately but linked to medication or injection needs.
  - Can be attached automatically based on medication type or added manually via searchable consumables store.

- **Inpatient Management**:
  - Doctor admission requests and direct/emergency admission are database-backed.
  - Wards, beds, bed status, admissions, transfers, observations, ward notes, treatments, and consumables are persisted.
  - Cash deposits, HMO pre-authorisation, patient-pay conversion, two-step clinical discharge/final checkout, and admission-linked bills are enforced.

- **Reporting**:
  - Generate detailed reports: revenue, patient stats, department KPIs, HMO claims, injections, vaccinations, and more.
  - Exportable in table or chart formats.

- **User Authentication and Authorization**:
  - Secure login/logout with session management.
  - Role-based access for departments (e.g., doctor, nurse, pharmacist, records, admin).

## 🧭 **Typical Main Patient Flow (From Registration to Completion)**

This captures the general flow of a patient visit, including all possible branches (lab, injection room, pharmacy, vaccination):

### **1. Registration**

- Patient is either:
  - **New**: Registered with demographic and insurance details (HMO or Cash).
  - **Returning**: Searched and selected from the database.

- A **billing item** for a consultation is generated:
  - **Cash patients** are sent to **Cash Point**.
  - **HMO patients** go to **HMO Desk** for authorization, then sent to **Vitals**.

---

### **2. Cash Point**

- Receives pending consultation billing.
- Accepts payment (Cash/Card/Transfer/Balance).
- Upon successful payment, patient is sent to **Vitals**.

---

### **3. Vitals (Nursing Station)**

- Vitals such as temperature, blood pressure, and weight are recorded.
- Patient is placed in the **Doctor Queue**.
- For **Vaccination consultations**, the nurse may approve/reject based on eligibility before moving the patient to payment.

---

### **4. Doctor Consultation**

- Doctor views patient history and vitals.
- Diagnosis is recorded.
- Doctor may:
  - **Send patient to Lab** for tests.
  - **Prescribe drugs**, which go to **Pharmacy**.
  - **Request injections**, which Pharmacy handles and routes to **Injection Room**.
  - **Admission**, which sends a doctor admission request or uses the direct/emergency admission workflow.
  - **Complete consultation** if no further action is needed.

---

### **5. Lab (if requested)**

- Lab test request is created and sent to **Cash Point** or **HMO Desk** for approval.
- Once paid:
  - Tests are conducted.
  - Results are recorded and submitted.
  - Patient is sent back to the doctor to continue consultation.

---

### **6. Pharmacy**

- Receives:
  - **Prescription** from doctor.
  - **Injection request** or **vaccination** orders.

- Generates itemized billing:
  - Medications
  - Consumables (e.g., syringes, IV sets)

- Sends to **Cash Point** for payment.
- After payment:
  - Oral meds are dispensed directly.
  - Injections/vaccines are routed to **Injection Room**.

---

### **7. Injection Room**

- Receives a list of paid, pending injection/vaccine administrations.
- Administers the injections and records the action.
- Patient is marked as completed for this step.

---

### **8. HMO Desk (for HMO patients)**

- After service (drugs, labs, injections):
  - HMO claim is reviewed.
  - Status (approved/rejected) is updated.
  - Notes and codes are added as needed.

---

### **9. Records/Reports (Back Office)**

- Analytics and reporting tools allow admins to:
  - Review revenue, patient counts, pending services.
  - Track HMO claims, medicine usage, vaccinations, etc.

---

## 🧩 **Feature-by-Feature Flow Descriptions**

---

### 🧾 **Patient Registration**

- Go to **Registration** module.
- Fill personal, contact, and insurance (HMO/cash) info.
- Submit to generate unique Patient ID.
- Immediate consultation may be initiated from here.

---

### 📅 **Appointment Scheduling**

- Used for **scheduled consultations**, **vaccinations**, **inpatient admissions**, etc.
- Choose patient → pick date/time → select doctor → submit.
- Appointments can be walk-in (Immediate) or future-dated.

---

### 💳 **Billing and Payments at Cash Point**

- Bills are generated by **Registration**, **Lab**, or **Pharmacy**.
- View bills at **Billing**.
- Accept payment and mark bill as paid.
- Optionally print receipt.

---

### 🧪 **Laboratory Management**

- Doctor sends a lab request.
- Lab technician adds tests and sends for payment or approval.
- After payment, results are entered.
- Results are stored in patient history and sent to the doctor.

---

### 💊 **Pharmacy Operations**

- Doctor sends prescriptions.
- Pharmacy adds items, attaches consumables.
- System splits injectable vs oral meds:
  - **Oral meds** are dispensed.
  - **Injectables** are sent to **Injection Room** after payment.

---

### 💉 **Injection Room**

- Receives all injections (meds or vaccines).
- When they are paid for/approved, nurse administers and records the action.
- Patients' history is updated.

---

### 🛡️ **HMO Claim Processing**

- Pre-service encounter/laboratory authorization is handled separately from post-service claims.
- HMO Desk submits post-service claims from completed visit, laboratory, pharmacy, vaccination, or inpatient sources.
- Claim items can be approved/rejected with approval codes or rejection reasons.
- Rejected claim items can be cancelled or converted to a separate patient-pay bill with consent and audit history.
- Provider settlement/receivable recognition remains a separately defined financial policy.

---

### 📈 **Reports and Analytics**

- Revenue report: Total payments by source and service type.
- HMO report: Claim status, revenue, patient volume.
- Vaccination report: Scheduled, administered, overdue, dose completion.
- Patient statistics: Total visits, department usage, trends.

---

### 🏥 **Inpatient Management**

- Create doctor admission requests or direct/emergency admissions and assign available beds.
- Track observations, ward notes, transfer history, treatments, consumables, and administration.
- Link inpatient laboratory/pharmacy orders to the admission visit and running bill.
- Use two-step clinical discharge and final checkout, including cash balance/deposit settlement and HMO claim handoff.
- Maintain read-only discharged/cancelled history and cleaning-ready bed transitions.

---

### 💉 **Vaccination Management**

- Schedule from `/vaccinations/schedule` with a 3-character patient search and server-backed eligibility.
- Clinical review can approve/deny or record an eligibility override.
- Cash payment or HMO authorization releases the reserved dose.
- The Injection Room administers the dose and records batch, route, site, staff, and timestamp.
- Vaccination records track:
  - Vaccine name
  - Dose type (Initial, Review, Subsequent, One-off)
  - Due dates (if applicable)

---

## Persistent backend and cutover

Completed modules use authenticated Next.js Route Handlers and Neon/Postgres through Prisma:

- Patient, appointment, billing, clinical, laboratory, pharmacy, injection, vaccination, HMO claim, inpatient, report, authentication, and settings data are database-backed.
- Patient account deposits, bill redemptions, cancellation/unused-service credits, and running balances are persisted in `PatientAccount`/`PatientAccountTransaction`.
- Report data is calculated on the server for the requested hospital-local date range. Paid revenue uses settled payments, billed revenue uses non-cancelled bill totals, and outstanding revenue uses pending/HMO-pending bills.
- HMO reports distinguish submitted, approved, and rejected claim states. Provider settlement/receivable recognition remains a separately defined financial policy, not an inferred report value.
- Use `npm run db:generate` and `npm run db:push` only for schema updates. Never run Prisma Migrate for this project.
- Protect the Neon database with provider backups, restore testing, restricted credentials, and a separate production environment. Keep `SESSION_SECRET` and `DATABASE_URL` in the server environment only.

## Technologies Used

- **Next.js**: React framework for server-side rendering and static generation.
- **Prisma 7 + Neon PostgreSQL**: Persistent backend data with schema updates through `prisma db push`.
- **Secure staff sessions**: Password hashing and HTTP-only session cookies backed by the database.
- **Tailwind CSS**: Utility-first CSS framework.
- **shadcn/ui**: Component library for beautiful, customizable UI elements.
- **Zustand**: Lightweight global state management for frontend logic.
- **Lucide React**: Icon library used across the UI.
- **Date-fns**: Library for manipulating and formatting dates.

## Setup Instructions

1. **Clone the repository**:

   ```bash
   git clone <repository-url>
   cd hospital-management-system
   ```

2. **Install dependencies**:

   ```bash
   npm install
   ```

3. Configure `DATABASE_URL`, `SESSION_SECRET`, and `HOSPITAL_TIMEZONE` in your local `.env` file. `DATABASE_URL` should be the Neon pooled URL (the Prisma CLI derives the direct host from the same URL for `prisma db push`, so a separate `DIRECT_URL` is not needed), and `SESSION_SECRET` must be at least 32 bytes. Set `HOSPITAL_TIMEZONE` to an IANA timezone string (e.g., `HOSPITAL_TIMEZONE="Africa/Lagos"`) so `npm run db:seed` initializes hospital settings and date calculations in your local timezone (defaults to `Africa/Lagos` if omitted).
4. Prepare the database and (only on an empty development database) demo records:
   ```bash
   npm run db:generate
   npm run db:push
   npm run db:seed
   ```
   `db:seed` is destructive: it clears existing application records before inserting demo data and requires `ALLOW_DEMO_SEED=true`. Do not run it against a database containing hospital records. This project intentionally uses `prisma generate` and `prisma db push`; do not use Prisma Migrate.
5. **Run the development server**:

   ```bash
   npm run dev
   ```

6. Open [http://localhost:3000](http://localhost:3000) in your browser.
7. Sign in with the demo account:
   ```text
   username: admin
   password: Demo123!
   ```
   Seeded staff usernames defined in `prisma/seed.ts` use the same demo password. These credentials are for the initial deployment seed only.
   admin, manager, reception, cashier, nurse, doctor, injection, lab, pharmacy, hmodesk, hmoadmin, records
