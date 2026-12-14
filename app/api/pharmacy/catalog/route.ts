import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import {
  listInventoryProducts,
  saveInventoryProduct,
} from "@/lib/server/pharmacy";
import { assertFeatureRole } from "@/lib/server/permissions";
import { prisma } from "@/lib/server/prisma";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

async function assertCatalogMutationRole(actor: Awaited<ReturnType<typeof requireUser>>, input: { code?: string; type: "medicine" | "consumable" | "vaccine" }) {
  const existing = input.code ? await prisma.inventoryProduct.findUnique({ where: { code: input.code }, select: { type: true } }) : null;
  assertFeatureRole(actor, input.type === "vaccine" || existing?.type === "vaccine" ? "vaccineManagement" : "inventoryManagement");
}

const productSchema = z.object({
  code: z.string().trim().min(1).max(100).optional(),
  type: z.enum(["medicine", "consumable", "vaccine"]),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  category: z.string().trim().max(100).optional(),
  dosage: z.string().trim().max(100).optional(),
  form: z.string().trim().max(100).optional(),
  price: z.number().finite().nonnegative(),
  active: z.boolean().optional(),
  minStockLevel: z.number().finite().nonnegative().optional(),
  reorderLevel: z.number().finite().nonnegative().optional(),
  totalRequiredDoses: z.number().int().positive().optional(),
  intervalDays: z.number().int().positive().optional(),
  governmentProvided: z.boolean().optional(),
  minimumAgeYears: z.number().int().nonnegative().optional(),
  maximumAgeYears: z.number().int().nonnegative().optional(),
  requiresWaterForInjection: z.boolean().optional(),
});

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inventoryCatalog");
    scheduleStaleAppointmentAndVisitSweep();
    const rawType = new URL(request.url).searchParams.get("type");
    const query = new URL(request.url).searchParams.get("q")?.trim();
    const type = rawType ? z.enum(["medicine", "consumable", "vaccine"]).parse(rawType) : undefined;
    if (query && query.length < 3) return NextResponse.json({ products: [] });
    return NextResponse.json({ products: await listInventoryProducts(type, query) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    const input = await readJson(request, productSchema);
    await assertCatalogMutationRole(actor, input);
    const product = await saveInventoryProduct(actor, input);
    return NextResponse.json({ product }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await requireUser();
    const input = await readJson(request, productSchema.extend({ code: z.string().trim().min(1).max(100) }));
    await assertCatalogMutationRole(actor, input);
    const product = await saveInventoryProduct(actor, input);
    return NextResponse.json({ product });
  } catch (error) {
    return handleApiError(error);
  }
}
