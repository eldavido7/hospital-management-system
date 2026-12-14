import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { listHmoVisitAuthorizationQueue } from "@/lib/server/clinical";
import { listLabRequests } from "@/lib/server/laboratory";
import { assertFeatureRole } from "@/lib/server/permissions";
import { prisma } from "@/lib/server/prisma";
import { billInclude, toBillDto } from "@/lib/server/billing";

export async function GET() {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "hmoDesk");
    const [visits, labRequests, admissionRequests, pendingBills] = await Promise.all([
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
        createdAt: item.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
