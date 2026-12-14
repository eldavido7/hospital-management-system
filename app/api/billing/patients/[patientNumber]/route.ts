import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { billInclude, toBillDto } from "@/lib/server/billing";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

type Context = { params: Promise<{ patientNumber: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "patientBillingHistory");
    scheduleStaleAppointmentAndVisitSweep();
    const { patientNumber: patientKey } = await context.params;
    const patient = await prisma.patient.findFirst({
      where: { OR: [{ id: patientKey }, { patientNumber: patientKey }], archivedAt: null },
      select: { id: true, patientNumber: true, firstName: true, lastName: true, patientType: true },
    });
    if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
    const [bills, account] = await Promise.all([
      prisma.bill.findMany({
        where: { patientId: patient.id }, include: billInclude,
        orderBy: { createdAt: "desc" }, take: 100,
      }),
      prisma.patientAccount.findUnique({ where: { patientId: patient.id }, select: { balance: true } }),
    ]);
    return NextResponse.json({
      patient: { id: patient.patientNumber, name: `${patient.firstName} ${patient.lastName}`.trim(), patientType: patient.patientType },
      balance: Number(account?.balance ?? 0),
      bills: bills.map((bill) => toBillDto(bill)),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
