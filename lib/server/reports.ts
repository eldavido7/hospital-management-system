import "server-only";

import { Prisma } from "@/lib/generated/prisma/client";
import { ApiError } from "@/lib/server/api";
import { parseHospitalDateTime } from "@/lib/server/appointments";
import { prisma } from "@/lib/server/prisma";

export type ReportRange = { from: string; to: string };

async function reportRange(range: ReportRange) {
  const settings = await prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { timezone: true } });
  const timezone = settings?.timezone ?? "Africa/Lagos";
  const from = parseHospitalDateTime(range.from, "12:00 AM", timezone);
  const to = parseHospitalDateTime(range.to, "11:59 PM", timezone);
  if (to < from) throw new ApiError(400, "The report date range is invalid.", "INVALID_REPORT_RANGE");
  return { from, to };
}

export async function getReportsOverview(range: ReportRange) {
  const { from, to } = await reportRange(range);
  const [
    paidPayments,
    bills,
    patientCount,
    appointmentCount,
    labRequestCount,
    admissionCount,
    medicationOrderCount,
    vaccinationCount,
    activeStaffCount,
    claims,
  ] = await Promise.all([
    prisma.billPayment.aggregate({
      where: { paidAt: { gte: from, lte: to } },
      _sum: { amount: true },
      _count: { id: true },
    }),
    prisma.bill.findMany({
      where: { createdAt: { gte: from, lte: to }, status: { not: "cancelled" } },
      select: { type: true, status: true, subtotal: true, total: true },
    }),
    prisma.patient.count({ where: { createdAt: { gte: from, lte: to }, archivedAt: null } }),
    prisma.appointment.count({ where: { createdAt: { gte: from, lte: to } } }),
    prisma.labRequest.count({ where: { createdAt: { gte: from, lte: to } } }),
    prisma.admission.count({ where: { admittedAt: { gte: from, lte: to } } }),
    prisma.medicationOrder.count({ where: { createdAt: { gte: from, lte: to } } }),
    prisma.vaccinationOrder.count({ where: { createdAt: { gte: from, lte: to } } }),
    prisma.staffUser.count({ where: { status: "active" } }),
    prisma.hmoClaim.findMany({
      where: { createdAt: { gte: from, lte: to } },
      select: { status: true, approvalAmount: true, provider: { select: { name: true } }, items: { select: { submittedAmount: true } } },
    }),
  ]);

  const billed = bills.reduce((sum, bill) => sum.add(bill.total), new Prisma.Decimal(0));
  const outstanding = bills
    .filter((bill) => ["pending", "hmo_pending"].includes(bill.status))
    .reduce((sum, bill) => sum.add(bill.total), new Prisma.Decimal(0));
  const byType = bills.reduce<Record<string, { count: number; billed: Prisma.Decimal }>>((result, bill) => {
    const current = result[bill.type] ?? { count: 0, billed: new Prisma.Decimal(0) };
    current.count += 1;
    current.billed = current.billed.add(bill.total);
    result[bill.type] = current;
    return result;
  }, {});
  const claimStatus = claims.reduce<Record<string, { count: number; submitted: Prisma.Decimal; approved: Prisma.Decimal }>>((result, claim) => {
    const current = result[claim.status] ?? { count: 0, submitted: new Prisma.Decimal(0), approved: new Prisma.Decimal(0) };
    current.count += 1;
    current.submitted = current.submitted.add(
      claim.items.reduce((sum, item) => sum.add(item.submittedAmount), new Prisma.Decimal(0)),
    );
    current.approved = current.approved.add(claim.approvalAmount ?? 0);
    result[claim.status] = current;
    return result;
  }, {});
  const providerBreakdown = claims.reduce<Record<string, { count: number; submitted: Prisma.Decimal; approved: Prisma.Decimal }>>((result, claim) => {
    const name = claim.provider.name;
    const current = result[name] ?? { count: 0, submitted: new Prisma.Decimal(0), approved: new Prisma.Decimal(0) };
    current.count += 1;
    current.submitted = current.submitted.add(claim.items.reduce((sum, item) => sum.add(item.submittedAmount), new Prisma.Decimal(0)));
    current.approved = current.approved.add(claim.approvalAmount ?? 0);
    result[name] = current;
    return result;
  }, {});

  return {
    range: { from: from.toISOString(), to: to.toISOString() },
    revenue: {
      paid: Number(paidPayments._sum.amount ?? 0),
      paidTransactions: paidPayments._count.id,
      billed: Number(billed),
      outstanding: Number(outstanding),
    },
    operational: {
      patients: patientCount,
      appointments: appointmentCount,
      labRequests: labRequestCount,
      admissions: admissionCount,
      medicationOrders: medicationOrderCount,
      vaccinations: vaccinationCount,
      staff: activeStaffCount,
    },
    billBreakdown: Object.entries(byType).map(([type, value]) => ({
      type,
      count: value.count,
      billed: Number(value.billed),
    })),
    claimBreakdown: Object.entries(claimStatus).map(([status, value]) => ({
      status,
      count: value.count,
      submitted: Number(value.submitted),
      approved: Number(value.approved),
    })),
    providerBreakdown: Object.entries(providerBreakdown).map(([provider, value]) => ({
      provider,
      count: value.count,
      submitted: Number(value.submitted),
      approved: Number(value.approved),
    })),
  };
}

export async function getHmoProviderReport(providerName: string, range: ReportRange) {
  const { from, to } = await reportRange(range);
  const provider = await prisma.hmoProvider.findFirst({
    where: { name: { equals: providerName, mode: "insensitive" } },
  });
  if (!provider) throw new ApiError(404, "HMO provider not found.", "HMO_PROVIDER_NOT_FOUND");
  const claims = await prisma.hmoClaim.findMany({
    where: { providerId: provider.id, createdAt: { gte: from, lte: to } },
    include: {
      patient: { select: { patientNumber: true, firstName: true, lastName: true, hmoPolicyNumber: true } },
      items: true,
      statusHistory: { orderBy: { createdAt: "asc" }, include: { actor: { select: { name: true } } } },
      processedBy: { select: { name: true } },
    },
    orderBy: [{ createdAt: "desc" }],
    take: 500,
  });
  const submitted = claims.reduce(
    (sum, claim) => sum.add(claim.items.reduce((itemSum, item) => itemSum.add(item.submittedAmount), new Prisma.Decimal(0))),
    new Prisma.Decimal(0),
  );
  const approved = claims.reduce((sum, claim) => sum.add(claim.approvalAmount ?? 0), new Prisma.Decimal(0));
  return {
    range: { from: from.toISOString(), to: to.toISOString() },
    provider: { id: provider.id, name: provider.name },
    summary: { totalClaims: claims.length, submitted: Number(submitted), approved: Number(approved) },
    claims: claims.map((claim) => ({
      id: claim.claimNumber,
      patientId: claim.patient.patientNumber,
      patientName: `${claim.patient.firstName} ${claim.patient.lastName}`.trim(),
      policyNumber: claim.patient.hmoPolicyNumber ?? undefined,
      sourceType: claim.sourceType,
      sourceId: claim.sourceId,
      status: claim.status,
      approvalCode: claim.approvalCode ?? undefined,
      approvalAmount: claim.approvalAmount ? Number(claim.approvalAmount) : undefined,
      rejectionReason: claim.rejectionReason ?? undefined,
      processedBy: claim.processedBy?.name,
      processedAt: claim.processedAt?.toISOString(),
      createdAt: claim.createdAt.toISOString(),
      items: claim.items.map((item) => ({
        id: item.id,
        description: item.description,
        quantity: Number(item.quantity),
        unitPrice: Number(item.unitPrice),
        submittedAmount: Number(item.submittedAmount),
        approvedAmount: item.approvedAmount ? Number(item.approvedAmount) : undefined,
        status: item.status,
        rejectionReason: item.rejectionReason ?? undefined,
      })),
      history: claim.statusHistory.map((entry) => ({
        status: entry.status,
        actor: entry.actor?.name,
        reason: entry.reason ?? undefined,
        createdAt: entry.createdAt.toISOString(),
      })),
    })),
  };
}
