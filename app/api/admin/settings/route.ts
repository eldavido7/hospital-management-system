import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertAdminRole } from "@/lib/server/permissions";
import { toSettingsDto } from "@/lib/server/admin";
import { writeAudit } from "@/lib/server/audit";

const labelValueSchema = z.object({ value: z.string().trim().min(1).max(80), label: z.string().trim().min(1).max(120) });
const appointmentTypeSchema = z.object({
  value: z.string().trim().min(1).max(80), label: z.string().trim().min(1).max(120),
  category: z.string().trim().min(1).max(80), defaultFee: z.number().nonnegative().max(100_000_000),
  durationMinutes: z.number().int().positive().max(1440),
  routingTarget: z.enum(["doctor", "nursing", "diagnostic_only"]),
  defaultDepartmentCode: z.string().trim().max(80).optional(),
  bypassUpfrontPayment: z.boolean(), active: z.boolean(),
});
const shiftDefinitionSchema = z.object({
  code: z.string().trim().min(1).max(80), name: z.string().trim().min(1).max(120),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).or(z.literal("")),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).or(z.literal("")),
  crossesMidnight: z.boolean(), isOpenEnded: z.boolean(), graceMinutes: z.number().int().min(0).max(1440), active: z.boolean(),
});
const updateSchema = z.object({
  hospitalName: z.string().trim().min(1).max(180),
  address: z.string().trim().max(500),
  phone: z.string().trim().max(40),
  email: z.email().max(254),
  taxId: z.string().trim().max(100),
  consultationFee: z.number().nonnegative().max(100_000_000),
  generalMedicineFee: z.number().nonnegative().max(100_000_000),
  pediatricsFee: z.number().nonnegative().max(100_000_000),
  specialistFee: z.number().nonnegative().max(100_000_000),
  staffDiscount: z.number().min(0).max(100),
  autoBackup: z.boolean(),
  emailNotifications: z.boolean(),
  timezone: z.string().trim().min(1).max(80).default("Africa/Lagos"),
  consultationTypes: z.array(labelValueSchema).max(100),
  appointmentTimeSlots: z.array(z.string().trim().min(1).max(40)).max(100),
  appointmentTypes: z.array(appointmentTypeSchema).max(100),
  shiftDefinitions: z.array(shiftDefinitionSchema).max(30),
});

export async function GET() {
  try {
    const actor = await requireUser();
    assertAdminRole(actor);
    const settings = await prisma.hospitalSettings.findUnique({ where: { id: "default" } });
    if (!settings) {
      return NextResponse.json({ error: "Hospital settings have not been seeded.", code: "NOT_CONFIGURED" }, { status: 503 });
    }
    return NextResponse.json({ hospitalSettings: toSettingsDto(settings) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireUser();
    assertAdminRole(actor);
    const input = await readJson(request, updateSchema);
    const hospitalSettings = await prisma.$transaction(async (tx) => {
      const settings = await tx.hospitalSettings.upsert({
        where: { id: "default" },
        create: {
          id: "default",
          ...input,
          email: input.email.toLowerCase(),
        },
        update: {
          ...input,
          email: input.email.toLowerCase(),
        },
      });
      await writeAudit(
        {
          actorId: actor.id,
          action: "admin.hospital_settings.updated",
          entityType: "hospital_settings",
          entityId: "default",
          metadata: { changedFields: Object.keys(input) },
        },
        tx,
      );
      return settings;
    });

    return NextResponse.json({ hospitalSettings: toSettingsDto(hospitalSettings) });
  } catch (error) {
    return handleApiError(error);
  }
}
