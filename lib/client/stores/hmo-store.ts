"use client";

import { create } from "zustand";
import { apiRequest } from "@/lib/client/api/request";
import type { ClinicalVisit } from "@/lib/client/types/clinical";
import type { LabRequestDto } from "@/lib/client/types/laboratory";

type HmoStore = {
  visits: ClinicalVisit[];
  labRequests: LabRequestDto[];
  isLoaded: boolean;
  isLoading: boolean;
  error: string | null;
  loadAuthorizations: (refresh?: boolean) => Promise<void>;
  decideVisit: (visitNumber: string, decision: "approve" | "deny", reason: string) => Promise<void>;
  decideLabItems: (input: { requestNumber: string; decision: "approve" | "reject"; reason: string; itemIds: string[] }) => Promise<void>;
  clearCache: () => void;
};

let cacheGeneration = 0;
let queueRequest: Promise<void> | null = null;
const decisionKeys = new Map<string, { signature: string; key: string }>();

function requestKey(subject: string, signature: string) {
  const previous = decisionKeys.get(subject);
  if (previous?.signature === signature) return previous.key;
  const key = crypto.randomUUID();
  decisionKeys.set(subject, { signature, key });
  return key;
}

export const useHmoStore = create<HmoStore>((set, get) => ({
  visits: [],
  labRequests: [],
  isLoaded: false,
  isLoading: false,
  error: null,

  loadAuthorizations: (refresh = false) => {
    if (get().isLoaded && !refresh) return Promise.resolve();
    if (queueRequest) return queueRequest;
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    let request!: Promise<void>;
    request = apiRequest<{ visits: ClinicalVisit[]; labRequests: LabRequestDto[] }>("/api/hmo/authorizations")
      .then((result) => {
        if (generation === cacheGeneration) set({ ...result, isLoaded: true });
      })
      .catch((error) => {
        if (generation === cacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load HMO authorizations." });
        throw error;
      })
      .finally(() => {
        if (generation === cacheGeneration) set({ isLoading: false });
        if (queueRequest === request) queueRequest = null;
      });
    queueRequest = request;
    return request;
  },

  decideVisit: async (visitNumber, decision, reason) => {
    const signature = JSON.stringify({ decision, reason });
    const idempotencyKey = requestKey(`visit:${visitNumber}`, signature);
    const { visit } = await apiRequest<{ visit: ClinicalVisit }>(`/api/clinical/visits/${encodeURIComponent(visitNumber)}/authorization`, {
      method: "POST",
      body: JSON.stringify({ decision, reason, idempotencyKey }),
    });
    decisionKeys.delete(`visit:${visitNumber}`);
    set((state) => ({ visits: state.visits.filter((item) => item.id !== visit.id) }));
    void import("@/lib/client/stores/clinical-store").then(({ useClinicalStore }) => {
      useClinicalStore.getState().invalidateQueue();
    });
    void import("@/lib/client/stores/patient-store").then(({ usePatientStore }) => {
      usePatientStore.getState().invalidatePatient(visit.patient.id);
    });
  },

  decideLabItems: async (input) => {
    const signature = JSON.stringify({
      decision: input.decision,
      reason: input.reason,
      itemIds: [...input.itemIds].sort(),
    });
    const idempotencyKey = requestKey(`lab:${input.requestNumber}`, signature);
    const { labRequest } = await apiRequest<{ labRequest: LabRequestDto }>(`/api/laboratory/${encodeURIComponent(input.requestNumber)}/authorization`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey }),
    });
    decisionKeys.delete(`lab:${input.requestNumber}`);
    set((state) => ({
      labRequests: labRequest.status === "awaiting_authorization"
        ? [labRequest, ...state.labRequests.filter((item) => item.id !== labRequest.id)]
        : state.labRequests.filter((item) => item.id !== labRequest.id),
    }));
    void import("@/lib/client/stores/laboratory-store").then(({ useLaboratoryStore }) => {
      useLaboratoryStore.getState().invalidateRequests();
    });
    void import("@/lib/client/stores/clinical-store").then(({ useClinicalStore }) => {
      useClinicalStore.getState().invalidateQueue("doctor");
    });
    void import("@/lib/client/stores/patient-store").then(({ usePatientStore }) => {
      usePatientStore.getState().invalidatePatient(labRequest.patientId);
    });
  },

  clearCache: () => {
    cacheGeneration += 1;
    queueRequest = null;
    decisionKeys.clear();
    set({ visits: [], labRequests: [], isLoaded: false, isLoading: false, error: null });
  },
}));
