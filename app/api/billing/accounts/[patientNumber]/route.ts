import { NextResponse } from "next/server";
import { ApiError, handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { getPatientAccount } from "@/lib/server/billing";

type Context = { params: Promise<{ patientNumber: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const user = await requireUser();
    assertFeatureRole(user, "patientBillingHistory");
    const { patientNumber } = await context.params;
    const account = await getPatientAccount(patientNumber);
    if (!account.patientName) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
    return NextResponse.json({ account });
  } catch (error) {
    return handleApiError(error);
  }
}
