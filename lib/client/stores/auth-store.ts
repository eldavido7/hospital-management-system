"use client";

import { create } from "zustand";
import type { StaffRole } from "@/lib/client/types/domain";
import { apiRequest } from "@/lib/client/api/request";
import { useAdminStore } from "@/lib/client/stores/admin-store";
import { usePatientStore } from "@/lib/client/stores/patient-store";
import { useAppointmentStore } from "@/lib/client/stores/appointment-store";
import { useBillingStore } from "@/lib/client/stores/billing-store";
import { useClinicalStore } from "@/lib/client/stores/clinical-store";
import { useHmoStore } from "@/lib/client/stores/hmo-store";
import { useLaboratoryStore } from "@/lib/client/stores/laboratory-store";
import { useInpatientStore } from "@/lib/client/stores/inpatient-store";
import { useReportStore } from "@/lib/client/stores/report-store";
import { usePharmacyStore } from "@/lib/client/stores/pharmacy-store";
import { useVaccinationStore } from "@/lib/client/stores/vaccination-store";
import { useDashboardStore } from "@/lib/client/stores/dashboard-store";

export const SESSION_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface ClientUser {
  id: string;
  staffCode: string;
  name: string;
  username: string;
  role: StaffRole;
  email: string;
  phone?: string | null;
  address?: string | null;
  department?: string | null;
  departmentId?: string | null;
}

type AuthStore = {
  user: ClientUser | null;
  isLoading: boolean;
  hasRestoredSession: boolean;
  restoreSession: () => Promise<void>;
  refreshSession: () => Promise<void>;
  expireSession: () => void;
  login: (username: string, password: string) => Promise<void>;
  updateProfile: (profile: { name: string; email: string; phone?: string; address?: string }) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
};

let restoreSessionPromise: Promise<void> | null = null;
let refreshSessionPromise: Promise<void> | null = null;
let lastSessionRefreshAt = 0;
let authGeneration = 0;
const SESSION_REFRESH_COOLDOWN_MS = SESSION_REFRESH_INTERVAL_MS;

function clearUserScopedCaches() {
  useAdminStore.getState().clearAdminCache();
  usePatientStore.getState().clearCache();
  useAppointmentStore.getState().clearCache();
  useBillingStore.getState().clearCache();
  useClinicalStore.getState().clearCache();
  useHmoStore.getState().clearCache();
  useLaboratoryStore.getState().clearCache();
  useInpatientStore.getState().invalidate();
  useReportStore.getState().invalidate();
  usePharmacyStore.getState().invalidate();
  useVaccinationStore.getState().invalidate();
  useDashboardStore.getState().clearCache();
}

export const useAuthStore = create<AuthStore>((set, get) => ({
  user: null,
  isLoading: true,
  hasRestoredSession: false,

  restoreSession: () => {
    if (get().hasRestoredSession) return Promise.resolve();
    if (restoreSessionPromise) return restoreSessionPromise;

    set({ isLoading: true });
    const generation = authGeneration;
    const request = (async () => {
      try {
        const result = await apiRequest<{ user: ClientUser | null }>("/api/auth/me");
        if (generation === authGeneration) {
          const currentUser = get().user;
          if (currentUser && currentUser.id !== result.user?.id) clearUserScopedCaches();
          set({ user: result.user, hasRestoredSession: true });
          lastSessionRefreshAt = Date.now();
        }
      } catch {
        if (generation === authGeneration) {
          if (get().user) clearUserScopedCaches();
          set({ user: null, hasRestoredSession: true });
          lastSessionRefreshAt = Date.now();
        }
      } finally {
        if (generation === authGeneration) set({ isLoading: false });
      }
    })();

    restoreSessionPromise = request;
    void request.finally(() => {
      if (restoreSessionPromise === request) restoreSessionPromise = null;
    }).catch(() => undefined);
    return request;
  },

  refreshSession: () => {
    if (!get().user) return Promise.resolve();
    if (refreshSessionPromise) return refreshSessionPromise;
    if (Date.now() - lastSessionRefreshAt < SESSION_REFRESH_COOLDOWN_MS) return Promise.resolve();

    set({ isLoading: true });
    const generation = authGeneration;
    let request!: Promise<void>;
    request = (async () => {
      try {
        const result = await apiRequest<{ user: ClientUser | null }>("/api/auth/me");
        if (generation === authGeneration) {
          if (get().user?.id !== result.user?.id) clearUserScopedCaches();
          set({ user: result.user, hasRestoredSession: true });
          lastSessionRefreshAt = Date.now();
        }
      } catch (error) {
        if (generation === authGeneration) {
          console.error("Unable to refresh the authenticated session.", error);
          lastSessionRefreshAt = Date.now();
        }
      } finally {
        if (generation === authGeneration) set({ isLoading: false });
        if (refreshSessionPromise === request) refreshSessionPromise = null;
      }
    })();
    refreshSessionPromise = request;
    return request;
  },

  expireSession: () => {
    if (!get().user && get().hasRestoredSession) return;
    authGeneration += 1;
    restoreSessionPromise = null;
    refreshSessionPromise = null;
    lastSessionRefreshAt = 0;
    clearUserScopedCaches();
    set({ user: null, isLoading: false, hasRestoredSession: true });
  },

  login: async (username, password) => {
    set({ isLoading: true });
    try {
      const result = await apiRequest<{ user: ClientUser }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      authGeneration += 1;
      refreshSessionPromise = null;
      lastSessionRefreshAt = Date.now();
      clearUserScopedCaches();
      set({ user: result.user, hasRestoredSession: true });
    } finally {
      set({ isLoading: false });
    }
  },

  updateProfile: async (profile) => {
    const result = await apiRequest<{ user: ClientUser }>("/api/auth/profile", {
      method: "PUT",
      body: JSON.stringify(profile),
    });
    set({ user: result.user });
  },

  changePassword: async (currentPassword, newPassword) => {
    await apiRequest<{ success: boolean }>("/api/auth/password", {
      method: "PUT",
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  },

  logout: async () => {
    try {
      await apiRequest<{ success: boolean }>("/api/auth/logout", { method: "POST" });
    } finally {
      authGeneration += 1;
      restoreSessionPromise = null;
      refreshSessionPromise = null;
      lastSessionRefreshAt = 0;
      clearUserScopedCaches();
      set({ user: null, isLoading: false, hasRestoredSession: true });
    }
  },
}));
