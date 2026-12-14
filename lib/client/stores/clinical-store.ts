"use client";

import { create } from "zustand";
import { apiRequest } from "@/lib/client/api/request";
import type { ClinicalVisit } from "@/lib/client/types/clinical";

type QueueType = "vitals" | "doctor";
type ConsultationInput = {
  diagnosis: string;
  physicalExamination: string;
  notes: string;
  treatmentPlan: string;
  prescriptions: { medication: string; instructions: string }[];
  labTestIds: string[];
  action: "send_to_lab" | "send_to_pharmacy" | "complete";
};
type RejectedLabResolution = {
  requestNumber: string;
  itemIds: string[];
  resolution: "cancel" | "patient_pay";
  reason: string;
  patientConsent: boolean;
};
type DeniedVisitResolution = {
  resolution: "patient_pay" | "cancel";
  reason: string;
  patientConsent: boolean;
};

type ClinicalStore = {
  vitalsQueue: ClinicalVisit[];
  doctorQueue: ClinicalVisit[];
  selectedVisit: ClinicalVisit | null;
  queueLoaded: Record<QueueType, boolean>;
  hasLoaded: Record<QueueType, boolean>;
  lastQueryKey: Record<QueueType, string | null>;
  isLoading: boolean;
  error: string | null;
  loadQueue: (type: QueueType, refresh?: boolean) => Promise<ClinicalVisit[]>;
  loadVisit: (visitNumber: string, refresh?: boolean) => Promise<ClinicalVisit>;
  recordVitals: (visitNumber: string, input: Omit<ClinicalVisit["vitals"], "bmi" | "bmiInterpretation">) => Promise<ClinicalVisit>;
  assignVisit: (visitNumber: string, doctorId: string, reason?: string) => Promise<ClinicalVisit>;
  saveConsultation: (visitNumber: string, input: ConsultationInput) => Promise<ClinicalVisit>;
  authorizeVisit: (visitNumber: string, decision: "approve" | "deny", reason: string) => Promise<ClinicalVisit>;
  resubmitVisitAuthorization: (visitNumber: string, reason: string) => Promise<ClinicalVisit>;
  resolveDeniedVisit: (visitNumber: string, input: DeniedVisitResolution) => Promise<ClinicalVisit>;
  resolveRejectedLabItems: (input: RejectedLabResolution) => Promise<void>;
  invalidateQueue: (type?: QueueType) => void;
  markAdmissionPending: (visitNumber: string, requestNumber?: string) => void;
  clearCache: () => void;
};

let cacheGeneration = 0;
const queueRequests = new Map<QueueType, Promise<ClinicalVisit[]>>();
const visitRequests = new Map<string, Promise<ClinicalVisit>>();
const visitCache = new Map<string, ClinicalVisit>();
const consultationKeys = new Map<string, { signature: string; key: string }>();
const vitalsKeys = new Map<string, { signature: string; key: string }>();
const resubmitKeys = new Map<string, { signature: string; key: string }>();
const resolutionKeys = new Map<string, { signature: string; key: string }>();
const visitResolutionKeys = new Map<string, { signature: string; key: string }>();

function setVisit(set: (updater: (state: ClinicalStore) => Partial<ClinicalStore>) => void, visit: ClinicalVisit) {
  visitCache.set(visit.id, visit);
  void import("@/lib/client/stores/patient-store").then(({ usePatientStore }) => {
    usePatientStore.getState().invalidatePatient(visit.patient.id);
  });
  set((state) => {
    const vitalsQueue = state.queueLoaded.vitals
      ? visit.workflowStatus === "awaiting_vitals"
        ? [visit, ...state.vitalsQueue.filter((item) => item.id !== visit.id)]
        : state.vitalsQueue.filter((item) => item.id !== visit.id)
      : state.vitalsQueue;
    const doctorQueue = state.queueLoaded.doctor
      ? visit.doctorReviewRequired && ["in_progress", "authorization_denied"].includes(visit.workflowStatus)
        ? [visit, ...state.doctorQueue.filter((item) => item.id !== visit.id)]
        : state.doctorQueue.filter((item) => item.id !== visit.id)
      : state.doctorQueue;
    return {
      selectedVisit: state.selectedVisit?.id === visit.id ? visit : state.selectedVisit,
      vitalsQueue,
      doctorQueue,
    };
  });
}

function keyForConsultation(
  keys: Map<string, { signature: string; key: string }>,
  visitNumber: string,
  signature: string,
) {
  const previous = keys.get(visitNumber);
  if (previous?.signature === signature) return previous.key;
  const key = crypto.randomUUID();
  keys.set(visitNumber, { signature, key });
  return key;
}

export const useClinicalStore = create<ClinicalStore>((set, get) => ({
  vitalsQueue: [],
  doctorQueue: [],
  selectedVisit: null,
  queueLoaded: { vitals: false, doctor: false },
  hasLoaded: { vitals: false, doctor: false },
  lastQueryKey: { vitals: null, doctor: null },
  isLoading: false,
  error: null,

  loadQueue: async (type, refresh = false) => {
    const state = get();
    const current = type === "vitals" ? state.vitalsQueue : state.doctorQueue;
    if (state.hasLoaded[type] && state.lastQueryKey[type] === type && !refresh) return current;
    const pending = queueRequests.get(type);
    if (pending) return pending;
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    let request!: Promise<ClinicalVisit[]>;
    request = apiRequest<{ visits: ClinicalVisit[] }>(`/api/clinical/queue?type=${type}`)
      .then(({ visits }) => {
        if (generation === cacheGeneration) {
          visits.forEach((visit) => visitCache.set(visit.id, visit));
          set((state) => ({
            [type === "vitals" ? "vitalsQueue" : "doctorQueue"]: visits,
            queueLoaded: { ...state.queueLoaded, [type]: true },
            hasLoaded: { ...state.hasLoaded, [type]: true },
            lastQueryKey: { ...state.lastQueryKey, [type]: type },
          }));
        }
        return visits;
      })
      .catch((error) => {
        if (generation === cacheGeneration) {
          set({ error: error instanceof Error ? error.message : "Unable to load the clinical queue." });
        }
        throw error;
      })
      .finally(() => {
        if (generation === cacheGeneration) set({ isLoading: false });
        if (queueRequests.get(type) === request) queueRequests.delete(type);
      });
    queueRequests.set(type, request);
    return request;
  },

  loadVisit: async (visitNumber, refresh = false) => {
    const cached = visitCache.get(visitNumber);
    if (cached && !refresh) {
      set({ selectedVisit: cached });
      return cached;
    }
    const pending = visitRequests.get(visitNumber);
    if (pending) return pending;
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    let request!: Promise<ClinicalVisit>;
    request = apiRequest<{ visit: ClinicalVisit }>(`/api/clinical/visits/${encodeURIComponent(visitNumber)}`)
      .then(({ visit }) => {
        if (generation === cacheGeneration) {
          visitCache.set(visit.id, visit);
          set({ selectedVisit: visit });
        }
        return visit;
      })
      .catch((error) => {
        if (generation === cacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load the encounter." });
        throw error;
      })
      .finally(() => {
        if (generation === cacheGeneration) set({ isLoading: false });
        if (visitRequests.get(visitNumber) === request) visitRequests.delete(visitNumber);
      });
    visitRequests.set(visitNumber, request);
    return request;
  },

  recordVitals: async (visitNumber, input) => {
    const signature = JSON.stringify(input);
    const idempotencyKey = keyForConsultation(vitalsKeys, visitNumber, signature);
    const { visit } = await apiRequest<{ visit: ClinicalVisit }>(`/api/clinical/visits/${encodeURIComponent(visitNumber)}/vitals`, {
      method: "POST",
      body: JSON.stringify({
        ...input,
        idempotencyKey,
        temperature: Number.parseFloat(input.temperature),
        heartRate: Number.parseInt(input.heartRate, 10),
        respiratoryRate: input.respiratoryRate ? Number.parseInt(input.respiratoryRate, 10) : undefined,
        oxygenSaturation: input.oxygenSaturation ? Number.parseFloat(input.oxygenSaturation) : undefined,
        weight: input.weight ? Number.parseFloat(input.weight) : undefined,
        height: input.height ? Number.parseFloat(input.height) : undefined,
      }),
    });
    vitalsKeys.delete(visitNumber);
    setVisit(set, visit);
    return visit;
  },

  assignVisit: async (visitNumber, doctorId, reason) => {
    const { visit } = await apiRequest<{ visit: ClinicalVisit }>(`/api/clinical/visits/${encodeURIComponent(visitNumber)}/assignment`, {
      method: "POST",
      body: JSON.stringify({ doctorId, reason }),
    });
    setVisit(set, visit);
    return visit;
  },

  saveConsultation: async (visitNumber, input) => {
    const signature = JSON.stringify(input);
    const idempotencyKey = keyForConsultation(consultationKeys, visitNumber, signature);
    const { visit } = await apiRequest<{ visit: ClinicalVisit }>(`/api/clinical/visits/${encodeURIComponent(visitNumber)}/consultation`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey }),
    });
    consultationKeys.delete(visitNumber);
    if (input.action === "send_to_lab") {
      void import("@/lib/client/stores/laboratory-store").then(({ useLaboratoryStore }) => {
        useLaboratoryStore.getState().invalidateRequests();
      });
    }
    setVisit(set, visit);
    return visit;
  },

  authorizeVisit: async (visitNumber, decision, reason) => {
    const { visit } = await apiRequest<{ visit: ClinicalVisit }>(`/api/clinical/visits/${encodeURIComponent(visitNumber)}/authorization`, {
      method: "POST",
      body: JSON.stringify({ decision, reason }),
    });
    setVisit(set, visit);
    return visit;
  },

  resubmitVisitAuthorization: async (visitNumber, reason) => {
    const signature = JSON.stringify({ reason });
    const idempotencyKey = keyForConsultation(resubmitKeys, visitNumber, signature);
    const { visit } = await apiRequest<{ visit: ClinicalVisit }>(`/api/clinical/visits/${encodeURIComponent(visitNumber)}/authorization/resubmit`, {
      method: "POST",
      body: JSON.stringify({ reason, idempotencyKey }),
    });
    resubmitKeys.delete(visitNumber);
    setVisit(set, visit);
    return visit;
  },

  resolveDeniedVisit: async (visitNumber, input) => {
    const signature = JSON.stringify(input);
    const idempotencyKey = keyForConsultation(visitResolutionKeys, visitNumber, signature);
    const { visit } = await apiRequest<{ visit: ClinicalVisit }>(`/api/clinical/visits/${encodeURIComponent(visitNumber)}/resolution`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey }),
    });
    visitResolutionKeys.delete(visitNumber);
    setVisit(set, visit);
    return visit;
  },

  resolveRejectedLabItems: async (input) => {
    const signature = JSON.stringify(input);
    const idempotencyKey = keyForConsultation(resolutionKeys, input.requestNumber, signature);
    const { labRequest } = await apiRequest<{ labRequest: import("@/lib/client/types/laboratory").LabRequestDto }>(`/api/laboratory/${encodeURIComponent(input.requestNumber)}/resolution`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey }),
    });
    resolutionKeys.delete(input.requestNumber);
    const relatedVisit = [...visitCache.values()].find((visit) => visit.labRequests.some((request) => request.id === labRequest.id));
    if (relatedVisit) {
      const tests = labRequest.tests.map((test) => ({
        id: test.id,
        testId: test.testId,
        name: test.name,
        authorizationStatus: test.authorizationStatus,
        rejectionResolution: test.rejectionResolution,
        result: test.result,
      }));
      setVisit(set, {
        ...relatedVisit,
        labRequests: relatedVisit.labRequests.map((request) =>
          request.id === labRequest.id ? { ...request, status: labRequest.status, tests } : request,
        ),
      });
    }
  },

  invalidateQueue: (type) => {
    set((state) => ({
      queueLoaded: type
        ? { ...state.queueLoaded, [type]: false }
        : { vitals: false, doctor: false },
      hasLoaded: type
        ? { ...state.hasLoaded, [type]: false }
        : { vitals: false, doctor: false },
      lastQueryKey: type
        ? { ...state.lastQueryKey, [type]: null }
        : { vitals: null, doctor: null },
    }));
  },

  markAdmissionPending: (visitNumber, requestNumber) => {
    const previous = visitCache.get(visitNumber);
    const updated = previous
      ? { ...previous, workflowStatus: "admission_pending" as const, doctorReviewRequired: false, careStatus: { kind: "admission_pending" as const, requestNumber } }
      : undefined;
    if (updated) visitCache.set(visitNumber, updated);
    set((state) => ({
      doctorQueue: state.doctorQueue.filter((visit) => visit.id !== visitNumber),
      vitalsQueue: state.vitalsQueue.filter((visit) => visit.id !== visitNumber),
      selectedVisit: state.selectedVisit?.id === visitNumber ? updated ?? null : state.selectedVisit,
      hasLoaded: { ...state.hasLoaded, doctor: false, vitals: false },
    }));
  },

  clearCache: () => {
    cacheGeneration += 1;
    queueRequests.clear();
    visitRequests.clear();
    visitCache.clear();
    consultationKeys.clear();
    vitalsKeys.clear();
    resubmitKeys.clear();
    resolutionKeys.clear();
    set({
      vitalsQueue: [],
      doctorQueue: [],
      selectedVisit: null,
      queueLoaded: { vitals: false, doctor: false },
      hasLoaded: { vitals: false, doctor: false },
      lastQueryKey: { vitals: null, doctor: null },
      isLoading: false,
      error: null,
    });
  },
}));
