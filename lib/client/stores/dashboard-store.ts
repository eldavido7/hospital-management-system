"use client";

import { create } from "zustand";
import type { StaffRole } from "@/lib/client/types/domain";
import { apiRequest } from "@/lib/client/api/request";

export type DashboardMetric = { label: string; value: string | number };
export type DashboardItem = { id: string; title: string; detail: string; status: string; href: string };
export type OperationalDashboard = {
  title: string;
  metrics: DashboardMetric[];
  worklistTitle: string;
  items: DashboardItem[];
  actions: Array<{ label: string; href: string }>;
};

type DashboardStore = {
  operationalByRole: Partial<Record<StaffRole, OperationalDashboard>>;
  loadedRoles: Partial<Record<StaffRole, boolean>>;
  loadingRoles: Partial<Record<StaffRole, boolean>>;
  errorsByRole: Partial<Record<StaffRole, string>>;
  hasLoaded: boolean;
  lastQueryKey: StaffRole | null;
  loadOperational: (role: StaffRole, refresh?: boolean) => Promise<OperationalDashboard>;
  clearCache: () => void;
};

let cacheGeneration = 0;
const requests = new Map<StaffRole, Promise<OperationalDashboard>>();

export const useDashboardStore = create<DashboardStore>((set, get) => ({
  operationalByRole: {},
  loadedRoles: {},
  loadingRoles: {},
  errorsByRole: {},
  hasLoaded: false,
  lastQueryKey: null,

  loadOperational: async (role, refresh = false) => {
    const state = get();
    const cached = state.operationalByRole[role];
    if (!refresh && state.loadedRoles[role] && cached) return cached;
    const pending = requests.get(role);
    if (pending) return pending;
    const generation = cacheGeneration;
    set((current) => ({
      loadingRoles: { ...current.loadingRoles, [role]: true },
      errorsByRole: { ...current.errorsByRole, [role]: "" },
    }));
    let request!: Promise<OperationalDashboard>;
    request = apiRequest<OperationalDashboard>("/api/dashboard/operational")
      .then((data) => {
        if (generation === cacheGeneration) {
          set((current) => ({
            operationalByRole: { ...current.operationalByRole, [role]: data },
            loadedRoles: { ...current.loadedRoles, [role]: true },
            hasLoaded: true,
            lastQueryKey: role,
          }));
        }
        return data;
      })
      .catch((error) => {
        if (generation === cacheGeneration) {
          set((current) => ({
            errorsByRole: {
              ...current.errorsByRole,
              [role]: error instanceof Error ? error.message : "Unable to load dashboard data.",
            },
          }));
        }
        throw error;
      })
      .finally(() => {
        if (generation === cacheGeneration) {
          set((current) => ({
            loadingRoles: { ...current.loadingRoles, [role]: false },
          }));
        }
        if (requests.get(role) === request) requests.delete(role);
      });
    requests.set(role, request);
    return request;
  },

  clearCache: () => {
    cacheGeneration += 1;
    requests.clear();
    set({
      operationalByRole: {},
      loadedRoles: {},
      loadingRoles: {},
      errorsByRole: {},
      hasLoaded: false,
      lastQueryKey: null,
    });
  },
}));
