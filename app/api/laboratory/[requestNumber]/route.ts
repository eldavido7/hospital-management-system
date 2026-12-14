import { NextResponse } from "next/server";
import { ApiError, handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { labRequestInclude, toLabRequestDto } from "@/lib/server/laboratory";
import { assertFeatureRole } from "@/lib/server/permissions";
import { prisma } from "@/lib/server/prisma";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

type Context = { params: Promise<{ requestNumber: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "labWorkflow");
    scheduleStaleAppointmentAndVisitSweep();
    const { requestNumber } = await context.params;
    const request = await prisma.labRequest.findUnique({
      where: { requestNumber },
      include: labRequestInclude,
    });
    if (!request) throw new ApiError(404, "Laboratory request not found.", "LAB_REQUEST_NOT_FOUND");
    if (actor.role === "doctor" && request.visit?.doctor?.staffCode !== actor.staffCode) {
      throw new ApiError(403, "You are not assigned to this laboratory request.", "VISIT_NOT_ASSIGNED");
    }
    return NextResponse.json({ labRequest: toLabRequestDto(request) });
  } catch (error) {
    return handleApiError(error);
  }
}
