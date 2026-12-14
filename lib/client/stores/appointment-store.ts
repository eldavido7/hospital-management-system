"use client";

import { create } from "zustand";
import type { Appointment, Staff, HospitalSettings } from "@/lib/client/types/domain";
export type { Appointment } from "@/lib/client/types/domain";
import { apiRequest } from "@/lib/client/api/request";

type AppointmentDraft = Omit<Appointment, "id" | "patientName" | "status"> & { walkIn?: boolean; includeStandbyOverride?: boolean; departmentId?: string };
type AppointmentStore = {
  appointments: Appointment[];
  dashboardQueue: Appointment[];
  dashboardQueueLoaded: boolean;
  patientAppointments: Record<string, Appointment[]>;
  options: { doctors: Staff[]; departments: Array<{ id: string; name: string }>; settings: HospitalSettings } | null;
  isLoading: boolean;
  isLoaded: boolean;
  hasLoaded: boolean;
  lastQueryKey: string | null;
  error: string | null;
  loadAppointments: (refresh?: boolean) => Promise<void>;
  loadDashboardQueue: (refresh?: boolean) => Promise<void>;
  loadOptions: (refresh?: boolean) => Promise<void>;
  loadPatientAppointments: (patientId: string, refresh?: boolean) => Promise<Appointment[]>;
  createAppointment: (input: AppointmentDraft) => Promise<Appointment>;
  updateAppointment: (appointment: Appointment) => Promise<Appointment>;
  applyServerAppointment: (appointment: Appointment) => void;
  invalidateWorkflowStatus: (patientId: string) => void;
  checkInAppointment: (id: string) => Promise<Appointment>;
  cancelAppointment: (id: string, reason?: string) => Promise<Appointment>;
  clearCache: () => void;
};

let appointmentsLoadRequest: Promise<void> | null = null;
let dashboardQueueLoadRequest: Promise<void> | null = null;
const patientAppointmentRequests = new Map<string, Promise<Appointment[]>>();
const patientAppointmentGeneration = new Map<string, number>();
let optionsLoadRequest: Promise<void> | null = null;
let cacheGeneration = 0;
const emptyState = { appointments: [] as Appointment[], dashboardQueue: [] as Appointment[], dashboardQueueLoaded: false, patientAppointments: {} as Record<string, Appointment[]>, options: null as { doctors: Staff[]; departments: Array<{ id: string; name: string }>; settings: HospitalSettings } | null, isLoading: false, isLoaded: false, hasLoaded: false, lastQueryKey: null as string | null, error: null as string | null };

function replaceAppointment(appointments: Appointment[], appointment: Appointment) {
  return [appointment, ...appointments.filter((item) => item.id !== appointment.id)].sort((a, b) => {
    const left = `${a.date} ${a.time}`;
    const right = `${b.date} ${b.time}`;
    return left.localeCompare(right);
  });
}

function syncPatientAppointmentCache(cache: Record<string, Appointment[]>, appointment: Appointment) {
  const next: Record<string, Appointment[]> = {};
  for (const [patientId, items] of Object.entries(cache)) {
    const withoutUpdated = items.filter((item) => item.id !== appointment.id);
    next[patientId] = patientId === appointment.patientId
      ? replaceAppointment(withoutUpdated, appointment)
      : withoutUpdated;
  }
  return next;
}

function invalidatePatientRecord(patientId: string) {
  void import("@/lib/client/stores/patient-store").then(({ usePatientStore }) => {
    usePatientStore.getState().invalidatePatient(patientId);
  });
}

export const useAppointmentStore = create<AppointmentStore>((set, get) => ({
  ...emptyState,

  loadOptions: (refresh = false) => {
    if (get().options && !refresh) return Promise.resolve();
    if (optionsLoadRequest) return optionsLoadRequest;
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    let request!: Promise<void>;
    request = (async () => {
      try {
        const options = await apiRequest<{ doctors: Staff[]; departments: Array<{ id: string; name: string }>; settings: HospitalSettings }>("/api/appointments/options");
        if (generation === cacheGeneration) set({ options });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to load appointment options.";
        if (generation === cacheGeneration) set({ error: message });
        throw error;
      } finally {
        if (generation === cacheGeneration) set({ isLoading: false });
        if (optionsLoadRequest === request) optionsLoadRequest = null;
      }
    })();
    optionsLoadRequest = request;
    return request;
  },

  loadAppointments: (refresh = false) => {
    if (get().hasLoaded && get().lastQueryKey === "appointments" && !refresh) return Promise.resolve();
    if (appointmentsLoadRequest) return appointmentsLoadRequest;
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    let request!: Promise<void>;
    request = (async () => {
      try {
        const result = await apiRequest<{ appointments: Appointment[] }>("/api/appointments");
        if (generation === cacheGeneration) set({ appointments: result.appointments, isLoaded: true, hasLoaded: true, lastQueryKey: "appointments" });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to load appointments.";
        if (generation === cacheGeneration) set({ error: message });
        throw error;
      } finally {
        if (generation === cacheGeneration) set({ isLoading: false });
        if (appointmentsLoadRequest === request) appointmentsLoadRequest = null;
      }
    })();
    appointmentsLoadRequest = request;
    return request;
  },

  loadDashboardQueue: (refresh = false) => {
    if (get().dashboardQueueLoaded && !refresh) return Promise.resolve();
    if (dashboardQueueLoadRequest) return dashboardQueueLoadRequest;
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    let request!: Promise<void>;
    request = (async () => {
      try {
        const result = await apiRequest<{ appointments: Appointment[] }>("/api/dashboard/queue");
        if (generation === cacheGeneration) set({ dashboardQueue: result.appointments, dashboardQueueLoaded: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to load today's patient queue.";
        if (generation === cacheGeneration) set({ error: message });
        throw error;
      } finally {
        if (generation === cacheGeneration) set({ isLoading: false });
        if (dashboardQueueLoadRequest === request) dashboardQueueLoadRequest = null;
      }
    })();
    dashboardQueueLoadRequest = request;
    return request;
  },

  loadPatientAppointments: async (patientId, refresh = false) => {
    const cached = get().patientAppointments[patientId];
    if (cached && !refresh) return cached;
    const pending = patientAppointmentRequests.get(patientId);
    if (pending) return pending;
    const generation = cacheGeneration;
    const recordGeneration = patientAppointmentGeneration.get(patientId) ?? 0;
    let request!: Promise<Appointment[]>;
    request = (async () => {
      set({ isLoading: true, error: null });
      try {
        const result = await apiRequest<{ appointments: Appointment[] }>(`/api/appointments?patientId=${encodeURIComponent(patientId)}`);
        if (generation === cacheGeneration && recordGeneration === (patientAppointmentGeneration.get(patientId) ?? 0)) {
          set((state) => ({ patientAppointments: { ...state.patientAppointments, [patientId]: result.appointments } }));
        }
        return result.appointments;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to load patient appointments.";
        if (generation === cacheGeneration && recordGeneration === (patientAppointmentGeneration.get(patientId) ?? 0)) set({ error: message });
        throw error;
      } finally {
        if (generation === cacheGeneration && recordGeneration === (patientAppointmentGeneration.get(patientId) ?? 0)) set({ isLoading: false });
        if (patientAppointmentRequests.get(patientId) === request) patientAppointmentRequests.delete(patientId);
      }
    })();
    patientAppointmentRequests.set(patientId, request);
    return request;
  },

  createAppointment: async (input) => {
    const result = await apiRequest<{ appointment: Appointment }>("/api/appointments", {
      method: "POST",
      body: JSON.stringify(input),
    });
    set((state) => ({
      appointments: replaceAppointment(state.appointments, result.appointment),
      patientAppointments: state.patientAppointments[result.appointment.patientId]
        ? { ...state.patientAppointments, [result.appointment.patientId]: replaceAppointment(state.patientAppointments[result.appointment.patientId], result.appointment) }
        : state.patientAppointments,
      dashboardQueueLoaded: false,
    }));
    if (input.walkIn) invalidatePatientRecord(result.appointment.patientId);
    return result.appointment;
  },

  updateAppointment: async (appointment) => {
    const result = await apiRequest<{ appointment: Appointment }>(`/api/appointments/${encodeURIComponent(appointment.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        action: "update",
        patientId: appointment.patientId,
        date: appointment.date,
        time: appointment.time,
        type: appointment.type,
        consultationType: appointment.consultationType,
        preferredShiftCode: appointment.preferredShiftCode,
        doctorId: appointment.doctorId,
        notes: appointment.notes,
        presentingComplaints: appointment.presentingComplaints,
        historyOfComplaints: appointment.historyOfComplaints,
      }),
    });
    set((state) => ({ appointments: replaceAppointment(state.appointments, result.appointment), dashboardQueueLoaded: false, hasLoaded: false, lastQueryKey: null, patientAppointments: syncPatientAppointmentCache(state.patientAppointments, result.appointment) }));
    return result.appointment;
  },

  applyServerAppointment: (appointment) => {
    set((state) => ({
      appointments: replaceAppointment(state.appointments, appointment),
      dashboardQueue: replaceAppointment(state.dashboardQueue, appointment),
      patientAppointments: syncPatientAppointmentCache(state.patientAppointments, appointment),
    }));
    invalidatePatientRecord(appointment.patientId);
  },

  invalidateWorkflowStatus: (patientId) => {
    patientAppointmentGeneration.set(patientId, (patientAppointmentGeneration.get(patientId) ?? 0) + 1);
    patientAppointmentRequests.delete(patientId);
    set((state) => {
      const patientAppointments = { ...state.patientAppointments };
      delete patientAppointments[patientId];
      return {
        isLoaded: false,
        dashboardQueueLoaded: false,
        patientAppointments,
      };
    });
  },

  checkInAppointment: async (id) => {
    const result = await apiRequest<{ appointment: Appointment }>(`/api/appointments/${encodeURIComponent(id)}`, {
      method: "PATCH", body: JSON.stringify({ action: "check_in" }),
    });
    set((state) => ({ appointments: replaceAppointment(state.appointments, result.appointment), dashboardQueueLoaded: false, hasLoaded: false, lastQueryKey: null, patientAppointments: syncPatientAppointmentCache(state.patientAppointments, result.appointment) }));
    invalidatePatientRecord(result.appointment.patientId);
    return result.appointment;
  },

  cancelAppointment: async (id, reason) => {
    const result = await apiRequest<{ appointment: Appointment }>(`/api/appointments/${encodeURIComponent(id)}`, {
      method: "PATCH", body: JSON.stringify({ action: "cancel", cancellationReason: reason }),
    });
    set((state) => ({ appointments: replaceAppointment(state.appointments, result.appointment), dashboardQueueLoaded: false, hasLoaded: false, lastQueryKey: null, patientAppointments: syncPatientAppointmentCache(state.patientAppointments, result.appointment) }));
    invalidatePatientRecord(result.appointment.patientId);
    return result.appointment;
  },

  clearCache: () => {
    cacheGeneration += 1;
    appointmentsLoadRequest = null;
    dashboardQueueLoadRequest = null;
    patientAppointmentRequests.clear();
    patientAppointmentGeneration.clear();
    optionsLoadRequest = null;
    set(emptyState);
  },
}));
