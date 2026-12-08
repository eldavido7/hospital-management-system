import { NextResponse } from "next/server";
import { Prisma } from "@/lib/generated/prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { billInclude, payBillInTransaction, toBillDto } from "@/lib/server/billing";

const paymentSchema = z.object({
  method: z.enum(["cash", "card", "transfer", "balance"]),
  reference: z.string().trim().max(100).optional(),
  doseAllocations: z.array(z.object({
    itemId: z.string().trim().min(1).max(100),
    doses: z.number().int().positive(),
  })).min(1).max(100).optional(),
  idempotencyKey: z.uuid(),
}).superRefine((value, context) => {
  if ((value.method === "card" || value.method === "transfer") && !value.reference) {
    context.addIssue({ code: "custom", path: ["reference"], message: "A reference is required for card and transfer payments." });
  }
});

type Context = { params: Promise<{ billNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "billing");
    const { billNumber } = await context.params;
    const input = await readJson(request, paymentSchema);
    try {
      const bill = await prisma.$transaction((tx) => payBillInTransaction(tx, {
        billNumber,
        method: input.method,
        reference: input.reference,
        idempotencyKey: input.idempotencyKey,
        actorId: actor.id,
        doseAllocations: input.doseAllocations,
      }));
      return NextResponse.json({ bill: toBillDto(bill) });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const previous = await prisma.billPayment.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
          include: { bill: true, medicationDoseAllocations: true },
        });
        if (previous?.billId) {
          if (
            previous.bill.billNumber !== billNumber ||
            previous.method !== input.method ||
            previous.externalReference !== (input.reference?.trim() || null)
            || JSON.stringify(previous.medicationDoseAllocations.map(({ itemId, doses }) => ({ itemId, doses })).sort((a, b) => a.itemId.localeCompare(b.itemId))) !== JSON.stringify((input.doseAllocations ?? []).map(({ itemId, doses }) => ({ itemId, doses })).sort((a, b) => a.itemId.localeCompare(b.itemId)))
          ) {
            throw new ApiError(409, "This payment request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
          }
          const bill = await prisma.bill.findUniqueOrThrow({ where: { id: previous.billId }, include: billInclude });
          return NextResponse.json({ bill: toBillDto(bill) });
        }
      }
      throw error;
    }
  } catch (error) {
    return handleApiError(error);
  }
}
