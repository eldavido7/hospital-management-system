"use client";

import { create } from "zustand";
import type { Patient, Staff, HMOProvider } from "@/lib/client/types/domain";
export type { Patient } from "@/lib/client/types/domain";
import { apiRequest } from "@/lib/client/api/request";
import { useAppointmentStore } from "@/lib/client/stores/appointment-store";

type RegistrationOptions = { hmoProviders: Pick<HMOProvider, "id" | "name" | "isActive">[]; staff: Staff[]; staffDiscount: number };
type DuplicateWarning = { patientId: string; patientType: "cash" | "hmo" } | null;
export type PatientSearchResult = Pick<Patient, "id" | "name" | "age" | "gender" | "phone" | "email" | "lastVisit" | "patientType" | "hmoProvider" | "careStatus">;
type PatientSearchPage = { patients: PatientSearchResult[]; total: number; page: number; pageSize: number };
type PatientStore = {
  patients: Patient[];
  selectedPatient: Patient | null;
  registrationOptions: RegistrationOptions | null;
  isLoading: boolean;
  isLoaded: boolean;
  hasLoaded: boolean;
  lastQueryKey: string | null;
  error: string | null;
  loadPatient: (id: string, refresh?: boolean) => Promise<Patient>;
  searchPatients: (term: string, searchBy: string) => Promise<Patient[]>;
  searchPatientsPage: (term: string, searchBy: string, page: number, pageSize: number) => Promise<PatientSearchPage>;
  loadRegistrationOptions: (refresh?: boolean) => Promise<void>;
  createPatient: (input: Record<string, unknown>) => Promise<{ patient: Patient; duplicateWarning: DuplicateWarning }>;
  updatePatient: (patient: Patient) => Promise<Patient>;
  archivePatient: (id: string) => Promise<void>;
  invalidatePatient: (id: string) => void;
  clearCache: () => void;
};

const patientSearchCache = new Map<string, Patient[]>();
const patientSearchRequests = new Map<string, Promise<Patient[]>>();
const patientPageSearchCache = new Map<string, PatientSearchPage>();
const patientPageSearchRequests = new Map<string, Promise<PatientSearchPage>>();
const patientRequests = new Map<string, Promise<Patient>>();
const patientGeneration = new Map<string, number>();
let optionLoadRequest: Promise<void> | null = null;
let cacheGeneration = 0;

function mergePatient(patients: Patient[], patient: Patient) {
  return [patient, ...patients.filter((item) => item.id !== patient.id)];
}

export const usePatientStore = create<PatientStore>((set, get) => ({
  patients: [],
  selectedPatient: null,
  registrationOptions: null,
  isLoading: false,
  isLoaded: false,
  hasLoaded: false,
  lastQueryKey: null,
  error: null,

  loadPatient: async (id, refresh = false) => {
    const cached = get().patients.find((patient) => patient.id === id);
    if (cached && !refresh) return cached;
    const pending = patientRequests.get(id);
    if (pending) return pending;
    const generation = cacheGeneration;
    const recordGeneration = patientGeneration.get(id) ?? 0;
    set({ isLoading: true, error: null });
    let request!: Promise<Patient>;
    request = (async () => {
      try {
        const result = await apiRequest<{ patient: Patient }>(`/api/patients/${encodeURIComponent(id)}`);
        if (generation === cacheGeneration && recordGeneration === (patientGeneration.get(id) ?? 0)) {
          set((state) => ({ patients: mergePatient(state.patients, result.patient), selectedPatient: result.patient, isLoaded: true, hasLoaded: true, lastQueryKey: `patient:${id}` }));
        }
        return result.patient;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to load patient.";
        if (generation === cacheGeneration && recordGeneration === (patientGeneration.get(id) ?? 0)) set({ error: message });
        throw error;
      } finally {
        if (generation === cacheGeneration && recordGeneration === (patientGeneration.get(id) ?? 0)) set({ isLoading: false });
        if (patientRequests.get(id) === request) patientRequests.delete(id);
      }
    })();
    patientRequests.set(id, request);
    return request;
  },

  searchPatients: async (term, searchBy) => {
    const normalized = term.trim();
    if (normalized.length < 3) return [];
    const key = `${searchBy}:${normalized.toLowerCase()}`;
    const cached = patientSearchCache.get(key);
    if (cached) return cached;
    const pending = patientSearchRequests.get(key);
    if (pending) return pending;
    const generation = cacheGeneration;
    let request!: Promise<Patient[]>;
    request = (async () => {
      set({ isLoading: true, error: null });
      try {
        const result = await apiRequest<{ patients: Patient[] }>(`/api/patients?q=${encodeURIComponent(normalized)}&by=${encodeURIComponent(searchBy)}`);
        if (generation === cacheGeneration) {
          patientSearchCache.set(key, result.patients);
          set((state) => ({ patients: result.patients.reduce((all, patient) => mergePatient(all, patient), state.patients), isLoaded: true, hasLoaded: true, lastQueryKey: key }));
        }
        return result.patients;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to search patients.";
        if (generation === cacheGeneration) set({ error: message });
        throw error;
      } finally {
        if (generation === cacheGeneration) set({ isLoading: false });
        if (patientSearchRequests.get(key) === request) patientSearchRequests.delete(key);
      }
    })();
    patientSearchRequests.set(key, request);
    return request;
  },

  searchPatientsPage: async (term, searchBy, page, pageSize) => {
    const normalized = term.trim();
    if (normalized.length < 3) return { patients: [], total: 0, page, pageSize };
    const key = `${searchBy}:${normalized.toLowerCase()}:${page}:${pageSize}`;
    const cached = patientPageSearchCache.get(key);
    if (cached) return cached;
    const pending = patientPageSearchRequests.get(key);
    if (pending) return pending;
    const generation = cacheGeneration;
    let request!: Promise<PatientSearchPage>;
    request = (async () => {
      set({ isLoading: true, error: null });
      try {
        const params = new URLSearchParams({
          q: normalized,
          by: searchBy,
          page: String(page),
          pageSize: String(pageSize),
        });
        const result = await apiRequest<PatientSearchPage>(`/api/patients?${params}`);
        if (generation === cacheGeneration) {
          patientPageSearchCache.set(key, result);
        }
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to search patients.";
        if (generation === cacheGeneration) set({ error: message });
        throw error;
      } finally {
        if (generation === cacheGeneration) set({ isLoading: false });
        if (patientPageSearchRequests.get(key) === request) patientPageSearchRequests.delete(key);
      }
    })();
    patientPageSearchRequests.set(key, request);
    return request;
  },

  loadRegistrationOptions: async (refresh = false) => {
    if (get().registrationOptions && !refresh) return;
    if (optionLoadRequest) return optionLoadRequest;
    const generation = cacheGeneration;
    set({ isLoading: true, error: null });
    let request!: Promise<void>;
    request = (async () => {
      try {
        const options = await apiRequest<RegistrationOptions>("/api/patients/options");
        if (generation === cacheGeneration) set({ registrationOptions: options });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to load registration options.";
        if (generation === cacheGeneration) set({ error: message });
        throw error;
      } finally {
        if (generation === cacheGeneration) set({ isLoading: false });
        if (optionLoadRequest === request) optionLoadRequest = null;
      }
    })();
    optionLoadRequest = request;
    return request;
  },

  createPatient: async (input) => {
    const result = await apiRequest<{ patient: Patient; duplicateWarning: DuplicateWarning }>("/api/patients", { method: "POST", body: JSON.stringify(input) });
    patientSearchCache.clear();
    patientPageSearchCache.clear();
    set((state) => ({ patients: mergePatient(state.patients, result.patient), selectedPatient: result.patient, isLoaded: true }));
    return { patient: result.patient, duplicateWarning: result.duplicateWarning };
  },

  updatePatient: async (patient) => {
    const [firstName, ...lastNameParts] = patient.name.trim().split(/\s+/);
    const result = await apiRequest<{ patient: Patient }>(`/api/patients/${encodeURIComponent(patient.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        ...patient,
        firstName: firstName || patient.firstName,
        lastName: lastNameParts.join(" ") || patient.lastName,
        dob: patient.dob,
        medicalHistory: (patient as Patient & { medicalHistoryStr?: string }).medicalHistoryStr?.split("\n").filter(Boolean) ?? patient.medicalHistory,
        allergies: (patient as Patient & { allergiesStr?: string }).allergiesStr?.split(",").map((item) => item.trim()).filter(Boolean) ?? patient.allergies,
      }),
    });
    patientSearchCache.clear();
    patientPageSearchCache.clear();
    set((state) => ({ patients: mergePatient(state.patients, result.patient), selectedPatient: result.patient }));
    useAppointmentStore.getState().clearCache();
    return result.patient;
  },

  archivePatient: async (id) => {
    await apiRequest<{ success: boolean }>(`/api/patients/${encodeURIComponent(id)}`, { method: "DELETE" });
    patientSearchCache.clear();
    patientPageSearchCache.clear();
    set((state) => ({ patients: state.patients.filter((patient) => patient.id !== id), selectedPatient: null }));
    useAppointmentStore.getState().clearCache();
  },

  invalidatePatient: (id) => {
    patientGeneration.set(id, (patientGeneration.get(id) ?? 0) + 1);
    patientRequests.delete(id);
    patientSearchCache.clear();
    patientPageSearchCache.clear();
    set((state) => ({
      patients: state.patients.filter((patient) => patient.id !== id),
      selectedPatient: state.selectedPatient?.id === id ? null : state.selectedPatient,
      isLoaded: state.patients.some((patient) => patient.id !== id),
    }));
  },

  clearCache: () => {
    cacheGeneration += 1;
    patientGeneration.clear();
    patientSearchCache.clear();
    patientSearchRequests.clear();
    patientPageSearchCache.clear();
    patientPageSearchRequests.clear();
    optionLoadRequest = null;
    patientRequests.clear();
    set({ patients: [], selectedPatient: null, registrationOptions: null, isLoading: false, isLoaded: false, hasLoaded: false, lastQueryKey: null, error: null });
  },
}));
