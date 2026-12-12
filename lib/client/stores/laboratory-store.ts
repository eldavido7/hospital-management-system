"use client";

import { create } from "zustand";
import { apiRequest } from "@/lib/client/api/request";
import type { LabCatalogTest, LabRequestDto, LabRequestPage } from "@/lib/client/types/laboratory";

type LabFilters = { status?: LabRequestDto["status"]; search?: string; page?: number; pageSize?: number };
type ResultInput = {
  itemId: string;
  value: string;
  notes?: string;
  parameters: { name: string; value: string }[];
};
type LaboratoryStore = {
  tests: LabCatalogTest[];
  testsLoaded: boolean;
  requests: LabRequestDto[];
  requestsLoadedKey: string | null;
  requestTotal: number;
  requestsLoading: boolean;
  hasLoaded: boolean;
  lastQueryKey: string | null;
  isLoading: boolean;
  error: string | null;
  loadTests: (refresh?: boolean) => Promise<LabCatalogTest[]>;
  loadRequests: (filters?: LabFilters, refresh?: boolean) => Promise<LabRequestPage>;
  loadAllRequests: (refresh?: boolean) => Promise<LabRequestDto[]>;
  saveTest: (input: Omit<LabCatalogTest, "id" | "normalRange" | "unit">, testCode?: string) => Promise<LabCatalogTest>;
  createRequest: (input: { patientId: string; visitId?: string; admissionNumber?: string; testIds: string[]; notes?: string }) => Promise<LabRequestDto>;
  startWork: (requestNumber: string) => Promise<LabRequestDto>;
  enterResults: (requestNumber: string, results: ResultInput[], notes?: string) => Promise<LabRequestDto>;
  authorizeRequest: (input: { requestNumber: string; decision: "approve" | "reject"; reason: string; itemIds: string[] }) => Promise<LabRequestDto>;
  amendResult: (input: { requestNumber: string; itemId: string; parameterId?: string; correctedValue: string; reason: string }) => Promise<LabRequestDto>;
  resolveRejectedItems: (input: { requestNumber: string; itemIds: string[]; resolution: "cancel" | "patient_pay"; reason: string; patientConsent: boolean }) => Promise<LabRequestDto>;
  invalidateRequests: () => void;
  clearCache: () => void;
};

let cacheGeneration = 0;
let requestGeneration = 0;
let testsRequest: Promise<LabCatalogTest[]> | null = null;
let allRequestsRequest: Promise<LabRequestDto[]> | null = null;
const allRequestsKey = "all";
const requestPageSize = 100;
const pageCache = new Map<string, LabRequestPage>();
const pageRequests = new Map<string, Promise<LabRequestPage>>();
const creationKeys = new Map<string, { signature: string; key: string }>();
const resultKeys = new Map<string, { signature: string; key: string }>();
const resolutionKeys = new Map<string, { signature: string; key: string }>();

function filterKey(filters: LabFilters = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  return params.toString();
}

function idempotencyKey(
  cache: Map<string, { signature: string; key: string }>,
  subject: string,
  signature: string,
) {
  const previous = cache.get(subject);
  if (previous?.signature === signature) return previous.key;
  const key = crypto.randomUUID();
  cache.set(subject, { signature, key });
  return key;
}

function updateCachedRequests(set: (updater: (state: LaboratoryStore) => Partial<LaboratoryStore>) => void, request: LabRequestDto) {
  set((state) => ({
    requests: state.requestsLoadedKey
      ? [request, ...state.requests.filter((item) => item.id !== request.id)]
      : state.requests,
    requestTotal: state.requestsLoadedKey === allRequestsKey && !state.requests.some((item) => item.id === request.id)
      ? state.requestTotal + 1
      : state.requestTotal,
  }));
  for (const [key, page] of pageCache) {
    if (page.requests.some((item) => item.id === request.id)) {
      pageCache.set(key, { ...page, requests: [request, ...page.requests.filter((item) => item.id !== request.id)] });
    }
  }
}

function invalidateClinicalHistory(request: LabRequestDto) {
  void import("@/lib/client/stores/patient-store").then(({ usePatientStore }) => {
    usePatientStore.getState().invalidatePatient(request.patientId);
  });
  if (request.visitId) {
    void import("@/lib/client/stores/clinical-store").then(({ useClinicalStore }) => {
      useClinicalStore.getState().invalidateQueue("doctor");
    });
  }
}

export const useLaboratoryStore = create<LaboratoryStore>((set, get) => ({
  tests: [],
  testsLoaded: false,
  requests: [],
  requestsLoadedKey: null,
  requestTotal: 0,
  requestsLoading: false,
  hasLoaded: false,
  lastQueryKey: null,
  isLoading: false,
  error: null,

  loadTests: async (refresh = false) => {
    if (!refresh && get().hasLoaded && get().lastQueryKey === "tests") return get().tests;
    if (testsRequest) return testsRequest;
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    let request!: Promise<LabCatalogTest[]>;
    request = apiRequest<{ tests: LabCatalogTest[] }>("/api/laboratory/tests")
      .then(({ tests }) => {
        if (generation === cacheGeneration) set({ tests, testsLoaded: true, hasLoaded: true, lastQueryKey: "tests" });
        return tests;
      })
      .catch((error) => {
        if (generation === cacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load laboratory tests." });
        throw error;
      })
      .finally(() => {
        if (generation === cacheGeneration) set({ isLoading: false });
        if (testsRequest === request) testsRequest = null;
      });
    testsRequest = request;
    return request;
  },

  loadRequests: async (filters = {}, refresh = false) => {
    const key = filterKey(filters);
    if (!refresh && pageCache.has(key)) {
      const cached = pageCache.get(key)!;
      set({
        requests: cached.requests,
        requestTotal: cached.total,
        requestsLoadedKey: key,
        hasLoaded: true,
        lastQueryKey: key || "all",
        requestsLoading: false,
        error: null,
      });
      return cached;
    }
    const pending = pageRequests.get(key);
    if (pending) return pending;
    const generation = cacheGeneration;
    const requestVersion = requestGeneration;
    set({ isLoading: true, requestsLoading: true, error: null });
    const query = key ? `?${key}` : "";
    let request!: Promise<LabRequestPage>;
    request = apiRequest<LabRequestPage>(`/api/laboratory${query}`)
      .then((result) => {
        if (generation === cacheGeneration && requestVersion === requestGeneration) {
          pageCache.set(key, result);
          set({ requests: result.requests, requestTotal: result.total, requestsLoadedKey: key, hasLoaded: true, lastQueryKey: key || "all" });
        }
        return result;
      })
      .catch((error) => {
        if (generation === cacheGeneration && requestVersion === requestGeneration) set({ error: error instanceof Error ? error.message : "Unable to load laboratory requests." });
        throw error;
      })
      .finally(() => {
        if (generation === cacheGeneration && requestVersion === requestGeneration) {
          set({ isLoading: false, requestsLoading: false });
        }
        if (pageRequests.get(key) === request) pageRequests.delete(key);
      });
    pageRequests.set(key, request);
    return request;
  },

  loadAllRequests: async (refresh = false) => {
    const state = get();
    if (!refresh && state.requestsLoadedKey === allRequestsKey) return state.requests;
    if (allRequestsRequest) return allRequestsRequest;
    const generation = cacheGeneration;
    const requestVersion = requestGeneration;
    set({ isLoading: true, requestsLoading: true, error: null });
    const loadPage = (page: number) =>
      apiRequest<LabRequestPage>(`/api/laboratory?page=${page}&pageSize=${requestPageSize}`);
    let request!: Promise<LabRequestDto[]>;
    request = (async () => {
      try {
        const firstPage = await loadPage(1);
        const pageCount = Math.ceil(firstPage.total / requestPageSize);
        const remainingPages = await Promise.all(
          Array.from({ length: Math.max(0, pageCount - 1) }, (_, index) => loadPage(index + 2)),
        );
        const requests = [
          ...firstPage.requests,
          ...remainingPages.flatMap((page) => page.requests),
        ];
        if (generation === cacheGeneration && requestVersion === requestGeneration) {
          set({
            requests,
            requestTotal: firstPage.total,
            requestsLoadedKey: allRequestsKey,
            hasLoaded: true,
            lastQueryKey: "all",
          });
        }
        return requests;
      } catch (error) {
        if (generation === cacheGeneration && requestVersion === requestGeneration) {
          set({ error: error instanceof Error ? error.message : "Unable to load laboratory requests." });
        }
        throw error;
      } finally {
        if (generation === cacheGeneration && requestVersion === requestGeneration) {
          set({ isLoading: false, requestsLoading: false });
        }
        if (allRequestsRequest === request) allRequestsRequest = null;
      }
    })();
    allRequestsRequest = request;
    return request;
  },

  saveTest: async (input, testCode) => {
    const url = testCode ? `/api/laboratory/tests/${encodeURIComponent(testCode)}` : "/api/laboratory/tests";
    const { test } = await apiRequest<{ test: LabCatalogTest }>(url, {
      method: testCode ? "PUT" : "POST",
      body: JSON.stringify(input),
    });
    set((state) => ({
      tests: [test, ...state.tests.filter((item) => item.id !== test.id)],
      testsLoaded: true,
    }));
    return test;
  },

  createRequest: async (input) => {
    const signature = JSON.stringify(input);
    const key = idempotencyKey(creationKeys, input.patientId, signature);
    const { labRequest } = await apiRequest<{ labRequest: LabRequestDto }>("/api/laboratory", {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: key }),
    });
    creationKeys.delete(input.patientId);
    updateCachedRequests(set, labRequest);
    return labRequest;
  },

  startWork: async (requestNumber) => {
    const { labRequest } = await apiRequest<{ labRequest: LabRequestDto }>(`/api/laboratory/${encodeURIComponent(requestNumber)}/work`, { method: "POST" });
    updateCachedRequests(set, labRequest);
    return labRequest;
  },

  enterResults: async (requestNumber, results, notes) => {
    const signature = JSON.stringify({ results, notes });
    const key = idempotencyKey(resultKeys, requestNumber, signature);
    const { labRequest } = await apiRequest<{ labRequest: LabRequestDto }>(`/api/laboratory/${encodeURIComponent(requestNumber)}/results`, {
      method: "POST",
      body: JSON.stringify({ results, notes, idempotencyKey: key }),
    });
    resultKeys.delete(requestNumber);
    updateCachedRequests(set, labRequest);
    invalidateClinicalHistory(labRequest);
    return labRequest;
  },

  authorizeRequest: async (input) => {
    const signature = JSON.stringify(input);
    const key = idempotencyKey(resolutionKeys, `authorization:${input.requestNumber}`, signature);
    const { labRequest } = await apiRequest<{ labRequest: LabRequestDto }>(`/api/laboratory/${encodeURIComponent(input.requestNumber)}/authorization`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: key }),
    });
    resolutionKeys.delete(`authorization:${input.requestNumber}`);
    updateCachedRequests(set, labRequest);
    return labRequest;
  },

  amendResult: async (input) => {
    const signature = JSON.stringify(input);
    const key = idempotencyKey(resultKeys, `amend:${input.requestNumber}:${input.itemId}`, signature);
    const { labRequest } = await apiRequest<{ labRequest: LabRequestDto }>(
      `/api/laboratory/${encodeURIComponent(input.requestNumber)}/results/${encodeURIComponent(input.itemId)}/amendment`,
      { method: "POST", body: JSON.stringify({ ...input, idempotencyKey: key }) },
    );
    resultKeys.delete(`amend:${input.requestNumber}:${input.itemId}`);
    updateCachedRequests(set, labRequest);
    invalidateClinicalHistory(labRequest);
    return labRequest;
  },

  resolveRejectedItems: async (input) => {
    const signature = JSON.stringify(input);
    const key = idempotencyKey(resolutionKeys, input.requestNumber, signature);
    const { labRequest } = await apiRequest<{ labRequest: LabRequestDto }>(`/api/laboratory/${encodeURIComponent(input.requestNumber)}/resolution`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: key }),
    });
    resolutionKeys.delete(input.requestNumber);
    updateCachedRequests(set, labRequest);
    return labRequest;
  },

  invalidateRequests: () => {
    requestGeneration += 1;
    allRequestsRequest = null;
    pageCache.clear();
    pageRequests.clear();
    set({ requests: [], requestsLoadedKey: null, requestTotal: 0, requestsLoading: false, hasLoaded: false, lastQueryKey: null, error: null });
  },

  clearCache: () => {
    cacheGeneration += 1;
    requestGeneration += 1;
    testsRequest = null;
    allRequestsRequest = null;
    pageCache.clear();
    pageRequests.clear();
    creationKeys.clear();
    resultKeys.clear();
    resolutionKeys.clear();
    set({ tests: [], testsLoaded: false, requests: [], requestsLoadedKey: null, requestTotal: 0, requestsLoading: false, hasLoaded: false, lastQueryKey: null, isLoading: false, error: null });
  },
}));
