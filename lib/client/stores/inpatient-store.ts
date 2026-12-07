"use client";

import { create } from "zustand";
import { apiRequest } from "@/lib/client/api/request";

export type InpatientBed = {
  id: string;
  number: string;
  type: string;
  dailyRate: number;
  status: "available" | "occupied" | "maintenance";
  wardId: string;
  wardName: string;
  wardCode: string;
};

export type InpatientAdmission = {
  id: string;
  patientId: string;
  patientName: string;
  age: number;
  gender: string;
  patientType: "cash" | "hmo";
  status: "admitted" | "discharged" | "cancelled";
  diagnosis: string;
  admissionNotes: string;
  dischargeSummary?: string;
  admittedAt: string;
  dischargedAt?: string;
  doctor: string;
  doctorId: string;
  admittedBy: string;
  dischargedBy?: string;
  bed: InpatientBed;
  billNumber?: string;
  billStatus?: string;
  billSubtotal?: number;
  billTotal?: number;
  observations: Array<{
    id: string;
    temperature?: number;
    bloodPressure: string;
    pulseRate?: number;
    respiratoryRate?: number;
    oxygenSaturation?: number;
    weight?: number;
    height?: number;
    bmi?: number;
    bmiInterpretation: string;
    remarks: string;
    nurse: string;
    recordedAt: string;
  }>;
  treatmentOrders: Array<{
    id: string;
    internalId: string;
    description: string;
    medicationType: string;
    route: string;
    dosage: string;
    duration: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
    status: "ordered" | "administered" | "cancelled";
    orderedBy: string;
    orderedAt: string;
    administrations: Array<{
      id: string;
      quantity: number;
      dose: string;
      route: string;
      site: string;
      notes: string;
      administeredBy: string;
      administeredAt: string;
    }>;
  }>;
  transfers: Array<{
    id: string;
    from: string;
    to: string;
    reason: string;
    actor: string;
    transferredAt: string;
  }>;
};

type InpatientSummary = {
  wards: Array<{ id: string; name: string; code: string; location: string; beds: Array<{ id: string; number: string; type: string; dailyRate: number; status: string }> }>;
  beds: InpatientBed[];
  admissions: InpatientAdmission[];
  stats: { totalBeds: number; occupiedBeds: number; availableBeds: number; occupancyRate: number };
};

type InpatientStore = InpatientSummary & {
  isLoaded: boolean;
  isLoading: boolean;
  error: string | null;
  load: (refresh?: boolean) => Promise<InpatientSummary>;
  admit: (input: { patientNumber: string; bedId: string; doctorStaffCode: string; visitNumber?: string; diagnosis: string; notes?: string }) => Promise<InpatientAdmission>;
  transfer: (admissionNumber: string, toBedId: string, reason: string) => Promise<InpatientAdmission>;
  observe: (admissionNumber: string, input: { temperature?: number; bloodPressure?: string; pulseRate?: number; respiratoryRate?: number; oxygenSaturation?: number; weight?: number; height?: number; remarks?: string }) => Promise<InpatientAdmission>;
  orderTreatment: (admissionNumber: string, input: { productId?: string; description: string; medicationType?: string; route?: string; dosage?: string; duration?: string; quantity: number }) => Promise<InpatientAdmission>;
  administerTreatment: (admissionNumber: string, orderNumber: string, input: { quantity: number; dose?: string; route?: string; site?: string; notes?: string }) => Promise<InpatientAdmission>;
  discharge: (admissionNumber: string, summary: string) => Promise<InpatientAdmission>;
  invalidate: () => void;
};

function replaceAdmission(admissions: InpatientAdmission[], admission: InpatientAdmission) {
  return [admission, ...admissions.filter((item) => item.id !== admission.id)];
}

export const useInpatientStore = create<InpatientStore>((set, get) => ({
  wards: [],
  beds: [],
  admissions: [],
  stats: { totalBeds: 0, occupiedBeds: 0, availableBeds: 0, occupancyRate: 0 },
  isLoaded: false,
  isLoading: false,
  error: null,
  load: async (refresh = false) => {
    if (get().isLoaded && !refresh) {
      return { wards: get().wards, beds: get().beds, admissions: get().admissions, stats: get().stats };
    }
    set({ isLoading: true, error: null });
    try {
      const summary = await apiRequest<InpatientSummary>("/api/inpatient/admissions");
      set({ ...summary, isLoaded: true });
      return summary;
    } catch (error) {
      set({ error: error instanceof Error ? error.message : "Unable to load inpatient data." });
      throw error;
    } finally {
      set({ isLoading: false });
    }
  },
  admit: async (input) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>("/api/inpatient/admissions", {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: crypto.randomUUID() }),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    await get().load(true);
    return admission;
  },
  transfer: async (admissionNumber, toBedId, reason) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/transfer`, {
      method: "POST",
      body: JSON.stringify({ toBedId, reason }),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    await get().load(true);
    return admission;
  },
  observe: async (admissionNumber, input) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/observations`, {
      method: "POST",
      body: JSON.stringify(input),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    return admission;
  },
  orderTreatment: async (admissionNumber, input) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/treatments`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: crypto.randomUUID() }),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    return admission;
  },
  administerTreatment: async (admissionNumber, orderNumber, input) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/treatments/${encodeURIComponent(orderNumber)}/administer`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: crypto.randomUUID() }),
    });
    set((state) => ({ admissions: replaceAdmission(state.admissions, admission) }));
    return admission;
  },
  discharge: async (admissionNumber, summary) => {
    const { admission } = await apiRequest<{ admission: InpatientAdmission }>(`/api/inpatient/admissions/${encodeURIComponent(admissionNumber)}/discharge`, {
      method: "POST",
      body: JSON.stringify({ summary, idempotencyKey: crypto.randomUUID() }),
    });
    set((state) => ({ admissions: state.admissions.filter((item) => item.id !== admission.id), isLoaded: false }));
    await get().load(true);
    return admission;
  },
  invalidate: () => set({ isLoaded: false, isLoading: false, error: null }),
}));
