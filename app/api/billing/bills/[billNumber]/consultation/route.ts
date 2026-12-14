import { NextResponse } from "next/server";
import { Prisma } from "@/lib/generated/prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { changeConsultationInTransaction, getConsultationChangeContext } from "@/lib/server/billing";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

const changeSchema = z.object({
  doctorId: z.string().trim().min(1),
  consultationType: z.string().trim().min(1).max(80),
  idempotencyKey: z.uuid(),
});
type Context = { params: Promise<{ billNumber: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "appointments");
    scheduleStaleAppointmentAndVisitSweep();
    const { billNumber } = await context.params;
    const contextData = await getConsultationChangeContext(billNumber);
    return NextResponse.json(contextData);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "appointments");
    const { billNumber } = await context.params;
    const input = await readJson(request, changeSchema);
    try {
      const bill = await prisma.$transaction((tx) => changeConsultationInTransaction(tx, {
        billNumber, doctorCode: input.doctorId, consultationType: input.consultationType,
        actorId: actor.id, idempotencyKey: input.idempotencyKey,
      }));
      return NextResponse.json(await getConsultationChangeContext(bill.billNumber));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const appointment = await prisma.appointment.findFirst({
          where: { consultationChangeKey: input.idempotencyKey },
          include: { visit: true, doctor: { select: { staffCode: true } } },
        });
        if (appointment?.visit) {
          if (appointment.doctor?.staffCode !== input.doctorId || appointment.consultationType !== input.consultationType) {
            throw new ApiError(409, "This request key was already used for a different consultation change.", "IDEMPOTENCY_KEY_REUSED");
          }
          const bill = await prisma.bill.findFirst({ where: { visitId: appointment.visit.id, type: "consultation", status: { in: ["pending", "paid"] } }, orderBy: { createdAt: "desc" }, select: { billNumber: true } });
          if (bill) return NextResponse.json(await getConsultationChangeContext(bill.billNumber));
        }
      }
      throw error;
    }
  } catch (error) {
    return handleApiError(error);
  }
}
