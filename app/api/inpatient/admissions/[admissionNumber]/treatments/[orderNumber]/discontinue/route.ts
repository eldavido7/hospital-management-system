import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { discontinueInpatientTreatment } from "@/lib/server/inpatient";

const schema = z.object({
  reason: z.string().trim().min(1).max(1000),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ admissionNumber: string; orderNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    if (!["doctor", "manager", "super_admin"].includes(actor.role)) {
      return NextResponse.json({ error: "Only a doctor, manager, or super-admin can discontinue ward medication.", code: "FORBIDDEN" }, { status: 403 });
    }
    const input = await readJson(request, schema);
    const { admissionNumber, orderNumber } = await context.params;
    return NextResponse.json({
      admission: await discontinueInpatientTreatment(actor, { ...input, admissionNumber, orderNumber }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
