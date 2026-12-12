import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assignVisit } from "@/lib/server/clinical";
import { assertFeatureRole } from "@/lib/server/permissions";

const assignmentSchema = z.object({
  doctorId: z.string().trim().min(1),
  reason: z.string().trim().max(500).optional(),
});

type Context = { params: Promise<{ visitNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "visitAssignment");
    const { visitNumber } = await context.params;
    const input = await readJson(request, assignmentSchema);
    const visit = await assignVisit(actor, {
      visitNumber,
      doctorStaffCode: input.doctorId,
      reason: input.reason,
    });
    return NextResponse.json({ visit });
  } catch (error) {
    return handleApiError(error);
  }
}
