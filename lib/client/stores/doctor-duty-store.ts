"use client";

import { create } from "zustand";
import { apiRequest } from "@/lib/client/api/request";
import type { ShiftDefinition } from "@/lib/client/types/domain";

export type DoctorDuty = {
  id: string;
  shiftCode: string;
  shiftName: string;
  status: "on_duty" | "on_call_standby" | "on_break" | "off_duty";
  acceptingNewPatients: boolean;
  checkedInAt: string;
  expectedEndAt: string | null;
  checkedOutAt: string | null;
};

type DoctorDutySnapshot = {
  duty: DoctorDuty | null;
  shiftDefinitions: ShiftDefinition[];
  doctors: Array<{
    id: string;
    name: string;
    departmentId?: string;
    departmentName?: string;
    isOnDuty: boolean;
    acceptingNewPatients: boolean;
    waitingQueueCount: number;
  }>;
  timezone: string;
};

type DoctorDutyState = {
  byUserId: Record<string, DoctorDutySnapshot>;
  loadingUserIds: string[];
  errors: Record<string, string | null>;
  loadDutyStatus: (userId: string, refresh?: boolean) => Promise<DoctorDutySnapshot>;
};

const pendingRequests = new Map<string, Promise<DoctorDutySnapshot>>();

export const useDoctorDutyStore = create<DoctorDutyState>((set, get) => ({
  byUserId: {},
  loadingUserIds: [],
  errors: {},
  loadDutyStatus: (userId, refresh = false) => {
    const cached = get().byUserId[userId];
    if (cached && !refresh) return Promise.resolve(cached);
    const pending = pendingRequests.get(userId);
    if (pending) return pending;

    set((state) => ({
      loadingUserIds: state.loadingUserIds.includes(userId)
        ? state.loadingUserIds
        : [...state.loadingUserIds, userId],
      errors: { ...state.errors, [userId]: null },
    }));

    let request!: Promise<DoctorDutySnapshot>;
    request = apiRequest<{
      shifts: Array<{ duty: DoctorDuty | null }>;
      shiftDefinitions: ShiftDefinition[];
      duty?: DoctorDuty | null;
      doctors?: DoctorDutySnapshot["doctors"];
      timezone?: string;
    }>("/api/staff/duty-status")
      .then((result) => {
        const snapshot = {
          duty: result.duty ?? result.shifts[0]?.duty ?? null,
          shiftDefinitions: result.shiftDefinitions ?? [],
          doctors: result.doctors ?? [],
          timezone: result.timezone ?? "Africa/Lagos",
        };
        set((state) => ({ byUserId: { ...state.byUserId, [userId]: snapshot } }));
        return snapshot;
      })
      .catch((error: unknown) => {
        set((state) => ({
          errors: {
            ...state.errors,
            [userId]: error instanceof Error ? error.message : "Unable to load duty status.",
          },
        }));
        throw error;
      })
      .finally(() => {
        pendingRequests.delete(userId);
        set((state) => ({ loadingUserIds: state.loadingUserIds.filter((id) => id !== userId) }));
      });
    pendingRequests.set(userId, request);
    return request;
  },
}));
