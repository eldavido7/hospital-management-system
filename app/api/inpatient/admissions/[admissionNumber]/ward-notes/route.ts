import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { recordWardNote } from "@/lib/server/inpatient";

const schema = z.object({
  category: z.enum(["DOCTOR_ROUND", "NURSING_MORNING", "NURSING_AFTERNOON", "NURSING_NIGHT", "INCIDENT_PROCEDURE"]),
  note: z.string().trim().min(1).max(5000),
});

type Context = { params: Promise<{ admissionNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    const input = await readJson(request, schema);
    assertFeatureRole(
      actor,
      input.category === "DOCTOR_ROUND"
        ? "inpatientDoctor"
        : "inpatientNursing",
    );
    const { admissionNumber } = await context.params;
    return NextResponse.json({ admission: await recordWardNote(actor, { ...input, admissionNumber }) });
  } catch (error) {
    return handleApiError(error);
  }
}
