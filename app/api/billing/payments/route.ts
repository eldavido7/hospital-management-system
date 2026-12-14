import { NextResponse } from "next/server";
import { Prisma } from "@/lib/generated/prisma/client";
import { handleApiError } from "@/lib/server/api";
import { prisma } from "@/lib/server/prisma";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { billInclude, toBillDto } from "@/lib/server/billing";
import { parseHospitalDateTime } from "@/lib/server/appointments";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    assertFeatureRole(user, "billing");
    scheduleStaleAppointmentAndVisitSweep();
    const url = new URL(request.url);
    const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get("pageSize") ?? "25", 10) || 25));
    const query = url.searchParams.get("q")?.trim() ?? "";
    const fromValue = url.searchParams.get("from");
    const toValue = url.searchParams.get("to");
    const settings = await prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { timezone: true } });
    const timezone = settings?.timezone ?? "Africa/Lagos";
    const dateFilter: Prisma.DateTimeFilter = {};
    if (fromValue) dateFilter.gte = parseHospitalDateTime(fromValue, "12:00 AM", timezone);
    if (toValue) {
      const next = new Date(`${toValue}T12:00:00.000Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      dateFilter.lt = parseHospitalDateTime(next.toISOString().slice(0, 10), "12:00 AM", timezone);
    }
    const billSearch: Prisma.BillWhereInput = query ? {
      OR: [
        { billNumber: { contains: query, mode: "insensitive" } },
        { patient: { patientNumber: { contains: query, mode: "insensitive" } } },
        { patient: { firstName: { contains: query, mode: "insensitive" } } },
        { patient: { lastName: { contains: query, mode: "insensitive" } } },
      ],
    } : {};
    const where: Prisma.BillPaymentWhereInput = {
      ...(Object.keys(dateFilter).length ? { paidAt: dateFilter } : {}),
      bill: { status: "paid", ...billSearch },
    };
    const [payments, total] = await Promise.all([
      prisma.billPayment.findMany({
        where,
        include: { cashier: { select: { name: true } }, bill: { include: billInclude } },
        orderBy: { paidAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.billPayment.count({ where }),
    ]);
    return NextResponse.json({
      payments: payments.map((payment) => ({
        ...toBillDto(payment.bill),
        paymentDate: payment.paidAt.toISOString().slice(0, 10),
        paymentMethod: payment.method,
        paymentReference: payment.externalReference ?? payment.paymentNumber,
        receiptNumber: payment.paymentNumber,
        processedBy: payment.cashier.name,
        total: Number(payment.amount),
      })),
      total,
      page,
      pageSize,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
