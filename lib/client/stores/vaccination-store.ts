"use client";

import { create } from "zustand";
import { apiRequest } from "@/lib/client/api/request";

export type VaccinationOrder = {
  id: string;
  appointmentId: string;
  patientId: string;
  patientName: string;
  patientType: "cash" | "hmo";
  hmoProvider?: string;
  ageInYears?: number;
  vaccineId: string;
  vaccineName: string;
  vaccineType: string;
  doseType: "initial" | "review" | "subsequent" | "one_off";
  date: string;
  scheduledAt: string;
  appointmentStatus: string;
  status: "scheduled" | "awaiting_review" | "denied" | "awaiting_payment" | "awaiting_authorization" | "authorized" | "in_progress" | "deferred" | "completed" | "cancelled";
  price: number;
  governmentProvided: boolean;
  eligibilityIssue?: string;
  eligibilityOverrideReason?: string;
  reviewReason?: string;
  authorizationReason?: string;
  rejectionReason?: string;
  billNumber?: string;
  billStatus?: string;
  hmoCoveredAmount?: number;
  patientShareAmount?: number;
  alreadyPaidAmount?: number;
  billItems: Array<{ id: string; description: string; amount: number }>;
  createdBy: string;
  reviewedBy?: string;
  administeredAt?: string;
  administeredBy?: string;
  dose?: string;
  route?: string;
  site?: string;
  notes?: string;
  nextDueDate?: string;
};

type IdempotencyRequest = { signature: string; key: string };
type VaccinationStore = {
  orders: VaccinationOrder[];
  history: VaccinationOrder[];
  ordersLoaded: boolean;
  ordersLoadedStatus: string | null;
  ordersHasLoaded: boolean;
  ordersLastQueryKey: string | null;
  historyLoadedPatient: string | null;
  isLoading: boolean;
  error: string | null;
  loadOrders: (status?: string, refresh?: boolean) => Promise<VaccinationOrder[]>;
  loadHistory: (patientNumber: string) => Promise<VaccinationOrder[]>;
  checkEligibility: (input: { patientNumber: string; vaccineCode: string; doseType: VaccinationOrder["doseType"] }) => Promise<{ eligible: boolean; issue?: string; doseType: VaccinationOrder["doseType"] }>;
  schedule: (input: { patientNumber: string; vaccineCode: string; doseType: VaccinationOrder["doseType"]; date: string; time: string; notes?: string }) => Promise<VaccinationOrder>;
  checkIn: (orderNumber: string) => Promise<VaccinationOrder>;
  review: (input: { orderNumber: string; decision: "approve" | "deny"; reason: string; eligibilityOverrideReason?: string }) => Promise<VaccinationOrder>;
  authorize: (
    orderNumber: string,
    decision: "approve" | "reject",
    reason: string,
    coverage?: {
      coverageMode?: "full" | "percentage" | "fixed" | "itemized";
      percentage?: number;
      fixedAmount?: number;
      authorizationCode?: string;
      itemCoverage?: Array<{ itemId: string; mode: "full" | "percentage" | "fixed" | "excluded"; percentage?: number; fixedAmount?: number; note?: string }>;
    },
  ) => Promise<VaccinationOrder>;
  administer: (input: { orderNumber: string; dose: string; route: string; site: string; notes: string }) => Promise<VaccinationOrder>;
  defer: (orderNumber: string, reason: string) => Promise<VaccinationOrder>;
  reschedule: (orderNumber: string, date: string, time: string) => Promise<VaccinationOrder>;
  cancel: (orderNumber: string, reason: string) => Promise<VaccinationOrder>;
  invalidate: () => void;
};

const requestKeys = new Map<string, IdempotencyRequest>();
const orderLoadRequests = new Map<string, Promise<VaccinationOrder[]>>();
let vaccinationCacheGeneration = 0;

function requestKey(subject: string, input: unknown) {
  const signature = JSON.stringify(input);
  const existing = requestKeys.get(subject);
  if (existing?.signature === signature) return existing.key;
  const key = crypto.randomUUID();
  requestKeys.set(subject, { signature, key });
  return key;
}

function replaceOrder(orders: VaccinationOrder[], order: VaccinationOrder) {
  return [order, ...orders.filter((item) => item.id !== order.id)];
}

function invalidateVaccinationReceivers(order: VaccinationOrder) {
  void import("@/lib/client/stores/vaccination-store").then(({ useVaccinationStore }) => {
    useVaccinationStore.setState({ ordersHasLoaded: false, ordersLastQueryKey: null, ordersLoaded: false });
  });
  void import("@/lib/client/stores/billing-store").then(({ useBillingStore }) => useBillingStore.getState().clearCache());
  void import("@/lib/client/stores/appointment-store").then(({ useAppointmentStore }) => useAppointmentStore.getState().invalidateWorkflowStatus(order.patientId));
  void import("@/lib/client/stores/pharmacy-store").then(({ usePharmacyStore }) => usePharmacyStore.getState().invalidate());
  void import("@/lib/client/stores/inpatient-store").then(({ useInpatientStore }) => useInpatientStore.getState().invalidate());
  void import("@/lib/client/stores/dashboard-store").then(({ useDashboardStore }) => useDashboardStore.getState().clearCache());
  void import("@/lib/client/stores/hmo-store").then(({ useHmoStore }) => useHmoStore.getState().clearCache());
}

export const useVaccinationStore = create<VaccinationStore>((set, get) => ({
  orders: [],
  history: [],
  ordersLoaded: false,
  ordersLoadedStatus: null,
  ordersHasLoaded: false,
  ordersLastQueryKey: null,
  historyLoadedPatient: null,
  isLoading: false,
  error: null,

  loadOrders: async (status, refresh = false) => {
    const key = status ?? "all";
    if (!refresh && get().ordersHasLoaded && get().ordersLastQueryKey === key) return get().orders;
    const pending = orderLoadRequests.get(key);
    if (pending) return pending;
    const generation = vaccinationCacheGeneration;
    let request!: Promise<VaccinationOrder[]>;
    request = (async () => {
      set({ isLoading: true, error: null });
      try {
        const query = status ? `?status=${encodeURIComponent(status)}` : "";
        const { vaccinations } = await apiRequest<{ vaccinations: VaccinationOrder[] }>(`/api/vaccinations${query}`);
        if (generation === vaccinationCacheGeneration) set({ orders: vaccinations, ordersLoaded: true, ordersLoadedStatus: key, ordersHasLoaded: true, ordersLastQueryKey: key });
        return vaccinations;
      } catch (error) {
        if (generation === vaccinationCacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load vaccinations." });
        throw error;
      } finally {
        if (generation === vaccinationCacheGeneration) set({ isLoading: false });
        if (orderLoadRequests.get(key) === request) orderLoadRequests.delete(key);
      }
    })();
    orderLoadRequests.set(key, request);
    return request;
  },

  loadHistory: async (patientNumber) => {
    if (get().historyLoadedPatient === patientNumber) return get().history;
    set({ isLoading: true, error: null });
    try {
    const { vaccinations } = await apiRequest<{ vaccinations: VaccinationOrder[] }>(`/api/vaccinations/history/${encodeURIComponent(patientNumber)}`);
    set({ history: vaccinations, historyLoadedPatient: patientNumber });
    return vaccinations;
    } catch (error) {
      set({ error: error instanceof Error ? error.message : "Unable to load vaccination history." });
      throw error;
    } finally {
      set({ isLoading: false });
    }
  },

  checkEligibility: (input) => {
    const params = new URLSearchParams(input);
    return apiRequest(`/api/vaccinations/eligibility?${params.toString()}`);
  },

  schedule: async (input) => {
    const key = requestKey(`schedule:${input.patientNumber}:${input.vaccineCode}`, input);
    const { vaccination } = await apiRequest<{ vaccination: VaccinationOrder }>("/api/vaccinations", {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: key }),
    });
    requestKeys.delete(`schedule:${input.patientNumber}:${input.vaccineCode}`);
    set((state) => ({ orders: replaceOrder(state.orders, vaccination) }));
    invalidateVaccinationReceivers(vaccination);
    return vaccination;
  },

  checkIn: async (orderNumber) => {
    const { vaccination } = await apiRequest<{ vaccination: VaccinationOrder }>(`/api/vaccinations/${encodeURIComponent(orderNumber)}/check-in`, { method: "POST" });
    set((state) => ({ orders: replaceOrder(state.orders, vaccination) }));
    invalidateVaccinationReceivers(vaccination);
    return vaccination;
  },

  review: async (input) => {
    const { vaccination } = await apiRequest<{ vaccination: VaccinationOrder }>(`/api/vaccinations/${encodeURIComponent(input.orderNumber)}/review`, {
      method: "POST",
      body: JSON.stringify(input),
    });
    set((state) => ({ orders: replaceOrder(state.orders, vaccination) }));
    invalidateVaccinationReceivers(vaccination);
    return vaccination;
  },

  authorize: async (orderNumber, decision, reason, coverage) => {
    const { vaccination } = await apiRequest<{ vaccination: VaccinationOrder }>(`/api/vaccinations/${encodeURIComponent(orderNumber)}/authorization`, {
      method: "POST",
      body: JSON.stringify({ decision, reason, ...coverage }),
    });
    set((state) => ({ orders: replaceOrder(state.orders, vaccination) }));
    invalidateVaccinationReceivers(vaccination);
    return vaccination;
  },

  administer: async (input) => {
    const key = requestKey(`administer:${input.orderNumber}`, input);
    const { vaccination } = await apiRequest<{ vaccination: VaccinationOrder }>(`/api/vaccinations/${encodeURIComponent(input.orderNumber)}/administer`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: key }),
    });
    requestKeys.delete(`administer:${input.orderNumber}`);
    set((state) => ({ orders: replaceOrder(state.orders, vaccination) }));
    invalidateVaccinationReceivers(vaccination);
    return vaccination;
  },

  defer: async (orderNumber, reason) => {
    const { vaccination } = await apiRequest<{ vaccination: VaccinationOrder }>(`/api/vaccinations/${encodeURIComponent(orderNumber)}/defer`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
    set((state) => ({ orders: replaceOrder(state.orders, vaccination) }));
    invalidateVaccinationReceivers(vaccination);
    return vaccination;
  },

  reschedule: async (orderNumber, date, time) => {
    const { vaccination } = await apiRequest<{ vaccination: VaccinationOrder }>(`/api/vaccinations/${encodeURIComponent(orderNumber)}/reschedule`, {
      method: "POST",
      body: JSON.stringify({ date, time }),
    });
    set((state) => ({ orders: replaceOrder(state.orders, vaccination) }));
    invalidateVaccinationReceivers(vaccination);
    return vaccination;
  },

  cancel: async (orderNumber, reason) => {
    const input = { orderNumber, reason };
    const key = requestKey(`cancel:${orderNumber}`, input);
    const { vaccination } = await apiRequest<{ vaccination: VaccinationOrder }>(`/api/vaccinations/${encodeURIComponent(orderNumber)}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason, idempotencyKey: key }),
    });
    requestKeys.delete(`cancel:${orderNumber}`);
    set((state) => ({ orders: replaceOrder(state.orders, vaccination) }));
    invalidateVaccinationReceivers(vaccination);
    return vaccination;
  },

  invalidate: () => {
    vaccinationCacheGeneration += 1;
    orderLoadRequests.clear();
    set({
    orders: [],
    history: [],
    ordersLoaded: false,
    ordersLoadedStatus: null,
    historyLoadedPatient: null,
    isLoading: false,
    error: null,
    });
  },
}));
