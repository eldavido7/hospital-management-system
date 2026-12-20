import { NextResponse } from "next/server";
import { Prisma } from "@/lib/generated/prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { billInclude, createDepositInTransaction, toBillDto } from "@/lib/server/billing";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

const depositSchema = z.object({
  patientNumber: z.string().trim().min(1),
  admissionNumber: z.string().trim().min(1).max(100).optional(),
  amount: z.number().finite().positive().max(100_000_000),
  method: z.enum(["cash", "card", "transfer"]),
  reference: z.string().trim().max(100).optional(),
  idempotencyKey: z.uuid(),
}).superRefine((value, context) => {
  if ((value.method === "card" || value.method === "transfer") && !value.reference) {
    context.addIssue({ code: "custom", path: ["reference"], message: "A reference is required for card and transfer deposits." });
  }
});

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "billing");
    const input = await readJson(request, depositSchema);
    try {
      const bill = await prisma.$transaction((tx) => createDepositInTransaction(tx, {
        ...input,
        actorId: actor.id,
      }));
      return NextResponse.json({ bill: toBillDto(bill) }, { status: 201 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const previous = await prisma.patientAccountTransaction.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
          include: {
            bill: true,
            account: { include: { patient: { select: { patientNumber: true } } } },
            payment: true,
          },
        });
        const amount = new Prisma.Decimal(input.amount).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        if (
          previous?.type === "deposit_credit" &&
          previous.bill &&
          previous.payment &&
          previous.account.patient.patientNumber === input.patientNumber &&
          previous.bill.subtotal.equals(amount) &&
          previous.payment.method === input.method &&
          previous.payment.externalReference === (input.reference?.trim() || null) &&
          (!input.admissionNumber || previous.reason === `Deposit to patient account (${previous.bill.billNumber}) for admission ${input.admissionNumber}`)
        ) {
          const bill = await prisma.bill.findUniqueOrThrow({ where: { id: previous.bill.id }, include: billInclude });
          return NextResponse.json({ bill: toBillDto(bill) }, { status: 200 });
        }
      }
      throw error;
    }
  } catch (error) {
    return handleApiError(error);
  }
}

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "billing");
    scheduleStaleAppointmentAndVisitSweep();
    const url = new URL(request.url);
    const patientNumber = url.searchParams.get("patientNumber")?.trim();
    if (!patientNumber) throw new ApiError(400, "Patient number is required.", "PATIENT_REQUIRED");
    const patient = await prisma.patient.findFirst({
      where: { patientNumber, archivedAt: null, patientType: "cash" },
      select: { id: true, patientNumber: true, firstName: true, lastName: true },
    });
    if (!patient) throw new ApiError(404, "Cash patient not found.", "PATIENT_NOT_FOUND");
    const account = await prisma.patientAccount.findUnique({ where: { patientId: patient.id } });
    return NextResponse.json({
      patient: { patientNumber: patient.patientNumber, name: `${patient.firstName} ${patient.lastName}`.trim() },
      balance: Number(account?.balance ?? 0),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
