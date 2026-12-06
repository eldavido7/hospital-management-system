import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { saveLabCatalogTest } from "@/lib/server/laboratory";
import { assertFeatureRole } from "@/lib/server/permissions";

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

type Context = { params: Promise<{ testCode: string }> };

export async function PUT(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "settings");
    const { testCode } = await context.params;
    const input = await readJson(request, testSchema);
    const test = await saveLabCatalogTest(actor, { ...input, testCode });
    return NextResponse.json({ test });
  } catch (error) {
    return handleApiError(error);
  }
}
