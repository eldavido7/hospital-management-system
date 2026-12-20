"use client";

import { create } from "zustand";
import { apiRequest } from "@/lib/client/api/request";
import type { Appointment } from "@/lib/client/types/domain";
import { useAppointmentStore } from "@/lib/client/stores/appointment-store";
import { usePatientStore } from "@/lib/client/stores/patient-store";

export interface BillingItem {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  hmoDecision?: "pending" | "approved" | "partial" | "rejected";
  hmoCoverageMode?: "full" | "percentage" | "fixed" | "excluded";
  hmoCoveragePercent?: number;
  hmoCoveredAmount: number;
  patientShareAmount: number;
  hmoDecisionNote?: string;
  sourceDepartment?: string;
  sourceId?: string;
}

export interface BillingBill {
  id: string;
  patientId: string;
  patientName: string;
  patientType: "cash" | "hmo";
  hmoProviderName?: string;
  isStaff: boolean;
  visitId?: string;
  visitNumber?: string;
  visitStatus?: Appointment["visitStatus"];
  canUseAccountBalance: boolean;
  date: string;
  status: "pending" | "paid" | "cancelled" | "hmo_pending" | "billed" | "dispensed";
  type: "consultation" | "pharmacy" | "laboratory" | "medication" | "deposit" | "vaccination" | "other";
  destination?: "injection" | "final";
  items: BillingItem[];
  subtotal: number;
  discount: number;
  discountAmount: number;
  originalTotal: number;
  total: number;
  hmoCoverageMode?: "full" | "percentage" | "fixed" | "itemized";
  hmoCoveredAmount: number;
  patientShareAmount: number;
  hmoAuthorizationCode?: string;
  hmoDecisionNote?: string;
  paidAmount: number;
  balanceDue: number;
  doseItems: Array<{
    id: string;
    name: string;
    dosesOrdered: number;
    dosesPaid: number;
    dosesAuthorized: number;
    dosesAdministered: number;
    amountPerDose: number;
    firstDoseAmount: number;
    additionalDoseAmount: number;
  }>;
  paymentMethod?: "cash" | "card" | "transfer" | "balance";
  paymentReference?: string;
  paymentDate?: string;
  lastPaymentAmount: number;
  processedBy?: string;
  receiptNumber?: string;
  notes?: string;
  patientPayConsentReason?: string;
  cancellationReason?: string;
  cancelledAt?: string;
  createdBy: string;
}

type PatientHistoryResponse = {
  patient: { id: string; name: string; patientType: "cash" | "hmo" };
  balance: number;
  bills: BillingBill[];
};

export type BillBucket = "pending" | "paid" | "cancelled";
export type PaymentHistoryFilters = { q?: string; from?: string; to?: string; page?: number; pageSize?: number };
export type ConsultationContext = {
  bill: BillingBill;
  appointment: Appointment;
  paidTotal: number;
};
export type PatientExitResult = {
  visitId: string;
  visitNumber: string;
  patientNumber: string;
  status: "completed" | "cancelled";
  creditedAmount: number;
  alreadyClosed: boolean;
};

export type PatientAccountTransaction = {
  id: string;
  type:
    | "deposit_credit"
    | "bill_debit"
    | "cancellation_credit"
    | "consultation_adjustment_credit"
    | "CREDIT_UNUSED_SERVICE"
    | "inpatient_discharge_refund";
  amount: number;
  balanceAfter: number;
  billId?: string;
  reason?: string;
  actor?: string;
  createdAt: string;
};

export type InpatientAdmissionPaymentRow = {
  admissionNumber: string;
  patientId: string;
  patientName: string;
  status: "admitted" | "discharge_initiated";
  admittedAt: string;
  bedNumber: string;
  wardName: string;
  billNumber?: string;
  accruedSoFar: number;
  billTotal: number;
  deposits: number;
  totalPayments: number;
  billPayments?: number;
  admissionDeposits?: number;
  walletBalance?: number;
  estimatedBalanceDue: number;
  bedCharges: Array<{ bedNumber: string; wardName: string; days: number; dailyRate: number; amount: number }>;
};

export function patientAccountTransactionLabel(
  type: PatientAccountTransaction["type"],
) {
  switch (type) {
    case "deposit_credit":
      return "Deposit";
    case "bill_debit":
      return "Bill Redemption";
    case "cancellation_credit":
      return "Cancellation Credit";
    case "consultation_adjustment_credit":
      return "Consultation Adjustment";
    case "CREDIT_UNUSED_SERVICE":
      return "Unused-Service Credit";
    case "inpatient_discharge_refund":
      return "Inpatient Discharge Refund";
  }
}

export function patientAccountTransactionReference(
  transaction: PatientAccountTransaction,
) {
  return transaction.billId ?? transaction.reason ?? "—";
}

type BillingStore = {
  bills: BillingBill[];
  pendingBills: BillingBill[];
  paidTodayBills: BillingBill[];
  cancelledBills: BillingBill[];
  dashboardLoaded: boolean;
  hasLoaded: boolean;
  lastQueryKey: string | null;
  isLoading: boolean;
  error: string | null;
  paymentHistory: BillingBill[];
  paymentHistoryLoadedKey: string | null;
  paymentHistoryTotal: number;
  account: { patientId: string; patientNumber: string; patientName: string; balance: number; transactions: PatientAccountTransaction[]; bills: BillingBill[] } | null;
  accountLoadingPatient: string | null;
  patientHistory: { patientNumber: string; patientName: string; patientType: "cash" | "hmo"; balance: number; bills: BillingBill[] } | null;
  consultationContext: ConsultationContext | null;
  inpatientAdmissions: InpatientAdmissionPaymentRow[];
  inpatientAdmissionsLoaded: boolean;
  loadInpatientAdmissions: (refresh?: boolean) => Promise<InpatientAdmissionPaymentRow[]>;
  recordInpatientPayment: (input: { admissionNumber: string; action: "deposit" | "interim"; amount: number; method: "cash" | "card" | "transfer"; reference?: string }) => Promise<void>;
  loadDashboard: (refresh?: boolean) => Promise<void>;
  loadBills: (bucket: BillBucket, filters?: PaymentHistoryFilters, refresh?: boolean) => Promise<{ bills: BillingBill[]; total: number }>;
  loadBill: (billNumber: string) => Promise<BillingBill>;
  loadPaymentHistory: (filters?: PaymentHistoryFilters, refresh?: boolean) => Promise<void>;
  loadAccount: (patientIdOrNumber: string, refresh?: boolean) => Promise<void>;
  loadPatientHistory: (patientNumber: string, refresh?: boolean) => Promise<void>;
  loadConsultationContext: (billNumber: string, refresh?: boolean) => Promise<ConsultationContext>;
  changeConsultation: (billNumber: string, doctorId: string, consultationType: string) => Promise<ConsultationContext>;
  payBill: (billNumber: string, method: "cash" | "card" | "transfer" | "balance", reference?: string, doseAllocations?: Array<{ itemId: string; doses: number }>) => Promise<BillingBill>;
  cancelBill: (billNumber: string, reason: string) => Promise<BillingBill>;
  closeVisitForPatientExit: (visitNumber: string, reason: string) => Promise<PatientExitResult>;
  createDeposit: (input: { patientNumber: string; admissionNumber?: string; amount: number; method: "cash" | "card" | "transfer"; reference?: string; idempotencyKey: string }) => Promise<BillingBill>;
  clearCache: () => void;
  getBillById: (billNumber: string) => BillingBill | undefined;
  getPendingBills: () => BillingBill[];
  getPaidBills: () => BillingBill[];
  getCancelledBills: () => BillingBill[];
  getTodaysPaidBills: () => BillingBill[];
  calculateTotal: (items: BillingItem[]) => number;
};

let dashboardRequest: Promise<void> | null = null;
let inpatientAdmissionsRequest: Promise<InpatientAdmissionPaymentRow[]> | null = null;
let cacheGeneration = 0;
const billRequests = new Map<string, Promise<{ bills: BillingBill[]; total: number }>>();
const billCache = new Map<string, { bills: BillingBill[]; total: number }>();
const paymentHistoryCache = new Map<string, { bills: BillingBill[]; total: number }>();
const paymentHistoryRequests = new Map<string, Promise<{ bills: BillingBill[]; total: number }>>();
const accountCache = new Map<string, BillingStore["account"]>();
const accountRequests = new Map<string, Promise<void>>();
const singleBillRequests = new Map<string, Promise<BillingBill>>();
const patientHistoryCache = new Map<string, NonNullable<BillingStore["patientHistory"]>>();
const patientHistoryRequests = new Map<string, Promise<void>>();
const patientHistoryGeneration = new Map<string, number>();
const consultationContextCache = new Map<string, ConsultationContext>();
const consultationContextRequests = new Map<string, Promise<ConsultationContext>>();
type IdempotencyRequest = { signature: string; key: string };
const consultationChangeKeys = new Map<string, IdempotencyRequest>();
const billPaymentKeys = new Map<string, IdempotencyRequest>();

function invalidateAccountCache(patientIdOrNumber: string) {
  for (const [key, account] of accountCache) {
    if (
      key === patientIdOrNumber ||
      account?.patientId === patientIdOrNumber ||
      account?.patientNumber === patientIdOrNumber
    ) {
      accountCache.delete(key);
    }
  }
}
const billCancellationKeys = new Map<string, IdempotencyRequest>();
const visitExitKeys = new Map<string, IdempotencyRequest>();

function invalidatePatientHistory(patientNumber: string) {
  patientHistoryGeneration.set(patientNumber, (patientHistoryGeneration.get(patientNumber) ?? 0) + 1);
  patientHistoryCache.delete(patientNumber);
  patientHistoryRequests.delete(patientNumber);
}

function invalidateLaboratoryRequests(bill: BillingBill) {
  if (bill.type !== "laboratory") return;
  void import("@/lib/client/stores/laboratory-store").then(({ useLaboratoryStore }) => {
    useLaboratoryStore.getState().invalidateRequests();
  });
}

function invalidateDownstreamCaches(bill?: BillingBill) {
  void import("@/lib/client/stores/pharmacy-store").then(({ usePharmacyStore }) => {
    usePharmacyStore.getState().invalidate();
  });
  void import("@/lib/client/stores/vaccination-store").then(({ useVaccinationStore }) => {
    useVaccinationStore.getState().invalidate();
  });
  void import("@/lib/client/stores/inpatient-store").then(({ useInpatientStore }) => {
    useInpatientStore.getState().invalidate();
  });
  void import("@/lib/client/stores/hmo-store").then(({ useHmoStore }) => {
    useHmoStore.getState().clearCache();
  });
  void import("@/lib/client/stores/dashboard-store").then(({ useDashboardStore }) => {
    useDashboardStore.getState().clearCache();
  });
  void import("@/lib/client/stores/clinical-store").then(({ useClinicalStore }) => {
    useClinicalStore.getState().invalidateQueue();
  });
  if (bill?.type === "laboratory") invalidateLaboratoryRequests(bill);
}

function requestKeyFor(
  requests: Map<string, IdempotencyRequest>,
  subject: string,
  signature: string,
) {
  const current = requests.get(subject);
  if (current?.signature === signature) return current.key;
  const key = crypto.randomUUID();
  requests.set(subject, { signature, key });
  return key;
}

function queryString(filters: PaymentHistoryFilters = {}) {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.page) params.set("page", String(filters.page));
  if (filters.pageSize) params.set("pageSize", String(filters.pageSize));
  return params.toString();
}

function replaceBill(items: BillingBill[], bill: BillingBill) {
  return [bill, ...items.filter((item) => item.id !== bill.id)];
}

export const useBillingStore = create<BillingStore>((set, get) => ({
  bills: [],
  pendingBills: [],
  paidTodayBills: [],
  cancelledBills: [],
  dashboardLoaded: false,
  hasLoaded: false,
  lastQueryKey: null,
  isLoading: false,
  error: null,
  paymentHistory: [],
  paymentHistoryLoadedKey: null,
  paymentHistoryTotal: 0,
  account: null,
  accountLoadingPatient: null,
  patientHistory: null,
  consultationContext: null,
  inpatientAdmissions: [],
  inpatientAdmissionsLoaded: false,

  loadInpatientAdmissions: async (refresh = false) => {
    if (get().inpatientAdmissionsLoaded && !refresh) return get().inpatientAdmissions;
    if (inpatientAdmissionsRequest) return inpatientAdmissionsRequest;
    const request = apiRequest<{ admissions: InpatientAdmissionPaymentRow[] }>("/api/billing/inpatient-admissions")
      .then((result) => {
        set({ inpatientAdmissions: result.admissions, inpatientAdmissionsLoaded: true });
        return result.admissions;
      })
      .finally(() => { inpatientAdmissionsRequest = null; });
    inpatientAdmissionsRequest = request;
    return request;
  },

  recordInpatientPayment: async (input) => {
    await apiRequest("/api/billing/inpatient-admissions", {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: crypto.randomUUID() }),
    });
    get().clearCache();
    invalidateDownstreamCaches();
    await get().loadDashboard(true).catch(() => undefined);
    await get().loadInpatientAdmissions(true);
  },

  loadDashboard: (refresh = false) => {
    if (get().hasLoaded && get().lastQueryKey === "dashboard" && !refresh) return Promise.resolve();
    if (dashboardRequest) return dashboardRequest;
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    const request = apiRequest<{
      pendingBills: BillingBill[];
      paidTodayBills: BillingBill[];
      cancelledBills: BillingBill[];
    }>("/api/billing/bills?view=dashboard")
      .then((result) => {
      if (generation !== cacheGeneration) return;
        set({
          pendingBills: result.pendingBills,
          paidTodayBills: result.paidTodayBills,
          cancelledBills: result.cancelledBills,
          bills: [...result.pendingBills, ...result.paidTodayBills, ...result.cancelledBills],
          dashboardLoaded: true,
          hasLoaded: true,
          lastQueryKey: "dashboard",
        });
      })
      .catch((error) => {
        if (generation === cacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load billing data." });
        throw error;
      })
      .finally(() => {
        if (generation === cacheGeneration) set({ isLoading: false });
        if (dashboardRequest === request) dashboardRequest = null;
      });
    dashboardRequest = request;
    return request;
  },

  loadBills: async (bucket, filters = {}, refresh = false) => {
    const key = `${bucket}:${queryString(filters)}`;
    if (!refresh && billCache.has(key)) return billCache.get(key)!;
    const pending = billRequests.get(key);
    if (pending) return pending;
    const generation = cacheGeneration;
    const query = queryString(filters);
    const request = apiRequest<{ bills: BillingBill[]; total: number }>(`/api/billing/bills?status=${bucket}${query ? `&${query}` : ""}`)
      .then((result) => {
        if (generation === cacheGeneration) billCache.set(key, result);
        return result;
      })
      .finally(() => {
        if (billRequests.get(key) === request) billRequests.delete(key);
      });
    billRequests.set(key, request);
    return request;
  },

  loadBill: async (billNumber) => {
    const cached = get().getBillById(billNumber);
    if (cached) return cached;
    const pending = singleBillRequests.get(billNumber);
    if (pending) return pending;
    const generation = cacheGeneration;
    const request = apiRequest<{ bill: BillingBill }>(`/api/billing/bills/${encodeURIComponent(billNumber)}`)
      .then((result) => {
        if (generation === cacheGeneration) set((state) => ({ bills: replaceBill(state.bills, result.bill) }));
        return result.bill;
      })
      .finally(() => {
        if (singleBillRequests.get(billNumber) === request) singleBillRequests.delete(billNumber);
      });
    singleBillRequests.set(billNumber, request);
    return request;
  },

  loadPaymentHistory: async (filters = {}, refresh = false) => {
    const key = queryString(filters);
    if (!refresh && paymentHistoryCache.has(key)) {
      const cached = paymentHistoryCache.get(key)!;
      set({ paymentHistory: cached.bills, paymentHistoryTotal: cached.total, paymentHistoryLoadedKey: key });
      return;
    }
    const pending = paymentHistoryRequests.get(key);
    if (pending) {
      const result = await pending;
      set({ paymentHistory: result.bills, paymentHistoryTotal: result.total, paymentHistoryLoadedKey: key });
      return;
    }
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    const request = apiRequest<{ payments: BillingBill[]; total: number }>(`/api/billing/payments${key ? `?${key}` : ""}`)
      .then((result) => {
        const value = { bills: result.payments, total: result.total };
        if (generation === cacheGeneration) {
          paymentHistoryCache.set(key, value);
          set({ paymentHistory: value.bills, paymentHistoryTotal: value.total, paymentHistoryLoadedKey: key });
        }
        return value;
      })
      .catch((error) => {
        if (generation === cacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load payment history." });
        throw error;
      })
      .finally(() => {
        if (paymentHistoryRequests.get(key) === request) paymentHistoryRequests.delete(key);
        if (generation === cacheGeneration && paymentHistoryRequests.size === 0) set({ isLoading: false });
      });
    paymentHistoryRequests.set(key, request);
    await request;
  },

  loadAccount: async (patientIdOrNumber, refresh = false) => {
    if (!refresh && accountCache.has(patientIdOrNumber)) {
      set({ account: accountCache.get(patientIdOrNumber) ?? null });
      return;
    }
    const pending = accountRequests.get(patientIdOrNumber);
    if (pending) return pending;
    const generation = cacheGeneration;
    set({ accountLoadingPatient: patientIdOrNumber });
    set({ isLoading: true, error: null });
    const request = apiRequest<{ account: NonNullable<BillingStore["account"]> }>(`/api/billing/accounts/${encodeURIComponent(patientIdOrNumber)}`)
      .then(({ account }) => {
        if (generation === cacheGeneration) {
          accountCache.set(patientIdOrNumber, account);
          accountCache.set(account.patientId, account);
          accountCache.set(account.patientNumber, account);
          set({ account });
        }
      })
      .catch((error) => {
        if (generation === cacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load patient account." });
        throw error;
      })
      .finally(() => {
        if (accountRequests.get(patientIdOrNumber) === request) accountRequests.delete(patientIdOrNumber);
        if (generation === cacheGeneration) set({ isLoading: false, accountLoadingPatient: null });
      });
    accountRequests.set(patientIdOrNumber, request);
    return request;
  },

  loadPatientHistory: async (patientNumber, refresh = false) => {
    if (!refresh && patientHistoryCache.has(patientNumber)) {
      set({ patientHistory: patientHistoryCache.get(patientNumber)! });
      return;
    }
    const pending = patientHistoryRequests.get(patientNumber);
    if (pending) return pending;
    const generation = cacheGeneration;
    const recordGeneration = patientHistoryGeneration.get(patientNumber) ?? 0;
    set({ isLoading: true, error: null });
    const request = apiRequest<PatientHistoryResponse>(`/api/billing/patients/${encodeURIComponent(patientNumber)}`)
      .then(({ patient, balance, bills }) => {
        const result = {
          patientNumber: patient.id,
          patientName: patient.name,
          patientType: patient.patientType,
          balance,
          bills,
        };
        if (generation === cacheGeneration && recordGeneration === (patientHistoryGeneration.get(patientNumber) ?? 0)) {
          patientHistoryCache.set(patientNumber, result);
          set({ patientHistory: result });
        }
      })
      .catch((error) => {
        if (generation === cacheGeneration && recordGeneration === (patientHistoryGeneration.get(patientNumber) ?? 0)) {
          set({ error: error instanceof Error ? error.message : "Unable to load patient billing history." });
        }
        throw error;
      })
      .finally(() => {
        if (patientHistoryRequests.get(patientNumber) === request) patientHistoryRequests.delete(patientNumber);
        if (generation === cacheGeneration && recordGeneration === (patientHistoryGeneration.get(patientNumber) ?? 0)) set({ isLoading: false });
      });
    patientHistoryRequests.set(patientNumber, request);
    return request;
  },

  loadConsultationContext: async (billNumber, refresh = false) => {
    const cached = consultationContextCache.get(billNumber);
    if (cached && !refresh) {
      set({ consultationContext: cached });
      return cached;
    }
    const pending = consultationContextRequests.get(billNumber);
    if (pending) return pending;
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    const request = apiRequest<ConsultationContext>(`/api/billing/bills/${encodeURIComponent(billNumber)}/consultation`)
      .then((context) => {
        if (generation === cacheGeneration) {
          consultationContextCache.set(billNumber, context);
          set({ consultationContext: context });
        }
        return context;
      })
      .catch((error) => {
        if (generation === cacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load consultation details." });
        throw error;
      })
      .finally(() => {
        if (consultationContextRequests.get(billNumber) === request) consultationContextRequests.delete(billNumber);
        if (generation === cacheGeneration) set({ isLoading: false });
      });
    consultationContextRequests.set(billNumber, request);
    return request;
  },

  changeConsultation: async (billNumber, doctorId, consultationType) => {
    const idempotencyKey = requestKeyFor(consultationChangeKeys, billNumber, JSON.stringify([doctorId, consultationType]));
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    try {
      const context = await apiRequest<ConsultationContext>(`/api/billing/bills/${encodeURIComponent(billNumber)}/consultation`, {
        method: "POST",
        body: JSON.stringify({ doctorId, consultationType, idempotencyKey }),
      });
      if (consultationChangeKeys.get(billNumber)?.key === idempotencyKey) consultationChangeKeys.delete(billNumber);
      consultationContextCache.delete(billNumber);
      if (generation !== cacheGeneration) return context;
      consultationContextCache.set(context.bill.id, context);
      set({
        consultationContext: context,
        bills: replaceBill(get().bills, context.bill),
        account: get().account?.patientNumber === context.bill.patientId ? null : get().account,
        patientHistory: get().patientHistory?.patientNumber === context.bill.patientId ? null : get().patientHistory,
        paymentHistory: [],
        paymentHistoryLoadedKey: null,
        paymentHistoryTotal: 0,
      });
      useAppointmentStore.getState().applyServerAppointment(context.appointment);
      billCache.clear();
      paymentHistoryCache.clear();
      invalidateAccountCache(context.bill.patientId);
      invalidatePatientHistory(context.bill.patientId);
      await get().loadDashboard(true);
      return context;
    } catch (error) {
      if (generation === cacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to change consultation." });
      throw error;
    } finally {
      if (generation === cacheGeneration) set({ isLoading: false });
    }
  },

  payBill: async (billNumber, method, reference, doseAllocations) => {
    const allocations = doseAllocations?.slice().sort((a, b) => a.itemId.localeCompare(b.itemId));
    const idempotencyKey = requestKeyFor(billPaymentKeys, billNumber, JSON.stringify([method, reference?.trim() || "", allocations ?? []]));
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    try {
      const result = await apiRequest<{ bill: BillingBill }>(`/api/billing/bills/${encodeURIComponent(billNumber)}/payment`, {
        method: "POST",
        body: JSON.stringify({ method, reference, doseAllocations: allocations, idempotencyKey }),
      });
      if (billPaymentKeys.get(billNumber)?.key === idempotencyKey) billPaymentKeys.delete(billNumber);
      if (generation !== cacheGeneration) return result.bill;
      set((state) => ({
        bills: replaceBill(state.bills, result.bill),
        pendingBills: result.bill.status === "pending"
          ? replaceBill(state.pendingBills, result.bill)
          : state.pendingBills.filter((bill) => bill.id !== billNumber),
        paidTodayBills: result.bill.status === "paid"
          ? replaceBill(state.paidTodayBills, result.bill)
          : state.paidTodayBills,
        account: state.account?.patientNumber === result.bill.patientId ? null : state.account,
        patientHistory: state.patientHistory?.patientNumber === result.bill.patientId ? null : state.patientHistory,
        paymentHistory: [],
        paymentHistoryLoadedKey: null,
        paymentHistoryTotal: 0,
      }));
      billCache.clear();
      paymentHistoryCache.clear();
      invalidateAccountCache(result.bill.patientId);
      invalidatePatientHistory(result.bill.patientId);
      invalidateLaboratoryRequests(result.bill);
      invalidateDownstreamCaches(result.bill);
      if (result.bill.type === "pharmacy") {
        usePatientStore.getState().invalidatePatient(result.bill.patientId);
        useAppointmentStore.getState().invalidateWorkflowStatus(result.bill.patientId);
      }
      void get().loadAccount(result.bill.patientId, true).catch((refreshError) => {
        if (generation === cacheGeneration) {
          set({
            error: `Payment recorded, but balance could not refresh: ${
              refreshError instanceof Error ? refreshError.message : "Reload the patient's account before the next payment."
            }`,
          });
        }
      });
      return result.bill;
    } catch (error) {
      if (generation === cacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to record payment." });
      throw error;
    } finally {
      if (generation === cacheGeneration) set({ isLoading: false });
    }
  },

  cancelBill: async (billNumber, reason) => {
    const idempotencyKey = requestKeyFor(billCancellationKeys, billNumber, reason.trim());
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    try {
      const result = await apiRequest<{ bill: BillingBill }>(`/api/billing/bills/${encodeURIComponent(billNumber)}`, {
        method: "PATCH",
        body: JSON.stringify({ action: "cancel", reason, idempotencyKey }),
      });
      if (billCancellationKeys.get(billNumber)?.key === idempotencyKey) billCancellationKeys.delete(billNumber);
      if (generation !== cacheGeneration) return result.bill;
      set((state) => ({
        bills: replaceBill(state.bills, result.bill),
        pendingBills: state.pendingBills.filter((bill) => bill.id !== billNumber),
        paidTodayBills: state.paidTodayBills.filter((bill) => bill.id !== billNumber),
        cancelledBills: replaceBill(state.cancelledBills, result.bill),
        account: state.account?.patientNumber === result.bill.patientId ? null : state.account,
        patientHistory: state.patientHistory?.patientNumber === result.bill.patientId ? null : state.patientHistory,
        paymentHistory: [],
        paymentHistoryLoadedKey: null,
        paymentHistoryTotal: 0,
      }));
      billCache.clear();
      paymentHistoryCache.clear();
      invalidateAccountCache(result.bill.patientId);
      invalidatePatientHistory(result.bill.patientId);
      invalidateLaboratoryRequests(result.bill);
      invalidateDownstreamCaches(result.bill);
      return result.bill;
    } catch (error) {
      if (generation === cacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to cancel bill." });
      throw error;
    } finally {
      if (generation === cacheGeneration) set({ isLoading: false });
    }
  },

  closeVisitForPatientExit: async (visitNumber, reason) => {
    const normalizedReason = reason.trim();
    const idempotencyKey = requestKeyFor(visitExitKeys, visitNumber, normalizedReason);
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    try {
      const { result } = await apiRequest<{ result: PatientExitResult }>(
        `/api/clinical/visits/${encodeURIComponent(visitNumber)}/patient-exit`,
        {
          method: "POST",
          body: JSON.stringify({ reason: normalizedReason, idempotencyKey }),
        },
      );
      if (visitExitKeys.get(visitNumber)?.key === idempotencyKey) visitExitKeys.delete(visitNumber);
      if (generation !== cacheGeneration) return result;
      billCache.clear();
      paymentHistoryCache.clear();
      invalidateAccountCache(result.patientNumber);
      invalidatePatientHistory(result.patientNumber);
      invalidateDownstreamCaches();
      set((state) => ({
        bills: state.bills.map((bill) =>
          bill.visitNumber === result.visitNumber ? { ...bill, visitStatus: result.status } : bill,
        ),
        pendingBills: [],
        paidTodayBills: [],
        cancelledBills: [],
        dashboardLoaded: false,
        paymentHistory: [],
        paymentHistoryLoadedKey: null,
        paymentHistoryTotal: 0,
        account: state.account?.patientNumber === result.patientNumber ? null : state.account,
        patientHistory: state.patientHistory?.patientNumber === result.patientNumber ? null : state.patientHistory,
      }));
      return result;
    } catch (error) {
      if (generation === cacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to close the visit." });
      throw error;
    } finally {
      if (generation === cacheGeneration) set({ isLoading: false });
    }
  },

  createDeposit: async (input) => {
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    try {
      const result = await apiRequest<{ bill: BillingBill }>("/api/billing/deposits", { method: "POST", body: JSON.stringify(input) });
      if (generation !== cacheGeneration) return result.bill;
      set((state) => ({
        bills: replaceBill(state.bills, result.bill),
        paidTodayBills: replaceBill(state.paidTodayBills, result.bill),
        paymentHistory: [],
        paymentHistoryLoadedKey: null,
        paymentHistoryTotal: 0,
      }));
      billCache.clear();
      paymentHistoryCache.clear();
      invalidateAccountCache(result.bill.patientId);
      invalidatePatientHistory(result.bill.patientId);
      invalidateDownstreamCaches(result.bill);
      if (get().account?.patientNumber === result.bill.patientId) set({ account: null });
      if (get().patientHistory?.patientNumber === result.bill.patientId) set({ patientHistory: null });
      void get().loadAccount(result.bill.patientId, true).catch((refreshError) => {
        if (generation === cacheGeneration) {
          set({
            error: `Deposit recorded, but balance could not refresh: ${
              refreshError instanceof Error ? refreshError.message : "Reload the patient's account before the next payment."
            }`,
          });
        }
      });
      return result.bill;
    } catch (error) {
      if (generation === cacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to record deposit." });
      throw error;
    } finally {
      if (generation === cacheGeneration) set({ isLoading: false });
    }
  },

  clearCache: () => {
    cacheGeneration += 1;
    dashboardRequest = null;
    inpatientAdmissionsRequest = null;
    paymentHistoryRequests.clear();
    accountCache.clear();
    accountRequests.clear();
    singleBillRequests.clear();
    patientHistoryCache.clear();
    patientHistoryRequests.clear();
    patientHistoryGeneration.clear();
    consultationContextCache.clear();
    consultationContextRequests.clear();
    consultationChangeKeys.clear();
    billRequests.clear();
    billCache.clear();
    paymentHistoryCache.clear();
    billPaymentKeys.clear();
    billCancellationKeys.clear();
    visitExitKeys.clear();
    set({ bills: [], pendingBills: [], paidTodayBills: [], cancelledBills: [], dashboardLoaded: false, hasLoaded: false, lastQueryKey: null, isLoading: false, error: null, paymentHistory: [], paymentHistoryLoadedKey: null, paymentHistoryTotal: 0, account: null, accountLoadingPatient: null, patientHistory: null, consultationContext: null, inpatientAdmissions: [], inpatientAdmissionsLoaded: false });
  },

  getBillById: (billNumber) => get().bills.find((bill) => bill.id === billNumber)
    ?? get().pendingBills.find((bill) => bill.id === billNumber)
    ?? get().paidTodayBills.find((bill) => bill.id === billNumber)
    ?? get().cancelledBills.find((bill) => bill.id === billNumber)
    ?? get().paymentHistory.find((bill) => bill.id === billNumber),
  getPendingBills: () => get().pendingBills,
  getPaidBills: () => get().paymentHistory,
  getCancelledBills: () => get().cancelledBills,
  getTodaysPaidBills: () => get().paidTodayBills,
  calculateTotal: (items) => items.reduce((sum, item) => sum + item.lineTotal, 0),
}));
