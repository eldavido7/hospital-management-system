import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { listVaccinationOrders, scheduleVaccination } from "@/lib/server/vaccinations";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

const scheduleSchema = z.object({
  patientNumber: z.string().trim().min(1).max(100),
  vaccineCode: z.string().trim().min(1).max(100),
  doseType: z.enum(["initial", "review", "subsequent", "one_off"]),
  date: z.iso.date(),
  time: z.string().regex(/^\d{1,2}:[0-5]\d\s*(AM|PM)$/i),
  notes: z.string().trim().max(1000).optional(),
  idempotencyKey: z.uuid(),
});

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    if (actor.role === "hmo_desk") assertFeatureRole(actor, "hmoDesk");
    else if (actor.role === "vitals") assertFeatureRole(actor, "vaccinationReview");
    else assertFeatureRole(actor, "vaccinations");
    scheduleStaleAppointmentAndVisitSweep();
    const rawStatus = new URL(request.url).searchParams.get("status");
    const status = actor.role === "registration" ? "scheduled" as const : rawStatus
      ? z.enum(["scheduled", "awaiting_review", "awaiting_payment", "awaiting_authorization", "authorized", "in_progress", "deferred", "completed"]).parse(rawStatus)
      : undefined;
    return NextResponse.json({ vaccinations: await listVaccinationOrders(actor, status) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "vaccinationScheduling");
    const input = await readJson(request, scheduleSchema);
    const vaccination = await scheduleVaccination(actor, input);
    return NextResponse.json({ vaccination }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
