"use client";

import { create } from "zustand";
import { apiRequest } from "@/lib/client/api/request";
import type { ClinicalVisit } from "@/lib/client/types/clinical";
import type { LabRequestDto } from "@/lib/client/types/laboratory";
import type { BillingBill } from "@/lib/client/stores/billing-store";

type HmoStore = {
  visits: ClinicalVisit[];
  labRequests: LabRequestDto[];
  pendingBills: BillingBill[];
  admissionRequests: Array<{ id: string; patientId: string; patientName: string; provisionalDiagnosis: string; recommendedWard: string; createdAt: string }>;
  isLoaded: boolean;
  hasLoaded: boolean;
  lastQueryKey: string | null;
  isLoading: boolean;
  error: string | null;
  loadAuthorizations: (refresh?: boolean) => Promise<void>;
  decideVisit: (visitNumber: string, decision: "approve" | "deny", reason: string) => Promise<void>;
  decideLabItems: (input: {
    requestNumber: string;
    decision: "approve" | "reject";
    reason: string;
    itemIds: string[];
    coverageMode?: "full" | "percentage" | "fixed" | "itemized";
    percentage?: number;
    fixedAmount?: number;
    authorizationCode?: string;
    itemCoverage?: Array<{ itemId: string; mode: "full" | "percentage" | "fixed" | "excluded"; percentage?: number; fixedAmount?: number; note?: string }>;
  }) => Promise<void>;
  clearCache: () => void;
  claims: HmoClaim[];
  claimsLoaded: boolean;
  loadClaims: (refresh?: boolean) => Promise<HmoClaim[]>;
  createClaim: (input: { sourceType: "visit" | "lab" | "pharmacy" | "vaccination" | "inpatient"; sourceId: string }) => Promise<HmoClaim>;
  decideClaim: (input: {
    claimNumber: string;
    decision: "approve" | "reject";
    approvalCode?: string;
    reason?: string;
    itemIds: string[];
    coverageMode?: "full" | "percentage" | "fixed" | "itemized";
    percentage?: number;
    fixedAmount?: number;
    itemCoverage?: Array<{ itemId: string; mode: "full" | "percentage" | "fixed" | "excluded"; percentage?: number; fixedAmount?: number; note?: string }>;
  }) => Promise<HmoClaim>;
  resolveClaimItems: (input: { claimNumber: string; itemIds: string[]; resolution: "cancel" | "patient_pay"; reason: string; patientConsent: boolean }) => Promise<HmoClaim>;
};

export type HmoClaim = {
  id: string;
  providerId: string;
  providerName: string;
  patientId: string;
  patientName: string;
  policyNumber?: string;
  sourceType: "visit" | "lab" | "pharmacy" | "vaccination" | "inpatient";
  sourceId: string;
  status: "draft" | "submitted" | "approved" | "rejected" | "cancelled";
  approvalCode?: string;
  approvalAmount?: number;
  coverageMode?: "full" | "percentage" | "fixed" | "itemized";
  hmoCoveredAmount: number;
  patientShareAmount: number;
  alreadyPaidAmount: number;
  authorizationCode?: string;
  decisionNote?: string;
  rejectionReason?: string;
  notes?: string;
  submittedBy?: string;
  submittedAt?: string;
  processedBy?: string;
  processedAt?: string;
  items: Array<{
    id: string;
    description: string;
    quantity: number;
    unitPrice: number;
    submittedAmount: number;
    approvedAmount?: number;
    decision?: "pending" | "approved" | "partial" | "rejected";
    coverageMode?: "full" | "percentage" | "fixed" | "excluded";
    coveragePercent?: number;
    hmoCoveredAmount: number;
    patientShareAmount: number;
    patientPaidAmount: number;
    decisionNote?: string;
    status: "submitted" | "approved" | "rejected";
    rejectionReason?: string;
    sourceDepartment?: string;
    sourceId?: string;
    resolution: "unresolved" | "cancelled" | "converted_to_patient_pay";
    resolutionReason?: string;
    patientPayBillId?: string;
  }>;
  history: Array<{ status: string; actor?: string; reason?: string; createdAt: string }>;
  createdAt: string;
};

let cacheGeneration = 0;
let queueRequest: Promise<void> | null = null;
let claimsRequest: Promise<HmoClaim[]> | null = null;
const decisionKeys = new Map<string, { signature: string; key: string }>();

function requestKey(subject: string, signature: string) {
  const previous = decisionKeys.get(subject);
  if (previous?.signature === signature) return previous.key;
  const key = crypto.randomUUID();
  decisionKeys.set(subject, { signature, key });
  return key;
}

function invalidateHmoReceivers() {
  void import("@/lib/client/stores/inpatient-store").then(({ useInpatientStore }) => useInpatientStore.getState().invalidate());
  void import("@/lib/client/stores/billing-store").then(({ useBillingStore }) => useBillingStore.getState().clearCache());
  void import("@/lib/client/stores/dashboard-store").then(({ useDashboardStore }) => useDashboardStore.getState().clearCache());
}

export const useHmoStore = create<HmoStore>((set, get) => ({
  visits: [],
  labRequests: [],
  pendingBills: [],
  admissionRequests: [],
  claims: [],
  claimsLoaded: false,
  isLoaded: false,
  hasLoaded: false,
  lastQueryKey: null,
  isLoading: false,
  error: null,

  loadAuthorizations: (refresh = false) => {
    if (get().hasLoaded && get().lastQueryKey === "authorizations" && !refresh) return Promise.resolve();
    if (queueRequest) return queueRequest;
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    let request!: Promise<void>;
    request = apiRequest<{
      visits: ClinicalVisit[];
      labRequests: LabRequestDto[];
      admissionRequests: HmoStore["admissionRequests"];
      pendingBills: BillingBill[];
    }>("/api/hmo/authorizations")
      .then((result) => {
        if (generation === cacheGeneration) set({ ...result, isLoaded: true, hasLoaded: true, lastQueryKey: "authorizations" });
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
      coverageMode: input.coverageMode ?? "full",
      percentage: input.percentage ?? null,
      fixedAmount: input.fixedAmount ?? null,
      authorizationCode: input.authorizationCode?.trim() ?? "",
      itemCoverage: input.itemCoverage ?? [],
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
    invalidateHmoReceivers();
  },

  clearCache: () => {
    cacheGeneration += 1;
    queueRequest = null;
    claimsRequest = null;
    decisionKeys.clear();
    set({
      visits: [],
      labRequests: [],
      admissionRequests: [],
      pendingBills: [],
      claims: [],
      claimsLoaded: false,
      isLoaded: false,
      hasLoaded: false,
      lastQueryKey: null,
      isLoading: false,
      error: null,
    });
  },
  loadClaims: async (refresh = false) => {
    if (get().claimsLoaded && !refresh) return get().claims;
    if (claimsRequest) return claimsRequest;
    const generation = cacheGeneration;
    let request!: Promise<HmoClaim[]>;
    request = (async () => {
      set({ isLoading: true, error: null });
      try {
        const result = await apiRequest<{ claims: HmoClaim[] }>("/api/hmo/claims");
        if (generation === cacheGeneration) set({ claims: result.claims, claimsLoaded: true });
        return result.claims;
      } catch (error) {
        if (generation === cacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load HMO claims." });
        throw error;
      } finally {
        if (generation === cacheGeneration) set({ isLoading: false });
        if (claimsRequest === request) claimsRequest = null;
      }
    })();
    claimsRequest = request;
    return request;
  },
  createClaim: async (input) => {
    const key = crypto.randomUUID();
    const { claim } = await apiRequest<{ claim: HmoClaim }>("/api/hmo/claims", {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: key }),
    });
    set((state) => ({ claims: [claim, ...state.claims.filter((item) => item.id !== claim.id)], claimsLoaded: true }));
    return claim;
  },
  decideClaim: async (input) => {
    const key = crypto.randomUUID();
    const { claim } = await apiRequest<{ claim: HmoClaim }>(`/api/hmo/claims/${encodeURIComponent(input.claimNumber)}/decision`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: key }),
    });
    set((state) => ({ claims: [claim, ...state.claims.filter((item) => item.id !== claim.id)] }));
    invalidateHmoReceivers();
    return claim;
  },
  resolveClaimItems: async (input) => {
    const signature = JSON.stringify({ ...input, itemIds: [...input.itemIds].sort() });
    const subject = `claim-resolution:${input.claimNumber}`;
    const key = requestKey(subject, signature);
    const { claim } = await apiRequest<{ claim: HmoClaim }>(`/api/hmo/claims/${encodeURIComponent(input.claimNumber)}/resolution`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: key }),
    });
    decisionKeys.delete(subject);
    set((state) => ({ claims: [claim, ...state.claims.filter((item) => item.id !== claim.id)] }));
    invalidateHmoReceivers();
    return claim;
  },
}));
