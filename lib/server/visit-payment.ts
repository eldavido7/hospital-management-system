import type { PatientType, VisitPaymentMode } from "@/lib/generated/prisma/client";

export function effectiveVisitPaymentMode(visit: {
  paymentMode: VisitPaymentMode | null;
  patient: { patientType: PatientType };
}): VisitPaymentMode {
  return visit.paymentMode ?? visit.patient.patientType;
}
