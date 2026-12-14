"use client";

import { create } from "zustand";
import type { HospitalSettings, HMOProvider, Staff, Department } from "@/lib/client/types/domain";
import { apiRequest } from "@/lib/client/api/request";
import { useAppointmentStore } from "@/lib/client/stores/appointment-store";

export interface ManagedStaff extends Staff {
  departmentId?: string;
}

export interface ManagedDepartment extends Department {
  headStaffCode?: string;
}

type AdminStore = {
  staff: ManagedStaff[];
  hmoProviders: HMOProvider[];
  departments: ManagedDepartment[];
  hospitalSettings: HospitalSettings | null;
  isLoading: boolean;
  isLoaded: boolean;
  hasLoaded: boolean;
  lastQueryKey: string | null;
  error: string | null;
  loadAdminData: () => Promise<void>;
  clearAdminCache: () => void;
  createStaff: (input: {
    name: string;
    username: string;
    password: string;
    role: Staff["role"];
    email: string;
    phone?: string;
    address?: string;
    departmentId?: string;
  }) => Promise<ManagedStaff>;
  updateStaff: (staff: ManagedStaff, newPassword?: string) => Promise<void>;
  addHMOProvider: (provider: Omit<HMOProvider, "id" | "isActive">) => Promise<void>;
  updateHMOProvider: (provider: HMOProvider) => Promise<void>;
  addDepartment: (department: Omit<ManagedDepartment, "id">) => Promise<void>;
  updateDepartment: (department: ManagedDepartment) => Promise<void>;
  updateHospitalSettings: (settings: HospitalSettings) => Promise<void>;
};

let adminLoadPromise: Promise<void> | null = null;
let adminCacheGeneration = 0;

async function ensureAdminDataLoaded(get: () => AdminStore) {
  if (!get().isLoaded) await get().loadAdminData();
}

const emptyAdminData = {
  staff: [] as ManagedStaff[],
  hmoProviders: [] as HMOProvider[],
  departments: [] as ManagedDepartment[],
  hospitalSettings: null as HospitalSettings | null,
  isLoading: false,
  isLoaded: false,
  hasLoaded: false,
  lastQueryKey: null,
  error: null as string | null,
};

export const useAdminStore = create<AdminStore>((set, get) => ({
  ...emptyAdminData,

  loadAdminData: () => {
    if (get().hasLoaded && get().lastQueryKey === "admin-data") return Promise.resolve();
    if (adminLoadPromise) return adminLoadPromise;

    const generation = adminCacheGeneration;
    set({ isLoading: true, error: null });
    const request = (async () => {
      try {
        const results = await Promise.allSettled([
          apiRequest<{ staff: ManagedStaff[] }>("/api/admin/staff"),
          apiRequest<{ departments: ManagedDepartment[] }>("/api/admin/departments"),
          apiRequest<{ hmoProviders: HMOProvider[] }>("/api/admin/hmo-providers"),
          apiRequest<{ hospitalSettings: HospitalSettings }>("/api/admin/settings"),
        ]);
        const failed = results.find((result) => result.status === "rejected");
        if (failed?.status === "rejected") throw failed.reason;
        const [staffResult, departmentResult, hmoResult, settingsResult] = results.map((result) => (result as PromiseFulfilledResult<unknown>).value) as [
          { staff: ManagedStaff[] },
          { departments: ManagedDepartment[] },
          { hmoProviders: HMOProvider[] },
          { hospitalSettings: HospitalSettings },
        ];
        // Cache invalidation can happen while these requests are in flight (for
        // example, during session restoration). Do not resolve successfully
        // without publishing data; join a fresh request for the current user.
        if (generation !== adminCacheGeneration) {
          return get().isLoaded ? undefined : get().loadAdminData();
        }
        if (generation === adminCacheGeneration) {
          set({
            staff: staffResult.staff,
            departments: departmentResult.departments,
            hmoProviders: hmoResult.hmoProviders,
            hospitalSettings: settingsResult.hospitalSettings,
            isLoaded: true,
            hasLoaded: true,
            lastQueryKey: "admin-data",
          });
        }
      } catch (error) {
        if (generation !== adminCacheGeneration) {
          return get().isLoaded ? undefined : get().loadAdminData();
        }
        const message = error instanceof Error ? error.message : "Unable to load administration data.";
        if (generation === adminCacheGeneration) set({ error: message });
        throw error;
      } finally {
        if (generation === adminCacheGeneration) set({ isLoading: false });
      }
    })();

    adminLoadPromise = request;
    void request.finally(() => {
      if (adminLoadPromise === request) adminLoadPromise = null;
    }).catch(() => undefined);
    return request;
  },

  clearAdminCache: () => {
    adminCacheGeneration += 1;
    adminLoadPromise = null;
    set(emptyAdminData);
  },

  createStaff: async (input) => {
    await ensureAdminDataLoaded(get);
    const generation = adminCacheGeneration;
    const result = await apiRequest<{ staff: ManagedStaff }>("/api/admin/staff", {
      method: "POST",
      body: JSON.stringify(input),
    });
    if (generation === adminCacheGeneration) {
      set({ staff: [...get().staff, result.staff].sort((a, b) => a.name.localeCompare(b.name)) });
    }
    return result.staff;
  },

  updateStaff: async (staff, newPassword) => {
    await ensureAdminDataLoaded(get);
    const generation = adminCacheGeneration;
    const result = await apiRequest<{ staff: ManagedStaff }>(`/api/admin/staff/${encodeURIComponent(staff.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: staff.name,
        role: staff.role,
        email: staff.email,
        phone: staff.phone,
        address: staff.address,
        departmentId: staff.departmentId ?? get().departments.find((item) => item.name === staff.department)?.id ?? null,
        status: staff.status,
        ...(newPassword ? { newPassword } : {}),
      }),
    });
    if (generation === adminCacheGeneration) {
      set({ staff: get().staff.map((item) => (item.id === staff.id ? result.staff : item)) });
    }
    void useAppointmentStore.getState().loadOptions(true).catch(() => undefined);
  },

  addHMOProvider: async (provider) => {
    await ensureAdminDataLoaded(get);
    const generation = adminCacheGeneration;
    const result = await apiRequest<{ hmoProvider: HMOProvider }>("/api/admin/hmo-providers", {
      method: "POST",
      body: JSON.stringify({ ...provider, isActive: true }),
    });
    if (generation === adminCacheGeneration) {
      set({ hmoProviders: [...get().hmoProviders, result.hmoProvider].sort((a, b) => a.name.localeCompare(b.name)) });
    }
  },

  updateHMOProvider: async (provider) => {
    await ensureAdminDataLoaded(get);
    const generation = adminCacheGeneration;
    const result = await apiRequest<{ hmoProvider: HMOProvider }>(`/api/admin/hmo-providers/${encodeURIComponent(provider.id)}`, {
      method: "PATCH",
      body: JSON.stringify(provider),
    });
    if (generation === adminCacheGeneration) {
      set({ hmoProviders: get().hmoProviders.map((item) => (item.id === provider.id ? result.hmoProvider : item)) });
    }
  },

  addDepartment: async (department) => {
    await ensureAdminDataLoaded(get);
    const generation = adminCacheGeneration;
    const result = await apiRequest<{ department: ManagedDepartment }>("/api/admin/departments", {
      method: "POST",
      body: JSON.stringify({
        name: department.name,
        code: department.code ?? null,
        description: department.description ?? null,
        isActive: department.isActive,
        headStaffCode: department.headStaffCode ?? "",
      }),
    });
    if (generation === adminCacheGeneration) {
      set({ departments: [...get().departments, result.department].sort((a, b) => a.name.localeCompare(b.name)) });
    }
    void useAppointmentStore.getState().loadOptions(true).catch(() => undefined);
  },

  updateDepartment: async (department) => {
    await ensureAdminDataLoaded(get);
    const generation = adminCacheGeneration;
    const result = await apiRequest<{ department: ManagedDepartment }>(`/api/admin/departments/${encodeURIComponent(department.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: department.name,
        code: department.code ?? null,
        description: department.description ?? null,
        isActive: department.isActive,
        headStaffCode: department.headStaffCode ?? "",
      }),
    });
    if (generation === adminCacheGeneration) {
      set({ departments: get().departments.map((item) => (item.id === department.id ? result.department : item)) });
    }
    void useAppointmentStore.getState().loadOptions(true).catch(() => undefined);
  },

  updateHospitalSettings: async (settings) => {
    await ensureAdminDataLoaded(get);
    const generation = adminCacheGeneration;
    const result = await apiRequest<{ hospitalSettings: HospitalSettings }>("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    });
    if (generation === adminCacheGeneration) set({ hospitalSettings: result.hospitalSettings });
    void useAppointmentStore.getState().loadOptions(true).catch(() => undefined);
  },
}));
