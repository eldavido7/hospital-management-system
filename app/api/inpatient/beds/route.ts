import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { createInpatientBed } from "@/lib/server/inpatient";

const schema = z.object({
  wardId: z.string().trim().min(1).max(100),
  bedNumber: z.string().trim().min(1).max(50),
  type: z.string().trim().max(100).optional(),
  dailyRate: z.number().finite().nonnegative(),
  status: z.enum(["available", "maintenance", "cleaning"]).optional(),
});

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientAdministration");
    const input = await readJson(request, schema);
    return NextResponse.json({ bed: await createInpatientBed(actor, input) }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
