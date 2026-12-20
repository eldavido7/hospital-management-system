import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { listHmoVisitAuthorizationQueue } from "@/lib/server/clinical";
import { listLabRequests } from "@/lib/server/laboratory";
import { assertFeatureRole } from "@/lib/server/permissions";
import { prisma } from "@/lib/server/prisma";
import { billInclude, toBillDto } from "@/lib/server/billing";
import { calculateInpatientBedCharges } from "@/lib/server/inpatient-bed-charges";
import { Prisma } from "@/lib/generated/prisma/client";

export async function GET() {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "hmoDesk");
    const [visits, labRequests, admissionRequests, pendingBills, activeAdmissions] = await Promise.all([
      listHmoVisitAuthorizationQueue(),
      listLabRequests(actor, {
        scope: "history",
        status: "awaiting_authorization",
        payer: "all",
        search: undefined,
        page: 1,
        pageSize: 100,
      }),
      prisma.admissionRequest.findMany({
        where: { status: "hmo_pending" },
        include: {
          patient: { select: { patientNumber: true, firstName: true, lastName: true } },
          recommendedWard: { select: { name: true } },
        },
        orderBy: { createdAt: "asc" },
        take: 100,
      }),
      prisma.bill.findMany({
        where: { status: "hmo_pending" },
        include: billInclude,
        orderBy: { createdAt: "asc" },
        take: 100,
      }),
      prisma.admission.findMany({
        where: { status: { in: ["admitted", "discharge_initiated"] }, paymentMode: { in: ["cash", "hmo"] } },
        include: {
          patient: { select: { patientNumber: true, firstName: true, lastName: true } },
          bed: { include: { ward: true } },
          bill: { select: { billNumber: true, total: true } },
          transfers: {
            orderBy: { transferredAt: "asc" },
            include: { fromBed: { include: { ward: true } }, toBed: { include: { ward: true } } },
          },
        },
        orderBy: { admittedAt: "asc" },
        take: 100,
      }),
    ]);
    return NextResponse.json({
      visits,
      labRequests: labRequests.requests,
      pendingBills: pendingBills.map((bill) => toBillDto(bill)),
      admissionRequests: admissionRequests.map((item) => ({
        id: item.requestNumber,
        patientId: item.patient.patientNumber,
        patientName: `${item.patient.firstName} ${item.patient.lastName}`.trim(),
        provisionalDiagnosis: item.provisionalDiagnosis,
        recommendedWard: item.recommendedWard?.name ?? item.recommendedWardType,
        status: item.status,
        hmoPreAuthCode: item.hmoPreAuthCode ?? undefined,
        hmoApprovedTier: item.hmoApprovedTier ?? undefined,
        hmoApprovedDays: item.hmoApprovedDays ?? undefined,
        createdAt: item.createdAt.toISOString(),
      })),
      activeAdmissions: activeAdmissions.map((admission) => {
        const end = admission.dischargeInitiatedAt ?? new Date();
        let currentBed = admission.transfers[0]?.fromBed ?? admission.bed;
        let currentRate = admission.bedDailyRateSnapshot ?? admission.bed.dailyRate;
        let cursor = admission.admittedAt;
        const segments: Array<{ bedId: string; bedNumber: string; wardName: string; wardTier: string; dailyRate: Prisma.Decimal; start: Date; end: Date }> = [];
        for (const transfer of admission.transfers) {
          segments.push({
            bedId: currentBed.id,
            bedNumber: currentBed.bedNumber,
            wardName: currentBed.ward.name,
            wardTier: currentBed.ward.tier,
            dailyRate: transfer.fromDailyRateSnapshot ?? currentRate,
            start: cursor,
            end: transfer.transferredAt,
          });
          cursor = transfer.transferredAt;
          currentBed = transfer.toBed;
          currentRate = transfer.toDailyRateSnapshot ?? transfer.toBed.dailyRate;
        }
        segments.push({
          bedId: currentBed.id,
          bedNumber: currentBed.bedNumber,
          wardName: currentBed.ward.name,
          wardTier: currentBed.ward.tier,
          dailyRate: currentRate,
          start: cursor,
          end,
        });
        const charge = calculateInpatientBedCharges(segments, end);
        const approvedDays = admission.hmoApprovedDays ?? 0;
        let coveredRemaining = approvedDays;
        let hmoCoveredAmount = new Prisma.Decimal(0);
        let patientShareAmount = new Prisma.Decimal(0);
        for (const line of charge.charges) {
          const coveredDays = Math.min(Math.max(0, coveredRemaining), line.days);
          const patientDays = line.days - coveredDays;
          hmoCoveredAmount = hmoCoveredAmount.add(line.segment.dailyRate.mul(coveredDays));
          patientShareAmount = patientShareAmount.add(line.segment.dailyRate.mul(patientDays));
          coveredRemaining -= coveredDays;
        }
        return {
          admissionNumber: admission.admissionNumber,
          patientId: admission.patient.patientNumber,
          patientName: `${admission.patient.firstName} ${admission.patient.lastName}`.trim(),
          paymentMode: admission.paymentMode,
          approvedDays,
          approvedTier: admission.hmoApprovedTier,
          preAuthCode: admission.hmoPreAuthCode,
          billNumber: admission.bill?.billNumber,
          billTotal: Number(admission.bill?.total ?? 0),
          accruedDays: charge.billableDays,
          overstayDays: admission.paymentMode === "hmo"
            ? Math.max(0, charge.billableDays - approvedDays)
            : 0,
          hmoCoveredAmount: Number(hmoCoveredAmount),
          patientShareAmount: Number(patientShareAmount),
        };
      }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
