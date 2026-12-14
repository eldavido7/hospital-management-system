import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { createMedicationOrder, listMedicationOrders } from "@/lib/server/pharmacy";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

const orderSchema = z.object({
  visitNumber: z.string().trim().min(1).max(100),
  admissionNumber: z.string().trim().max(100).optional(),
  visitPrescriptionId: z.string().trim().min(1).max(100),
  items: z.array(z.object({
    productId: z.string().trim().min(1).max(100),
    quantity: z.number().finite().positive(),
    dosage: z.string().trim().max(200).optional(),
    route: z.string().trim().max(100).optional(),
    frequency: z.string().trim().max(200).optional(),
    duration: z.string().trim().max(200).optional(),
    notes: z.string().trim().max(1000).optional(),
    dosesOrdered: z.number().int().positive().optional(),
    bundleForProductId: z.string().trim().min(1).max(100).optional(),
    consumableRole: z.enum(["syringe", "water_for_injection", "cannula"]).optional(),
  })).min(1).max(100),
  idempotencyKey: z.uuid(),
});

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "pharmacyOrders");
    scheduleStaleAppointmentAndVisitSweep();
    const rawStatus = new URL(request.url).searchParams.get("status");
    const status = rawStatus
      ? z.enum(["awaiting_payment", "awaiting_authorization", "authorization_denied", "authorized", "in_progress", "partially_fulfilled", "completed"]).parse(rawStatus)
      : undefined;
    return NextResponse.json({ orders: await listMedicationOrders(actor, status) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "pharmacy");
    const input = await readJson(request, orderSchema);
    const order = await createMedicationOrder(actor, input);
    return NextResponse.json({ order }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
