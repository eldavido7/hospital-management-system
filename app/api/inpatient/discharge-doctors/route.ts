import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { listActiveDischargeDoctors } from "@/lib/server/inpatient";

export async function GET() {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientDischargeInitiation");
    return NextResponse.json({ doctors: await listActiveDischargeDoctors() });
  } catch (error) {
    return handleApiError(error);
  }
}
