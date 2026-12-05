"use client";

import { create } from "zustand";
import type { StaffRole } from "@/lib/data/staff";
import { apiRequest } from "@/lib/client/api/request";
import { useAdminStore } from "@/lib/client/stores/admin-store";
import { usePatientStore } from "@/lib/client/stores/patient-store";
import { useAppointmentStore } from "@/lib/client/stores/appointment-store";

export interface ClientUser {
  id: string;
  name: string;
  username: string;
  role: StaffRole;
  email: string;
  phone?: string | null;
  address?: string | null;
  department?: string | null;
}

type AuthStore = {
  user: ClientUser | null;
  isLoading: boolean;
  hasRestoredSession: boolean;
  restoreSession: () => Promise<void>;
  login: (username: string, password: string) => Promise<void>;
  updateProfile: (profile: { name: string; email: string; phone?: string; address?: string }) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
};

let restoreSessionPromise: Promise<void> | null = null;
let authGeneration = 0;

function clearUserScopedCaches() {
  useAdminStore.getState().clearAdminCache();
  usePatientStore.getState().clearCache();
  useAppointmentStore.getState().clearCache();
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
          if (get().user?.id !== result.user?.id) clearUserScopedCaches();
          set({ user: result.user, hasRestoredSession: true });
        }
      } catch {
        if (generation === authGeneration) {
          if (get().user) clearUserScopedCaches();
          set({ user: null, hasRestoredSession: true });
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

  login: async (username, password) => {
    set({ isLoading: true });
    try {
      const result = await apiRequest<{ user: ClientUser }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      authGeneration += 1;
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
      clearUserScopedCaches();
      set({ user: null, hasRestoredSession: true });
    }
  },
}));
