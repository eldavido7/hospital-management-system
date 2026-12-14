import { NextResponse } from "next/server";
import { Prisma } from "@/lib/generated/prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { lockPatientIdentity, normalizePhone, patientInclude, toPatientDto, toPatientSearchDto } from "@/lib/server/patients";
import { writeAudit } from "@/lib/server/audit";

const patientSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  dob: z.iso.date(),
  gender: z.enum(["Male", "Female", "Other"]),
  phone: z.string().trim().min(1).max(40),
  email: z.email().max(254).or(z.literal("")).optional(),
  address: z.string().trim().max(500).optional(),
  patientType: z.enum(["cash", "hmo"]),
  hmoProvider: z.string().trim().optional(),
  hmoPolicyNumber: z.string().trim().max(100).optional(),
  medicalHistory: z.array(z.string().trim().max(500)).max(100).optional(),
  allergies: z.array(z.string().trim().max(250)).max(100).optional(),
  isStaff: z.boolean().optional(),
  isMinor: z.boolean().optional(),
  staffId: z.string().optional(),
  guardian: z.object({
    name: z.string().trim().max(160),
    relationship: z.string().trim().max(80),
    phone: z.string().trim().max(40),
    email: z.email().max(254).or(z.literal("")).optional(),
    address: z.string().trim().max(500).optional(),
  }).optional(),
  salutation: z.string().trim().max(30).optional(),
  maritalStatus: z.string().trim().max(50).optional(),
  religion: z.string().trim().max(80).optional(),
  nationality: z.string().trim().max(80).optional(),
  stateOfOrigin: z.string().trim().max(80).optional(),
  occupation: z.string().trim().max(100).optional(),
  bloodGroup: z.string().trim().max(10).optional(),
  nextOfKin: z.object({
    fullName: z.string().trim().min(1).max(160),
    phone: z.string().trim().min(1).max(40),
    address: z.string().trim().max(500).optional(),
    relationship: z.string().trim().max(80).optional(),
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
      where.normalizedPhone = { contains: normalized };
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
    return NextResponse.json({ patients: patients.map(toPatientDto), total: patients.length });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "patientRegistration");
    const input = await readJson(request, patientSchema);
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
    const duplicate = await prisma.patient.findFirst({
      where: { normalizedPhone, patientType: input.patientType, archivedAt: null },
      select: { patientNumber: true },
    });
    if (duplicate) {
      throw new ApiError(409, `A ${input.patientType} patient with this phone number already exists (ID: ${duplicate.patientNumber}).`, "DUPLICATE_PATIENT");
    }
    const differentTypeDuplicate = await prisma.patient.findFirst({
      where: { normalizedPhone, patientType: { not: input.patientType }, archivedAt: null },
      select: { patientNumber: true, patientType: true },
    });

    if (input.patientType === "hmo" && !input.hmoProvider) {
      throw new ApiError(400, "Select an HMO provider.", "HMO_PROVIDER_REQUIRED");
    }
    const hmoProvider = input.patientType === "hmo"
      ? await prisma.hmoProvider.findFirst({ where: { name: { equals: input.hmoProvider, mode: "insensitive" }, isActive: true } })
      : null;
    if (input.patientType === "hmo" && !hmoProvider) {
      throw new ApiError(400, "Select an active HMO provider.", "INVALID_HMO_PROVIDER");
    }
    const staffUser = input.isStaff && input.staffId
      ? await prisma.staffUser.findUnique({ where: { staffCode: input.staffId }, select: { id: true } })
      : null;
    if (input.isStaff && input.staffId && !staffUser) {
      throw new ApiError(400, "Select a valid staff member.", "INVALID_STAFF_MEMBER");
    }

    const patient = await prisma.$transaction(async (tx) => {
      await lockPatientIdentity(tx, normalizedPhone, input.patientType);
      const concurrentDuplicate = await tx.patient.findFirst({
        where: { normalizedPhone, patientType: input.patientType, archivedAt: null },
        select: { patientNumber: true },
      });
      if (concurrentDuplicate) {
        throw new ApiError(409, `A ${input.patientType} patient with this phone number already exists (ID: ${concurrentDuplicate.patientNumber}).`, "DUPLICATE_PATIENT");
      }
      const counter = await tx.patientCounter.upsert({
        where: { id: "patient" },
        create: { id: "patient", value: 1001 },
        update: { value: { increment: 1 } },
      });
      const created = await tx.patient.create({
        data: {
          patientNumber: `P-${counter.value}`,
          firstName: input.firstName,
          lastName: input.lastName,
          dateOfBirth: new Date(`${input.dob}T00:00:00.000Z`),
          gender: input.gender,
          phone: input.phone,
          normalizedPhone,
          email: input.email ?? "",
          address: input.address ?? "",
          patientType: input.patientType,
          hmoProviderId: hmoProvider?.id,
          hmoProviderLabel: input.patientType === "hmo" ? input.hmoProvider || null : null,
          hmoPolicyNumber: input.hmoPolicyNumber || null,
          medicalHistory: (input.medicalHistory ?? []) as Prisma.InputJsonValue,
          allergies: (input.allergies ?? []) as Prisma.InputJsonValue,
          isStaff: input.isStaff ?? false,
          isMinor: age < 18,
          staffUserId: staffUser?.id,
          guardianName: input.guardian?.name || null,
          guardianRelationship: input.guardian?.relationship || null,
          guardianPhone: input.guardian?.phone || null,
          guardianEmail: input.guardian?.email || null,
          guardianAddress: input.guardian?.address || null,
          salutation: input.salutation ?? "",
          maritalStatus: input.maritalStatus ?? "",
          religion: input.religion ?? "",
          nationality: input.nationality ?? "Nigerian",
          stateOfOrigin: input.stateOfOrigin ?? "",
          occupation: input.occupation ?? "",
          bloodGroup: input.bloodGroup ?? "",
          nextOfKinName: input.nextOfKin.fullName,
          nextOfKinPhone: input.nextOfKin.phone,
          nextOfKinAddress: input.nextOfKin.address ?? "",
          nextOfKinRelationship: input.nextOfKin.relationship ?? "",
          registeredById: actor.id,
        },
        include: patientInclude,
      });
      await writeAudit({ actorId: actor.id, action: "patient.created", entityType: "patient", entityId: created.id, metadata: { patientNumber: created.patientNumber } }, tx);
      return created;
    });
    return NextResponse.json({
      patient: toPatientDto(patient),
      duplicateWarning: differentTypeDuplicate ? { patientId: differentTypeDuplicate.patientNumber, patientType: differentTypeDuplicate.patientType } : null,
    }, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "A patient with this phone number and patient type already exists.", code: "DUPLICATE_PATIENT" }, { status: 409 });
    }
    return handleApiError(error);
  }
}
