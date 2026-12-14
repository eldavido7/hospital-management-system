import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { getPatientAccount } from "@/lib/server/billing";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

type Context = { params: Promise<{ patientNumber: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const user = await requireUser();
    assertFeatureRole(user, "patientBillingHistory");
    scheduleStaleAppointmentAndVisitSweep();
    const { patientNumber } = await context.params;
    const account = await getPatientAccount(patientNumber);
    return NextResponse.json({ ...account, account });
  } catch (error) {
    return handleApiError(error);
  }
}
