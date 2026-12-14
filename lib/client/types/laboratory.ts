export type LabParameter = {
  name: string;
  normalRange: string;
  unit?: string;
  category: string;
};

export type LabCatalogTest = {
  id: string;
  name: string;
  description: string;
  category: string;
  price: number;
  active: boolean;
  ranges: LabParameter[];
  normalRange?: string;
  unit?: string;
};

export type LabRequestDto = {
  id: string;
  patientId: string;
  patientName: string;
  patientDob: string;
  patientGender: "Male" | "Female" | "Other";
  patientPhone: string;
  patientType: "cash" | "hmo";
  hmoProvider?: string;
  visitId?: string;
  routingTarget?: string;
  admissionNumber?: string;
  admissionWard?: string;
  admissionBed?: string;
  doctorId?: string | null;
  doctorName: string;
  requestedBy: string;
  date: string;
  createdAt: string;
  status:
    | "awaiting_payment"
    | "awaiting_authorization"
    | "authorization_denied"
    | "authorized"
    | "in_progress"
    | "completed"
    | "cancelled";
  patientPayConsent?: {
    recordedAt: string;
    recordedBy: string;
    reason: string;
  };
  billId?: string;
  billStatus?: string;
  billTotal?: number;
  notes: string;
  results: string;
  startedAt?: string;
  completedAt?: string;
  completedBy?: string;
  claimHandoffAt?: string;
  tests: {
    id: string;
    testId: string;
    name: string;
    price: number;
    category: string;
    ranges: LabParameter[];
    authorizationStatus: "not_required" | "pending" | "approved" | "rejected";
    authorizationReason?: string;
    authorizedBy?: string;
    authorizedAt?: string;
    rejectionResolution: "unresolved" | "cancelled_by_doctor" | "converted_to_patient_pay";
    resolutionReason?: string;
    resolvedBy?: string;
    resolvedAt?: string;
    patientPayConsent?: {
      recordedAt: string;
      recordedBy: string;
      reason: string;
    };
    result?: string;
    resultNotes?: string;
    resultEnteredBy?: string;
    resultFinalizedAt?: string;
    amendments: {
      id: string;
      previousValue: string;
      correctedValue: string;
      reason: string;
      amendedBy: string;
      createdAt: string;
    }[];
    parameterResults: {
      id: string;
      name: string;
      result: string;
      normalRange: string;
      unit?: string;
      category: string;
      isAbnormal: boolean;
      amendments: {
        id: string;
        previousValue: string;
        correctedValue: string;
        reason: string;
        amendedBy: string;
        createdAt: string;
      }[];
    }[];
  }[];
};

export type LabRequestFilters = {
  scope?: "today" | "history";
  status?:
    | "all"
    | "paid_ready"
    | "awaiting_payment"
    | "hmo_pending"
    | "awaiting_authorization"
    | "authorization_denied"
    | "authorized"
    | "in_progress"
    | "completed"
    | "cancelled";
  payer?: "all" | "cash" | "hmo";
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
};

export type LabRequestPage = {
  requests: LabRequestDto[];
  page: number;
  pageSize: number;
  total: number;
  counts: {
    all: number;
    paid_ready: number;
    in_progress: number;
    awaiting_payment: number;
    completed: number;
    cancelled: number;
  };
};
