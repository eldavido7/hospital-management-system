import type { AppointmentTypeConfig, ShiftDefinition } from "@/lib/client/types/domain";

export const standardShifts: ShiftDefinition[] = [
  { code: "day", name: "Day Shift", startTime: "08:00", endTime: "20:00", crossesMidnight: false, isOpenEnded: false, graceMinutes: 120, active: true },
  { code: "night", name: "Night Shift", startTime: "20:00", endTime: "08:00", crossesMidnight: true, isOpenEnded: false, graceMinutes: 120, active: true },
  { code: "shift_24h", name: "24-Hour Shift", startTime: "08:00", endTime: "08:00", crossesMidnight: true, isOpenEnded: false, graceMinutes: 120, active: true },
  { code: "on_call", name: "On-Call Duty", startTime: "", endTime: "", crossesMidnight: true, isOpenEnded: true, graceMinutes: 0, active: true },
];

export const standardAppointmentTypes: AppointmentTypeConfig[] = [
  { value: "initial", label: "Initial Consultation", category: "Consultation", defaultFee: 5000, durationMinutes: 30, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
  { value: "follow_up", label: "Follow-Up / Review", category: "Consultation", defaultFee: 2500, durationMinutes: 20, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
  { value: "specialist", label: "Specialist / Consultant", category: "Consultation", defaultFee: 10000, durationMinutes: 45, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
  { value: "urgent_walk_in", label: "Urgent / Acute Walk-In", category: "Urgent Care", defaultFee: 7500, durationMinutes: 30, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
  { value: "emergency", label: "Emergency / Triage", category: "Emergency", defaultFee: 5000, durationMinutes: 30, routingTarget: "nursing", bypassUpfrontPayment: true, active: true },
  { value: "antenatal", label: "Antenatal / Postnatal ANC", category: "Maternal Care", defaultFee: 5000, durationMinutes: 30, routingTarget: "doctor", defaultDepartmentCode: "obstetrics-gynecology", bypassUpfrontPayment: false, active: true },
  { value: "well_baby", label: "Well-Baby / Growth Check", category: "Pediatrics", defaultFee: 5000, durationMinutes: 30, routingTarget: "doctor", defaultDepartmentCode: "pediatrics", bypassUpfrontPayment: false, active: true },
  { value: "medical_checkup", label: "Wellness / Medical Checkup", category: "Preventive Care", defaultFee: 7500, durationMinutes: 45, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
  { value: "pre_op", label: "Pre-Operative Assessment", category: "Surgical Care", defaultFee: 10000, durationMinutes: 45, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
  { value: "post_op_dressing", label: "Post-Op / Wound Dressing", category: "Nursing Care", defaultFee: 5000, durationMinutes: 30, routingTarget: "nursing", bypassUpfrontPayment: false, active: true },
  { value: "minor_procedure", label: "Minor Procedure", category: "Procedure", defaultFee: 10000, durationMinutes: 60, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
  { value: "chronic_care", label: "Chronic Care Clinic", category: "Consultation", defaultFee: 5000, durationMinutes: 30, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
  { value: "diagnostic_only", label: "Diagnostic / Lab-Only", category: "Diagnostic", defaultFee: 0, durationMinutes: 15, routingTarget: "diagnostic_only", bypassUpfrontPayment: false, active: true },
  { value: "telemedicine", label: "Telemedicine / Virtual", category: "Consultation", defaultFee: 5000, durationMinutes: 30, routingTarget: "doctor", bypassUpfrontPayment: false, active: true },
];

export function normalizeAppointmentTypes(value: unknown): AppointmentTypeConfig[] {
  if (!Array.isArray(value)) return standardAppointmentTypes;
  const valid = value.filter((item): item is AppointmentTypeConfig => !!item && typeof item === "object" && "value" in item && "label" in item && "defaultFee" in item && "routingTarget" in item);
  return valid.length ? valid : standardAppointmentTypes;
}

export function normalizeShifts(value: unknown): ShiftDefinition[] {
  if (!Array.isArray(value)) return standardShifts;
  const valid = value.filter((item): item is ShiftDefinition => !!item && typeof item === "object" && "code" in item && "name" in item && "isOpenEnded" in item);
  return valid.length ? valid : standardShifts;
}

