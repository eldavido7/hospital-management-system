import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { listLabCatalog, saveLabCatalogTest } from "@/lib/server/laboratory";
import { assertFeatureRole } from "@/lib/server/permissions";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

const testSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000),
  category: z.string().trim().min(1).max(100),
  price: z.number().positive().max(100000000),
  active: z.boolean(),
  ranges: z.array(z.object({
    name: z.string().trim().min(1).max(200),
    normalRange: z.string().trim().max(200),
    unit: z.string().trim().max(50).nullable().optional(),
    category: z.string().trim().max(100),
  })).max(100),
});

export async function GET() {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "labWorkflow");
    scheduleStaleAppointmentAndVisitSweep();
    return NextResponse.json({ tests: await listLabCatalog() });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "settings");
    const input = await readJson(request, testSchema);
    const test = await saveLabCatalogTest(actor, input);
    return NextResponse.json({ test }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
