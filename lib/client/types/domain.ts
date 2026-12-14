export type StaffRole =
  | "super_admin"
  | "manager"
  | "registration"
  | "cash_point"
  | "vitals"
  | "doctor"
  | "injection_room"
  | "lab"
  | "pharmacist"
  | "hmo_desk"
  | "hmo_admin"
  | "records_officer";

export interface Staff {
  id: string;
  name: string;
  username: string;
  role: StaffRole;
  email: string;
  phone?: string;
  address?: string;
  department?: string;
  departmentId?: string;
  departmentName?: string;
  isOnDuty?: boolean;
  isStandbyOnCall?: boolean;
  dutyStatus?: "on_duty" | "on_call_standby" | "on_break" | "off_duty";
  acceptingNewPatients?: boolean;
  shiftCode?: string;
  shiftName?: string;
  expectedEndAt?: string | null;
  waitingQueueCount?: number;
  status: "active" | "inactive" | "on_leave";
  joinDate: string;
}

export interface HMOProvider {
  id: string;
  name: string;
  contactPerson: string;
  email: string;
  phone: string;
  isActive: boolean;
  code?: string | null;
  coverageNotes?: string | null;
  tariffTier?: string | null;
}

export interface Department {
  id: string;
  name: string;
  head: string;
  isActive: boolean;
  code?: string | null;
  description?: string | null;
}

export interface HospitalSettings {
  hospitalName: string;
  address: string;
  phone: string;
  email: string;
  taxId: string;
  consultationFee: number;
  generalMedicineFee: number;
  pediatricsFee: number;
  specialistFee: number;
  autoBackup: boolean;
  emailNotifications: boolean;
  staffDiscount: number;
  timezone?: string;
  consultationTypes?: Array<{ value: string; label: string }>;
  appointmentTimeSlots?: string[];
  appointmentTypes?: AppointmentTypeConfig[];
  shiftDefinitions?: ShiftDefinition[];
}

export interface ShiftDefinition {
  code: string;
  name: string;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
  isOpenEnded: boolean;
  graceMinutes: number;
  active: boolean;
}

export type AppointmentRoutingTarget = "doctor" | "nursing" | "diagnostic_only";

export interface AppointmentTypeConfig {
  value: string;
  label: string;
  category: string;
  defaultFee: number;
  durationMinutes: number;
  routingTarget: AppointmentRoutingTarget;
  defaultDepartmentCode?: string;
  bypassUpfrontPayment: boolean;
  active: boolean;
}

export interface Patient {
  id: string;
  name: string;
  firstName?: string;
  lastName?: string;
  dob?: string;
  age: number;
  gender: string;
  phone: string;
  email: string;
  address?: string;
  lastVisit?: string;
  patientType: "cash" | "hmo";
  careStatus?: PatientCareStatus;
  hmoProvider?: string;
  hmoPolicyNumber?: string;
  medicalHistory?: string[];
  allergies?: string[];
  medicalHistoryStr?: string;
  allergiesStr?: string;
  visits?: Array<{
    id: string;
    date: string;
    type: string;
    doctor: string;
    diagnosis: string;
    vitals: Record<string, string>;
    presentingComplaints?: string;
    historyOfComplaints?: string;
    noShowAt?: string;
    rescheduledFrom?: string;
    cancellationReason?: string;
    autoClosedReason?: string;
    autoClosedCreditedAmount?: number;
    notes?: string;
    workflowStatus?: "awaiting_payment" | "awaiting_hmo_authorization" | "authorization_denied" | "awaiting_vitals" | "in_progress" | "ongoing_treatment" | "admission_pending" | "admitted" | "completed" | "cancelled";
    doctorReviewRequired?: boolean;
    labRequestStatuses?: string[];
    pharmacyOrderStatuses?: string[];
    prescriptionWaitingForPharmacy?: boolean;
    physicalExamination?: string;
    treatmentPlan?: string;
    prescriptions?: Array<string | { medication: string; instructions: string }>;
    labTests?: Array<{ id: string; name: string; status?: string; result?: string; date?: string }>;
    labRequests?: Array<{
      id: string;
      status: string;
      tests: Array<{
        id: string;
        testId: string;
        name: string;
        authorizationStatus: string;
        rejectionResolution?: string;
        result?: string;
      }>;
      billId?: string;
    }>;
    clinicalNotes?: Array<{
      id: string;
      diagnosis: string;
      physicalExamination: string;
      notes: string;
      treatmentPlan: string;
      authoredBy: string;
      createdAt: string;
    }>;
    doctorChanges?: Array<{
      id: string;
      date?: string;
      fromDoctor?: string;
      toDoctor?: string;
      fromDepartment?: string;
      toDepartment?: string;
      changedAt?: string;
      changedBy?: string;
      priceDifference?: number;
      notes?: string;
    }>;
  }>;
  bills?: unknown[];
  balance?: number;
  accountBalance?: number;
  isStaff?: boolean;
  staffId?: string;
  isMinor?: boolean;
  guardian?: {
    name: string;
    relationship: string;
    phone: string;
    email?: string;
    address?: string;
  };
  salutation?: string;
  maritalStatus?: string;
  religion?: string;
  nationality?: string;
  stateOfOrigin?: string;
  occupation?: string;
  bloodGroup?: string;
  nextOfKin?: {
    fullName: string;
    phone: string;
    address?: string;
    relationship?: string;
  };
}

export interface PatientCareStatus {
  kind: "admission_pending" | "admitted" | "discharge_pending";
  requestNumber?: string;
  admissionNumber?: string;
  wardName?: string;
  bedNumber?: string;
}

export interface Appointment {
  id: string;
  patientId: string;
  patientName: string;
  date: string;
  time: string;
  type: string;
  status: "scheduled" | "no_show" | "checked_in" | "cancelled" | "completed" | "In Progress";
  doctor?: string;
  doctorId?: string;
  consultationType?: string;
  labTestIds?: string[];
  preferredShiftCode?: string;
  notes?: string;
  presentingComplaints?: string;
  historyOfComplaints?: string;
  visitId?: string;
  careStatus?: PatientCareStatus;
  billId?: string;
  visitStatus?: "awaiting_payment" | "awaiting_hmo_authorization" | "authorization_denied" | "awaiting_vitals" | "in_progress" | "ongoing_treatment" | "admission_pending" | "admitted" | "completed" | "cancelled";
  visitLabRequestStatuses?: string[];
  visitPharmacyOrderStatuses?: string[];
  visitPrescriptionWaitingForPharmacy?: boolean;
  vaccinationDetails?: unknown;
  noShowAt?: string;
  rescheduledFrom?: string;
  cancellationReason?: string;
  autoClosedReason?: string;
  autoClosedCreditedAmount?: number;
  createdAt?: string;
  updatedAt?: string;
}
