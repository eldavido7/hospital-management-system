import { NextResponse } from "next/server";
import { Prisma } from "@/lib/generated/prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { createPatient, lockPatientIdentity, normalizePhone, phoneLookupValues, optionalPatientText, nextPatientNumber, patientInclude, toPatientDto, toPatientDtoForUser, toPatientSearchDto } from "@/lib/server/patients";
import { writeAudit } from "@/lib/server/audit";

const optionalTextSchema = (max: number) => z.preprocess(
  (value) => typeof value === "string" ? value.trim() || null : value,
  z.string().max(max).nullable().optional(),
);

const patientSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  dob: z.iso.date(),
  gender: z.enum(["Male", "Female", "Other"]),
  phone: z.string().trim().min(1).max(40),
  email: z.preprocess((value) => typeof value === "string" ? value.trim() || null : value, z.email().max(254).nullable().optional()),
  address: optionalTextSchema(500),
  patientType: z.enum(["cash", "hmo"]),
  hmoProvider: optionalTextSchema(160),
  hmoPolicyNumber: optionalTextSchema(100),
  medicalHistory: z.array(z.string().trim().max(500)).max(100).optional(),
  allergies: z.array(z.string().trim().max(250)).max(100).optional(),
  isStaff: z.boolean().optional(),
  isMinor: z.boolean().optional(),
  staffId: optionalTextSchema(100),
  guardian: z.object({
    name: z.string().trim().max(160),
    relationship: optionalTextSchema(80),
    phone: z.string().trim().min(1).max(40),
    email: z.preprocess((value) => typeof value === "string" ? value.trim() || null : value, z.email().max(254).nullable().optional()),
    address: optionalTextSchema(500),
  }).optional(),
  salutation: optionalTextSchema(30),
  maritalStatus: optionalTextSchema(50),
  religion: optionalTextSchema(80),
  nationality: optionalTextSchema(80),
  stateOfOrigin: optionalTextSchema(80),
  occupation: optionalTextSchema(100),
  bloodGroup: optionalTextSchema(10),
  nextOfKin: z.object({
    fullName: z.string().trim().min(1).max(160),
    phone: z.string().trim().min(1).max(40),
    address: optionalTextSchema(500),
    relationship: optionalTextSchema(80),
  }),
});

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    assertFeatureRole(user, "patientSearch");
    const url = new URL(request.url);
    const term = (url.searchParams.get("q") ?? "").trim();
    const by = url.searchParams.get("by") ?? "name";
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 20) || 20, 1), 50);
    if (term.length < 3) return NextResponse.json({ patients: [], total: 0 });

    const where: Prisma.PatientWhereInput = { archivedAt: null };
    const patientSearchSelect = {
      patientNumber: true,
      firstName: true,
      lastName: true,
      dateOfBirth: true,
      gender: true,
      phone: true,
      email: true,
      patientType: true,
      hmoProviderLabel: true,
      hmoProvider: { select: { name: true } },
      visits: {
        select: { checkedInAt: true },
        orderBy: { checkedInAt: "desc" as const },
        take: 1,
      },
      admissionRequests: {
        where: { status: { in: ["pending_admission", "hmo_pending"] } },
        orderBy: { createdAt: "desc" as const }, take: 1,
        select: { requestNumber: true, status: true },
      },
      admissions: {
        where: { status: { in: ["admitted", "discharge_initiated"] } },
        orderBy: { admittedAt: "desc" as const }, take: 1,
        select: { admissionNumber: true, status: true, bed: { select: { bedNumber: true, ward: { select: { name: true } } } } },
      },
    } satisfies Prisma.PatientSelect;
    if (by === "id") where.patientNumber = { contains: term, mode: "insensitive" };
    else if (by === "phone") {
      const normalized = normalizePhone(term);
      if (!normalized) return NextResponse.json({ patients: [], total: 0 });
      const values = phoneLookupValues(term);
      where.OR = values.flatMap((value) => [
        { normalizedPhone: { contains: value } },
        { phone: { contains: value, mode: "insensitive" as const } },
      ]);
    }
    else if (by === "name") {
      where.OR = [
        { firstName: { contains: term, mode: "insensitive" } },
        { lastName: { contains: term, mode: "insensitive" } },
        { patientNumber: { contains: term, mode: "insensitive" } },
      ];
    } else {
      throw new ApiError(400, "Search must use name, id, or phone.", "INVALID_SEARCH");
    }

    const hasPagination = url.searchParams.has("page") || url.searchParams.has("pageSize");
    if (hasPagination) {
      const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
      const pageSize = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get("pageSize") ?? "20", 10) || 20));
      const [patients, total] = await Promise.all([
        prisma.patient.findMany({
          where,
          select: patientSearchSelect,
          orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { patientNumber: "asc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        prisma.patient.count({ where }),
      ]);
      return NextResponse.json({ patients: patients.map(toPatientSearchDto), total, page, pageSize });
    }

    const patients = await prisma.patient.findMany({
      where,
      include: patientInclude,
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { patientNumber: "asc" }],
      take: limit,
    });
    return NextResponse.json({     patients: patients.map((patient) => toPatientDtoForUser(patient, user)), total: patients.length });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  let attemptedPhone = "";
  let attemptedPatientType: "cash" | "hmo" | undefined;
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "patientRegistration");
    const input = await readJson(request, patientSchema);
    attemptedPhone = input.phone;
    attemptedPatientType = input.patientType;
    const age = (() => {
      const date = new Date(`${input.dob}T00:00:00.000Z`);
      const now = new Date();
      let value = now.getFullYear() - date.getUTCFullYear();
      if (now.getMonth() < date.getUTCMonth() || (now.getMonth() === date.getUTCMonth() && now.getDate() < date.getUTCDate())) value -= 1;
      return value;
    })();
    if (age < 0) throw new ApiError(400, "Date of birth cannot be in the future.", "INVALID_DATE_OF_BIRTH");
    if (age < 18 && (!input.guardian?.name || !input.guardian.phone)) {
      throw new ApiError(400, "Guardian name and phone are required for a minor patient.", "GUARDIAN_REQUIRED");
    }

    const normalizedPhone = normalizePhone(input.phone);
    if (!normalizedPhone) throw new ApiError(400, "Enter a valid phone number.", "INVALID_PHONE");
    const hmoPolicyNumber = optionalPatientText(input.hmoPolicyNumber);
    if (input.patientType === "hmo" && !hmoPolicyNumber) throw new ApiError(400, "Enter the HMO enrollee or policy ID.", "HMO_POLICY_REQUIRED");
    const phoneValues = phoneLookupValues(input.phone);
    const duplicate = await prisma.patient.findFirst({
      where: { normalizedPhone: { in: phoneValues }, patientType: input.patientType, archivedAt: null },
      select: { patientNumber: true, firstName: true, lastName: true },
    });
    if (duplicate) {
      throw new ApiError(409, `A ${input.patientType} patient with this phone number already exists (${duplicate.patientNumber} — ${duplicate.firstName} ${duplicate.lastName}).`, "DUPLICATE_PATIENT");
    }
    const differentTypeDuplicate = await prisma.patient.findFirst({
      where: { normalizedPhone: { in: phoneValues }, patientType: { not: input.patientType }, archivedAt: null },
      select: { patientNumber: true, patientType: true },
    });

    const hmoProviderName = optionalPatientText(input.hmoProvider);
    if (input.patientType === "hmo" && !hmoProviderName) {
      throw new ApiError(400, "Select an HMO provider.", "HMO_PROVIDER_REQUIRED");
    }
    const hmoProvider = input.patientType === "hmo"
      ? await prisma.hmoProvider.findFirst({ where: { name: { equals: hmoProviderName!, mode: "insensitive" }, isActive: true } })
      : null;
    if (input.patientType === "hmo" && !hmoProvider) {
      throw new ApiError(400, "Select an active HMO provider.", "INVALID_HMO_PROVIDER");
    }
    const staffCode = optionalPatientText(input.staffId);
    const staffUser = input.isStaff && staffCode
      ? await prisma.staffUser.findUnique({ where: { staffCode }, select: { id: true } })
      : null;
    if (input.isStaff && input.staffId && !staffUser) {
      throw new ApiError(400, "Select a valid staff member.", "INVALID_STAFF_MEMBER");
    }

    let patient: Prisma.PatientGetPayload<{ include: typeof patientInclude }> | null = null;
    for (let attempt = 0; attempt < 5 && !patient; attempt += 1) {
      try {
        patient = await prisma.$transaction(async (tx) => {
      await lockPatientIdentity(tx, normalizedPhone, input.patientType);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('patient-number-sequence', 0))`;
      const concurrentDuplicate = await tx.patient.findFirst({
        where: { normalizedPhone: { in: phoneValues }, patientType: input.patientType, archivedAt: null },
        select: { patientNumber: true, firstName: true, lastName: true },
      });
      if (concurrentDuplicate) {
        throw new ApiError(409, `A ${input.patientType} patient with this phone number already exists (${concurrentDuplicate.patientNumber} — ${concurrentDuplicate.firstName} ${concurrentDuplicate.lastName}).`, "DUPLICATE_PATIENT");
      }
      const nextNumber = await nextPatientNumber(tx);
      await tx.patientCounter.upsert({
        where: { id: "patient" },
        create: { id: "patient", value: nextNumber },
        update: { value: nextNumber },
      });
      const created = await createPatient(tx, {
          patientNumber: `P-${nextNumber}`,
          firstName: input.firstName,
          lastName: input.lastName,
          dateOfBirth: new Date(`${input.dob}T00:00:00.000Z`),
          gender: input.gender,
          phone: input.phone,
          normalizedPhone,
          email: optionalPatientText(input.email),
          address: optionalPatientText(input.address),
          patientType: input.patientType,
          hmoProviderId: hmoProvider?.id,
          hmoProviderLabel: input.patientType === "hmo" ? hmoProviderName : null,
          hmoPolicyNumber: input.patientType === "hmo" ? hmoPolicyNumber : null,
          medicalHistory: (input.medicalHistory ?? []) as Prisma.InputJsonValue,
          allergies: (input.allergies ?? []) as Prisma.InputJsonValue,
          isStaff: input.isStaff ?? false,
          isMinor: age < 18,
          staffUserId: staffUser?.id,
          guardianName: optionalPatientText(input.guardian?.name),
          guardianRelationship: optionalPatientText(input.guardian?.relationship),
          guardianPhone: optionalPatientText(input.guardian?.phone),
          guardianEmail: optionalPatientText(input.guardian?.email),
          guardianAddress: optionalPatientText(input.guardian?.address),
          salutation: optionalPatientText(input.salutation),
          maritalStatus: optionalPatientText(input.maritalStatus),
          religion: optionalPatientText(input.religion),
          nationality: input.nationality === undefined ? "Nigerian" : optionalPatientText(input.nationality),
          stateOfOrigin: optionalPatientText(input.stateOfOrigin),
          occupation: optionalPatientText(input.occupation),
          bloodGroup: optionalPatientText(input.bloodGroup),
          nextOfKinName: input.nextOfKin.fullName,
          nextOfKinPhone: input.nextOfKin.phone,
          nextOfKinAddress: optionalPatientText(input.nextOfKin.address),
          nextOfKinRelationship: optionalPatientText(input.nextOfKin.relationship),
          registeredById: actor.id,
      });
      await writeAudit({ actorId: actor.id, action: "patient.created", entityType: "patient", entityId: created.id, metadata: { patientNumber: created.patientNumber } }, tx);
      return created;
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          const target = error.meta?.target;
          const targetText = Array.isArray(target) ? target.join(",") : String(target ?? "unknown");
          if (targetText.toLowerCase().replaceAll("_", "").includes("patientnumber") && attempt < 4) {
            console.warn("Patient number unique conflict; retrying using the latest patient sequence.", { target: targetText, attempt: attempt + 1 });
            continue;
          }
        }
        throw error;
      }
    }
    if (!patient) throw new ApiError(409, "Unable to allocate a unique patient number. Please retry registration.", "PATIENT_NUMBER_CONFLICT");
    return NextResponse.json({
      patient: toPatientDto(patient),
      duplicateWarning: differentTypeDuplicate ? { patientId: differentTypeDuplicate.patientNumber, patientType: differentTypeDuplicate.patientType } : null,
    }, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      if (attemptedPhone && attemptedPatientType) {
        const values = phoneLookupValues(attemptedPhone);
        const duplicate = values.length ? await prisma.patient.findFirst({ where: { normalizedPhone: { in: values }, patientType: attemptedPatientType, archivedAt: null }, select: { patientNumber: true, firstName: true, lastName: true } }) : null;
        if (duplicate) return NextResponse.json({ error: `A ${attemptedPatientType} patient with this phone number already exists (${duplicate.patientNumber} — ${duplicate.firstName} ${duplicate.lastName}).`, code: "DUPLICATE_PATIENT" }, { status: 409 });
      }
      const target = error.meta?.target;
      const targetText = Array.isArray(target) ? target.join(",") : String(target ?? "");
      const field = targetText.toLowerCase().includes("patientnumber") || targetText.toLowerCase().includes("patient_number")
        ? "patientNumber"
        : targetText.toLowerCase().includes("staffuserid") || targetText.toLowerCase().includes("staff_user_id")
          ? "staffUserId"
          : targetText || "unknown";
      console.error("Patient registration P2002 unique constraint conflict", { target: targetText || "unknown", field });
      return NextResponse.json({ error: `Patient registration conflicts with the unique field: ${field}.`, code: "PATIENT_UNIQUE_CONFLICT", field, target: targetText || "unknown" }, { status: 409 });
    }
    return handleApiError(error);
  }
}
