import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { listAvailablePrescriptions } from "@/lib/server/pharmacy";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

export async function GET() {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "pharmacy");
    scheduleStaleAppointmentAndVisitSweep();
    const prescriptions = await listAvailablePrescriptions();
    return NextResponse.json({ prescriptions });
  } catch (error) {
    return handleApiError(error);
  }
}
