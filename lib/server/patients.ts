import "server-only";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { AuthenticatedUser } from "@/lib/server/auth";
import { hasFeatureRole } from "@/lib/client/permissions";
import { clinicalVisitInclude, toClinicalVisitDto } from "@/lib/server/clinical";
import { getPatientCareStatus } from "@/lib/server/patient-care-status";

export function normalizePhone(value: string) {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (/^0\d{10}$/.test(digits)) return `234${digits.slice(1)}`;
  if (/^234\d{10}$/.test(digits)) return digits;
  return digits;
}

export function phoneLookupValues(value: string) {
  const digits = value.replace(/\D/g, "");
  const canonical = normalizePhone(value);
  if (!canonical) return [];
  const variants = new Set([canonical, digits]);
  if (/^234\d{10}$/.test(canonical)) variants.add(`0${canonical.slice(3)}`);
  return [...variants].filter(Boolean);
}

export function optionalPatientText(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed || null;
}

export async function nextPatientNumber(tx: Prisma.TransactionClient) {
  const rows = await tx.$queryRaw<Array<{ maxNumber: number | null }>>`
    SELECT MAX(SUBSTRING("patientNumber" FROM 3)::integer) AS "maxNumber"
    FROM patients
    WHERE "patientNumber" ~ '^P-[0-9]+$'
  `;
  return (rows[0]?.maxNumber ?? 1000) + 1;
}

export async function lockPatientIdentity(writer: Prisma.TransactionClient, normalizedPhone: string, patientType: "cash" | "hmo") {
  await writer.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${normalizedPhone}:${patientType}`}, 0))`;
}

type PatientCreateData = Omit<Prisma.PatientCreateInput, "registeredBy" | "hmoProvider" | "staffUser"> & {
  registeredById: string;
  hmoProviderId?: string | null;
  staffUserId?: string | null;
};

export async function createPatient(tx: Prisma.TransactionClient, input: PatientCreateData) {
  const { registeredById, hmoProviderId, staffUserId, ...patientData } = input;
  return tx.patient.create({
    data: {
      ...patientData,
      registeredBy: { connect: { id: registeredById } },
      hmoProvider: hmoProviderId ? { connect: { id: hmoProviderId } } : undefined,
      staffUser: staffUserId ? { connect: { id: staffUserId } } : undefined,
    },
    include: patientInclude,
  });
}

function stringArray(value: Prisma.JsonValue): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function calculateAge(dateOfBirth: Date) {
  const today = new Date();
  let age = today.getFullYear() - dateOfBirth.getUTCFullYear();
  const monthDiff = today.getMonth() - dateOfBirth.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < dateOfBirth.getUTCDate())) age -= 1;
  return age;
}

export function toPatientSearchDto(patient: {
  patientNumber: string;
  firstName: string;
  lastName: string;
  dateOfBirth: Date;
  gender: string;
  phone: string;
  email: string | null;
  patientType: "cash" | "hmo";
  hmoProviderLabel: string | null;
  hmoProvider: { name: string } | null;
  visits: { checkedInAt: Date }[];
  admissionRequests: { requestNumber: string; status: string }[];
  admissions: { admissionNumber: string; status: string; bed: { bedNumber: string; ward: { name: string } } }[];
}) {
  return {
    id: patient.patientNumber,
    name: `${patient.firstName} ${patient.lastName}`.trim(),
    age: calculateAge(patient.dateOfBirth),
    gender: patient.gender,
    phone: patient.phone,
    email: patient.email ?? "",
    lastVisit: patient.visits[0]?.checkedInAt.toISOString().slice(0, 10) ?? "",
    patientType: patient.patientType,
    hmoProvider: patient.hmoProvider?.name ?? patient.hmoProviderLabel ?? undefined,
    careStatus: getPatientCareStatus(patient.admissionRequests, patient.admissions),
  };
}

export function toPatientDto(patient: Prisma.PatientGetPayload<{ include: typeof patientInclude }>) {
  const name = `${patient.firstName} ${patient.lastName}`.trim();
  return {
    id: patient.patientNumber,
    name,
    firstName: patient.firstName,
    lastName: patient.lastName,
    dob: patient.dateOfBirth.toISOString().slice(0, 10),
    age: calculateAge(patient.dateOfBirth),
    gender: patient.gender,
    phone: patient.phone,
    email: patient.email ?? "",
    address: patient.address ?? "",
    lastVisit: patient.visits[0]?.checkedInAt.toISOString().slice(0, 10) ?? "",
    patientType: patient.patientType,
    hmoProvider: patient.hmoProvider?.name ?? patient.hmoProviderLabel ?? undefined,
    careStatus: getPatientCareStatus(patient.admissionRequests, patient.admissions),
    hmoPolicyNumber: patient.hmoPolicyNumber ?? undefined,
    medicalHistory: stringArray(patient.medicalHistory),
    allergies: stringArray(patient.allergies),
    visits: patient.visits.map((visit) => ({
      id: visit.visitNumber,
      date: visit.checkedInAt.toISOString().slice(0, 10),
      type: visit.type,
      doctor: visit.doctor?.name ?? "Unassigned",
      diagnosis: "",
      vitals: { bloodPressure: "", temperature: "", heartRate: "", respiratoryRate: "", oxygenSaturation: "", weight: "", height: "" },
      presentingComplaints: visit.presentingComplaints ?? undefined,
      historyOfComplaints: visit.historyOfComplaints ?? undefined,
      notes: visit.notes ?? undefined,
      workflowStatus: visit.status,
      doctorReviewRequired: visit.doctorReviewRequired,
      labRequestStatuses: visit.labRequests.map((request) => request.status),
      pharmacyOrderStatuses: visit.prescriptions.flatMap((prescription) =>
        prescription.medicationOrders.map((order) => order.status),
      ),
      prescriptionWaitingForPharmacy: visit.prescriptions.some(
        (prescription) => prescription.medicationOrders.length === 0,
      ),
    })),
    bills: [],
    balance: Number(patient.account?.balance ?? 0),
    accountBalance: Number(patient.account?.balance ?? 0),
    isStaff: patient.isStaff,
    staffId: patient.staffUser?.staffCode,
    isMinor: patient.isMinor,
    guardian: patient.guardianName ? {
      name: patient.guardianName,
      relationship: patient.guardianRelationship ?? "",
      phone: patient.guardianPhone ?? "",
      email: patient.guardianEmail ?? undefined,
      address: patient.guardianAddress ?? undefined,
    } : undefined,
    salutation: patient.salutation ?? "",
    maritalStatus: patient.maritalStatus ?? "",
    religion: patient.religion ?? "",
    nationality: patient.nationality ?? "",
    stateOfOrigin: patient.stateOfOrigin ?? "",
    occupation: patient.occupation ?? "",
    bloodGroup: patient.bloodGroup ?? "",
    nextOfKin: {
      fullName: patient.nextOfKinName,
      phone: patient.nextOfKinPhone,
      address: patient.nextOfKinAddress ?? "",
      relationship: patient.nextOfKinRelationship ?? "",
    },
  };
}

export function toPatientDtoForUser(
  patient: Prisma.PatientGetPayload<{ include: typeof patientInclude }>,
  actor: AuthenticatedUser,
) {
  const dto = toPatientDto(patient);
  const visible = hasFeatureRole(actor.role, "patientMedicalRecords")
    ? dto
    : {
        ...dto,
        medicalHistory: undefined,
        allergies: undefined,
        bloodGroup: undefined,
        visits: undefined,
      };
  if (hasFeatureRole(actor.role, "patientBillingHistory")) return visible;
  const { balance: _balance, accountBalance: _accountBalance, ...withoutBilling } = visible;
  return withoutBilling;
}

export function toPatientClinicalDto(
  patient: Prisma.PatientGetPayload<{ include: typeof patientClinicalInclude }>,
  actor: AuthenticatedUser,
) {
  const canViewFullHistory = actor.role === "super_admin" || actor.role === "manager" || actor.role === "doctor";
  const visits = patient.visits
    .filter((visit) => actor.role !== "doctor" || visit.doctorId === actor.id)
    .map((visit) => {
      const clinicalVisit = toClinicalVisitDto(visit);
      const labRequestStatuses = clinicalVisit.labRequests.map((request) => request.status);
      const pharmacyOrderStatuses = visit.prescriptions.flatMap((prescription) =>
        prescription.medicationOrders.map((order) => order.status),
      );
      const prescriptionWaitingForPharmacy = visit.prescriptions.some(
        (prescription) => prescription.items.length > 0 && prescription.medicationOrders.length === 0,
      );
      if (canViewFullHistory) {
        return { ...clinicalVisit, labRequestStatuses, pharmacyOrderStatuses, prescriptionWaitingForPharmacy };
      }
      if (actor.role === "vitals") {
        return {
          ...clinicalVisit,
          labRequestStatuses,
          pharmacyOrderStatuses,
          prescriptionWaitingForPharmacy,
          diagnosis: "",
          physicalExamination: "",
          prescriptions: [],
          labTests: [],
          notes: "",
          treatmentPlan: "",
          clinicalNotes: [],
          labRequests: [],
        };
      }
      if (actor.role === "lab") {
        return {
          ...clinicalVisit,
          labRequestStatuses,
          pharmacyOrderStatuses,
          prescriptionWaitingForPharmacy,
          diagnosis: "",
          physicalExamination: "",
          vitals: {
            bloodPressure: "",
            temperature: "",
            heartRate: "",
            respiratoryRate: "",
            oxygenSaturation: "",
            weight: "",
            height: "",
          },
          prescriptions: [],
          notes: "",
          treatmentPlan: "",
          clinicalNotes: [],
        };
      }
      return {
        id: visit.visitNumber,
        date: visit.checkedInAt.toISOString().slice(0, 10),
        type: visit.type,
        doctor: visit.doctor?.name ?? "Unassigned",
        diagnosis: "",
        vitals: {
          bloodPressure: "",
          temperature: "",
          heartRate: "",
          respiratoryRate: "",
          oxygenSaturation: "",
          weight: "",
          height: "",
        },
        presentingComplaints: visit.presentingComplaints ?? undefined,
        historyOfComplaints: visit.historyOfComplaints ?? undefined,
        workflowStatus: visit.status,
        labRequestStatuses,
        pharmacyOrderStatuses,
        prescriptionWaitingForPharmacy,
      };
    });
  return { ...toPatientDtoForUser(patient, actor), visits };
}

export const patientInclude = {
  account: { select: { balance: true } },
  hmoProvider: true,
  staffUser: { select: { staffCode: true } },
  visits: {
    orderBy: { checkedInAt: "desc" as const },
    take: 50,
    include: {
      doctor: { select: { name: true } },
      labRequests: { select: { status: true } },
      prescriptions: {
        where: { status: "active" },
        select: { medicationOrders: { select: { status: true } } },
      },
    },
  },
  admissionRequests: {
    where: { status: { in: ["pending_admission", "hmo_pending"] } },
    orderBy: { createdAt: "desc" as const },
    take: 1,
    select: { requestNumber: true, status: true },
  },
  admissions: {
    where: { status: { in: ["admitted", "discharge_initiated"] } },
    orderBy: { admittedAt: "desc" as const },
    take: 1,
    select: { admissionNumber: true, status: true, bed: { select: { bedNumber: true, ward: { select: { name: true } } } } },
  },
} satisfies Prisma.PatientInclude;

export const patientClinicalInclude = {
  ...patientInclude,
  visits: {
    orderBy: { checkedInAt: "desc" as const },
    take: 50,
    include: clinicalVisitInclude,
  },
} satisfies Prisma.PatientInclude;
