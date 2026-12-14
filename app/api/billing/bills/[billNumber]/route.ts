import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { billInclude, cancelBillInTransaction, toBillDto } from "@/lib/server/billing";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

const commandSchema = z.object({
  action: z.literal("cancel"),
  reason: z.string().trim().min(3).max(500),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ billNumber: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const user = await requireUser();
    assertFeatureRole(user, "billing");
    scheduleStaleAppointmentAndVisitSweep();
    const { billNumber } = await context.params;
    const bill = await prisma.bill.findUnique({ where: { billNumber }, include: billInclude });
    if (!bill) throw new ApiError(404, "Bill not found.", "BILL_NOT_FOUND");
    const settings = await prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { staffDiscount: true } });
    return NextResponse.json({ bill: toBillDto(bill, settings?.staffDiscount) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "billing");
    const { billNumber } = await context.params;
    const input = await readJson(request, commandSchema);
    const bill = await prisma.$transaction((tx) => cancelBillInTransaction(tx, {
      billNumber,
      reason: input.reason,
      actorId: actor.id,
      idempotencyKey: input.idempotencyKey,
    }));
    const detailed = await prisma.bill.findUniqueOrThrow({ where: { id: bill.id }, include: billInclude });
    return NextResponse.json({ bill: toBillDto(detailed) });
  } catch (error) {
    return handleApiError(error);
  }
}
