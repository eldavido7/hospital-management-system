"use client";

import { create } from "zustand";
import { apiRequest } from "@/lib/client/api/request";

export type ReportsOverview = {
  range: { from?: string; to?: string };
  revenue: { paid: number; paidTransactions: number; billed: number; outstanding: number };
  operational: { patients: number; activePatients: number; appointments: number; labRequests: number; admissions: number; medicationOrders: number; vaccinations: number; staff: number; visits: number; liveOccupancy: number };
  executive: {
    paidRevenue: number;
    totalBilled: number;
    outstanding: number;
    newPatients: number;
    activePatients: number;
    totalVisits: number;
    liveBedOccupancy: number;
    cashRevenue: number;
    hmoRevenue: number;
    walletCredits: number;
    departmentSummary: Array<{ department: string; count: number; billed: number }>;
  };
  financial: {
    grossBilled: number;
    cashCollected: number;
    walletDeposits: number;
    walletRedemptions: number;
    unusedServiceCredits: number;
    netReceivables: number;
    paymentMethods: Array<{ method: string; count: number; amount: number; share: number }>;
    serviceCategoryRevenue: Array<{ category: string; count: number; billed: number; collected: number; collectionRate: number }>;
  };
  hmo: {
    claimsSubmitted: number;
    approvedAmount: number;
    rejectedAmount: number;
    pendingClaims: number;
    patientPayConversions: number;
    patientPayConversionAmount: number;
    providerPerformance: Array<{ provider: string; enrolleeVisits: number; claimsCount: number; submitted: number; approved: number; rejected: number; approvalRate: number }>;
    claimBreakdown: Array<{ status: string; count: number; submitted: number; approved: number; rejected: number }>;
  };
  demographics: {
    totalRegistered: number;
    newRegistrations: number;
    cashPatients: number;
    hmoPatients: number;
    gender: Array<{ gender: string; count: number }>;
    ageDistribution: Array<{ label: string; count: number; percentage: number; encounterCount: number }>;
  };
  clinical: {
    totalVisits: number;
    completedVisits: number;
    cancelledVisits: number;
    doctorWorkload: Array<{ doctor: string; department: string; completed: number; labOrders: number; prescriptions: number }>;
    topLabTests: Array<{ test: string; count: number; billed: number }>;
    vaccineDoses: Array<{ vaccine: string; count: number }>;
    ongoingInjectionCourses: number;
    completedInjectionCourses: number;
  };
  inpatientPharmacy: {
    totalAdmissions: number;
    discharges: number;
    averageLengthOfStay: number;
    wardPerformance: Array<{ ward: string; totalBeds: number; occupied: number; occupancy: number; admissions: number; revenue: number }>;
    topDispensedMedications: Array<{ name: string; quantity: number; revenue: number }>;
    activeStockValuation: number;
    lowStockProducts: number;
    expiringBatches60Days: number;
  };
  billBreakdown: Array<{ type: string; count: number; billed: number }>;
  claimBreakdown: Array<{ status: string; count: number; submitted: number; approved: number }>;
  providerBreakdown: Array<{ provider: string; count: number; submitted: number; approved: number }>;
};

export type HmoProviderReport = {
  range: { from?: string; to?: string };
  provider: { id: string; name: string };
  summary: { totalClaims: number; submitted: number; approved: number };
  claims: Array<{
    id: string;
    patientId: string;
    patientName: string;
    policyNumber?: string;
    sourceType: string;
    sourceId: string;
    status: string;
    approvalCode?: string;
    approvalAmount?: number;
    rejectionReason?: string;
    processedBy?: string;
    processedAt?: string;
    createdAt: string;
    items: Array<{
      id: string;
      description: string;
      quantity: number;
      unitPrice: number;
      submittedAmount: number;
      approvedAmount?: number;
      status: string;
      rejectionReason?: string;
    }>;
    history: Array<{ status: string; actor?: string; reason?: string; createdAt: string }>;
  }>;
};

let reportCacheGeneration = 0;
const overviewRequests = new Map<string, Promise<ReportsOverview>>();
const hmoReportRequests = new Map<string, Promise<HmoProviderReport>>();

type ReportStore = {
  overview: ReportsOverview | null;
  overviewRange: string | null;
  overviewHasLoaded: boolean;
  hmoReport: HmoProviderReport | null;
  hmoReportKey: string | null;
  hmoReportHasLoaded: boolean;
  isLoading: boolean;
  error: string | null;
  loadOverview: (range: { from?: string; to?: string }, refresh?: boolean) => Promise<ReportsOverview>;
  loadHmoReport: (providerName: string, range: { from?: string; to?: string }, refresh?: boolean) => Promise<HmoProviderReport>;
  invalidate: () => void;
};

export const useReportStore = create<ReportStore>((set, get) => ({
  overview: null,
  overviewRange: null,
  overviewHasLoaded: false,
  hmoReport: null,
  hmoReportKey: null,
  hmoReportHasLoaded: false,
  isLoading: false,
  error: null,
  loadOverview: async (range, refresh = false) => {
    const key = range.from || range.to ? `${range.from ?? ""}:${range.to ?? ""}` : "all";
    if (!refresh && get().overviewHasLoaded && get().overviewRange === key && get().overview) return get().overview!;
    const pending = overviewRequests.get(key);
    if (pending) return pending;
    const generation = reportCacheGeneration;
    let request!: Promise<ReportsOverview>;
    request = (async () => {
      set({ isLoading: true, error: null });
      try {
        const params = new URLSearchParams();
        if (range.from) params.set("from", range.from);
        if (range.to) params.set("to", range.to);
        const overview = await apiRequest<ReportsOverview>(`/api/reports/overview?${params.toString()}`);
        if (generation === reportCacheGeneration) set({ overview, overviewRange: key, overviewHasLoaded: true });
        return overview;
      } catch (error) {
        if (generation === reportCacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load reports." });
        throw error;
      } finally {
        if (generation === reportCacheGeneration) set({ isLoading: false });
        if (overviewRequests.get(key) === request) overviewRequests.delete(key);
      }
    })();
    overviewRequests.set(key, request);
    return request;
  },
  loadHmoReport: async (providerName, range, refresh = false) => {
    const key = `${providerName}:${range.from ?? ""}:${range.to ?? ""}`;
    if (!refresh && get().hmoReportHasLoaded && get().hmoReportKey === key && get().hmoReport) return get().hmoReport!;
    const pending = hmoReportRequests.get(key);
    if (pending) return pending;
    const generation = reportCacheGeneration;
    let request!: Promise<HmoProviderReport>;
    request = (async () => {
      set({ isLoading: true, error: null });
      try {
        const params = new URLSearchParams(range);
        const report = await apiRequest<HmoProviderReport>(`/api/reports/hmo/${encodeURIComponent(providerName)}?${params.toString()}`);
        if (generation === reportCacheGeneration) set({ hmoReport: report, hmoReportKey: key, hmoReportHasLoaded: true });
        return report;
      } catch (error) {
        if (generation === reportCacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load HMO report." });
        throw error;
      } finally {
        if (generation === reportCacheGeneration) set({ isLoading: false });
        if (hmoReportRequests.get(key) === request) hmoReportRequests.delete(key);
      }
    })();
    hmoReportRequests.set(key, request);
    return request;
  },
  invalidate: () => {
    reportCacheGeneration += 1;
    overviewRequests.clear();
    hmoReportRequests.clear();
    set({
    overview: null,
    overviewRange: null,
    overviewHasLoaded: false,
    hmoReport: null,
    hmoReportKey: null,
    hmoReportHasLoaded: false,
    isLoading: false,
    error: null,
    });
  },
}));
