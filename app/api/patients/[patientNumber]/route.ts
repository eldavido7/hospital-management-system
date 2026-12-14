import { NextResponse } from "next/server";
import { Prisma } from "@/lib/generated/prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { lockPatientIdentity, normalizePhone, phoneLookupValues, patientClinicalInclude, patientInclude, toPatientClinicalDto, toPatientDto, toPatientDtoForUser } from "@/lib/server/patients";
import { writeAudit } from "@/lib/server/audit";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

const updateSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  dob: z.iso.date().optional(),
  age: z.number().int().min(0).max(130).optional(),
  gender: z.enum(["Male", "Female", "Other"]).optional(),
  phone: z.string().trim().min(1).max(40).optional(),
  email: z.email().max(254).or(z.literal("")).optional(),
  address: z.string().trim().max(500).optional(),
  patientType: z.enum(["cash", "hmo"]).optional(),
  hmoProvider: z.string().trim().optional(),
  hmoPolicyNumber: z.string().trim().max(100).optional(),
  medicalHistory: z.array(z.string().trim().max(500)).max(100).optional(),
  allergies: z.array(z.string().trim().max(250)).max(100).optional(),
  isStaff: z.boolean().optional(),
  isMinor: z.boolean().optional(),
  staffId: z.string().optional(),
  guardian: z.object({
    name: z.string().trim().max(160), relationship: z.string().trim().max(80),
    phone: z.string().trim().max(40), email: z.email().max(254).or(z.literal("")).optional(),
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
    fullName: z.string().trim().min(1).max(160), phone: z.string().trim().min(1).max(40),
    address: z.string().trim().max(500).optional(), relationship: z.string().trim().max(80).optional(),
  }).optional(),
});

type Context = { params: Promise<{ patientNumber: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const user = await requireUser();
    assertFeatureRole(user, "patientSearch");
    scheduleStaleAppointmentAndVisitSweep();
    const { patientNumber: patientKey } = await context.params;
    if (["super_admin", "manager", "doctor", "vitals", "lab", "pharmacist", "injection_room", "hmo_desk", "hmo_admin", "records_officer"].includes(user.role)) {
      const clinicalPatient = await prisma.patient.findFirst({
        where: { OR: [{ id: patientKey }, { patientNumber: patientKey }], archivedAt: null },
        include: patientClinicalInclude,
      });
      if (!clinicalPatient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
      return NextResponse.json({ patient: toPatientClinicalDto(clinicalPatient, user) });
    }
    const patient = await prisma.patient.findFirst({
      where: { OR: [{ id: patientKey }, { patientNumber: patientKey }], archivedAt: null },
      include: patientInclude,
    });
    if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
    return NextResponse.json({ patient: toPatientDtoForUser(patient, user) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "patientRecordMaintenance");
    const { patientNumber } = await context.params;
    const input = await readJson(request, updateSchema);
    const existing = await prisma.patient.findFirst({ where: { patientNumber, archivedAt: null } });
    if (!existing) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");

    let dateOfBirth = input.dob ? new Date(`${input.dob}T00:00:00.000Z`) : existing.dateOfBirth;
    if (input.age !== undefined && input.dob === undefined) {
      const now = new Date();
      let birthYear = now.getFullYear() - input.age;
      if (now.getMonth() < dateOfBirth.getUTCMonth() || (now.getMonth() === dateOfBirth.getUTCMonth() && now.getDate() < dateOfBirth.getUTCDate())) birthYear -= 1;
      const month = dateOfBirth.getUTCMonth();
      const day = dateOfBirth.getUTCDate();
      dateOfBirth = new Date(Date.UTC(birthYear, month, day));
      if (dateOfBirth.getUTCMonth() !== month) dateOfBirth = new Date(Date.UTC(birthYear, month + 1, 0));
    }
    const today = new Date();
    let age = today.getFullYear() - dateOfBirth.getUTCFullYear();
    if (today.getMonth() < dateOfBirth.getUTCMonth() || (today.getMonth() === dateOfBirth.getUTCMonth() && today.getDate() < dateOfBirth.getUTCDate())) age -= 1;
    if (age < 0) throw new ApiError(400, "Date of birth cannot be in the future.", "INVALID_DATE_OF_BIRTH");
    const guardian = input.guardian;
    const isMinor = age < 18;
    if (isMinor && (!(guardian?.name || existing.guardianName) || !(guardian?.phone || existing.guardianPhone))) {
      throw new ApiError(400, "Guardian name and phone are required for a minor patient.", "GUARDIAN_REQUIRED");
    }

    const nextType = input.patientType ?? existing.patientType;
    const nextProviderName = input.hmoProvider;
    const provider = nextType === "hmo" && nextProviderName
      ? await prisma.hmoProvider.findFirst({ where: { name: { equals: nextProviderName, mode: "insensitive" }, isActive: true } })
      : undefined;
    if (nextType === "hmo" && nextProviderName && !provider) {
      throw new ApiError(400, "Select an active HMO provider.", "INVALID_HMO_PROVIDER");
    }
    if (nextType === "hmo" && input.patientType === "hmo" && !nextProviderName && !existing.hmoProviderId) {
      throw new ApiError(400, "Select an HMO provider.", "HMO_PROVIDER_REQUIRED");
    }
    const providerId = nextType === "hmo" ? (provider?.id ?? (input.patientType === undefined && !nextProviderName ? existing.hmoProviderId : null)) : null;

    let staffUserId = existing.staffUserId;
    if (input.isStaff === false) staffUserId = null;
    else if (input.staffId) {
      const staff = await prisma.staffUser.findUnique({ where: { staffCode: input.staffId }, select: { id: true } });
      if (!staff) throw new ApiError(400, "Select a valid staff member.", "INVALID_STAFF_MEMBER");
      staffUserId = staff.id;
    }

    const phone = input.phone ?? existing.phone;
    const normalizedPhone = normalizePhone(phone);
    if (!normalizedPhone) throw new ApiError(400, "Enter a valid phone number.", "INVALID_PHONE");
    const phoneValues = phoneLookupValues(phone);
    const hmoProviderUpdate = nextType !== existing.patientType
      ? providerId ? { connect: { id: providerId } } : { disconnect: true }
      : nextProviderName && providerId ? { connect: { id: providerId } } : undefined;
    const staffUserUpdate = input.isStaff === false
      ? { disconnect: true }
      : input.staffId && staffUserId ? { connect: { id: staffUserId } } : undefined;
    const updated = await prisma.$transaction(async (tx) => {
      if (phone !== existing.phone || nextType !== existing.patientType) {
        await lockPatientIdentity(tx, normalizedPhone, nextType);
        const duplicate = await tx.patient.findFirst({ where: { id: { not: existing.id }, normalizedPhone: { in: phoneValues }, patientType: nextType, archivedAt: null }, select: { patientNumber: true, firstName: true, lastName: true } });
        if (duplicate) throw new ApiError(409, `A ${nextType} patient with this phone number already exists (${duplicate.patientNumber} — ${duplicate.firstName} ${duplicate.lastName}).`, "DUPLICATE_PATIENT");
      }
      const record = await tx.patient.update({
        where: { id: existing.id },
        data: {
          firstName: input.firstName,
          lastName: input.lastName,
          dateOfBirth: input.dob || input.age !== undefined ? dateOfBirth : undefined,
          gender: input.gender,
          phone: input.phone,
          normalizedPhone: input.phone ? normalizedPhone : undefined,
          email: input.email,
          address: input.address,
          patientType: input.patientType,
          hmoProvider: hmoProviderUpdate,
          hmoProviderLabel: nextType === "hmo" ? (nextProviderName ?? existing.hmoProviderLabel) : null,
          hmoPolicyNumber: input.hmoPolicyNumber,
          medicalHistory: input.medicalHistory as Prisma.InputJsonValue | undefined,
          allergies: input.allergies as Prisma.InputJsonValue | undefined,
          isStaff: input.isStaff,
          isMinor,
          staffUser: staffUserUpdate,
          guardianName: guardian?.name,
          guardianRelationship: guardian?.relationship,
          guardianPhone: guardian?.phone,
          guardianEmail: guardian?.email,
          guardianAddress: guardian?.address,
          salutation: input.salutation,
          maritalStatus: input.maritalStatus,
          religion: input.religion,
          nationality: input.nationality,
          stateOfOrigin: input.stateOfOrigin,
          occupation: input.occupation,
          bloodGroup: input.bloodGroup,
          nextOfKinName: input.nextOfKin?.fullName,
          nextOfKinPhone: input.nextOfKin?.phone,
          nextOfKinAddress: input.nextOfKin?.address,
          nextOfKinRelationship: input.nextOfKin?.relationship,
        },
        include: patientInclude,
      });
      await writeAudit({ actorId: actor.id, action: "patient.updated", entityType: "patient", entityId: existing.id, metadata: { patientNumber, fields: Object.keys(input) } }, tx);
      return record;
    });
    return NextResponse.json({ patient: toPatientDto(updated) });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "A unique patient record conflict occurred. Please retry or contact an administrator if it persists.", code: "PATIENT_UNIQUE_CONFLICT" }, { status: 409 });
    }
    return handleApiError(error);
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "patientRecordMaintenance");
    const { patientNumber } = await context.params;
    const patient = await prisma.patient.findFirst({ where: { patientNumber, archivedAt: null } });
    if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
    await prisma.$transaction(async (tx) => {
      await tx.patient.update({ where: { id: patient.id }, data: { archivedAt: new Date() } });
      await writeAudit({ actorId: actor.id, action: "patient.archived", entityType: "patient", entityId: patient.id, metadata: { patientNumber } }, tx);
    });
    return NextResponse.json({ success: true, archived: true });
  } catch (error) {
    return handleApiError(error);
  }
}
