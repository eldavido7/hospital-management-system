import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { updateInpatientBed } from "@/lib/server/inpatient";

const schema = z.object({
  bedNumber: z.string().trim().min(1).max(50).optional(),
  type: z.string().trim().max(100).optional(),
  dailyRate: z.number().finite().nonnegative().optional(),
  status: z.enum(["available", "maintenance", "cleaning"]).optional(),
  reason: z.string().trim().max(300).optional(),
}).superRefine((input, context) => {
  const hasStructuralChange =
    input.bedNumber !== undefined ||
    input.type !== undefined ||
    input.dailyRate !== undefined;
  if (!hasStructuralChange && input.status === undefined) {
    context.addIssue({ code: "custom", message: "Provide a bed configuration or status change." });
  }
  if (input.status === "maintenance" && (!input.reason || input.reason.length < 3)) {
    context.addIssue({ code: "custom", path: ["reason"], message: "Enter a short reason when setting a bed to maintenance." });
  }
});

type Context = { params: Promise<{ bedId: string }> };

export async function PATCH(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    const input = await readJson(request, schema);
    const hasStructuralChange =
      input.bedNumber !== undefined ||
      input.type !== undefined ||
      input.dailyRate !== undefined;
    assertFeatureRole(
      actor,
      hasStructuralChange ? "inpatientStructure" : "inpatientBedOperations",
    );
    const { bedId } = await context.params;
    return NextResponse.json({ bed: await updateInpatientBed(actor, { ...input, bedId }) });
  } catch (error) {
    return handleApiError(error);
  }
}
