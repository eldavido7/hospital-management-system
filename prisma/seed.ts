import "dotenv/config";
import { hash } from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL must be configured before running the seed.");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });

function nextLocalShiftEnd(time: string, dayOffset: number, timezone: string) {
  const now = new Date();
  const dateParts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const values = Object.fromEntries(dateParts.map(part => [part.type, part.value]));
  const localDate = new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day) + dayOffset));
  const date = localDate.toISOString().slice(0, 10);
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const wallClock = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wallClock;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(guess));
    const local = Object.fromEntries(parts.map(part => [part.type, part.value]));
    const observed = Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day), Number(local.hour), Number(local.minute));
    guess += wallClock - observed;
  }
  return new Date(guess);
}

export const DEMO_ADMIN_USERNAME = "admin";
export const DEMO_PASSWORD = "Demo123!";

type SeedStaff = {
  id: string;
  name: string;
  username: string;
  role: "super_admin" | "manager" | "registration" | "cash_point" | "vitals" | "doctor" | "injection_room" | "lab" | "pharmacist" | "hmo_desk" | "hmo_admin" | "records_officer";
  email: string;
  phone?: string;
  department: string;
  status: "active" | "inactive" | "on_leave";
  joinDate: string;
};

const seedStaff: SeedStaff[] = [
  { id: "STAFF-001", name: "Admin User", username: "admin", role: "super_admin", email: "admin@hospital.com", department: "Administration", status: "active", joinDate: "2020-01-01" },
  { id: "STAFF-002", name: "Manager User", username: "manager", role: "manager", email: "manager@hospital.com", department: "Administration", status: "active", joinDate: "2020-01-15" },
  { id: "STAFF-003", name: "Dr. Smith", username: "doctor", role: "doctor", email: "doctor@hospital.com", phone: "08012345678", department: "General Medicine", status: "active", joinDate: "2020-02-01" },
  { id: "STAFF-004", name: "Dr. Johnson", username: "drjohnson", role: "doctor", email: "johnson@hospital.com", phone: "08023456789", department: "Pediatrics", status: "active", joinDate: "2020-03-15" },
  { id: "STAFF-005", name: "Dr. Adeyemi", username: "dradeyemi", role: "doctor", email: "adeyemi@hospital.com", phone: "08034567890", department: "Cardiology", status: "inactive", joinDate: "2020-04-10" },
  { id: "STAFF-006", name: "Dr. Okonkwo", username: "drokonkwo", role: "doctor", email: "okonkwo@hospital.com", phone: "08045678901", department: "Obstetrics & Gynecology", status: "on_leave", joinDate: "2020-05-20" },
  { id: "STAFF-007", name: "Nurse Johnson", username: "nurse", role: "vitals", email: "nurse@hospital.com", phone: "08056789012", department: "Nursing", status: "active", joinDate: "2020-06-15" },
  { id: "STAFF-008", name: "Jane Doe", username: "reception", role: "registration", email: "reception@hospital.com", phone: "08067890123", department: "Front Desk", status: "active", joinDate: "2020-07-01" },
  { id: "STAFF-009", name: "Cash Point User", username: "cashier", role: "cash_point", email: "cashier@hospital.com", phone: "08078901234", department: "Finance", status: "active", joinDate: "2020-08-10" },
  { id: "STAFF-010", name: "Injection Room User", username: "injection", role: "injection_room", email: "injection@hospital.com", phone: "08089012345", department: "Nursing", status: "active", joinDate: "2020-09-15" },
  { id: "STAFF-011", name: "Lab Technician", username: "lab", role: "lab", email: "lab@hospital.com", phone: "08090123456", department: "Laboratory", status: "active", joinDate: "2020-10-01" },
  { id: "STAFF-012", name: "Pharmacist User", username: "pharmacy", role: "pharmacist", email: "pharmacy@hospital.com", phone: "08001234567", department: "Pharmacy", status: "active", joinDate: "2020-11-15" },
  { id: "STAFF-013", name: "HMO Desk User", username: "hmodesk", role: "hmo_desk", email: "hmodesk@hospital.com", phone: "08012345678", department: "HMO", status: "active", joinDate: "2020-12-01" },
  { id: "STAFF-014", name: "HMO Admin User", username: "hmoadmin", role: "hmo_admin", email: "hmoadmin@hospital.com", phone: "08023456789", department: "HMO", status: "active", joinDate: "2021-01-15" },
  { id: "STAFF-015", name: "Records Officer", username: "records", role: "records_officer", email: "records@hospital.com", phone: "08034567890", department: "Records", status: "active", joinDate: "2021-02-01" },
  { id: "STAFF-016", name: "Dr. Nwachukwu", username: "drnwachukwu", role: "doctor", email: "nwachukwu@hospital.com", phone: "08045678901", department: "Orthopedics", status: "active", joinDate: "2021-03-15" },
] ;

const requiredDemoRoles = [
  "super_admin",
  "manager",
  "registration",
  "cash_point",
  "vitals",
  "doctor",
  "injection_room",
  "lab",
  "pharmacist",
  "hmo_desk",
  "hmo_admin",
  "records_officer",
] as const satisfies readonly SeedStaff["role"][];

const rolesWithoutActiveDemoUsers = requiredDemoRoles.filter(
  (role) => !seedStaff.some((staff) => staff.role === role && staff.status === "active"),
);
if (rolesWithoutActiveDemoUsers.length) {
  throw new Error(`Add an active demo account for each staff role. Missing: ${rolesWithoutActiveDemoUsers.join(", ")}`);
}

const seedDepartments = [
  { id: "DEPT-001", name: "General Medicine", head: "Dr. James Wilson", isActive: true },
  { id: "DEPT-002", name: "Pediatrics", head: "Dr. Sarah Thompson", isActive: true },
  { id: "DEPT-003", name: "Obstetrics & Gynecology", head: "Dr. Emily Davis", isActive: true },
  { id: "DEPT-004", name: "Orthopedics", head: "Dr. Robert Johnson", isActive: true },
  { id: "DEPT-005", name: "Ophthalmology", head: "Dr. Michael Chen", isActive: false },
] ;

const seedHmoProviders = [
  { id: "HMO-001", name: "AXA Mansard", contactPerson: "John Smith", email: "contact@axamansard.com", phone: "08012345678", isActive: true },
  { id: "HMO-002", name: "Hygeia HMO", contactPerson: "Sarah Johnson", email: "contact@hygeia.com", phone: "08023456789", isActive: true },
  { id: "HMO-003", name: "Avon HMO", contactPerson: "Michael Brown", email: "contact@avon.com", phone: "08034567890", isActive: true },
] ;

const seedHospitalSettings = {
  hospitalName: "eHospital",
  address: "123 Main St, City",
  phone: "08012345678",
  email: "info@ehospital.com",
  taxId: "1234567890",
  consultationFee: 5000,
  generalMedicineFee: 5000,
  pediatricsFee: 7500,
  specialistFee: 10000,
  staffDiscount: 20,
  autoBackup: true,
  emailNotifications: true,
  timezone: "Africa/Lagos",
  consultationTypes: [
    { value: "initial", label: "Initial Consultation" },
    { value: "follow_up", label: "Follow-up Consultation" },
  ],
  appointmentTimeSlots: ["08:00 AM", "08:30 AM", "09:00 AM", "09:30 AM", "10:00 AM", "10:30 AM"],
  appointmentTypes: [
    { value: "initial", label: "Initial Consultation", category: "Consultation", defaultFee: 5000, durationMinutes: 30, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
    { value: "follow_up", label: "Follow-Up / Review", category: "Consultation", defaultFee: 2500, durationMinutes: 20, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
    { value: "specialist", label: "Specialist / Consultant", category: "Consultation", defaultFee: 10000, durationMinutes: 45, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
    { value: "urgent_walk_in", label: "Urgent / Acute Walk-In", category: "Urgent Care", defaultFee: 7500, durationMinutes: 30, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
    { value: "emergency", label: "Emergency / Triage", category: "Emergency", defaultFee: 5000, durationMinutes: 30, routingTarget: "nursing", bypassUpfrontPayment: true, active: true },
    { value: "antenatal", label: "Antenatal / Postnatal ANC", category: "Maternal Care", defaultFee: 5000, durationMinutes: 30, routingTarget: "doctor", defaultDepartmentCode: "obstetrics-gynecology", bypassUpfrontPayment: false, active: true },
    { value: "well_baby", label: "Well-Baby / Growth Check", category: "Pediatrics", defaultFee: 5000, durationMinutes: 30, routingTarget: "doctor", defaultDepartmentCode: "pediatrics", bypassUpfrontPayment: false, active: true },
    { value: "medical_checkup", label: "Wellness / Medical Checkup", category: "Preventive Care", defaultFee: 7500, durationMinutes: 45, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
    { value: "pre_op", label: "Pre-Operative Assessment", category: "Surgical Care", defaultFee: 10000, durationMinutes: 45, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
    { value: "post_op_dressing", label: "Post-Op / Wound Dressing", category: "Nursing Care", defaultFee: 5000, durationMinutes: 30, routingTarget: "nursing", bypassUpfrontPayment: false, active: true },
    { value: "minor_procedure", label: "Minor Procedure", category: "Procedure", defaultFee: 10000, durationMinutes: 60, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
    { value: "chronic_care", label: "Chronic Care Clinic", category: "Consultation", defaultFee: 5000, durationMinutes: 30, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
    { value: "diagnostic_only", label: "Diagnostic / Lab-Only", category: "Diagnostic", defaultFee: 0, durationMinutes: 15, routingTarget: "diagnostic_only", bypassUpfrontPayment: false, active: true },
    { value: "telemedicine", label: "Telemedicine / Virtual", category: "Consultation", defaultFee: 5000, durationMinutes: 30, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
  ],
  shiftDefinitions: [
    { code: "day", name: "Day Shift", startTime: "08:00", endTime: "20:00", crossesMidnight: false, isOpenEnded: false, graceMinutes: 120, active: true },
    { code: "night", name: "Night Shift", startTime: "20:00", endTime: "08:00", crossesMidnight: true, isOpenEnded: false, graceMinutes: 120, active: true },
    { code: "shift_24h", name: "24-Hour Shift", startTime: "08:00", endTime: "08:00", crossesMidnight: true, isOpenEnded: false, graceMinutes: 120, active: true },
    { code: "on_call", name: "On-Call Duty", startTime: "", endTime: "", crossesMidnight: true, isOpenEnded: true, graceMinutes: 0, active: true },
  ],
};

const seedLabTests = [
  { id: "LAB-TEST-001", name: "Full Blood Count", category: "Hematology", price: 3500, active: true, description: "Complete blood count", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
  { id: "LAB-TEST-002", name: "Blood Glucose", category: "Biochemistry", price: 1500, active: true, description: "Blood sugar test", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
  { id: "LAB-TEST-003", name: "Lipid Profile", category: "Biochemistry", price: 4500, active: true, description: "Cholesterol panel", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
  { id: "LAB-TEST-004", name: "Liver Function Test", category: "Biochemistry", price: 5000, active: true, description: "Liver panel", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
  { id: "LAB-TEST-005", name: "Electrolytes", category: "Biochemistry", price: 3000, active: true, description: "Electrolyte panel", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
  { id: "LAB-TEST-006", name: "Urinalysis", category: "Urine", price: 1200, active: true, description: "Urine examination", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
  { id: "LAB-TEST-007", name: "Widal Test", category: "Serology", price: 1800, active: true, description: "Typhoid serology", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
  { id: "LAB-TEST-008", name: "HIV Screening", category: "Serology", price: 2000, active: true, description: "HIV screening", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
  { id: "LAB-TEST-009", name: "Malaria Parasite Test", category: "Parasitology", price: 1000, active: true, description: "Malaria microscopy", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
  { id: "LAB-TEST-010", name: "Pregnancy Test", category: "Serology", price: 1500, active: true, description: "Pregnancy test", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
  { id: "LAB-TEST-011", name: "Hepatitis B Surface Antigen", category: "Serology", price: 2500, active: true, description: "HBsAg test", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
  { id: "LAB-TEST-012", name: "Stool Examination", category: "Stool", price: 1000, active: true, description: "Stool microscopy", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
  { id: "LAB-TEST-013", name: "Thyroid Function Test", category: "Endocrinology", price: 6000, active: true, description: "Thyroid panel", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
  { id: "LAB-TEST-014", name: "Erythrocyte Sedimentation Rate", category: "Hematology", price: 1400, active: true, description: "ESR test", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
  { id: "LAB-TEST-015", name: "Blood Culture", category: "Microbiology", price: 8000, active: true, description: "Blood culture", ranges: [] as Array<{ name: string; normalRange: string; unit?: string; category: string }> },
];

type DemoBillItem = {
  description: string;
  quantity: number;
  unitPrice: number;
  sourceDepartment?: string;
  sourceId?: string;
};

async function resetDatabase() {
  await prisma.authSession.deleteMany();
  await prisma.doctorDutyShift.deleteMany();
  await prisma.auditEvent.deleteMany();
  await prisma.hmoClaimStatusHistory.deleteMany();
  await prisma.hmoClaimItem.deleteMany();
  await prisma.hmoClaim.deleteMany();
  await prisma.inpatientTreatmentAdministration.deleteMany();
  await prisma.inventoryReservation.deleteMany();
  await prisma.inpatientTreatmentOrder.deleteMany();
  await prisma.inpatientObservation.deleteMany();
  await prisma.wardNote.deleteMany();
  await prisma.admissionTransfer.deleteMany();
  await prisma.admissionRequest.deleteMany();
  await prisma.admission.deleteMany();
  await prisma.bed.deleteMany();
  await prisma.ward.deleteMany();
  await prisma.vaccinationAdministration.deleteMany();
  await prisma.vaccinationOrder.deleteMany();
  await prisma.medicationFulfillment.deleteMany();
  await prisma.inventoryMovement.deleteMany();
  await prisma.medicationDosePaymentAllocation.deleteMany();
  await prisma.medicationOrderItem.deleteMany();
  await prisma.medicationOrder.deleteMany();
  await prisma.inventoryBatch.deleteMany();
  await prisma.inventoryProduct.deleteMany();
  await prisma.patientAccountTransaction.deleteMany();
  await prisma.labResultAmendment.deleteMany();
  await prisma.labResultParameter.deleteMany();
  await prisma.labResult.deleteMany();
  await prisma.labRequestItem.deleteMany();
  await prisma.visitPrescriptionItem.deleteMany();
  await prisma.visitPrescription.deleteMany();
  await prisma.vitalObservation.deleteMany();
  await prisma.visitClinicalNote.deleteMany();
  await prisma.visitAssignmentChange.deleteMany();
  await prisma.patientAccount.deleteMany();
  await prisma.billItem.deleteMany();
  await prisma.labRequest.deleteMany();
  await prisma.billPayment.deleteMany();
  await prisma.bill.deleteMany();
  await prisma.visit.deleteMany();
  await prisma.appointment.deleteMany();
  await prisma.patient.deleteMany();
  await prisma.labTestParameter.deleteMany();
  await prisma.labTest.deleteMany();
  await prisma.staffUser.deleteMany();
  await prisma.department.deleteMany();
  await prisma.hmoProvider.deleteMany();
  await prisma.hospitalSettings.deleteMany();
  await prisma.patientCounter.deleteMany();
  await prisma.appointmentCounter.deleteMany();
  await prisma.billCounter.deleteMany();
  await prisma.receiptCounter.deleteMany();
}

async function seedMasterData() {
  const passwordHash = await hash(DEMO_PASSWORD, 12);
  const staffRecords = seedStaff;
  const departmentHeads = new Map([
    ["Administration", "Manager User"],
    ["General Medicine", "Dr. Smith"],
    ["Pediatrics", "Dr. Johnson"],
    ["Obstetrics & Gynecology", "Dr. Okonkwo"],
    ["Orthopedics", "Dr. Nwachukwu"],
    ["Nursing", "Nurse Johnson"],
    ["Front Desk", "Jane Doe"],
    ["Finance", "Cash Point User"],
    ["Laboratory", "Lab Technician"],
    ["Pharmacy", "Pharmacist User"],
    ["HMO", "HMO Desk User"],
    ["Records", "Records Officer"],
  ]);
  const departmentsByName = new Map(
    seedDepartments.map((department) => [department.name, department]),
  );
  for (const staff of staffRecords) {
    if (staff.department && !departmentsByName.has(staff.department)) {
      departmentsByName.set(staff.department, {
        id: `DEMO-${staff.department}`,
        name: staff.department,
        head: departmentHeads.get(staff.department) ?? "",
        isActive: true,
      });
    }
  }
  const departments = [...departmentsByName.values()].map((department) => ({
    ...department,
    head: departmentHeads.get(department.name) ?? department.head,
  }));

  for (const department of departments) {
    await prisma.department.create({
      data: { name: department.name, isActive: department.isActive },
    });
  }
  const departmentRows = await prisma.department.findMany({ select: { id: true, name: true } });
  const departmentIdByName = new Map(departmentRows.map((department) => [department.name, department.id]));

  for (const staff of staffRecords) {
    await prisma.staffUser.create({
      data: {
        staffCode: staff.id,
        name: staff.name,
        username: staff.username.toLowerCase(),
        passwordHash,
        role: staff.role,
        email: staff.email.toLowerCase(),
        phone: staff.phone || null,
        status: staff.status,
        joinDate: new Date(`${staff.joinDate}T00:00:00.000Z`),
        departmentId: staff.department ? departmentIdByName.get(staff.department) : undefined,
      },
    });
  }
  const staffRows = await prisma.staffUser.findMany({
    select: { id: true, username: true, name: true },
  });
  const staffByName = new Map(staffRows.map((staff) => [staff.name, staff]));
  const staffByUsername = new Map(staffRows.map((staff) => [staff.username, staff]));

  for (const department of departments) {
    await prisma.department.update({
      where: { name: department.name },
      data: { headStaffId: staffByName.get(department.head)?.id ?? null },
    });
  }

  for (const provider of seedHmoProviders) {
    await prisma.hmoProvider.create({
      data: {
        name: provider.name,
        contactPerson: provider.contactPerson,
        email: provider.email.toLowerCase(),
        phone: provider.phone,
        isActive: provider.isActive,
      },
    });
  }
  const providerRows = await prisma.hmoProvider.findMany({ select: { id: true, name: true } });
  const providerIdByName = new Map(providerRows.map((provider) => [provider.name, provider.id]));

  await prisma.hospitalSettings.create({
    data: {
      id: "default",
      hospitalName: seedHospitalSettings.hospitalName,
      address: seedHospitalSettings.address,
      phone: seedHospitalSettings.phone,
      email: seedHospitalSettings.email,
      taxId: seedHospitalSettings.taxId,
      consultationFee: seedHospitalSettings.consultationFee,
      generalMedicineFee: seedHospitalSettings.generalMedicineFee,
      pediatricsFee: seedHospitalSettings.pediatricsFee,
      specialistFee: seedHospitalSettings.specialistFee,
      staffDiscount: seedHospitalSettings.staffDiscount,
      autoBackup: seedHospitalSettings.autoBackup,
      emailNotifications: seedHospitalSettings.emailNotifications,
      timezone: process.env.HOSPITAL_TIMEZONE ?? seedHospitalSettings.timezone ?? "Africa/Lagos",
      consultationTypes: seedHospitalSettings.consultationTypes ?? [],
      appointmentTimeSlots: seedHospitalSettings.appointmentTimeSlots ?? [],
      appointmentTypes: seedHospitalSettings.appointmentTypes ?? [],
      shiftDefinitions: seedHospitalSettings.shiftDefinitions,
    },
  });

  const timezone = process.env.HOSPITAL_TIMEZONE ?? seedHospitalSettings.timezone;
  const currentParts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const currentValues = Object.fromEntries(currentParts.map(part => [part.type, part.value]));
  const localMinutes = Number(currentValues.hour) * 60 + Number(currentValues.minute);
  const dayEndOffset = localMinutes > 22 * 60 ? 1 : 0;
  const nightEndOffset = localMinutes < 8 * 60 ? 0 : 1;
  for (const seededDuty of [
    { username: "doctor", shiftCode: "day", shiftName: "Day Shift", status: "on_duty" as const, expectedEndAt: nextLocalShiftEnd("20:00", dayEndOffset, timezone) },
    { username: "drjohnson", shiftCode: "night", shiftName: "Night Shift", status: "on_duty" as const, expectedEndAt: nextLocalShiftEnd("08:00", nightEndOffset, timezone) },
    { username: "drnwachukwu", shiftCode: "on_call", shiftName: "On-Call Duty", status: "on_call_standby" as const, expectedEndAt: null },
  ]) {
    const doctor = staffByUsername.get(seededDuty.username);
    if (!doctor) continue;
    await prisma.doctorDutyShift.create({ data: { doctorId: doctor.id, shiftCode: seededDuty.shiftCode, shiftName: seededDuty.shiftName, status: seededDuty.status, acceptingNewPatients: seededDuty.status === "on_duty", expectedEndAt: seededDuty.expectedEndAt, checkedInAt: new Date(), createdById: doctor.id } });
  }

  for (const test of seedLabTests) {
    const ranges = test.ranges;
    await prisma.labTest.create({
      data: {
        testCode: test.id,
        name: test.name,
        description: test.description,
        category: test.category,
        price: test.price,
        active: test.active,
        parameters: {
          create: ranges.map((range, sortOrder) => ({
            name: range.name,
            normalRange: range.normalRange,
            unit: range.unit ?? null,
            category: range.category || test.category,
            sortOrder,
          })),
        },
      },
    });
  }

  return { staffByUsername, providerIdByName };
}

async function seedDemoRecords(
  staffByUsername: Map<string, { id: string; username: string; name: string }>,
  providerIdByName: Map<string, string>,
) {
  const requiredStaff = (username: string) => {
    const staff = staffByUsername.get(username);
    if (!staff) throw new Error(`Missing seeded demo account: ${username}`);
    return staff;
  };
  const requiredProvider = (name: string) => {
    const providerId = providerIdByName.get(name);
    if (!providerId) throw new Error(`Missing seeded HMO provider: ${name}`);
    return providerId;
  };
  // These are the actors needed to create sample outpatient records, not the full demo-user list.
  const doctor = requiredStaff("doctor");
  const pediatrician = requiredStaff("drjohnson");
  const registration = requiredStaff("reception");
  const cashier = requiredStaff("cashier");
  const vitalsStaff = requiredStaff("nurse");
  const labStaff = requiredStaff("lab");
  const hmoDesk = requiredStaff("hmodesk");
  const manager = requiredStaff("manager");

  const john = await prisma.patient.create({
    data: {
      patientNumber: "P-1001",
      firstName: "John",
      lastName: "Demo",
      dateOfBirth: new Date("1980-03-10T00:00:00.000Z"),
      gender: "Male",
      phone: "08010001001",
      normalizedPhone: "08010001001",
      email: "john.demo@example.com",
      address: "12 Demo Crescent, Ikeja, Lagos",
      patientType: "cash",
      medicalHistory: ["Hypertension"],
      allergies: ["Penicillin"],
      bloodGroup: "O+",
      nextOfKinName: "Ada Demo",
      nextOfKinPhone: "08010001011",
      nextOfKinRelationship: "Spouse",
      registeredById: registration.id,
    },
  });
  const sarah = await prisma.patient.create({
    data: {
      patientNumber: "P-1002",
      firstName: "Sarah",
      lastName: "Demo",
      dateOfBirth: new Date("1993-05-22T00:00:00.000Z"),
      gender: "Female",
      phone: "08010002002",
      normalizedPhone: "08010002002",
      email: "sarah.demo@example.com",
      address: "24 Example Road, Yaba, Lagos",
      patientType: "hmo",
      hmoProviderId: requiredProvider("AXA Mansard"),
      hmoPolicyNumber: "DEMO-AXA-1002",
      medicalHistory: ["Asthma"],
      allergies: ["Dust"],
      bloodGroup: "A+",
      nextOfKinName: "Sam Demo",
      nextOfKinPhone: "08010002012",
      nextOfKinRelationship: "Sibling",
      registeredById: registration.id,
    },
  });
  const michael = await prisma.patient.create({
    data: {
      patientNumber: "P-1003",
      firstName: "Michael",
      lastName: "Demo",
      dateOfBirth: new Date("1967-11-01T00:00:00.000Z"),
      gender: "Male",
      phone: "08010003003",
      normalizedPhone: "08010003003",
      email: "michael.demo@example.com",
      address: "8 Sample Avenue, Surulere, Lagos",
      patientType: "hmo",
      hmoProviderId: requiredProvider("Hygeia HMO"),
      hmoPolicyNumber: "DEMO-HYG-1003",
      medicalHistory: ["Hyperlipidemia"],
      allergies: [],
      bloodGroup: "B+",
      nextOfKinName: "Mina Demo",
      nextOfKinPhone: "08010003013",
      nextOfKinRelationship: "Spouse",
      registeredById: registration.id,
    },
  });
  const emma = await prisma.patient.create({
    data: {
      patientNumber: "P-1004",
      firstName: "Emma",
      lastName: "Demo",
      dateOfBirth: new Date("1998-08-14T00:00:00.000Z"),
      gender: "Female",
      phone: "08010004004",
      normalizedPhone: "08010004004",
      email: "emma.demo@example.com",
      address: "6 Training Street, Ikeja, Lagos",
      patientType: "cash",
      medicalHistory: [],
      allergies: [],
      bloodGroup: "AB+",
      nextOfKinName: "Noah Demo",
      nextOfKinPhone: "08010004014",
      nextOfKinRelationship: "Parent",
      registeredById: registration.id,
    },
  });
  const staffPatient = await prisma.patient.create({
    data: {
      patientNumber: "P-1005",
      firstName: "Alex",
      lastName: "Staffdemo",
      dateOfBirth: new Date("1990-04-04T00:00:00.000Z"),
      gender: "Other",
      phone: "08010005005",
      normalizedPhone: "08010005005",
      email: "alex.staffdemo@example.com",
      address: "Hospital Staff Residence, Lagos",
      patientType: "cash",
      isStaff: true,
      staffUserId: doctor.id,
      medicalHistory: [],
      allergies: [],
      bloodGroup: "O-",
      nextOfKinName: "Taylor Staffdemo",
      nextOfKinPhone: "08010005015",
      nextOfKinRelationship: "Friend",
      registeredById: registration.id,
    },
  });

  const now = new Date();
  const inDays = (days: number, hour = 9) => {
    const date = new Date(now);
    date.setUTCDate(date.getUTCDate() + days);
    date.setUTCHours(hour, 0, 0, 0);
    return date;
  };
  const johnAppointment = await prisma.appointment.create({
    data: {
      appointmentNumber: "APT-2026-001",
      patientId: john.id,
      scheduledAt: inDays(0, 9),
      type: "Consultation",
      consultationType: "initial",
      status: "checked_in",
      doctorId: doctor.id,
      presentingComplaints: "Headache and dizziness for three days",
      historyOfComplaints: "Symptoms began after a period of poor sleep.",
      createdById: registration.id,
      checkedInAt: now,
    },
  });
  const sarahAppointment = await prisma.appointment.create({
    data: {
      appointmentNumber: "APT-2026-002",
      patientId: sarah.id,
      scheduledAt: inDays(1, 10),
      type: "Consultation",
      consultationType: "follow_up",
      status: "scheduled",
      doctorId: doctor.id,
      presentingComplaints: "Routine asthma follow-up",
      createdById: registration.id,
    },
  });
  const emmaAppointment = await prisma.appointment.create({
    data: {
      appointmentNumber: "APT-2026-003",
      patientId: emma.id,
      scheduledAt: inDays(0, 11),
      type: "Consultation",
      consultationType: "initial",
      status: "checked_in",
      doctorId: pediatrician.id,
      presentingComplaints: "Fatigue and cold intolerance",
      createdById: registration.id,
      checkedInAt: now,
    },
  });

  const johnVisit = await prisma.visit.create({
    data: {
      visitNumber: "V-2026-001",
      patientId: john.id,
      appointmentId: johnAppointment.id,
      status: "awaiting_vitals",
      doctorId: doctor.id,
      type: "consultation",
      presentingComplaints: johnAppointment.presentingComplaints,
      historyOfComplaints: johnAppointment.historyOfComplaints,
      diagnosis: "Essential hypertension",
      physicalExamination: "Alert and comfortable. No acute distress.",
      notes: "Initial demo encounter; review blood pressure and medication history.",
      doctorReviewRequired: false,
      checkedInAt: now,
    },
  });
  const emmaVisit = await prisma.visit.create({
    data: {
      visitNumber: "V-2026-002",
      patientId: emma.id,
      appointmentId: emmaAppointment.id,
      status: "awaiting_payment",
      doctorId: pediatrician.id,
      type: "consultation",
      presentingComplaints: emmaAppointment.presentingComplaints,
      diagnosis: "Fatigue under review",
      checkedInAt: now,
    },
  });
  const sarahAuthorizationVisit = await prisma.visit.create({
    data: {
      visitNumber: "V-2026-003",
      patientId: sarah.id,
      status: "awaiting_hmo_authorization",
      doctorId: doctor.id,
      type: "consultation",
      presentingComplaints: "Intermittent wheezing",
      historyOfComplaints: "Symptoms recur during seasonal allergy periods.",
      checkedInAt: inDays(-1),
    },
  });
  const michaelDeniedVisit = await prisma.visit.create({
    data: {
      visitNumber: "V-2026-004",
      patientId: michael.id,
      status: "authorization_denied",
      doctorId: doctor.id,
      type: "consultation",
      presentingComplaints: "Persistent cough",
      authorizationReviewedById: hmoDesk.id,
      authorizationReviewedAt: inDays(-1, 12),
      authorizationReason: "Demo denial; request additional clinical information.",
      authorizationDecisionKey: "demo-visit-denial-001",
      authorizationDecisionSignature: "demo-visit-denial-signature",
      checkedInAt: inDays(-1),
    },
  });
  const sarahLabVisit = await prisma.visit.create({
    data: {
      visitNumber: "V-2026-005",
      patientId: sarah.id,
      status: "in_progress",
      doctorId: doctor.id,
      type: "consultation",
      presentingComplaints: "Asthma review and routine laboratory follow-up",
      diagnosis: "Mild intermittent asthma",
      physicalExamination: "Breathing comfortably at rest.",
      notes: "Continue monitoring and review laboratory results.",
      treatmentPlan: "Follow up with the doctor after test results.",
      checkedInAt: inDays(-2),
    },
  });
  const michaelLabVisit = await prisma.visit.create({
    data: {
      visitNumber: "V-2026-006",
      patientId: michael.id,
      status: "in_progress",
      doctorId: doctor.id,
      type: "consultation",
      presentingComplaints: "Routine HMO-covered testing",
      diagnosis: "Routine follow-up",
      checkedInAt: now,
    },
  });
  const staffVisit = await prisma.visit.create({
    data: {
      visitNumber: "V-2026-007",
      patientId: staffPatient.id,
      status: "completed",
      doctorId: doctor.id,
      type: "consultation",
      presentingComplaints: "Annual wellness review",
      diagnosis: "Wellness visit completed",
      completedAt: inDays(-5),
      doctorReviewRequired: false,
      checkedInAt: inDays(-5),
    },
  });

  const johnBill = await createBill({
    billNumber: "BILL-1001",
    patientId: john.id,
    visitId: johnVisit.id,
    type: "consultation",
    status: "paid",
    total: 5000,
    createdById: registration.id,
    items: [{ description: "General consultation", quantity: 1, unitPrice: 5000, sourceDepartment: "doctor", sourceId: johnVisit.id }],
  });
  await createPayment({
    paymentNumber: "REC-2001",
    billId: johnBill.id,
    amount: 5000,
    method: "cash",
    cashierId: cashier.id,
    idempotencyKey: "demo-payment-consultation-001",
    externalReference: "DEMO-CASH-2001",
  });
  const emmaBill = await createBill({
    billNumber: "BILL-1002",
    patientId: emma.id,
    visitId: emmaVisit.id,
    type: "consultation",
    status: "pending",
    total: 5000,
    createdById: registration.id,
    items: [{ description: "General consultation", quantity: 1, unitPrice: 5000, sourceDepartment: "doctor", sourceId: emmaVisit.id }],
  });

  const depositBill = await createBill({
    billNumber: "BILL-1003",
    patientId: john.id,
    type: "deposit",
    status: "paid",
    total: 10000,
    createdById: cashier.id,
    items: [{ description: "Demo patient account deposit", quantity: 1, unitPrice: 10000 }],
  });
  const depositPayment = await createPayment({
    paymentNumber: "REC-2002",
    billId: depositBill.id,
    amount: 10000,
    method: "transfer",
    cashierId: cashier.id,
    idempotencyKey: "demo-payment-deposit-001",
    externalReference: "DEMO-TRANSFER-2002",
  });
  const patientAccount = await prisma.patientAccount.create({
    data: { patientId: john.id, balance: 10000 },
  });
  await prisma.patientAccountTransaction.create({
    data: {
      transactionNumber: "ACT-3001",
      patientId: john.id,
      accountId: patientAccount.id,
      type: "deposit_credit",
      amount: 10000,
      balanceAfter: 10000,
      billId: depositBill.id,
      paymentId: depositPayment.id,
      actorId: cashier.id,
      reason: "Demo account deposit",
      idempotencyKey: "demo-ledger-deposit-001",
    },
  });

  const balanceBill = await createBill({
    billNumber: "BILL-1004",
    patientId: john.id,
    type: "other",
    status: "paid",
    total: 4000,
    createdById: cashier.id,
    items: [{ description: "Demo service settled from account balance", quantity: 1, unitPrice: 4000 }],
  });
  const balancePayment = await createPayment({
    paymentNumber: "REC-2003",
    billId: balanceBill.id,
    amount: 4000,
    method: "balance",
    cashierId: cashier.id,
    idempotencyKey: "demo-payment-balance-001",
  });
  await prisma.patientAccount.update({
    where: { id: patientAccount.id },
    data: { balance: 6000 },
  });
  await prisma.patientAccountTransaction.create({
    data: {
      transactionNumber: "ACT-3002",
      patientId: john.id,
      accountId: patientAccount.id,
      type: "bill_debit",
      amount: 4000,
      balanceAfter: 6000,
      billId: balanceBill.id,
      paymentId: balancePayment.id,
      actorId: cashier.id,
      reason: "Demo bill paid from account balance",
      idempotencyKey: "demo-ledger-balance-001",
    },
  });

  const cancelledBill = await prisma.bill.create({
    data: {
      billNumber: "BILL-1005",
      patientId: john.id,
      type: "other",
      status: "cancelled",
      subtotal: 2000,
      total: 2000,
      createdById: cashier.id,
      cancelledById: manager.id,
      cancelledAt: inDays(-1),
      cancellationReason: "Demo cancellation credit",
      cancellationKey: "demo-cancellation-001",
      items: {
        create: [{ description: "Demo service later cancelled", quantity: 1, unitPrice: 2000, lineTotal: 2000 }],
      },
    },
  });
  const cancelledPayment = await createPayment({
    paymentNumber: "REC-2004",
    billId: cancelledBill.id,
    amount: 2000,
    method: "cash",
    cashierId: cashier.id,
    idempotencyKey: "demo-payment-cancelled-001",
    externalReference: "DEMO-CASH-2004",
  });
  await prisma.patientAccount.update({
    where: { id: patientAccount.id },
    data: { balance: 8000 },
  });
  await prisma.patientAccountTransaction.create({
    data: {
      transactionNumber: "ACT-3003",
      patientId: john.id,
      accountId: patientAccount.id,
      type: "cancellation_credit",
      amount: 2000,
      balanceAfter: 8000,
      billId: cancelledBill.id,
      actorId: manager.id,
      reason: "Demo cancellation credit",
      idempotencyKey: "demo-ledger-cancellation-001",
    },
  });

  await prisma.vitalObservation.create({
    data: {
      visitId: johnVisit.id,
      bloodPressure: "130/85",
      temperature: 36.8,
      heartRate: 72,
      respiratoryRate: 16,
      oxygenSaturation: 98,
      weight: 78,
      height: 175,
      bmi: 25.5,
      bmiInterpretation: "Overweight",
      recordedById: vitalsStaff.id,
      idempotencyKey: "demo-vitals-001",
      requestSignature: "demo-vitals-signature-001",
    },
  });
  await prisma.vitalObservation.create({
    data: {
      visitId: sarahLabVisit.id,
      bloodPressure: "120/80",
      temperature: 36.6,
      heartRate: 70,
      respiratoryRate: 16,
      oxygenSaturation: 99,
      weight: 65,
      height: 165,
      bmi: 23.9,
      bmiInterpretation: "Normal",
      recordedById: vitalsStaff.id,
      idempotencyKey: "demo-vitals-002",
      requestSignature: "demo-vitals-signature-002",
    },
  });
  await prisma.visitClinicalNote.create({
    data: {
      visitId: johnVisit.id,
      diagnosis: "Essential hypertension",
      physicalExamination: "Alert and comfortable. No acute distress.",
      notes: "Blood pressure elevated; review again after consultation.",
      treatmentPlan: "Continue monitoring and review prescribed medication.",
      authoredById: doctor.id,
      idempotencyKey: "demo-note-001",
      requestSignature: "demo-note-signature-001",
    },
  });
  await prisma.visitClinicalNote.create({
    data: {
      visitId: sarahLabVisit.id,
      diagnosis: "Mild intermittent asthma",
      physicalExamination: "Breathing comfortably at rest.",
      notes: "Symptoms stable. Laboratory results requested for follow-up.",
      treatmentPlan: "Review results before completing the encounter.",
      authoredById: doctor.id,
      idempotencyKey: "demo-note-002",
      requestSignature: "demo-note-signature-002",
    },
  });
  await prisma.visitAssignmentChange.create({
    data: {
      visitId: sarahLabVisit.id,
      fromDoctorId: pediatrician.id,
      toDoctorId: doctor.id,
      actorId: manager.id,
      reason: "Demo reassignment for continuity of care.",
    },
  });
  await prisma.visitPrescription.create({
    data: {
      visitId: johnVisit.id,
      authoredById: doctor.id,
      items: {
        create: [
          { medication: "Lisinopril 10 mg", instructions: "Take one tablet once daily." },
          { medication: "Paracetamol 500 mg", instructions: "Take one tablet as needed." },
        ],
      },
    },
  });

  const labTestRows = await prisma.labTest.findMany({
    include: { parameters: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }] } },
  });
  const labTestByCode = new Map(labTestRows.map((test) => [test.testCode, test]));
  const requiredLabTest = (testCode: string) => {
    const test = labTestByCode.get(testCode);
    if (!test) throw new Error(`Missing seeded laboratory test: ${testCode}`);
    return test;
  };
  const parametersSnapshot = (testCode: string) =>
    requiredLabTest(testCode).parameters.map((parameter, sortOrder) => ({
      name: parameter.name,
      normalRange: parameter.normalRange,
      unit: parameter.unit,
      category: parameter.category || requiredLabTest(testCode).category,
      sortOrder,
    }));

  const cashLabTest = requiredLabTest("LAB-TEST-006");
  const cashLabBill = await createBill({
    billNumber: "BILL-1006",
    patientId: emma.id,
    visitId: emmaVisit.id,
    type: "laboratory",
    status: "pending",
    total: Number(cashLabTest.price),
    createdById: labStaff.id,
    items: [{
      description: cashLabTest.name,
      quantity: 1,
      unitPrice: Number(cashLabTest.price),
      sourceDepartment: "laboratory",
    }],
  });
  await prisma.labRequest.create({
    data: {
      requestNumber: "LAB-REQ-001",
      patientId: emma.id,
      visitId: emmaVisit.id,
      requestedById: labStaff.id,
      status: "awaiting_payment",
      billId: cashLabBill.id,
      idempotencyKey: "demo-lab-cash-001",
      notes: "Demo cash laboratory request waiting for payment.",
      items: {
        create: [{
          labTestId: cashLabTest.id,
          nameSnapshot: cashLabTest.name,
          priceSnapshot: cashLabTest.price,
          parametersSnapshot: parametersSnapshot(cashLabTest.testCode),
          authorizationStatus: "not_required",
        }],
      },
    },
  });

  const hmoQueueTest = requiredLabTest("LAB-TEST-002");
  await prisma.labRequest.create({
    data: {
      requestNumber: "LAB-REQ-002",
      patientId: michael.id,
      visitId: michaelLabVisit.id,
      requestedById: doctor.id,
      status: "awaiting_authorization",
      idempotencyKey: "demo-lab-hmo-pending-001",
      notes: "Demo HMO laboratory request awaiting pre-service authorization.",
      items: {
        create: [{
          labTestId: hmoQueueTest.id,
          nameSnapshot: hmoQueueTest.name,
          priceSnapshot: hmoQueueTest.price,
          parametersSnapshot: parametersSnapshot(hmoQueueTest.testCode),
          authorizationStatus: "pending",
        }],
      },
    },
  });

  const conversionReason = "Patient chose private payment after HMO denial.";
  const convertedTest = requiredLabTest("LAB-TEST-008");
  const patientPayBill = await createBill({
    billNumber: "BILL-1007",
    patientId: sarah.id,
    visitId: sarahLabVisit.id,
    type: "laboratory",
    status: "pending",
    total: Number(convertedTest.price),
    createdById: doctor.id,
    items: [{
      description: convertedTest.name,
      quantity: 1,
      unitPrice: Number(convertedTest.price),
      sourceDepartment: "laboratory",
    }],
  });
  const patientPayRequest = await prisma.labRequest.create({
    data: {
      requestNumber: "LAB-REQ-004",
      patientId: sarah.id,
      visitId: sarahLabVisit.id,
      requestedById: doctor.id,
      patientPayConsentAt: inDays(-1, 14),
      patientPayConsentById: doctor.id,
      patientPayConsentReason: conversionReason,
      status: "awaiting_payment",
      billId: patientPayBill.id,
      idempotencyKey: "demo-lab-patient-pay-001",
      notes: "Patient consent recorded. Converted from denied HMO request LAB-REQ-003. " + conversionReason,
      items: {
        create: [{
          labTestId: convertedTest.id,
          nameSnapshot: convertedTest.name,
          priceSnapshot: convertedTest.price,
          parametersSnapshot: parametersSnapshot(convertedTest.testCode),
          authorizationStatus: "not_required",
        }],
      },
    },
  });

  const hmoCompletedRequest = await prisma.labRequest.create({
    data: {
      requestNumber: "LAB-REQ-003",
      patientId: sarah.id,
      visitId: sarahLabVisit.id,
      requestedById: doctor.id,
      status: "completed",
      idempotencyKey: "demo-lab-hmo-completed-001",
      resultEntryKey: "demo-result-entry-001",
      resultEntrySignature: "demo-result-signature-001",
      notes: "Demo completed HMO laboratory request with an amended result.",
      resultsNotes: "One test completed; a denied test was converted only after recorded patient consent.",
      startedAt: inDays(-2, 10),
      completedAt: inDays(-1, 13),
      completedById: labStaff.id,
      claimHandoffAt: inDays(-1, 13),
      items: {
        create: [
          {
            labTestId: requiredLabTest("LAB-TEST-001").id,
            nameSnapshot: requiredLabTest("LAB-TEST-001").name,
            priceSnapshot: requiredLabTest("LAB-TEST-001").price,
            parametersSnapshot: parametersSnapshot("LAB-TEST-001"),
            authorizationStatus: "approved",
            authorizationById: hmoDesk.id,
            authorizedAt: inDays(-2, 9),
            authorizationReason: "Demo HMO approval.",
            authorizationDecisionKey: "demo-item-approval-001",
            authorizationDecisionSignature: "demo-item-approval-signature-001",
          },
          {
            labTestId: convertedTest.id,
            nameSnapshot: convertedTest.name,
            priceSnapshot: convertedTest.price,
            parametersSnapshot: parametersSnapshot(convertedTest.testCode),
            authorizationStatus: "rejected",
            authorizationById: hmoDesk.id,
            authorizedAt: inDays(-2, 9),
            authorizationReason: "Demo HMO denial; patient elected private payment.",
            authorizationDecisionKey: "demo-item-denial-001",
            authorizationDecisionSignature: "demo-item-denial-signature-001",
            rejectionResolution: "converted_to_patient_pay",
            resolvedById: doctor.id,
            resolvedAt: inDays(-1, 14),
            resolutionReason: conversionReason,
            resolutionKey: "demo-item-conversion-001",
            patientPayRequestId: patientPayRequest.id,
          },
        ],
      },
    },
    include: { items: true },
  });
  const fbcItem = hmoCompletedRequest.items.find((item) => item.nameSnapshot === requiredLabTest("LAB-TEST-001").name);
  if (!fbcItem) throw new Error("Could not create the demo full blood count item.");
  const fbcTest = requiredLabTest("LAB-TEST-001");
  const resultValueByName: Record<string, string> = {
    "Haemoglobin": "140",
    "Haematocrit (PCV)": "45",
    "WBC count": "12,500",
    "Neutrophils": "60",
    "Lymphocytes": "30",
    "Monocytes": "5",
    "Eosinophils": "3",
    "Basophils": "0",
    "Platelet count": "250",
    "MCH": "29",
    "MCHC": "33",
    "ESR": "10",
  };
  const labResult = await prisma.labResult.create({
    data: {
      labRequestItemId: fbcItem.id,
      value: "Structured full blood count results",
      notes: "Demo result includes an amended white-cell count.",
      revision: 1,
      enteredById: labStaff.id,
      finalizedAt: inDays(-1, 13),
      parameters: {
        create: (fbcTest.parameters.length > 0
          ? fbcTest.parameters
          : [{ name: "WBC count", normalRange: "4,000-11,000", unit: "/µL", category: "Hematology" }]
        ).map((parameter, sortOrder) => {
          const value = resultValueByName[parameter.name] ?? "0";
          return {
            name: parameter.name,
            value,
            normalRange: parameter.normalRange,
            unit: parameter.unit,
            category: parameter.category || fbcTest.category,
            isAbnormal: parameter.name === "WBC count",
            sortOrder,
            revision: parameter.name === "WBC count" ? 1 : 0,
          };
        }),
      },
    },
    include: { parameters: true },
  });
  const wbcParameter = labResult.parameters.find((parameter) => parameter.name === "WBC count");
  if (!wbcParameter) throw new Error("Could not create the demo white-cell result parameter.");
  await prisma.labResultAmendment.create({
    data: {
      resultId: labResult.id,
      parameterId: wbcParameter.id,
      previousValue: "12,500",
      correctedValue: "10,500",
      reason: "Demo correction after analyzer review.",
      amendedById: labStaff.id,
      idempotencyKey: "demo-result-amendment-001",
      requestSignature: "demo-result-amendment-signature-001",
      createdAt: inDays(-1, 15),
    },
  });

  await prisma.visit.update({
    where: { id: staffVisit.id },
    data: { claimHandoffAt: inDays(-5, 12) },
  });

  await prisma.auditEvent.createMany({
    data: [
      {
        actorId: doctor.id,
        action: "clinical.demo_seeded",
        entityType: "visit",
        entityId: johnVisit.id,
        metadata: { visitNumber: johnVisit.visitNumber },
      },
      {
        actorId: hmoDesk.id,
        action: "hmo.demo_authorization_denied",
        entityType: "visit",
        entityId: michaelDeniedVisit.id,
        metadata: { visitNumber: michaelDeniedVisit.visitNumber },
      },
      {
        actorId: labStaff.id,
        action: "laboratory.demo_result_amended",
        entityType: "lab_request",
        entityId: hmoCompletedRequest.id,
        metadata: { requestNumber: hmoCompletedRequest.requestNumber },
      },
      {
        actorId: doctor.id,
        action: "hmo.demo_patient_pay_consent_recorded",
        entityType: "lab_request",
        entityId: patientPayRequest.id,
        metadata: { requestNumber: patientPayRequest.requestNumber },
      },
      {
        actorId: manager.id,
        action: "billing.demo_paid_bill_cancelled",
        entityType: "bill",
        entityId: cancelledBill.id,
        metadata: { billNumber: cancelledBill.billNumber },
      },
    ],
  });

  await prisma.patientCounter.create({ data: { id: "patient", value: 1005 } });
  await prisma.appointmentCounter.create({ data: { id: "appointment", value: 1003 } });
  await prisma.billCounter.create({ data: { id: "bill", value: 1007 } });
  await prisma.receiptCounter.create({ data: { id: "receipt", value: 2004 } });

  console.info("Seeded 5 demo patients, appointments, encounters, vitals, notes, assignments, and prescriptions.");
  console.info("Seeded pending/paid/cancelled bills, payments, patient-account entries, and all current laboratory workflows.");
  console.info("Auth sessions are intentionally empty; users must sign in with their seeded account.");
}

async function createBill(input: {
  billNumber: string;
  patientId: string;
  visitId?: string;
  type: "consultation" | "laboratory" | "deposit" | "other";
  status: "pending" | "paid" | "cancelled";
  total: number;
  createdById: string;
  items: DemoBillItem[];
}) {
  return prisma.bill.create({
    data: {
      billNumber: input.billNumber,
      patientId: input.patientId,
      visitId: input.visitId,
      type: input.type,
      status: input.status,
      subtotal: input.total,
      total: input.total,
      createdById: input.createdById,
      applyStaffDiscount: false,
      items: {
        create: input.items.map((item) => ({
          ...item,
          lineTotal: item.quantity * item.unitPrice,
        })),
      },
    },
  });
}

async function createPayment(input: {
  paymentNumber: string;
  billId: string;
  amount: number;
  method: "cash" | "card" | "transfer" | "balance";
  cashierId: string;
  idempotencyKey: string;
  externalReference?: string;
}) {
  return prisma.billPayment.create({ data: input });
}

async function seedInventoryAndWards() {
  const receiver = await prisma.staffUser.findFirst({
    where: { status: "active", role: { in: ["pharmacist", "manager", "super_admin"] } },
    orderBy: [{ role: "asc" }, { createdAt: "asc" }],
  });
  if (!receiver) throw new Error("An active inventory receiver is required.");

  const medicines = [
    ["MED-1001", "Paracetamol", "500mg", "tablet", 50, 1000],
    ["MED-1002", "Amoxicillin", "500mg", "capsule", 150, 500],
    ["MED-1003", "Ibuprofen", "400mg", "tablet", 80, 800],
    ["MED-1004", "Metformin", "500mg", "tablet", 120, 600],
    ["MED-1005", "Amlodipine", "5mg", "tablet", 100, 400],
    ["MED-1006", "Diclofenac", "75mg", "injection", 200, 300],
    ["MED-1007", "Dexamethasone", "4mg", "injection", 250, 200],
    ["MED-1008", "Ceftriaxone", "1g", "injection", 500, 150],
    ["MED-1009", "Metoclopramide", "10mg", "injection", 180, 250],
    ["MED-1010", "Salbutamol", "100mcg", "other", 350, 100],
    ["MED-1011", "Omeprazole", "20mg", "capsule", 120, 400],
    ["MED-1012", "Loratadine", "10mg", "tablet", 80, 300],
  ] as const;
  const consumables = [
    ["CONS-001", "Syringe 5ml", "syringe", 50, 200],
    ["CONS-002", "Syringe 10ml", "syringe", 70, 150],
    ["CONS-003", "IV Bag 500ml", "iv_bag", 200, 100],
    ["CONS-004", "IV Cannula 18G", "cannula", 150, 120],
    ["CONS-005", "IV Cannula 22G", "cannula", 150, 120],
    ["CONS-006", "Disposable Gloves", "gloves", 30, 500],
    ["CONS-007", "Alcohol Swabs", "swabs", 10, 1000],
    ["CONS-008", "Adhesive Plaster", "plaster", 20, 300],
    ["CONS-009", "Needle 21G", "needle", 30, 250],
    ["CONS-010", "Needle 23G", "needle", 30, 250],
    ["CONS-011", "Saline Bag 250ml", "saline", 150, 80],
    ["CONS-012", "IV Giving Set", "iv_set", 100, 150],
    ["CONS-013", "Cotton Wool", "cotton", 80, 100],
    ["CONS-014", "Surgical Tape", "tape", 120, 80],
    ["CONS-015", "Gauze Swabs", "gauze", 50, 200],
    ["CONS-016", "Water for Injection", "water_for_injection", 30, 200],
  ] as const;
  const vaccines = [
    ["vaccine-001", "COVID-19 Vaccine", "COVID-19", 0, 100, 2, 21, true, null, null],
    ["vaccine-002", "Influenza Vaccine", "Influenza", 2500, 200, 1, null, false, null, null],
    ["vaccine-003", "Yellow Fever Vaccine", "Yellow Fever", 5000, 50, 1, null, false, null, null],
    ["vaccine-004", "HPV Vaccine", "HPV", 15000, 75, 3, 60, false, 9, 45],
    ["vaccine-005", "Polio Vaccine", "Polio", 0, 150, 4, 30, true, null, 18],
    ["vaccine-006", "Hepatitis B Vaccine", "Hepatitis B", 3500, 120, 3, 30, false, null, null],
  ] as const;

  for (const [code, name, dosage, form, price, quantity] of medicines) {
    const product = await prisma.inventoryProduct.upsert({
      where: { code },
      update: { name, dosage, form, price, active: true, requiresWaterForInjection: code === "MED-1008" },
      create: { code, name, description: `${name} inventory product`, category: "medicine", type: "medicine", dosage, form, price, active: true, requiresWaterForInjection: code === "MED-1008" },
    });
    const batch = await prisma.inventoryBatch.upsert({
      where: { productId_batchNumber: { productId: product.id, batchNumber: `SEED-${code}` } },
      update: { quantityOnHand: quantity, expiresAt: new Date("2027-12-31T00:00:00.000Z") },
      create: { productId: product.id, batchNumber: `SEED-${code}`, quantityOnHand: quantity, expiresAt: new Date("2027-12-31T00:00:00.000Z"), receivedById: receiver.id },
    });
    await prisma.inventoryMovement.upsert({
      where: { idempotencyKey: `seed-receipt-${code}` },
      update: {},
      create: { productId: product.id, batchId: batch.id, actorId: receiver.id, type: "receipt", quantityDelta: quantity, sourceType: "stock_receipt", sourceId: batch.id, idempotencyKey: `seed-receipt-${code}`, reason: "Complete seed inventory receipt" },
    });
  }

  for (const [code, name, form, price, quantity] of consumables) {
    const product = await prisma.inventoryProduct.upsert({
      where: { code },
      update: { name, form, price, active: true },
      create: { code, name, description: `${name} inventory consumable`, category: form, type: "consumable", dosage: "", form, price, active: true, minStockLevel: 10, reorderLevel: 20 },
    });
    const batch = await prisma.inventoryBatch.upsert({
      where: { productId_batchNumber: { productId: product.id, batchNumber: `SEED-${code}` } },
      update: { quantityOnHand: quantity, expiresAt: new Date("2027-12-31T00:00:00.000Z") },
      create: { productId: product.id, batchNumber: `SEED-${code}`, quantityOnHand: quantity, expiresAt: new Date("2027-12-31T00:00:00.000Z"), receivedById: receiver.id },
    });
    await prisma.inventoryMovement.upsert({
      where: { idempotencyKey: `seed-receipt-${code}` },
      update: {},
      create: { productId: product.id, batchId: batch.id, actorId: receiver.id, type: "receipt", quantityDelta: quantity, sourceType: "stock_receipt", sourceId: batch.id, idempotencyKey: `seed-receipt-${code}`, reason: "Complete seed consumable receipt" },
    });
  }

  for (const [code, name, category, price, quantity, doses, intervalDays, governmentProvided, minimumAgeYears, maximumAgeYears] of vaccines) {
    const product = await prisma.inventoryProduct.upsert({
      where: { code },
      update: { name, category, price, active: true, governmentProvided, totalRequiredDoses: doses, intervalDays, minimumAgeYears, maximumAgeYears },
      create: { code, name, description: `${name} vaccine`, category, type: "vaccine", dosage: "", form: "vaccine", price, active: true, governmentProvided, totalRequiredDoses: doses, intervalDays, minimumAgeYears, maximumAgeYears },
    });
    const batch = await prisma.inventoryBatch.upsert({
      where: { productId_batchNumber: { productId: product.id, batchNumber: `SEED-${code}` } },
      update: { quantityOnHand: quantity, expiresAt: new Date("2027-12-31T00:00:00.000Z") },
      create: { productId: product.id, batchNumber: `SEED-${code}`, quantityOnHand: quantity, expiresAt: new Date("2027-12-31T00:00:00.000Z"), receivedById: receiver.id },
    });
    await prisma.inventoryMovement.upsert({
      where: { idempotencyKey: `seed-receipt-${code}` },
      update: {},
      create: { productId: product.id, batchId: batch.id, actorId: receiver.id, type: "receipt", quantityDelta: quantity, sourceType: "stock_receipt", sourceId: batch.id, idempotencyKey: `seed-receipt-${code}`, reason: "Complete seed vaccine receipt" },
    });
  }

  const wards = [
    { name: "Male General Ward", code: "MALE-GEN", location: "Block A", tier: "general", depositAmount: 20000, beds: [
      { bedNumber: "101", type: "Standard", dailyRate: 5000, status: "available" },
      { bedNumber: "102", type: "Standard", dailyRate: 5000, status: "available" },
      { bedNumber: "103", type: "Standard", dailyRate: 5000, status: "available" },
      { bedNumber: "104", type: "Standard", dailyRate: 5000, status: "maintenance" },
    ] },
    { name: "Female General Ward", code: "FEMALE-GEN", location: "Block A", tier: "general", depositAmount: 20000, beds: [
      { bedNumber: "201", type: "Standard", dailyRate: 5500, status: "available" },
      { bedNumber: "202", type: "Standard", dailyRate: 5500, status: "available" },
      { bedNumber: "203", type: "Standard", dailyRate: 5500, status: "available" },
      { bedNumber: "204", type: "Standard", dailyRate: 5500, status: "cleaning" },
    ] },
    { name: "Private Ward", code: "PRIVATE", location: "Block B", tier: "private", depositAmount: 50000, beds: [
      { bedNumber: "301", type: "Private", dailyRate: 12000, status: "available" },
      { bedNumber: "302", type: "Private", dailyRate: 12000, status: "available" },
      { bedNumber: "303", type: "Private", dailyRate: 12000, status: "available" },
      { bedNumber: "304", type: "Private", dailyRate: 12000, status: "available" },
    ] },
    { name: "VIP / Executive Suite", code: "VIP", location: "Block C", tier: "vip", depositAmount: 100000, beds: [
      { bedNumber: "401", type: "VIP", dailyRate: 25000, status: "available" },
      { bedNumber: "402", type: "VIP", dailyRate: 25000, status: "available" },
    ] },
    { name: "ICU", code: "ICU", location: "Block D", tier: "icu", depositAmount: 150000, beds: [
      { bedNumber: "501", type: "ICU", dailyRate: 40000, status: "available" },
      { bedNumber: "502", type: "ICU", dailyRate: 40000, status: "available" },
    ] },
  ];
  for (const wardSeed of wards) {
    const ward = await prisma.ward.upsert({
      where: { code: wardSeed.code },
      update: { name: wardSeed.name, location: wardSeed.location, tier: wardSeed.tier, depositAmount: wardSeed.depositAmount, active: true },
      create: { name: wardSeed.name, code: wardSeed.code, location: wardSeed.location, tier: wardSeed.tier, depositAmount: wardSeed.depositAmount, active: true },
    });
    for (const bedSeed of wardSeed.beds) {
      await prisma.bed.upsert({
        where: { wardId_bedNumber: { wardId: ward.id, bedNumber: bedSeed.bedNumber } },
        update: { type: bedSeed.type, dailyRate: bedSeed.dailyRate, status: bedSeed.status as "available" | "maintenance" | "cleaning" },
        create: { wardId: ward.id, bedNumber: bedSeed.bedNumber, type: bedSeed.type, dailyRate: bedSeed.dailyRate, status: bedSeed.status as "available" | "maintenance" | "cleaning" },
      });
    }
  }
}

async function seedInpatientRecords(staffByUsername: Map<string, { id: string; username: string; name: string }>) {
  const requiredStaff = (username: string) => {
    const staff = staffByUsername.get(username);
    if (!staff) throw new Error(`Missing seeded demo account: ${username}`);
    return staff;
  };
  const doctor = requiredStaff("doctor");
  const nurse = requiredStaff("nurse");
  const cashier = requiredStaff("cashier");
  const registration = requiredStaff("reception");
  const manager = requiredStaff("manager");
  const now = new Date();
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86400000);

  const extraPatient = await prisma.patient.upsert({
    where: { patientNumber: "P-1006" },
    update: {},
    create: {
      patientNumber: "P-1006",
      firstName: "Grace",
      lastName: "Walkout",
      dateOfBirth: new Date("1988-07-19T00:00:00.000Z"),
      gender: "Female",
      phone: "08010006006",
      normalizedPhone: "08010006006",
      email: "grace.walkout@example.com",
      address: "14 Seed Street, Lagos",
      patientType: "cash",
      bloodGroup: "A-",
      nextOfKinName: "Peter Walkout",
      nextOfKinPhone: "08010006016",
      nextOfKinRelationship: "Spouse",
      registeredById: registration.id,
    },
  });

  const bed = async (wardCode: string, bedNumber: string) => {
    const found = await prisma.bed.findFirst({
      where: { ward: { code: wardCode }, bedNumber },
      include: { ward: true },
    });
    if (!found) throw new Error(`Missing seeded bed ${wardCode}-${bedNumber}`);
    return found;
  };
  const patient = async (patientNumber: string) => {
    const found = await prisma.patient.findUnique({ where: { patientNumber } });
    if (!found) throw new Error(`Missing seeded patient ${patientNumber}`);
    return found;
  };

  type AdmissionStatus = "admitted" | "discharge_initiated" | "discharged" | "cancelled";
  type BillStatus = "pending" | "hmo_pending" | "paid" | "cancelled";
  const createAdmission = async (input: {
    key: string;
    patientNumber: string;
    bedCode: string;
    bedNumber: string;
    status: AdmissionStatus;
    billStatus: BillStatus;
    admittedAt: Date;
    dischargedAt?: Date;
    depositAmount?: number;
    hmoPreAuthCode?: string;
    hmoApprovedTier?: string;
    hmoApprovedDays?: number;
    diagnosis: string;
    dischargeSummary?: string;
    finalDiagnosis?: string;
    cancellationReason?: string;
  }) => {
    const currentPatient = input.patientNumber === extraPatient.patientNumber
      ? extraPatient
      : await patient(input.patientNumber);
    const currentBed = await bed(input.bedCode, input.bedNumber);
    const visit = await prisma.visit.create({
      data: {
        visitNumber: `V-SEED-INPATIENT-${input.key}`,
        patientId: currentPatient.id,
        paymentMode: currentPatient.patientType,
        status: input.status === "discharged"
          ? "completed"
          : input.status === "cancelled"
            ? "cancelled"
            : "ongoing_treatment",
        doctorId: doctor.id,
        type: "inpatient",
        presentingComplaints: input.diagnosis,
        completedAt: input.status === "discharged" ? input.dischargedAt : null,
        cancellationReason: input.status === "cancelled" ? input.cancellationReason : null,
      },
    });
    const admission = await prisma.admission.create({
      data: {
        admissionNumber: `ADM-SEED-${input.key}`,
        patientId: currentPatient.id,
        visitId: visit.id,
        bedId: currentBed.id,
        doctorId: doctor.id,
        admittedById: manager.id,
        status: input.status,
        paymentMode: currentPatient.patientType,
        depositAmount: input.depositAmount ?? 0,
        depositApplied: input.depositAmount ?? 0,
        balancePaid: input.billStatus === "paid" ? Number(currentBed.dailyRate) : 0,
        netBalanceDue: 0,
        hmoPreAuthCode: input.hmoPreAuthCode,
        hmoApprovedTier: input.hmoApprovedTier,
        hmoApprovedDays: input.hmoApprovedDays,
        hmoAuthorizedAt: input.hmoPreAuthCode ? new Date() : null,
        hmoAuthorizedById: input.hmoPreAuthCode ? manager.id : null,
        hmoAuthorizationReason: input.hmoPreAuthCode ? "Seeded HMO pre-authorisation" : null,
        diagnosis: input.diagnosis,
        admissionNotes: "Seeded realistic inpatient admission",
        dischargeSummary: input.dischargeSummary,
        finalDiagnosis: input.finalDiagnosis ?? "",
        dischargeInitiatedAt: input.status === "discharge_initiated" ? new Date() : null,
        dischargeInitiatedById: input.status === "discharge_initiated" ? doctor.id : null,
        dischargedAt: input.dischargedAt,
        dischargedById: input.status === "discharged" ? doctor.id : null,
        cancelledAt: input.status === "cancelled" ? input.dischargedAt : null,
        cancelledById: input.status === "cancelled" ? manager.id : null,
        cancellationReason: input.cancellationReason,
        admittedAt: input.admittedAt,
        idempotencyKey: `seed-admission-${input.key}`,
        requestSignature: `seed-admission-${input.key}`,
      },
    });
    const bill = await prisma.bill.create({
      data: {
        billNumber: `BILL-SEED-${input.key}`,
        patientId: currentPatient.id,
        visitId: visit.id,
        sourceKey: `seed-admission:${admission.id}`,
        type: "inpatient",
        status: input.billStatus,
        subtotal: currentBed.dailyRate,
        total: currentBed.dailyRate,
        createdById: manager.id,
        items: {
          create: {
            description: `Inpatient bed ${currentBed.ward.name} ${currentBed.bedNumber} - opening day`,
            quantity: 1,
            unitPrice: currentBed.dailyRate,
            lineTotal: currentBed.dailyRate,
            sourceDepartment: "inpatient",
            sourceId: admission.id,
          },
        },
      },
    });
    await prisma.admission.update({ where: { id: admission.id }, data: { billId: bill.id } });
    if (input.billStatus === "paid") {
      await prisma.billPayment.create({
        data: {
          paymentNumber: `PAY-SEED-${input.key}`,
          billId: bill.id,
          amount: currentBed.dailyRate,
          method: "cash",
          cashierId: cashier.id,
          idempotencyKey: `seed-payment-${input.key}`,
        },
      });
    }
    if (input.depositAmount && input.depositAmount > 0) {
      const account = await prisma.patientAccount.upsert({
        where: { patientId: currentPatient.id },
        create: { patientId: currentPatient.id, balance: input.depositAmount },
        update: { balance: { increment: input.depositAmount } },
      });
      await prisma.patientAccountTransaction.create({
        data: {
          transactionNumber: `ACCT-SEED-${input.key}`,
          patientId: currentPatient.id,
          accountId: account.id,
          type: "deposit_credit",
          amount: input.depositAmount,
          balanceAfter: account.balance,
          actorId: cashier.id,
          reason: "Seeded inpatient admission deposit",
          idempotencyKey: `seed-deposit-${input.key}`,
        },
      });
    }
    if (["admitted", "discharge_initiated"].includes(input.status)) {
      await prisma.bed.update({ where: { id: currentBed.id }, data: { status: "occupied" } });
    }
    return { admission, bill, visit, bed: currentBed };
  };

  const createTreatment = async (input: {
    admissionId: string;
    billId: string;
    key: string;
    productCode: string;
    quantity: number;
    administeredQuantity: number;
    status: "ordered" | "administered";
  }) => {
    const product = await prisma.inventoryProduct.findUnique({ where: { code: input.productCode } });
    if (!product) throw new Error(`Missing treatment product ${input.productCode}`);
    const batch = await prisma.inventoryBatch.findFirst({ where: { productId: product.id } });
    if (!batch) throw new Error(`Missing batch for ${input.productCode}`);
    const unitPrice = product.price;
    const lineTotal = unitPrice.mul(input.quantity);
    const order = await prisma.inpatientTreatmentOrder.create({
      data: {
        orderNumber: `TREAT-SEED-${input.key}`,
        admissionId: input.admissionId,
        productId: product.id,
        description: `${product.name} - seeded inpatient treatment`,
        medicationType: product.form,
        route: "IV",
        dosage: product.dosage,
        duration: "3 days",
        frequency: "Every 8 hours",
        instructions: "Monitor for adverse reaction",
        quantity: input.quantity,
        unitPrice,
        lineTotal,
        status: input.status,
        orderedById: doctor.id,
        idempotencyKey: `seed-treatment-${input.key}`,
        requestSignature: `seed-treatment-${input.key}`,
      },
    });
    await prisma.inventoryReservation.create({
      data: {
        batchId: batch.id,
        inpatientTreatmentOrderId: order.id,
        quantity: input.quantity,
        status: input.status === "administered" ? "fulfilled" : "reserved",
      },
    });
    await prisma.billItem.create({
      data: {
        billId: input.billId,
        description: order.description,
        quantity: input.quantity,
        unitPrice,
        lineTotal,
        sourceDepartment: "inpatient",
        sourceId: order.orderNumber,
      },
    });
    await prisma.bill.update({
      where: { id: input.billId },
      data: { subtotal: { increment: lineTotal }, total: { increment: lineTotal } },
    });
    let administered = 0;
    while (administered < input.administeredQuantity) {
      const amount = Math.min(1, input.administeredQuantity - administered);
      await prisma.inpatientTreatmentAdministration.create({
        data: {
          orderId: order.id,
          quantity: amount,
          dose: product.dosage,
          route: "IV",
          site: "Left arm",
          notes: "Seeded ward administration",
          administeredById: nurse.id,
          idempotencyKey: `seed-administration-${input.key}-${administered}`,
          requestSignature: `seed-administration-${input.key}-${administered}`,
        },
      });
      administered += amount;
    }
    const consumableCodes = product.requiresWaterForInjection
      ? ["CONS-001", "CONS-016"]
      : ["CONS-001"];
    for (const [index, consumableCode] of consumableCodes.entries()) {
      const consumable = await prisma.inventoryProduct.findUnique({ where: { code: consumableCode } });
      if (!consumable) throw new Error(`Missing consumable ${consumableCode}`);
      const consumableBatch = await prisma.inventoryBatch.findFirst({ where: { productId: consumable.id } });
      if (!consumableBatch) throw new Error(`Missing consumable batch ${consumableCode}`);
      const consumableOrder = await prisma.inpatientTreatmentOrder.create({
        data: {
          orderNumber: `TREAT-SEED-${input.key}-C${index + 1}`,
          admissionId: input.admissionId,
          productId: consumable.id,
          description: `${consumable.name} - seeded consumable`,
          medicationType: consumable.form,
          quantity: input.administeredQuantity,
          unitPrice: consumable.price,
          lineTotal: consumable.price.mul(input.administeredQuantity),
          status: input.status,
          orderedById: doctor.id,
          bundleRole: consumableCode === "CONS-001" ? "syringe" : "water_for_injection",
          bundleForTreatmentOrderId: order.id,
          idempotencyKey: `seed-treatment-${input.key}-c${index + 1}`,
          requestSignature: `seed-treatment-${input.key}-c${index + 1}`,
        },
      });
      await prisma.inventoryReservation.create({
        data: {
          batchId: consumableBatch.id,
          inpatientTreatmentOrderId: consumableOrder.id,
          quantity: input.administeredQuantity,
          status: input.status === "administered" ? "fulfilled" : "reserved",
        },
      });
      await prisma.billItem.create({
        data: {
          billId: input.billId,
          description: consumableOrder.description,
          quantity: input.administeredQuantity,
          unitPrice: consumable.price,
          lineTotal: consumable.price.mul(input.administeredQuantity),
          sourceDepartment: "inpatient",
          sourceId: consumableOrder.orderNumber,
        },
      });
      await prisma.bill.update({
        where: { id: input.billId },
        data: {
          subtotal: { increment: consumable.price.mul(input.administeredQuantity) },
          total: { increment: consumable.price.mul(input.administeredQuantity) },
        },
      });
    }
  };

  const cashActive = await createAdmission({
    key: "CASH-ACTIVE",
    patientNumber: "P-1001",
    bedCode: "MALE-GEN",
    bedNumber: "101",
    status: "admitted",
    billStatus: "pending",
    admittedAt: daysAgo(3),
    depositAmount: 20000,
    diagnosis: "Severe dehydration with electrolyte imbalance",
  });
  await prisma.inpatientObservation.create({
    data: {
      admissionId: cashActive.admission.id,
      temperature: 37.8,
      bloodPressure: "118/76",
      pulseRate: 92,
      respiratoryRate: 18,
      oxygenSaturation: 97,
      weight: 72,
      height: 170,
      bmi: 24.9,
      bmiInterpretation: "Normal weight",
      remarks: "Improving after IV fluids",
      nurseId: nurse.id,
    },
  });
  await prisma.wardNote.create({
    data: { admissionId: cashActive.admission.id, category: "DOCTOR_ROUND", note: "Continue IV fluids and reassess electrolytes.", authorId: doctor.id, authorRole: "doctor" },
  });
  await createTreatment({
    admissionId: cashActive.admission.id,
    billId: cashActive.bill.id,
    key: "CASH-PARTIAL",
    productCode: "MED-1008",
    quantity: 3,
    administeredQuantity: 1,
    status: "ordered",
  });

  const hmoActive = await createAdmission({
    key: "HMO-ACTIVE",
    patientNumber: "P-1002",
    bedCode: "MALE-GEN",
    bedNumber: "102",
    status: "admitted",
    billStatus: "hmo_pending",
    admittedAt: daysAgo(4),
    hmoPreAuthCode: "HMO-SEED-PA-1002",
    hmoApprovedTier: "general",
    hmoApprovedDays: 5,
    diagnosis: "Asthma exacerbation requiring monitoring",
  });
  const privateBed = await bed("PRIVATE", "301");
  await prisma.admissionTransfer.create({
    data: {
      admissionId: hmoActive.admission.id,
      fromBedId: hmoActive.bed.id,
      toBedId: privateBed.id,
      actorId: manager.id,
      reason: "Escalated to private ward for closer monitoring",
      transferredAt: daysAgo(1),
    },
  });
  await prisma.bed.update({ where: { id: hmoActive.bed.id }, data: { status: "available" } });
  await prisma.bed.update({ where: { id: privateBed.id }, data: { status: "occupied" } });
  await prisma.admission.update({ where: { id: hmoActive.admission.id }, data: { bedId: privateBed.id } });
  await prisma.wardNote.create({
    data: { admissionId: hmoActive.admission.id, category: "NURSING_NIGHT", note: "SpO2 stable; nebulisation completed.", authorId: nurse.id, authorRole: "vitals" },
  });
  await createTreatment({
    admissionId: hmoActive.admission.id,
    billId: hmoActive.bill.id,
    key: "HMO-COMPLETE",
    productCode: "MED-1007",
    quantity: 2,
    administeredQuantity: 2,
    status: "administered",
  });

  const dischargePending = await createAdmission({
    key: "DISCHARGE-PENDING",
    patientNumber: "P-1003",
    bedCode: "ICU",
    bedNumber: "501",
    status: "discharge_initiated",
    billStatus: "hmo_pending",
    admittedAt: daysAgo(6),
    hmoPreAuthCode: "HMO-SEED-PA-1003",
    hmoApprovedTier: "icu",
    hmoApprovedDays: 7,
    diagnosis: "Severe pneumonia",
    dischargeSummary: "Clinical improvement; continue oral antibiotics at home.",
    finalDiagnosis: "Community-acquired pneumonia, resolved",
  });
  await prisma.wardNote.create({
    data: { admissionId: dischargePending.admission.id, category: "DOCTOR_ROUND", note: "Clinically stable for discharge; pending billing clearance.", authorId: doctor.id, authorRole: "doctor" },
  });

  await createAdmission({
    key: "DISCHARGED-ONE",
    patientNumber: "P-1004",
    bedCode: "FEMALE-GEN",
    bedNumber: "201",
    status: "discharged",
    billStatus: "paid",
    admittedAt: daysAgo(10),
    dischargedAt: daysAgo(7),
    diagnosis: "Acute gastroenteritis",
    dischargeSummary: "Symptoms resolved; hydration and diet advice given.",
    finalDiagnosis: "Gastroenteritis",
  });
  await createAdmission({
    key: "DISCHARGED-TWO",
    patientNumber: "P-1005",
    bedCode: "PRIVATE",
    bedNumber: "302",
    status: "discharged",
    billStatus: "paid",
    admittedAt: daysAgo(8),
    dischargedAt: daysAgo(6),
    diagnosis: "Post-operative observation",
    dischargeSummary: "No complications; follow-up in one week.",
    finalDiagnosis: "Post-operative recovery",
  });
  await createAdmission({
    key: "CANCELLED",
    patientNumber: extraPatient.patientNumber,
    bedCode: "VIP",
    bedNumber: "401",
    status: "cancelled",
    billStatus: "cancelled",
    admittedAt: daysAgo(2),
    dischargedAt: daysAgo(2),
    diagnosis: "Erroneous admission",
    cancellationReason: "Patient left before ward care started",
  });

  const requestRows = [
    { key: "REQ-CASH-ROUTINE", patientNumber: "P-1001", status: "pending_admission" as const, urgency: "routine" as const, diagnosis: "Persistent fever requiring observation", wardCode: "MALE-GEN" },
    { key: "REQ-CASH-EMERGENCY", patientNumber: "P-1004", status: "pending_admission" as const, urgency: "emergency" as const, diagnosis: "Acute respiratory distress", wardCode: "ICU" },
    { key: "REQ-HMO-ROUTINE", patientNumber: "P-1002", status: "hmo_pending" as const, urgency: "routine" as const, diagnosis: "Elective monitoring", wardCode: "PRIVATE" },
    { key: "REQ-HMO-EMERGENCY", patientNumber: "P-1003", status: "hmo_pending" as const, urgency: "emergency" as const, diagnosis: "Sepsis requiring ICU", wardCode: "ICU" },
  ];
  for (const row of requestRows) {
    const currentPatient = await patient(row.patientNumber);
    const requestedWard = await prisma.ward.findUnique({ where: { code: row.wardCode } });
    await prisma.admissionRequest.create({
      data: {
        requestNumber: `ADMR-SEED-${row.key}`,
        patientId: currentPatient.id,
        requestedById: doctor.id,
        recommendedWardId: requestedWard?.id,
        recommendedWardType: requestedWard?.tier ?? "",
        provisionalDiagnosis: row.diagnosis,
        clinicalNotes: "Seeded admission request for workflow testing",
        urgency: row.urgency,
        status: row.status,
        idempotencyKey: `seed-request-${row.key}`,
        requestSignature: `seed-request-${row.key}`,
      },
    });
  }
}

async function seed() {
  if (process.env.ALLOW_DEMO_SEED !== "true") {
    throw new Error("This demo seed clears all existing application data. Set ALLOW_DEMO_SEED=true to confirm the reset.");
  }

  console.warn("DESTRUCTIVE demo seed: clearing existing application records and replacing them with demo data.");
  await resetDatabase();
  const { staffByUsername, providerIdByName } = await seedMasterData();
  await seedDemoRecords(staffByUsername, providerIdByName);
  await seedInventoryAndWards();
  await seedInpatientRecords(staffByUsername);
  console.info(`Demo login: ${DEMO_ADMIN_USERNAME} / ${DEMO_PASSWORD}`);
  console.info("Role test accounts: super_admin=admin, manager=manager, registration=reception, cash_point=cashier, vitals=nurse, doctor=doctor, injection_room=injection, lab=lab, pharmacist=pharmacy, hmo_desk=hmodesk, hmo_admin=hmoadmin, records_officer=records.");
  console.info("All seeded staff usernames use the same demo password.");
}

seed()
  .catch((error) => {
    console.error("Demo seed failed.", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
