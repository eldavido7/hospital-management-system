import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { listLabRequests, parseLabRequestsQuery } from "@/lib/server/laboratory";
import { assertFeatureRole } from "@/lib/server/permissions";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "labWorkflow");
    scheduleStaleAppointmentAndVisitSweep();
    const query = parseLabRequestsQuery(new URL(request.url).searchParams);
    return NextResponse.json(await listLabRequests(actor, query));
  } catch (error) {
    return handleApiError(error);
  }
}
