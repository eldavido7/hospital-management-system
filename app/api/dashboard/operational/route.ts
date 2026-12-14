import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/prisma";
import { hospitalLocalDate, parseHospitalDateTime } from "@/lib/server/appointments";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

type DashboardItem = {
  id: string;
  title: string;
  detail: string;
  status: string;
  href: string;
};

function nextLocalDate(date: string) {
  const next = new Date(`${date}T12:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

export async function GET() {
  try {
    const actor = await requireUser();
    scheduleStaleAppointmentAndVisitSweep();
    const settings = await prisma.hospitalSettings.findUnique({
      where: { id: "default" },
      select: { timezone: true },
    });
    const timezone = settings?.timezone || "Africa/Lagos";
    const today = hospitalLocalDate(new Date(), timezone);
    const tomorrow = nextLocalDate(today);
    const from = parseHospitalDateTime(today, "12:00 AM", timezone);
    const to = parseHospitalDateTime(tomorrow, "12:00 AM", timezone);

    if (actor.role === "manager" || actor.role === "super_admin") {
      const [revenue, visits, admissions, beds, doctorsOnDuty, pendingClaims] = await Promise.all([
        prisma.billPayment.aggregate({
          where: { paidAt: { gte: from, lt: to } },
          _sum: { amount: true },
        }),
        prisma.visit.findMany({
          where: { status: { notIn: ["completed", "cancelled"] } },
          select: { patientId: true },
        }),
        prisma.admission.findMany({
          where: { status: { in: ["admitted", "discharge_initiated"] } },
          select: { patientId: true },
        }),
        prisma.bed.findMany({ select: { status: true } }),
        prisma.doctorDutyShift.findMany({
          where: { checkedOutAt: null, status: "on_duty", OR: [{ expectedEndAt: null }, { expectedEndAt: { gt: new Date() } }] },
          select: { doctorId: true },
          distinct: ["doctorId"],
        }),
        prisma.hmoClaim.count({ where: { status: "submitted" } }),
      ]);
      const activePatientIds = new Set([...visits, ...admissions].map((item) => item.patientId));
      const occupiedBeds = beds.filter((bed) => bed.status === "occupied").length;
      return NextResponse.json({
        title: "Executive Dashboard",
        metrics: [
          { label: "Today's Revenue", value: Number(revenue._sum.amount ?? 0) },
          { label: "Active Patients on Floor", value: activePatientIds.size },
          { label: "Bed Occupancy", value: `${occupiedBeds} / ${beds.length} (${beds.length ? Math.round((occupiedBeds / beds.length) * 100) : 0}%)` },
          { label: "Doctors On Duty", value: doctorsOnDuty.length },
          { label: "Pending HMO Claims", value: pendingClaims },
        ],
        worklistTitle: "",
        items: [],
        actions: [],
      });
    }

    if (actor.role === "registration") {
      const [registrations, scheduledCount, checkedInCount, dutyDoctors, appointments] = await Promise.all([
        prisma.patient.count({ where: { createdAt: { gte: from, lt: to }, archivedAt: null } }),
        prisma.appointment.count({ where: { scheduledAt: { gte: from, lt: to }, status: "scheduled" } }),
        prisma.appointment.count({ where: { scheduledAt: { gte: from, lt: to }, status: "checked_in" } }),
        prisma.doctorDutyShift.findMany({
          where: { checkedOutAt: null, status: "on_duty", OR: [{ expectedEndAt: null }, { expectedEndAt: { gt: new Date() } }] },
          select: { doctorId: true },
          distinct: ["doctorId"],
        }),
        prisma.appointment.findMany({
          where: { scheduledAt: { gte: from, lt: to }, status: "scheduled" },
          include: { patient: { select: { patientNumber: true, firstName: true, lastName: true } }, doctor: { select: { name: true } } },
          orderBy: { scheduledAt: "asc" },
          take: 10,
        }),
      ]);
      return NextResponse.json({
        title: "Registration Operations",
        metrics: [
          { label: "Today's Registrations", value: registrations },
          { label: "Today's Scheduled Appointments", value: scheduledCount },
          { label: "Checked-In Walk-Ins", value: checkedInCount },
          { label: "Doctors Currently On Duty", value: dutyDoctors.length },
        ],
        worklistTitle: "Today's Upcoming Appointments",
        items: appointments.map((item) => ({
          id: item.appointmentNumber,
          title: `${item.patient.firstName} ${item.patient.lastName}`.trim(),
          detail: `${item.patient.patientNumber} · ${item.scheduledAt.toLocaleTimeString("en-NG", { timeZone: timezone, hour: "2-digit", minute: "2-digit" })}${item.doctor ? ` · ${item.doctor.name}` : ""}`,
          status: item.type,
          href: `/patients/${encodeURIComponent(item.patient.patientNumber)}`,
        })),
        actions: [
          { label: "Register Patient", href: "/patients/register" },
          { label: "New Walk-In / Appointment", href: "/appointments" },
          { label: "Schedule Vaccination", href: "/vaccinations/schedule" },
        ],
      });
    }

    if (actor.role === "cash_point") {
      const [collections, walletDeposits, pendingBills, checkouts] = await Promise.all([
        prisma.billPayment.aggregate({ where: { paidAt: { gte: from, lt: to } }, _sum: { amount: true } }),
        prisma.billPayment.aggregate({
          where: { paidAt: { gte: from, lt: to }, bill: { type: "deposit" } },
          _sum: { amount: true },
        }),
        prisma.bill.findMany({
          where: { status: "pending" },
          include: { patient: { select: { patientNumber: true, firstName: true, lastName: true } } },
          orderBy: { createdAt: "asc" },
          take: 8,
        }),
        prisma.admission.findMany({
          where: { status: "discharge_initiated" },
          include: { patient: { select: { patientNumber: true, firstName: true, lastName: true } } },
          orderBy: { dischargeInitiatedAt: "asc" },
          take: 8,
        }),
      ]);
      const items: DashboardItem[] = [
        ...pendingBills.map((bill) => ({
          id: bill.billNumber,
          title: `${bill.patient.firstName} ${bill.patient.lastName}`.trim(),
          detail: `${bill.patient.patientNumber} · ${bill.billNumber} · ₦${Number(bill.total).toLocaleString("en-NG")}`,
          status: "Unpaid bill",
          href: `/billing?billId=${encodeURIComponent(bill.billNumber)}`,
        })),
        ...checkouts.map((admission) => ({
          id: admission.admissionNumber,
          title: `${admission.patient.firstName} ${admission.patient.lastName}`.trim(),
          detail: `${admission.patient.patientNumber} · ${admission.admissionNumber}`,
          status: "Checkout pending",
          href: "/inpatient/patients",
        })),
      ].slice(0, 10);
      return NextResponse.json({
        title: "Cash Point Operations",
        metrics: [
          { label: "Today's Collections (₦)", value: Number(collections._sum.amount ?? 0) },
          { label: "Unpaid Bills Pending", value: await prisma.bill.count({ where: { status: "pending" } }) },
          { label: "Wallet Deposits Today (₦)", value: Number(walletDeposits._sum.amount ?? 0) },
          { label: "Inpatient Checkouts Pending", value: await prisma.admission.count({ where: { status: "discharge_initiated" } }) },
        ],
        worklistTitle: "Pending Unpaid Bills & Checkouts",
        items,
        actions: [
          { label: "Open Cash Point / Bills", href: "/billing" },
          { label: "Record Patient Deposit", href: "/billing/deposit" },
        ],
      });
    }

    if (actor.role === "hmo_admin") {
      const thirtyDaysAgo = new Date(from.getTime() - 29 * 24 * 60 * 60 * 1000);
      const [submittedClaims, pendingSubmittedAmount, submittedCount, approvedCount, rejectedCount, activeProviders] = await Promise.all([
        prisma.hmoClaim.findMany({
          where: { status: "submitted" },
          include: { patient: { select: { patientNumber: true, firstName: true, lastName: true } }, provider: { select: { name: true } }, items: { select: { submittedAmount: true } } },
          orderBy: { submittedAt: "asc" },
          take: 10,
        }),
        prisma.hmoClaimItem.aggregate({
          where: { claim: { status: "submitted" } },
          _sum: { submittedAmount: true },
        }),
        prisma.hmoClaim.count({ where: { status: "submitted" } }),
        prisma.hmoClaim.count({ where: { status: "approved", processedAt: { gte: thirtyDaysAgo, lt: to } } }),
        prisma.hmoClaim.count({ where: { status: "rejected", processedAt: { gte: thirtyDaysAgo, lt: to } } }),
        prisma.hmoProvider.count({ where: { isActive: true } }),
      ]);
      return NextResponse.json({
        title: "HMO Administration",
        metrics: [
          { label: "Pending Claims Total (₦)", value: Number(pendingSubmittedAmount._sum.submittedAmount ?? 0) },
          { label: "Submitted Claims Awaiting Settlement", value: submittedCount },
          { label: "Approved vs. Rejected Claims (30d)", value: `${approvedCount} / ${rejectedCount}` },
          { label: "Active HMO Providers", value: activeProviders },
        ],
        worklistTitle: "Aging / Pending HMO Claims",
        items: submittedClaims.map((claim) => ({
          id: claim.claimNumber,
          title: `${claim.patient.firstName} ${claim.patient.lastName}`.trim(),
          detail: `${claim.provider.name} · ${claim.patient.patientNumber} · ${claim.submittedAt?.toLocaleDateString("en-NG") ?? "Not submitted"}`,
          status: "Submitted",
          href: "/hmo-desk",
        })),
        actions: [
          { label: "Manage HMO Claims", href: "/hmo-desk" },
          { label: "HMO Reconciliation Report", href: "/reports" },
        ],
      });
    }

    if (actor.role === "records_officer") {
      const [totalPatients, completedVisits, activeAdmissions, dischargedAdmissions, visits, discharges] = await Promise.all([
        prisma.patient.count({ where: { archivedAt: null } }),
        prisma.visit.count({ where: { status: "completed", completedAt: { gte: from, lt: to } } }),
        prisma.admission.count({ where: { status: { in: ["admitted", "discharge_initiated"] } } }),
        prisma.admission.count({ where: { status: "discharged", dischargedAt: { gte: from, lt: to } } }),
        prisma.visit.findMany({
          where: { status: "completed" },
          include: { patient: { select: { patientNumber: true, firstName: true, lastName: true } }, doctor: { select: { name: true } } },
          orderBy: { completedAt: "desc" },
          take: 6,
        }),
        prisma.admission.findMany({
          where: { status: "discharged" },
          include: { patient: { select: { patientNumber: true, firstName: true, lastName: true } } },
          orderBy: { dischargedAt: "desc" },
          take: 6,
        }),
      ]);
      const items = [
        ...visits.map((visit) => ({
          id: visit.visitNumber,
          title: `${visit.patient.firstName} ${visit.patient.lastName}`.trim(),
          detail: `${visit.patient.patientNumber} · ${visit.visitNumber} · ${visit.doctor?.name ?? "Unassigned"} · ${visit.completedAt?.toLocaleString("en-NG", { timeZone: timezone }) ?? ""}`,
          status: "Encounter completed",
          href: `/patients/${encodeURIComponent(visit.patient.patientNumber)}`,
          sortAt: visit.completedAt?.getTime() ?? 0,
        })),
        ...discharges.map((admission) => ({
          id: admission.admissionNumber,
          title: `${admission.patient.firstName} ${admission.patient.lastName}`.trim(),
          detail: `${admission.patient.patientNumber} · ${admission.admissionNumber} · ${admission.dischargedAt?.toLocaleString("en-NG", { timeZone: timezone }) ?? ""}`,
          status: "Discharged",
          href: `/patients/${encodeURIComponent(admission.patient.patientNumber)}`,
          sortAt: admission.dischargedAt?.getTime() ?? 0,
        })),
      ]
        .sort((a, b) => b.sortAt - a.sortAt)
        .slice(0, 10)
        .map(({ sortAt: _sortAt, ...item }) => item);
      return NextResponse.json({
        title: "Medical Records Operations",
        metrics: [
          { label: "Total Registered Patients", value: totalPatients },
          { label: "Completed Visits Today", value: completedVisits },
          { label: "Active Inpatient Admissions", value: activeAdmissions },
          { label: "Discharges Today", value: dischargedAdmissions },
        ],
        worklistTitle: "Recent Encounters & Discharge Summaries",
        items,
        actions: [
          { label: "Search Patient Records", href: "/patients/search" },
          { label: "Clinical & Census Reports", href: "/reports" },
        ],
      });
    }

    return NextResponse.json(
      { error: "This dashboard data is not available for your role.", code: "FORBIDDEN" },
      { status: 403 },
    );
  } catch (error) {
    return handleApiError(error);
  }
}
