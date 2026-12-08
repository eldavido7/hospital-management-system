import "server-only";

import type { Prisma } from "@/lib/generated/prisma/client";
import { writeAudit } from "@/lib/server/audit";
import { ApiError } from "@/lib/server/api";
import { effectiveVisitPaymentMode } from "@/lib/server/visit-payment";

export async function completeVisitAfterPharmacyClearance(
  tx: Prisma.TransactionClient,
  visitId: string,
  actorId: string,
) {
  const visit = await tx.visit.findUnique({
    where: { id: visitId },
    select: {
      id: true,
      visitNumber: true,
      status: true,
      doctorReviewRequired: true,
      claimHandoffAt: true,
      appointmentId: true,
      paymentMode: true,
      authorizationReason: true,
      patient: { select: { patientType: true } },
    },
  });
  if (!visit || !["in_progress", "ongoing_treatment"].includes(visit.status) || visit.doctorReviewRequired) return false;

  const pendingLabRequests = await tx.labRequest.count({
    where: {
      visitId,
      OR: [
        { status: { in: ["awaiting_payment", "awaiting_authorization", "authorized", "in_progress"] } },
        {
          status: "authorization_denied",
          items: {
            some: {
              authorizationStatus: "rejected",
              rejectionResolution: "unresolved",
            },
          },
        },
      ],
    },
  });
  const unresolvedPrescriptions = await tx.visitPrescription.count({
    where: {
      visitId,
      status: { in: ["active", "ongoing_treatment"] },
      medicationOrders: { none: { status: "completed" } },
    },
  });
  const pendingMedicationOrders = await tx.medicationOrder.count({
    where: {
      visitId,
      OR: [
        { status: { in: ["awaiting_payment", "awaiting_authorization", "authorized", "in_progress", "partially_fulfilled"] } },
        {
          status: "authorization_denied",
          items: {
            some: {
              authorizationStatus: "rejected",
              rejectionResolution: "unresolved",
            },
          },
        },
      ],
    },
  });
  if (pendingLabRequests || unresolvedPrescriptions || pendingMedicationOrders) return false;

  const completedAt = new Date();
  const paymentMode = effectiveVisitPaymentMode(visit);
  const [clinicalNote, completedLabRequests, completedMedicationOrders, rejectedLabItems, rejectedMedicationItems] = await Promise.all([
    tx.visitClinicalNote.findFirst({ where: { visitId }, select: { id: true } }),
    tx.labRequest.count({ where: { visitId, status: "completed" } }),
    tx.medicationOrder.count({ where: { visitId, status: "completed" } }),
    tx.labRequestItem.count({ where: { labRequest: { visitId }, authorizationStatus: "rejected" } }),
    tx.medicationOrderItem.count({ where: { order: { visitId }, authorizationStatus: "rejected" } }),
  ]);
  const shouldCancel = visit.patient.patientType === "hmo" &&
    !clinicalNote &&
    completedLabRequests === 0 &&
    completedMedicationOrders === 0 &&
    rejectedLabItems + rejectedMedicationItems > 0;
  let cancellationReason: string | undefined;
  if (shouldCancel) {
    const [labResolution, medicationResolution] = await Promise.all([
      tx.labRequestItem.findFirst({
        where: { labRequest: { visitId }, authorizationStatus: "rejected", rejectionResolution: "cancelled_by_doctor" },
        orderBy: { resolvedAt: "desc" },
        select: { resolutionReason: true },
      }),
      tx.medicationOrderItem.findFirst({
        where: { order: { visitId }, authorizationStatus: "rejected", rejectionResolution: "cancelled" },
        orderBy: { resolvedAt: "desc" },
        select: { resolutionReason: true },
      }),
    ]);
    cancellationReason = labResolution?.resolutionReason ?? medicationResolution?.resolutionReason ?? visit.authorizationReason ?? undefined;
    if (!cancellationReason) {
      throw new ApiError(409, "The declined HMO services have no recorded cancellation reason.", "CANCELLATION_REASON_MISSING");
    }
  }
  const completed = await tx.visit.updateMany({
    where: { id: visitId, status: { in: ["in_progress", "ongoing_treatment"] }, doctorReviewRequired: false },
    data: shouldCancel
      ? {
          status: "cancelled",
          completedAt,
          cancellationReason,
        }
      : {
          status: "completed",
          completedAt,
          ...(paymentMode === "hmo" && visit.claimHandoffAt === null
        ? { claimHandoffAt: completedAt }
        : {}),
        },
  });
  if (completed.count !== 1) return false;

  if (visit.appointmentId) {
    await tx.appointment.updateMany({
      where: { id: visit.appointmentId, status: "checked_in" },
      data: shouldCancel
        ? { status: "cancelled", cancelledAt: completedAt, cancellationReason }
        : { status: "completed" },
    });
  }
  await writeAudit({
    actorId,
    action: shouldCancel
      ? "clinical.encounter_cancelled_after_hmo_denials"
      : "clinical.encounter_completed_after_pharmacy_clearance",
    entityType: "visit",
    entityId: visit.id,
    metadata: { visitNumber: visit.visitNumber, ...(shouldCancel ? { reason: cancellationReason } : {}) },
  }, tx);
  if (paymentMode === "hmo" && visit.claimHandoffAt === null && !shouldCancel) {
    await writeAudit({
      actorId,
      action: "hmo.claim_handoff_queued_for_phase_6",
      entityType: "visit",
      entityId: visit.id,
      metadata: { visitNumber: visit.visitNumber },
    }, tx);
  }
  return true;
}
