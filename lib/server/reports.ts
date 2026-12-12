import "server-only";

import { Prisma } from "@/lib/generated/prisma/client";
import { ApiError } from "@/lib/server/api";
import { parseHospitalDateTime } from "@/lib/server/appointments";
import { prisma } from "@/lib/server/prisma";

export type ReportRange = { from?: string; to?: string };

async function reportRange(range: ReportRange) {
  const settings = await prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { timezone: true } });
  const timezone = settings?.timezone ?? "Africa/Lagos";
  const from = range.from ? parseHospitalDateTime(range.from, "12:00 AM", timezone) : null;
  const to = range.to ? parseHospitalDateTime(range.to, "11:59 PM", timezone) : null;
  if (from && to && to < from) throw new ApiError(400, "The report date range is invalid.", "INVALID_REPORT_RANGE");
  return { from, to, timezone };
}

export async function getReportsOverview(range: ReportRange) {
  const { from, to, timezone } = await reportRange(range);
  const dateFilter = (field: "createdAt" | "paidAt" | "admittedAt" | "checkedInAt" | "administeredAt" | "scheduledAt" | "fulfilledAt") => {
    if (!from && !to) return {};
    const filter: Record<string, Date> = {};
    if (from) filter.gte = from;
    if (to) filter.lte = to;
    return { [field]: filter };
  };
  const createdRange = !from && !to ? {} : { gte: from ?? undefined, lte: to ?? undefined };
  const toRange = (field: "createdAt" | "paidAt" | "admittedAt" | "checkedInAt" | "administeredAt" | "fulfilledAt") =>
    dateFilter(field);

  const [
    paidPayments,
    bills,
    allActivePatients,
    newPatients,
    visitsInRange,
    activePatientVisits,
    appointmentsInRange,
    labRequestsInRange,
    admissionsInRange,
    medicationOrdersInRange,
    vaccinationAdministrations,
    activeStaffCount,
    claims,
    wards,
    beds,
    admissions,
    medicationFulfillments,
    inventoryProducts,
    labRequestItems,
    visits,
  ] = await Promise.all([
    prisma.billPayment.findMany({
      where: toRange("paidAt"),
      include: { bill: { select: { type: true } } },
      orderBy: { paidAt: "desc" },
    }),
    prisma.bill.findMany({
      where: { ...(createdRange.gte || createdRange.lte ? { createdAt: createdRange } : {}) },
      include: { payments: true, items: true },
    }),
    prisma.patient.findMany({ where: { archivedAt: null }, select: { id: true, dateOfBirth: true, gender: true, patientType: true, createdAt: true } }),
    prisma.patient.count({ where: { archivedAt: null, ...toRange("createdAt") } }),
    prisma.visit.findMany({ where: toRange("checkedInAt"), select: { id: true, patientId: true, status: true, checkedInAt: true, doctorId: true, doctor: { select: { name: true, department: { select: { name: true } } } } } }),
    prisma.visit.findMany({ where: toRange("checkedInAt"), select: { patientId: true } }),
    prisma.appointment.count({ where: toRange("createdAt") }),
    prisma.labRequest.findMany({ where: toRange("createdAt"), include: { items: { include: { labTest: true } } } }),
    prisma.admission.findMany({ where: toRange("admittedAt"), include: { bed: { include: { ward: true } } } }),
    prisma.medicationOrder.findMany({ where: toRange("createdAt"), include: { items: true } }),
    prisma.vaccinationAdministration.findMany({ where: toRange("administeredAt"), include: { order: { select: { doseType: true, vaccine: { select: { name: true } } } } } }),
    prisma.staffUser.count({ where: { status: "active" } }),
    prisma.hmoClaim.findMany({ where: toRange("createdAt"), include: { provider: true, patient: true, items: true } }),
    prisma.ward.findMany({ include: { beds: true } }),
    prisma.bed.findMany({ include: { ward: true } }),
    prisma.admission.findMany({ include: { bed: { include: { ward: true } } } }),
    prisma.medicationFulfillment.findMany({ where: toRange("fulfilledAt"), include: { item: { include: { product: true } } } }),
    prisma.inventoryProduct.findMany({ where: { active: true }, include: { batches: true } }),
    prisma.labRequestItem.findMany({ where: { labRequest: toRange("createdAt").createdAt ? { createdAt: toRange("createdAt").createdAt } : {} }, include: { labTest: true, labRequest: true } }),
    prisma.visit.findMany({ where: toRange("checkedInAt"), include: { prescriptions: { include: { items: true } }, doctor: { include: { department: true } } } }),
  ]);

  const paid = paidPayments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
  const billed = bills.filter((bill) => bill.status !== "cancelled").reduce((sum, bill) => sum.add(bill.total), new Prisma.Decimal(0));
  const outstanding = bills.filter((bill) => ["pending", "hmo_pending"].includes(bill.status)).reduce((sum, bill) => sum.add(bill.total), new Prisma.Decimal(0));
  const walletDeposits = bills.filter((bill) => bill.type === "deposit").reduce((sum, bill) => sum.add(bill.total), new Prisma.Decimal(0));
  const walletRedemptions = paidPayments.filter((payment) => payment.method === "balance").reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
  const unusedCredits = bills.flatMap((bill) => bill.items).filter((item) => item.status === "cancelled_credited").reduce((sum, item) => sum.add(item.lineTotal), new Prisma.Decimal(0));

  const paymentMethods = (["cash", "card", "transfer", "balance"] as const).map((method) => {
    const rows = paidPayments.filter((payment) => payment.method === method);
    const amount = rows.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
    return { method, count: rows.length, amount: Number(amount), share: paid.isZero() ? 0 : Number(amount.div(paid).mul(100).toDecimalPlaces(2)) };
  });

  const serviceLabels: Record<string, string> = {
    consultation: "Consultation",
    pharmacy: "Pharmacy",
    laboratory: "Laboratory",
    medication: "Injections",
    vaccination: "Vaccinations",
    inpatient: "Inpatient",
    deposit: "Deposits",
    other: "Other",
  };
  const serviceCategoryRevenue = Object.entries(
    bills.reduce<Record<string, { count: number; billed: Prisma.Decimal; paid: Prisma.Decimal }>>((acc, bill) => {
      const key = bill.type;
      const current = acc[key] ?? { count: 0, billed: new Prisma.Decimal(0), paid: new Prisma.Decimal(0) };
      if (bill.status !== "cancelled") current.count += 1;
      if (bill.status !== "cancelled") current.billed = current.billed.add(bill.total);
      current.paid = current.paid.add(
        bill.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0)),
      );
      acc[key] = current;
      return acc;
    }, {}),
  ).map(([type, value]) => ({
    category: serviceLabels[type] ?? type,
    count: value.count,
    billed: Number(value.billed),
    collected: Number(value.paid),
    collectionRate: value.billed.isZero() ? 0 : Number(value.paid.div(value.billed).mul(100).toDecimalPlaces(2)),
  }));

  const claimStatus = claims.reduce<Record<string, { count: number; submitted: Prisma.Decimal; approved: Prisma.Decimal; rejected: Prisma.Decimal }>>((acc, claim) => {
    const current = acc[claim.status] ?? { count: 0, submitted: new Prisma.Decimal(0), approved: new Prisma.Decimal(0), rejected: new Prisma.Decimal(0) };
    current.count += 1;
    const submitted = claim.items.reduce((sum, item) => sum.add(item.submittedAmount), new Prisma.Decimal(0));
    current.submitted = current.submitted.add(submitted);
    current.approved = current.approved.add(claim.approvalAmount ?? 0);
    for (const item of claim.items) {
      if (item.status === "rejected") current.rejected = current.rejected.add(item.submittedAmount);
    }
    acc[claim.status] = current;
    return acc;
  }, {});
  const submittedClaims = claims.filter((claim) => claim.status === "submitted");
  const approvedClaims = claims.filter((claim) => claim.status === "approved");
  const rejectedClaims = claims.filter((claim) => claim.status === "rejected");
  const approvedAmount = approvedClaims.reduce((sum, claim) => sum.add(claim.approvalAmount ?? 0), new Prisma.Decimal(0));
  const rejectedAmount = rejectedClaims.reduce((sum, claim) =>
    sum.add(claim.items.filter((item) => item.status === "rejected").reduce((itemSum, item) => itemSum.add(item.submittedAmount), new Prisma.Decimal(0))),
  new Prisma.Decimal(0));
  const patientPayConversions = claims.filter((claim) =>
    claim.items.some((item) => item.resolution === "converted_to_patient_pay"),
  );
  const patientPayConversionAmount = patientPayConversions.reduce((sum, claim) =>
    sum.add(claim.items.filter((item) => item.resolution === "converted_to_patient_pay").reduce((itemSum, item) => itemSum.add(item.submittedAmount), new Prisma.Decimal(0))),
  new Prisma.Decimal(0));

  const providerBreakdown = claims.reduce<Record<string, { provider: string; enrolleeVisits: Set<string>; claims: number; submitted: Prisma.Decimal; approved: Prisma.Decimal; rejected: Prisma.Decimal }>>((acc, claim) => {
    const name = claim.provider.name;
    const current = acc[name] ?? { provider: name, enrolleeVisits: new Set<string>(), claims: 0, submitted: new Prisma.Decimal(0), approved: new Prisma.Decimal(0), rejected: new Prisma.Decimal(0) };
    current.claims += 1;
    current.enrolleeVisits.add(claim.patientId);
    const submitted = claim.items.reduce((sum, item) => sum.add(item.submittedAmount), new Prisma.Decimal(0));
    current.submitted = current.submitted.add(submitted);
    current.approved = current.approved.add(claim.approvalAmount ?? 0);
    current.rejected = current.rejected.add(claim.items.filter((item) => item.status === "rejected").reduce((sum, item) => sum.add(item.submittedAmount), new Prisma.Decimal(0)));
    acc[name] = current;
    return acc;
  }, {});
  const hmoProviderPerformance = Object.values(providerBreakdown).map((row) => ({
    provider: row.provider,
    enrolleeVisits: row.enrolleeVisits.size,
    claimsCount: row.claims,
    submitted: Number(row.submitted),
    approved: Number(row.approved),
    rejected: Number(row.rejected),
    approvalRate: row.submitted.isZero() ? 0 : Number(row.approved.div(row.submitted).mul(100).toDecimalPlaces(2)),
  }));

  const cashRevenue = paidPayments.filter((payment) => ["cash", "card", "transfer"].includes(payment.method)).reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
  const hmoRevenue = approvedAmount;

  const now = new Date();
  const ageBrackets = [
    { label: "0–4 yrs (Infant / Under-5)", min: 0, max: 4 },
    { label: "5–12 yrs (Pediatric)", min: 5, max: 12 },
    { label: "13–19 yrs (Adolescent)", min: 13, max: 19 },
    { label: "20–39 yrs (Young Adult)", min: 20, max: 39 },
    { label: "40–59 yrs (Adult)", min: 40, max: 59 },
    { label: "60+ yrs (Senior)", min: 60, max: 200 },
  ];
  function ageAt(dateOfBirth: Date) {
    let age = now.getUTCFullYear() - dateOfBirth.getUTCFullYear();
    const monthDiff = now.getUTCMonth() - dateOfBirth.getUTCMonth();
    if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < dateOfBirth.getUTCDate())) age -= 1;
    return age;
  }
  const activePatientIds = new Set(activePatientVisits.map((visit) => visit.patientId));
  const ageDistribution = [
    ...ageBrackets.map((bracket) => {
      const patients = allActivePatients.filter((patient) => {
        if (!patient.dateOfBirth) return false;
        const age = ageAt(patient.dateOfBirth);
        return age >= bracket.min && age <= bracket.max;
      });
      return {
        label: bracket.label,
        count: patients.length,
        percentage: allActivePatients.length ? Number((new Prisma.Decimal(patients.length).div(allActivePatients.length).mul(100)).toDecimalPlaces(2)) : 0,
        encounterCount: visitsInRange.filter((visit) => patients.some((patient) => patient.id === visit.patientId)).length,
      };
    }),
    {
      label: "Unspecified DOB",
      count: allActivePatients.filter((patient) => !patient.dateOfBirth).length,
      percentage: allActivePatients.length ? 0 : 0,
      encounterCount: 0,
    },
  ];
  if (allActivePatients.length) {
    const unspecified = ageDistribution.find((row) => row.label === "Unspecified DOB")!;
    unspecified.percentage = Number((new Prisma.Decimal(unspecified.count).div(allActivePatients.length).mul(100)).toDecimalPlaces(2));
  }

  const genderBreakdown = (["Male", "Female", "Other"] as const).map((gender) => ({
    gender,
    count: allActivePatients.filter((patient) => patient.gender === gender).length,
  }));
  const patientTypeSplit = [
    { type: "cash", count: allActivePatients.filter((patient) => patient.patientType === "cash").length },
    { type: "hmo", count: allActivePatients.filter((patient) => patient.patientType === "hmo").length },
  ];

  const doctorWorkload = visits.reduce<Record<string, { doctor: string; department: string; completed: number; labOrders: number; prescriptions: number }>>((acc, visit) => {
    const key = visit.doctor?.name ?? "Unassigned";
    const current = acc[key] ?? { doctor: key, department: visit.doctor?.department?.name ?? "—", completed: 0, labOrders: 0, prescriptions: 0 };
    if (visit.status === "completed") current.completed += 1;
    current.labOrders += labRequestsInRange.filter((request) => request.patientId && request.visitId === visit.id).length;
    current.prescriptions += visit.prescriptions.reduce((sum, prescription) => sum + prescription.items.length, 0);
    acc[key] = current;
    return acc;
  }, {});

  const topLabTests = labRequestItems.reduce<Record<string, { test: string; count: number; billed: Prisma.Decimal }>>((acc, item) => {
    const name = item.labTest.name;
    const current = acc[name] ?? { test: name, count: 0, billed: new Prisma.Decimal(0) };
    current.count += 1;
    current.billed = current.billed.add(item.priceSnapshot);
    acc[name] = current;
    return acc;
  }, {});

  const vaccineDoses = vaccinationAdministrations.reduce<Record<string, number>>((acc, administration) => {
    const name = administration.order.vaccine.name;
    acc[name] = (acc[name] ?? 0) + 1;
    return acc;
  }, {});

  const medicationDispensed = medicationFulfillments.reduce<Record<string, { name: string; quantity: Prisma.Decimal; revenue: Prisma.Decimal }>>((acc, fulfillment) => {
    if (fulfillment.type !== "dispense") return acc;
    const name = fulfillment.item.product?.name ?? fulfillment.item.nameSnapshot;
    const current = acc[name] ?? { name, quantity: new Prisma.Decimal(0), revenue: new Prisma.Decimal(0) };
    current.quantity = current.quantity.add(fulfillment.quantity);
    current.revenue = current.revenue.add(fulfillment.item.unitPrice.mul(fulfillment.quantity));
    acc[name] = current;
    return acc;
  }, {});

  const nowDate = new Date();
  const lowStockCount = inventoryProducts.filter((product) =>
    product.batches.reduce((sum, batch) => sum.add(batch.quantityOnHand), new Prisma.Decimal(0)).lt(product.reorderLevel ?? new Prisma.Decimal(0)),
  ).length;
  const expiringBatchCount = inventoryProducts.flatMap((product) => product.batches).filter((batch) =>
    batch.expiresAt && batch.expiresAt.getTime() <= nowDate.getTime() + 60 * 86400000 && batch.expiresAt.getTime() >= nowDate.getTime(),
  ).length;
  const activeStockValuation = inventoryProducts.reduce((sum, product) =>
    sum.add(product.batches.reduce((batchSum, batch) => batchSum.add(batch.quantityOnHand.mul(product.price)), new Prisma.Decimal(0))),
  new Prisma.Decimal(0));

  const wardPerformance = wards.map((ward) => {
    const wardBeds = beds.filter((bed) => bed.wardId === ward.id);
    const occupied = wardBeds.filter((bed) => bed.status === "occupied").length;
    const wardAdmissions = admissionsInRange.filter((admission) => admission.bed.wardId === ward.id);
    const wardRevenue = bills.filter((bill) => bill.type === "inpatient").reduce((sum, bill) => sum.add(bill.total), new Prisma.Decimal(0));
    return {
      ward: ward.name,
      totalBeds: wardBeds.length,
      occupied,
      occupancy: wardBeds.length ? Number((new Prisma.Decimal(occupied).div(wardBeds.length).mul(100)).toDecimalPlaces(2)) : 0,
      admissions: wardAdmissions.length,
      revenue: Number(wardRevenue),
    };
  });
  const discharged = admissionsInRange.filter((admission) => admission.status === "discharged");
  const alos = discharged.length
    ? discharged.reduce((sum, admission) => sum.add(
        admission.dischargedAt
          ? new Prisma.Decimal(Math.max(1, Math.ceil((admission.dischargedAt.getTime() - admission.admittedAt.getTime()) / 86400000)))
          : new Prisma.Decimal(1),
      ), new Prisma.Decimal(0)).div(discharged.length).toDecimalPlaces(2)
    : new Prisma.Decimal(0);
  const ongoingInpatientTreatments = medicationOrdersInRange.filter((order) => order.status === "in_progress" || order.status === "partially_fulfilled").length;
  const completedInpatientTreatments = medicationOrdersInRange.filter((order) => order.status === "completed").length;

  const completedVisits = visitsInRange.filter((visit) => visit.status === "completed").length;
  const cancelledVisits = visitsInRange.filter((visit) => ["cancelled", "authorization_denied"].includes(visit.status)).length;
  const activePatients = new Set(activePatientVisits.map((visit) => visit.patientId)).size;
  const liveOccupiedBeds = beds.filter((bed) => bed.status === "occupied").length;
  const liveOccupancy = beds.length ? Number((new Prisma.Decimal(liveOccupiedBeds).div(beds.length).mul(100)).toDecimalPlaces(2)) : 0;

  return {
    range: { from: from?.toISOString(), to: to?.toISOString() },
    revenue: { paid: Number(paid), paidTransactions: paidPayments.length, billed: Number(billed), outstanding: Number(outstanding) },
    operational: { patients: allActivePatients.length, activePatients, appointments: appointmentsInRange, labRequests: labRequestsInRange.length, admissions: admissionsInRange.length, medicationOrders: medicationOrdersInRange.length, vaccinations: vaccinationAdministrations.length, staff: activeStaffCount, visits: visitsInRange.length, liveOccupancy },
    executive: {
      paidRevenue: Number(paid),
      totalBilled: Number(billed),
      outstanding: Number(outstanding),
      newPatients,
      activePatients,
      totalVisits: visitsInRange.length,
      liveBedOccupancy: liveOccupancy,
      cashRevenue: Number(cashRevenue),
      hmoRevenue: Number(hmoRevenue),
      walletCredits: Number(walletDeposits),
      departmentSummary: Object.values(visits.reduce<Record<string, { department: string; count: number; billed: number }>>((acc, visit) => {
        const department = visit.doctor?.department?.name ?? "Unassigned";
        const current = acc[department] ?? { department, count: 0, billed: 0 };
        current.count += 1;
        acc[department] = current;
        return acc;
      }, {})),
    },
    financial: {
      grossBilled: Number(billed),
      cashCollected: Number(cashRevenue),
      walletDeposits: Number(walletDeposits),
      walletRedemptions: Number(walletRedemptions),
      unusedServiceCredits: Number(unusedCredits),
      netReceivables: Number(outstanding),
      paymentMethods,
      serviceCategoryRevenue,
    },
    hmo: {
      claimsSubmitted: claims.length,
      approvedAmount: Number(approvedAmount),
      rejectedAmount: Number(rejectedAmount),
      pendingClaims: submittedClaims.length,
      patientPayConversions: patientPayConversions.length,
      patientPayConversionAmount: Number(patientPayConversionAmount),
      providerPerformance: hmoProviderPerformance,
      claimBreakdown: Object.entries(claimStatus).map(([status, value]) => ({
        status,
        count: value.count,
        submitted: Number(value.submitted),
        approved: Number(value.approved),
        rejected: Number(value.rejected),
      })),
    },
    demographics: {
      totalRegistered: allActivePatients.length,
      newRegistrations: newPatients,
      cashPatients: patientTypeSplit[0].count,
      hmoPatients: patientTypeSplit[1].count,
      gender: genderBreakdown,
      ageDistribution,
    },
    clinical: {
      totalVisits: visitsInRange.length,
      completedVisits,
      cancelledVisits,
      doctorWorkload: Object.values(doctorWorkload),
      topLabTests: Object.values(topLabTests).sort((a, b) => b.count - a.count).slice(0, 10).map((row) => ({ test: row.test, count: row.count, billed: Number(row.billed) })),
      vaccineDoses: Object.entries(vaccineDoses).map(([vaccine, count]) => ({ vaccine, count })).sort((a, b) => b.count - a.count),
      ongoingInjectionCourses: ongoingInpatientTreatments,
      completedInjectionCourses: completedInpatientTreatments,
    },
    inpatientPharmacy: {
      totalAdmissions: admissionsInRange.length,
      discharges: discharged.length,
      averageLengthOfStay: Number(alos),
      wardPerformance,
      topDispensedMedications: Object.values(medicationDispensed).sort((a, b) => Number(b.quantity) - Number(a.quantity)).slice(0, 10).map((row) => ({ name: row.name, quantity: Number(row.quantity), revenue: Number(row.revenue) })),
      activeStockValuation: Number(activeStockValuation),
      lowStockProducts: lowStockCount,
      expiringBatches60Days: expiringBatchCount,
    },
    billBreakdown: Object.entries(
      bills.reduce<Record<string, { count: number; billed: Prisma.Decimal }>>((acc, bill) => {
        if (bill.status === "cancelled") return acc;
        const current = acc[bill.type] ?? { count: 0, billed: new Prisma.Decimal(0) };
        current.count += 1;
        current.billed = current.billed.add(bill.total);
        acc[bill.type] = current;
        return acc;
      }, {}),
    ).map(([type, value]) => ({ type, count: value.count, billed: Number(value.billed) })),
    providerBreakdown: hmoProviderPerformance,
    claimBreakdown: Object.entries(claimStatus).map(([status, value]) => ({ status, count: value.count, submitted: Number(value.submitted), approved: Number(value.approved), rejected: Number(value.rejected) })),
  };
}

export async function getHmoProviderReport(providerName: string, range: ReportRange) {
  const { from, to } = await reportRange(range);
  const createdRange: { gte?: Date; lte?: Date } = {};
  if (from) createdRange.gte = from;
  if (to) createdRange.lte = to;
  const provider = await prisma.hmoProvider.findFirst({
    where: { name: { equals: providerName, mode: "insensitive" } },
  });
  if (!provider) throw new ApiError(404, "HMO provider not found.", "HMO_PROVIDER_NOT_FOUND");
  const claims = await prisma.hmoClaim.findMany({
    where: {
      providerId: provider.id,
      ...(from || to ? { createdAt: createdRange } : {}),
    },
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
    range: {
      ...(from ? { from: from.toISOString() } : {}),
      ...(to ? { to: to.toISOString() } : {}),
    },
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
