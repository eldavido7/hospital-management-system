"use client";

import { create } from "zustand";
import { apiRequest } from "@/lib/client/api/request";

export type ReportsOverview = {
  range: { from: string; to: string };
  revenue: { paid: number; paidTransactions: number; billed: number; outstanding: number };
  operational: { patients: number; appointments: number; labRequests: number; admissions: number; medicationOrders: number; vaccinations: number; staff: number };
  billBreakdown: Array<{ type: string; count: number; billed: number }>;
  claimBreakdown: Array<{ status: string; count: number; submitted: number; approved: number }>;
  providerBreakdown: Array<{ provider: string; count: number; submitted: number; approved: number }>;
};

export type HmoProviderReport = {
  range: { from: string; to: string };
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

type ReportStore = {
  overview: ReportsOverview | null;
  overviewRange: string | null;
  hmoReport: HmoProviderReport | null;
  hmoReportKey: string | null;
  isLoading: boolean;
  error: string | null;
  loadOverview: (range: { from: string; to: string }, refresh?: boolean) => Promise<ReportsOverview>;
  loadHmoReport: (providerName: string, range: { from: string; to: string }, refresh?: boolean) => Promise<HmoProviderReport>;
  invalidate: () => void;
};

export const useReportStore = create<ReportStore>((set, get) => ({
  overview: null,
  overviewRange: null,
  hmoReport: null,
  hmoReportKey: null,
  isLoading: false,
  error: null,
  loadOverview: async (range, refresh = false) => {
    const key = `${range.from}:${range.to}`;
    if (!refresh && get().overviewRange === key && get().overview) return get().overview!;
    set({ isLoading: true, error: null });
    try {
      const params = new URLSearchParams(range);
      const overview = await apiRequest<ReportsOverview>(`/api/reports/overview?${params.toString()}`);
      set({ overview, overviewRange: key });
      return overview;
    } catch (error) {
      set({ error: error instanceof Error ? error.message : "Unable to load reports." });
      throw error;
    } finally {
      set({ isLoading: false });
    }
  },
  loadHmoReport: async (providerName, range, refresh = false) => {
    const key = `${providerName}:${range.from}:${range.to}`;
    if (!refresh && get().hmoReportKey === key && get().hmoReport) return get().hmoReport!;
    set({ isLoading: true, error: null });
    try {
      const params = new URLSearchParams(range);
      const report = await apiRequest<HmoProviderReport>(`/api/reports/hmo/${encodeURIComponent(providerName)}?${params.toString()}`);
      set({ hmoReport: report, hmoReportKey: key });
      return report;
    } catch (error) {
      set({ error: error instanceof Error ? error.message : "Unable to load HMO report." });
      throw error;
    } finally {
      set({ isLoading: false });
    }
  },
  invalidate: () => set({
    overview: null,
    overviewRange: null,
    hmoReport: null,
    hmoReportKey: null,
    isLoading: false,
    error: null,
  }),
}));
