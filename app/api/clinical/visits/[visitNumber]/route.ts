import { NextResponse } from "next/server";
import { ApiError, handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { clinicalVisitInclude, toClinicalVisitDto } from "@/lib/server/clinical";
import { assertFeatureRole } from "@/lib/server/permissions";
import { prisma } from "@/lib/server/prisma";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

type Context = { params: Promise<{ visitNumber: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "doctorQueue");
    scheduleStaleAppointmentAndVisitSweep();
    const { visitNumber } = await context.params;
    const visit = await prisma.visit.findUnique({
      where: { visitNumber },
      include: clinicalVisitInclude,
    });
    if (!visit) throw new ApiError(404, "Encounter not found.", "VISIT_NOT_FOUND");
    if (actor.role === "doctor" && visit.doctorId !== actor.id) {
      throw new ApiError(403, "You are not assigned to this encounter.", "VISIT_NOT_ASSIGNED");
    }
    return NextResponse.json({ visit: toClinicalVisitDto(visit) });
  } catch (error) {
    return handleApiError(error);
  }
}
