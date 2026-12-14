import { NextResponse } from "next/server";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/server/prisma";
import { handleApiError, ApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { billInclude, toBillDto } from "@/lib/server/billing";
import { hospitalLocalDate, parseHospitalDateTime } from "@/lib/server/appointments";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

function searchWhere(query: string): Prisma.BillWhereInput {
  const term = query.trim();
  if (!term) return {};
  return {
    OR: [
      { billNumber: { contains: term, mode: "insensitive" } },
      { patient: { patientNumber: { contains: term, mode: "insensitive" } } },
      { patient: { firstName: { contains: term, mode: "insensitive" } } },
      { patient: { lastName: { contains: term, mode: "insensitive" } } },
    ],
  };
}

async function dateWindow(date: string, timezone: string) {
  const from = parseHospitalDateTime(date, "12:00 AM", timezone);
  const next = new Date(`${date}T12:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { gte: from, lt: parseHospitalDateTime(next.toISOString().slice(0, 10), "12:00 AM", timezone) };
}

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    assertFeatureRole(user, "billing");
    scheduleStaleAppointmentAndVisitSweep();
    const url = new URL(request.url);
    const query = url.searchParams.get("q") ?? "";
    const view = url.searchParams.get("view");
    const settings = await prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { timezone: true, staffDiscount: true } });
    const timezone = settings?.timezone ?? "Africa/Lagos";

    if (view === "dashboard") {
      const today = hospitalLocalDate(new Date(), timezone);
      const createdAt = await dateWindow(today, timezone);
      const [pendingBills, paidTodayBills, cancelledBills, pendingCount] = await Promise.all([
        prisma.bill.findMany({ where: { status: "pending", ...searchWhere(query) }, include: billInclude, orderBy: { createdAt: "desc" }, take: 100 }),
        prisma.bill.findMany({ where: { status: "paid", payments: { some: { paidAt: createdAt } }, ...searchWhere(query) }, include: billInclude, orderBy: { updatedAt: "desc" }, take: 100 }),
        prisma.bill.findMany({ where: { status: "cancelled", ...searchWhere(query) }, include: billInclude, orderBy: { updatedAt: "desc" }, take: 100 }),
        prisma.bill.count({ where: { status: "pending", ...searchWhere(query) } }),
      ]);
      return NextResponse.json({
        pendingBills: pendingBills.map((bill) => toBillDto(bill, settings?.staffDiscount)),
        paidTodayBills: paidTodayBills.map((bill) => toBillDto(bill, settings?.staffDiscount)),
        cancelledBills: cancelledBills.map((bill) => toBillDto(bill, settings?.staffDiscount)),
        pendingCount,
        timezone,
      });
    }

    const status = url.searchParams.get("status") ?? "pending";
    if (!["pending", "paid", "cancelled"].includes(status)) throw new ApiError(400, "Invalid bill status filter.", "INVALID_BILL_FILTER");
    const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get("pageSize") ?? "25", 10) || 25));
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const dateFilter: Prisma.BillWhereInput = {};
    if (from || to) {
      const start = from ? parseHospitalDateTime(from, "12:00 AM", timezone) : undefined;
      const end = to ? await dateWindow(to, timezone).then((window) => window.lt) : undefined;
      dateFilter.createdAt = { ...(start ? { gte: start } : {}), ...(end ? { lt: end } : {}) };
    }
    const where: Prisma.BillWhereInput = { status: status as "pending" | "paid" | "cancelled", ...dateFilter, ...searchWhere(query) };
    const [bills, total] = await Promise.all([
      prisma.bill.findMany({ where, include: billInclude, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
      prisma.bill.count({ where }),
    ]);
    return NextResponse.json({ bills: bills.map((bill) => toBillDto(bill, settings?.staffDiscount)), total, page, pageSize });
  } catch (error) {
    return handleApiError(error);
  }
}
