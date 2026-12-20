"use client";

import { create } from "zustand";
import { apiRequest } from "@/lib/client/api/request";

export type InpatientBed = {
  id: string;
  number: string;
  type: string;
  dailyRate: number;
  status: "available" | "occupied" | "maintenance" | "cleaning";
  maintenanceReason?: string;
  wardId: string;
  wardName: string;
  wardCode: string;
  wardTier: string;
  depositAmount: number;
};

export type InpatientAdmission = {
  id: string;
  patientId: string;
  patientName: string;
  age: number;
  gender: string;
  patientType: "cash" | "hmo";
  allergies: string[];
  status: "admitted" | "discharge_initiated" | "discharged" | "cancelled";
  visitNumber?: string;
  isHmoConverted: boolean;
  paymentMode: "cash" | "hmo";
  depositAmount: number;
  depositApplied: number;
  balancePaid: number;
  netBalanceDue: number;
  hmoPreAuthCode?: string;
  hmoApprovedTier?: string;
  hmoApprovedDays?: number;
  hmoOverrunFlag: boolean;
  hmoOverrunReason?: string;
  emergencyBypassReason?: string;
  diagnosis: string;
  admissionNotes: string;
  dischargeSummary?: string;
  dischargeDisposition: "normal" | "referred" | "dama" | "deceased";
  dispositionNotes: string;
  finalDiagnosis: string;
  dischargeInitiatedAt?: string;
  dischargeInitiatedById?: string;
  dischargeInitiatedBy?: string;
  dischargeAuthorizedById?: string;
  dischargeAuthorizedBy?: string;
  dischargeAuthorizationNote?: string;
  dischargeOrderSource?: string;
  dischargeDoctorAcknowledgedAt?: string;
  admittedAt: string;
  dischargedAt?: string;
  doctor: string;
  doctorId: string;
  admittedBy: string;
  dischargedBy?: string;
  bed: InpatientBed;
  billNumber?: string;
  billStatus?: string;
  billSubtotal?: number;
  billTotal?: number;
  billItems: Array<{ id: string; description: string; quantity: number; unitPrice: number; lineTotal: number; sourceDepartment?: string; sourceId?: string; status: string }>;
  billPayments: Array<{ amount: number; method: string; paidAt: string }>;
  bedChargePreview: Array<{ bedNumber: string; wardName: string; start: string; end: string; days: number; dailyRate: number; amount: number }>;
  runningBreakdown: {
    bedCharges: number;
    bedHmoCoveredAmount: number;
    bedOverstayAmount: number;
    laboratory: number;
    pharmacy: number;
    wardMedications: number;
    injections: number;
    consumables: number;
    deposits: number;
    payments: number;
    hmoCoveredAmount: number;
    patientShareAmount: number;
  };
  observations: Array<{
    id: string;
    temperature?: number;
    bloodPressure: string;
    pulseRate?: number;
    respiratoryRate?: number;
    oxygenSaturation?: number;
    weight?: number;
    height?: number;
    bmi?: number;
    bmiInterpretation: string;
    remarks: string;
    nurse: string;
    recordedAt: string;
  }>;
  treatmentOrders: Array<{
    id: string;
    internalId: string;
    description: string;
    medicationType: string;
    route: string;
    dosage: string;
    duration: string;
    frequency: string;
    instructions: string;
    productCode?: string;
    productName?: string;
    bundleRole?: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
    status: "ordered" | "administered" | "cancelled" | "discontinued";
    orderedBy: string;
    orderedAt: string;
    administrations: Array<{
      id: string;
      quantity: number;
      dose: string;
      route: string;
      site: string;
      notes: string;
      outcome: "given" | "held" | "refused";
      outcomeReason: string;
      administeredBy: string;
      administeredAt: string;
    }>;
    consumables: Array<{
      id: string;
      internalId: string;
      description: string;
      productCode?: string;
      productName?: string;
      quantity: number;
      unitPrice: number;
      lineTotal: number;
      status: "ordered" | "administered" | "cancelled";
      bundleRole?: string;
      administrations: Array<{ id: string; quantity: number; dose: string; route: string; site: string; notes: string; outcome: "given" | "held" | "refused"; outcomeReason: string; administeredBy: string; administeredAt: string }>;
    }>;
  }>;
  transfers: Array<{
    id: string;
    from: string;
    fromDailyRate: number;
    to: string;
    toDailyRate: number;
    reason: string;
    actor: string;
    transferredAt: string;
  }>;
  wardNotes: Array<{ id: string; category: string; note: string; author: string; authorRole: string; recordedAt: string }>;
};

export type DischargeDoctor = { id: string; name: string; staffCode: string };

export type AdmissionRequest = {
  id: string;
  patientId: string;
  patientName: string;
  patientType: "cash" | "hmo";
  visitNumber?: string;
  requestedBy: string;
  recommendedWardId?: string;
  recommendedWardName?: string;
  recommendedWardType: string;
  provisionalDiagnosis: string;
  clinicalNotes: string;
  urgency: "routine" | "emergency";
  status: "pending_admission" | "hmo_pending" | "admitted" | "cancelled";
  hmoPreAuthCode?: string;
  hmoApprovedTier?: string;
  hmoApprovedDays?: number;
  hmoDecisionReason?: string;
  createdAt: string;
};

let inpatientCacheGeneration = 0;
let inpatientSummaryRequest: Promise<InpatientSummary> | null = null;

type InpatientSummary = {
  wards: Array<{ id: string; name: string; code: string; location: string; tier: string; depositAmount: number; beds: Array<{ id: string; number: string; type: string; dailyRate: number; status: InpatientBed["status"]; maintenanceReason?: string }> }>;
  beds: InpatientBed[];
  admissions: InpatientAdmission[];
  admissionRequests: AdmissionRequest[];
  stats: { totalBeds: number; occupiedBeds: number; availableBeds: number; occupancyRate: number };
};

type InpatientStore = InpatientSummary & {
  isLoaded: boolean;
  hasLoaded: boolean;
  lastQueryKey: string | null;
  isLoading: boolean;
  error: string | null;
  dischargeDoctors: DischargeDoctor[];
  hasLoadedDischargeDoctors: boolean;
  load: (refresh?: boolean) => Promise<InpatientSummary>;
  loadDischargeDoctors: () => Promise<DischargeDoctor[]>;
  admit: (input: { patientNumber: string; bedId: string; doctorStaffCode: string; visitNumber?: string; diagnosis: string; notes?: string; depositAmount?: number; emergencyBypassReason?: string; hmoPreAuthCode?: string; hmoApprovedTier?: string; hmoApprovedDays?: number; hmoAuthorizationReason?: string; patientPayConsent?: boolean; patientPayConsentReason?: string; requestNumber?: string }) => Promise<InpatientAdmission>;
  createAdmissionRequest: (input: { patientNumber: string; visitNumber?: string; recommendedWardId?: string; recommendedWardType?: string; provisionalDiagnosis: string; clinicalNotes?: string; encounterDocumentation?: { diagnosis: string; physicalExamination: string; notes: string; treatmentPlan: string }; urgency: "routine" | "emergency" }) => Promise<AdmissionRequest>;
  authorizeAdmissionRequest: (requestNumber: string, input: { preAuthCode: string; approvedTier: string; approvedDays: number; reason?: string }) => Promise<AdmissionRequest>;
  resolveAdmissionRequest: (requestNumber: string, input: { resolution: "patient_pay" | "cancel"; reason: string; patientConsent?: boolean }) => Promise<AdmissionRequest>;
  createWard: (input: { name: string; code: string; location?: string; tier?: string; depositAmount: number }) => Promise<unknown>;
  updateWard: (wardId: string, input: { name?: string; location?: string; tier?: string; depositAmount?: number; active?: boolean }) => Promise<unknown>;
  createBed: (input: { wardId: string; bedNumber: string; type?: string; dailyRate: number; status?: "available" | "maintenance" | "cleaning" }) => Promise<unknown>;
  updateBed: (bedId: string, input: { bedNumber?: string; type?: string; dailyRate?: number; status?: "available" | "maintenance" | "cleaning"; reason?: string }) => Promise<unknown>;
  markBedReady: (bedId: string) => Promise<unknown>;
  recordWardNote: (admissionNumber: string, input: { category: "DOCTOR_ROUND" | "NURSING_MORNING" | "NURSING_AFTERNOON" | "NURSING_NIGHT" | "INCIDENT_PROCEDURE"; note: string }) => Promise<InpatientAdmission>;
  initiateClinicalDischarge: (admissionNumber: string, input: { dischargeSummary: string; finalDiagnosis?: string; dischargeAuthorizedById?: string; dischargeAuthorizationNote?: string; takeHomeMedications?: Array<{ productId: string; medication: string; quantity: number; dosage?: string; route?: string; frequency?: string; duration?: string; notes?: string }> }) => Promise<InpatientAdmission>;
  acknowledgeDischarge: (admissionNumber: string) => Promise<InpatientAdmission>;
  cancelDischarge: (admissionNumber: string, reason: string) => Promise<InpatientAdmission>;
  recalculateFinalBill: (admissionNumber: string) => Promise<{ billNumber: string; billTotal: number; paidAmount: number; balanceDue: number; status: string }>;
  orderInpatientMedication: (admissionNumber: string, items: Array<{ productId: string; quantity: number; dosage?: string; route?: string; frequency?: string; duration?: string; notes?: string }>) => Promise<unknown>;
  checkout: (admissionNumber: string, overrideReason?: string, disposition?: "normal" | "referred" | "dama" | "deceased", dispositionNotes?: string) => Promise<InpatientAdmission>;
  cancelAdmission: (admissionNumber: string, reason: string) => Promise<InpatientAdmission>;
  updateHmoAuthorization: (admissionNumber: string, input: { preAuthCode: string; approvedTier: string; approvedDays: number; reason?: string }) => Promise<unknown>;
  convertHmoOverrun: (admissionNumber: string, input: { reason: string; patientConsent: boolean }) => Promise<unknown>;
  convertPayerToHmo: (admissionNumber: string, input: { preAuthCode: string; approvedTier: string; approvedDays: number; reason: string }) => Promise<InpatientAdmission>;
  transfer: (admissionNumber: string, toBedId: string, reason: string) => Promise<InpatientAdmission>;
  observe: (admissionNumber: string, input: { temperature?: number; bloodPressure?: string; pulseRate?: number; respiratoryRate?: number; oxygenSaturation?: number; weight?: number; height?: number; remarks?: string }) => Promise<InpatientAdmission>;
  orderTreatment: (admissionNumber: string, input: { productId?: string; description: string; medicationType?: string; route?: string; dosage?: string; duration?: string; frequency?: string; instructions?: string; quantity: number; consumables?: Array<{ productId: string; quantity: number; role: "syringe" | "water_for_injection" | "cannula" }> }) => Promise<InpatientAdmission>;
  administerTreatment: (admissionNumber: string, orderNumber: string, input: { quantity: number; dose?: string; route?: string; site?: string; notes?: string; outcome?: "given" | "held" | "refused"; outcomeReason?: string }) => Promise<InpatientAdmission>;
  discontinueTreatment: (admissionNumber: string, orderNumber: string, reason: string) => Promise<InpatientAdmission>;
  invalidate: () => void;
};

function replaceAdmission(admissions: InpatientAdmission[], admission: InpatientAdmission) {
  return [admission, ...admissions.filter((item) => item.id !== admission.id)];
}

function invalidateInpatientReceivers(patientNumber?: string) {
  void import("@/lib/client/stores/billing-store").then(({ useBillingStore }) => useBillingStore.getState().clearCache());
  void import("@/lib/client/stores/hmo-store").then(({ useHmoStore }) => useHmoStore.getState().clearCache());
  void import("@/lib/client/stores/dashboard-store").then(({ useDashboardStore }) => useDashboardStore.getState().clearCache());
  void import("@/lib/client/stores/laboratory-store").then(({ useLaboratoryStore }) => useLaboratoryStore.getState().invalidateRequests());
  void import("@/lib/client/stores/pharmacy-store").then(({ usePharmacyStore }) => usePharmacyStore.getState().invalidate());
  void import("@/lib/client/stores/clinical-store").then(({ useClinicalStore }) => useClinicalStore.getState().invalidateQueue());
  void import("@/lib/client/stores/appointment-store").then(({ useAppointmentStore }) => useAppointmentStore.getState().clearCache());
  if (patientNumber) void import("@/lib/client/stores/patient-store").then(({ usePatientStore }) => usePatientStore.getState().invalidatePatient(patientNumber));
}

export const useInpatientStore = create<InpatientStore>((set, get) => ({
  wards: [],
  beds: [],
  admissions: [],
  admissionRequests: [],
  stats: { totalBeds: 0, occupiedBeds: 0, availableBeds: 0, occupancyRate: 0 },
  isLoaded: false,
  hasLoaded: false,
  lastQueryKey: null,
  isLoading: false,
  error: null,
  dischargeDoctors: [],
  hasLoadedDischargeDoctors: false,
  load: async (refresh = false) => {
    if (get().hasLoaded && get().lastQueryKey === "summary" && !refresh) {
      return { wards: get().wards, beds: get().beds, admissions: get().admissions, admissionRequests: get().admissionRequests, stats: get().stats };
    }
    if (inpatientSummaryRequest) return inpatientSummaryRequest;
    const generation = inpatientCacheGeneration;
    let request!: Promise<InpatientSummary>;
    request = (async () => {
      set({ isLoading: true, error: null });
      try {
        const summary = await apiRequest<InpatientSummary>("/api/inpatient/admissions");
        if (generation === inpatientCacheGeneration) set({ ...summary, isLoaded: true, hasLoaded: true, lastQueryKey: "summary" });
        return summary;
      } catch (error) {
        if (generation === inpatientCacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load inpatient data." });
        throw error;
      } finally {
        if (generation === inpatientCacheGeneration) set({ isLoading: false });
        if (inpatientSummaryRequest === request) inpatientSummaryRequest = null;
      }
    })();
    inpatientSummaryRequest = request;
    return request;
  },
  loadDischargeDoctors: async () => {
    if (get().hasLoadedDischargeDoctors) return get().dischargeDoctors;
    const { doctors } = await apiRequest<{ doctors: DischargeDoctor[] }>("/api/inpatient/discharge-doctors");
    set({ dischargeDoctors: doctors, hasLoadedDischargeDoctors: true });
    return doctors;
  },
  admit: async (input) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>("/api/inpatient/admissions", {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: crypto.randomUUID() }),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    invalidateInpatientReceivers(admission.patientId);
    await get().load(true);
    return admission;
  },
  createAdmissionRequest: async (input) => {
    const { request } = await apiRequest<{ request: AdmissionRequest }>("/api/inpatient/admission-requests", {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: crypto.randomUUID() }),
    });
    set((state) => ({ admissionRequests: [request, ...state.admissionRequests.filter((item) => item.id !== request.id)], hasLoaded: false }));
    if (input.visitNumber) {
      const { useClinicalStore } = await import("@/lib/client/stores/clinical-store");
      useClinicalStore.getState().markAdmissionPending(input.visitNumber, request.id);
    }
    const { usePatientStore } = await import("@/lib/client/stores/patient-store");
    usePatientStore.getState().invalidatePatient(input.patientNumber);
    const { useAppointmentStore } = await import("@/lib/client/stores/appointment-store");
    useAppointmentStore.getState().clearCache();
    return request;
  },
  authorizeAdmissionRequest: async (requestNumber, input) => {
    const { request } = await apiRequest<{ request: AdmissionRequest }>(`/api/inpatient/admission-requests/${encodeURIComponent(requestNumber)}/authorization`, {
      method: "POST",
      body: JSON.stringify(input),
    });
    set((state) => ({ admissionRequests: state.admissionRequests.map((item) => item.id === request.id ? request : item) }));
    const { usePatientStore } = await import("@/lib/client/stores/patient-store");
    usePatientStore.getState().invalidatePatient(request.patientId);
    if (request.visitNumber) {
      const { useClinicalStore } = await import("@/lib/client/stores/clinical-store");
      useClinicalStore.getState().invalidateQueue();
    }
    return request;
  },
  resolveAdmissionRequest: async (requestNumber, input) => {
    const { request } = await apiRequest<{ request: AdmissionRequest }>(`/api/inpatient/admission-requests/${encodeURIComponent(requestNumber)}/resolution`, {
      method: "POST",
      body: JSON.stringify(input),
    });
    set((state) => ({
      admissionRequests: request.status === "cancelled"
        ? state.admissionRequests.filter((item) => item.id !== request.id)
        : state.admissionRequests.map((item) => item.id === request.id ? request : item),
      hasLoaded: false,
    }));
    const { usePatientStore } = await import("@/lib/client/stores/patient-store");
    usePatientStore.getState().invalidatePatient(request.patientId);
    if (request.visitNumber) {
      const { useClinicalStore } = await import("@/lib/client/stores/clinical-store");
      useClinicalStore.getState().invalidateQueue();
    }
    const { useAppointmentStore } = await import("@/lib/client/stores/appointment-store");
    useAppointmentStore.getState().clearCache();
    return request;
  },
  createWard: async (input) => {
    const { ward } = await apiRequest<{ ward: unknown }>("/api/inpatient/wards", { method: "POST", body: JSON.stringify(input) });
    await get().load(true);
    return ward;
  },
  updateWard: async (wardId, input) => {
    const { ward } = await apiRequest<{ ward: unknown }>(`/api/inpatient/wards/${encodeURIComponent(wardId)}`, { method: "PATCH", body: JSON.stringify(input) });
    await get().load(true);
    return ward;
  },
  createBed: async (input) => {
    const { bed } = await apiRequest<{ bed: unknown }>("/api/inpatient/beds", { method: "POST", body: JSON.stringify(input) });
    await get().load(true);
    return bed;
  },
  updateBed: async (bedId, input) => {
    const { bed } = await apiRequest<{ bed: unknown }>(`/api/inpatient/beds/${encodeURIComponent(bedId)}`, { method: "PATCH", body: JSON.stringify(input) });
    await get().load(true);
    return bed;
  },
  markBedReady: async (bedId) => {
    const { bed } = await apiRequest<{ bed: unknown }>(`/api/inpatient/beds/${encodeURIComponent(bedId)}/ready`, { method: "POST" });
    await get().load(true);
    return bed;
  },
  recordWardNote: async (admissionNumber, input) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/ward-notes`, {
      method: "POST",
      body: JSON.stringify(input),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    return admission;
  },
  initiateClinicalDischarge: async (admissionNumber, input) => {
    let admission: InpatientAdmission;
    try {
      ({ admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/clinical-discharge`, {
        method: "POST",
        body: JSON.stringify({ ...input, idempotencyKey: crypto.randomUUID() }),
      }));
    } catch (error) {
      invalidateInpatientReceivers();
      await get().load(true);
      throw error;
    }
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    invalidateInpatientReceivers(admission.patientId);
    await get().load(true);
    return admission;
  },
  acknowledgeDischarge: async (admissionNumber) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/clinical-discharge`, {
      method: "PATCH",
      body: JSON.stringify({ action: "acknowledge" }),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    invalidateInpatientReceivers(admission.patientId);
    await get().load(true);
    return admission;
  },
  cancelDischarge: async (admissionNumber, reason) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/clinical-discharge`, {
      method: "PATCH",
      body: JSON.stringify({ action: "cancel", reason }),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    invalidateInpatientReceivers(admission.patientId);
    await get().load(true);
    return admission;
  },
  recalculateFinalBill: async (admissionNumber) => {
    const result = await apiRequest<{ billNumber: string; billTotal: number; paidAmount: number; balanceDue: number; status: string }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/recalculate`, {
      method: "POST",
      body: JSON.stringify({ idempotencyKey: crypto.randomUUID() }),
    });
    invalidateInpatientReceivers();
    await get().load(true);
    return result;
  },
  orderInpatientMedication: async (admissionNumber, items) => {
    const { order } = await apiRequest<{ order: unknown }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/medications`, {
      method: "POST",
      body: JSON.stringify({ items, idempotencyKey: crypto.randomUUID() }),
    });
    await get().load(true);
    return order;
  },
  checkout: async (admissionNumber, overrideReason, disposition = "normal", dispositionNotes) => {
    let admission: InpatientAdmission;
    try {
      ({ admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/checkout`, {
        method: "POST",
        body: JSON.stringify({ overrideReason, disposition, dispositionNotes, idempotencyKey: crypto.randomUUID() }),
      }));
    } catch (error) {
      invalidateInpatientReceivers();
      await get().load(true);
      throw error;
    }
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission), isLoaded: false }));
    invalidateInpatientReceivers(admission.patientId);
    await get().load(true);
    return admission;
  },
  cancelAdmission: async (admissionNumber, reason) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason, idempotencyKey: crypto.randomUUID() }),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission), isLoaded: false }));
    invalidateInpatientReceivers(admission.patientId);
    await get().load(true);
    return admission;
  },
  updateHmoAuthorization: async (admissionNumber, input) => {
    const { admission } = await apiRequest<{ admission: unknown }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/hmo-authorization`, {
      method: "POST",
      body: JSON.stringify(input),
    });
    await get().load(true);
    return admission;
  },
  convertHmoOverrun: async (admissionNumber, input) => {
    const { admission } = await apiRequest<{ admission: unknown }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/hmo-overrun-conversion`, {
      method: "POST",
      body: JSON.stringify(input),
    });
    await get().load(true);
    return admission;
  },
  convertPayerToHmo: async (admissionNumber, input) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/payer-conversion`, {
      method: "POST",
      body: JSON.stringify({ payerMode: "hmo", ...input, idempotencyKey: crypto.randomUUID() }),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    invalidateInpatientReceivers(admission.patientId);
    await get().load(true);
    return admission;
  },
  transfer: async (admissionNumber, toBedId, reason) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/transfer`, {
      method: "POST",
      body: JSON.stringify({ toBedId, reason }),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    await get().load(true);
    return admission;
  },
  observe: async (admissionNumber, input) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/observations`, {
      method: "POST",
      body: JSON.stringify(input),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    return admission;
  },
  orderTreatment: async (admissionNumber, input) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/treatments`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: crypto.randomUUID() }),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    return admission;
  },
  administerTreatment: async (admissionNumber, orderNumber, input) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/treatments/${encodeURIComponent(orderNumber)}/administer`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: crypto.randomUUID() }),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    return admission;
  },
  discontinueTreatment: async (admissionNumber, orderNumber, reason) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/treatments/${encodeURIComponent(orderNumber)}/discontinue`, {
      method: "POST",
      body: JSON.stringify({ reason, idempotencyKey: crypto.randomUUID() }),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    invalidateInpatientReceivers(admission.patientId);
    return admission;
  },
  invalidate: () => {
    inpatientCacheGeneration += 1;
    inpatientSummaryRequest = null;
    set({ wards: [], beds: [], admissions: [], admissionRequests: [], stats: { totalBeds: 0, occupiedBeds: 0, availableBeds: 0, occupancyRate: 0 }, isLoaded: false, hasLoaded: false, lastQueryKey: null, isLoading: false, error: null, dischargeDoctors: [], hasLoadedDischargeDoctors: false });
  },
}));
