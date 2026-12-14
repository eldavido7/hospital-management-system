import type { PatientCareStatus } from "@/lib/client/types/domain";

export type ClinicalVitals = {
  bloodPressure: string;
  temperature: string;
  heartRate: string;
  respiratoryRate: string;
  oxygenSaturation: string;
  weight: string;
  height: string;
  bmi?: number;
  bmiInterpretation?: string;
};

export type ClinicalVisit = {
  id: string;
  date: string;
  type: string;
  doctor: string;
  doctorId?: string;
  diagnosis: string;
  physicalExamination: string;
  presentingComplaints: string;
  historyOfComplaints: string;
  vitals: ClinicalVitals;
  prescriptions: string[];
  labTests: { name: string; result: string; date: string }[];
  notes: string;
  treatmentPlan: string;
  workflowStatus:
    | "awaiting_payment"
    | "awaiting_hmo_authorization"
    | "authorization_denied"
    | "awaiting_vitals"
    | "in_progress"
    | "ongoing_treatment"
    | "admission_pending"
    | "admitted"
    | "completed"
    | "cancelled";
  careStatus?: PatientCareStatus;
  paymentMode: "cash" | "hmo";
  isHmoConverted: boolean;
  patientPayConsent?: {
    recordedAt?: string;
    recordedBy?: string;
    reason: string;
  };
  cancellationReason?: string;
  autoClosedReason?: string;
  doctorReviewRequired: boolean;
  authorizationReason?: string;
  claimHandoffAt?: string;
  patient: {
    id: string;
    name: string;
    dateOfBirth?: string;
    gender: "Male" | "Female" | "Other";
    patientType: "cash" | "hmo";
    hmoProvider?: string;
    phone: string;
    allergies: unknown;
    medicalHistory: unknown;
  };
  clinicalNotes: {
    id: string;
    diagnosis: string;
    physicalExamination: string;
    notes: string;
    treatmentPlan: string;
    authoredBy: string;
    createdAt: string;
  }[];
  assignmentChanges: {
    id: string;
    fromDoctorId?: string;
    toDoctorId?: string;
    actor: string;
    actorCode: string;
    reason?: string;
    createdAt: string;
  }[];
  labRequests: {
    id: string;
    status: string;
    tests: {
      id: string;
      testId: string;
      name: string;
      authorizationStatus: "not_required" | "pending" | "approved" | "rejected";
      rejectionResolution: "unresolved" | "cancelled_by_doctor" | "converted_to_patient_pay";
      result?: string;
    }[];
    billId?: string;
  }[];
};
