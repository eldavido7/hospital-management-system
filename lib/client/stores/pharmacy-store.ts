"use client";

import { create } from "zustand";
import { apiRequest } from "@/lib/client/api/request";
import { useAppointmentStore } from "@/lib/client/stores/appointment-store";
import { usePatientStore } from "@/lib/client/stores/patient-store";

export type InventoryProduct = {
  id: string;
  type: "medicine" | "consumable" | "vaccine";
  name: string;
  description: string;
  category: string;
  dosage: string;
  form: string;
  price: number;
  active: boolean;
  stock: number;
  reserved: number;
  available: number;
  minStockLevel?: number;
  reorderLevel?: number;
  totalRequiredDoses?: number;
  intervalDays?: number;
  governmentProvided: boolean;
  minimumAgeYears?: number;
  maximumAgeYears?: number;
  requiresWaterForInjection: boolean;
  batches: Array<{
    id: string;
    batchNumber: string;
    expiresAt?: string;
    quantityOnHand: number;
    reserved: number;
  }>;
};

export type PharmacyPrescription = {
  prescriptionId: string;
  visitNumber: string;
  admissionNumber?: string;
  admissionWard?: string;
  admissionBed?: string;
  date: string;
  doctorName: string;
  patient: {
    id: string;
    name: string;
    type: "cash" | "hmo";
    hmoProvider?: string;
  };
  instructions: Array<{ medication: string; instructions: string }>;
};

export type MedicationOrder = {
  id: string;
  status: "awaiting_payment" | "awaiting_authorization" | "authorization_denied" | "authorized" | "in_progress" | "partially_fulfilled" | "completed" | "cancelled";
  patient: { id: string; name: string; type: "cash" | "hmo"; hmoProvider?: string };
  visitNumber: string;
  admissionNumber?: string;
  admissionWard?: string;
  admissionBed?: string;
  visitStatus: "awaiting_payment" | "awaiting_hmo_authorization" | "authorization_denied" | "awaiting_vitals" | "in_progress" | "ongoing_treatment" | "completed" | "cancelled";
  doctorName: string;
  prescription: Array<{ medication: string; instructions: string }>;
  billNumber?: string;
  billStatus?: string;
  total?: number;
  hmoCoveredAmount?: number;
  patientShareAmount?: number;
  alreadyPaidAmount?: number;
  authorizationReason?: string;
  rejectionReason?: string;
  patientPayConsent?: { recordedAt: string; recordedBy: string; reason: string };
  originalHmoOrderId?: string;
  createdBy: string;
  createdAt: string;
  items: Array<{
    id: string;
    productId: string;
    name: string;
    type: "medicine" | "consumable" | "vaccine";
    dosage: string;
    form: string;
    route: string;
    frequency: string;
    duration: string;
    quantity: number;
    fulfilledQuantity: number;
    dosesOrdered: number;
    dosesPaid: number;
    dosesAuthorized: number;
    dosesAdministered: number;
    bundleForItemId?: string;
    bundleRole?: "syringe" | "water_for_injection" | "cannula";
    authorizationStatus: "not_required" | "pending" | "approved" | "rejected";
    authorizationReason?: string;
    rejectionResolution: "unresolved" | "cancelled" | "converted_to_patient_pay";
    resolutionReason?: string;
    patientPayConsent?: { recordedAt: string; recordedBy: string; reason: string };
    unitPrice: number;
    notes: string;
    reservedBatches: Array<{ batchNumber: string; expiresAt?: string; quantity: number }>;
    fulfillments: Array<{
      id: string;
      type: "dispense" | "administer";
      quantity: number;
      dose: string;
      route: string;
      site: string;
      notes: string;
      fulfilledAt: string;
      actor: string;
    }>;
  }>;
};

type ProductInput = Omit<InventoryProduct, "id" | "stock" | "reserved" | "available" | "batches" | "governmentProvided" | "active" | "requiresWaterForInjection"> & { code?: string; governmentProvided?: boolean; active?: boolean; requiresWaterForInjection?: boolean };
type IdempotencyInput = { signature: string; key: string };
type PharmacyStore = {
  products: InventoryProduct[];
  productsLoadedType: "medicine" | "consumable" | "vaccine" | "all" | null;
  prescriptions: PharmacyPrescription[];
  prescriptionsLoaded: boolean;
  orders: MedicationOrder[];
  ordersLoaded: boolean;
  ordersHasLoaded: boolean;
  ordersLastQueryKey: string | null;
  deniedOrders: MedicationOrder[];
  deniedOrdersLoaded: boolean;
  deniedOrdersLoading: boolean;
  pendingLoads: number;
  isLoading: boolean;
  error: string | null;
  loadProducts: (type?: ProductInput["type"], refresh?: boolean) => Promise<InventoryProduct[]>;
  searchProducts: (query: string) => Promise<InventoryProduct[]>;
  loadPrescriptions: (refresh?: boolean) => Promise<PharmacyPrescription[]>;
  loadOrders: (status?: string, refresh?: boolean) => Promise<MedicationOrder[]>;
  loadDeniedOrders: (refresh?: boolean) => Promise<MedicationOrder[]>;
  saveProduct: (input: ProductInput) => Promise<InventoryProduct>;
  deactivateProduct: (code: string) => Promise<void>;
  receiveStock: (input: { productCode: string; batchNumber: string; expiresAt?: string; quantity: number; reason: string }) => Promise<void>;
  adjustStock: (input: { productCode: string; batchNumber: string; type: "return" | "wastage" | "adjustment"; quantity: number; reason: string }) => Promise<void>;
  createOrder: (input: { visitNumber: string; admissionNumber?: string; visitPrescriptionId: string; items: Array<{ productId: string; quantity: number; dosesOrdered?: number; dosage?: string; route?: string; frequency?: string; duration?: string; notes?: string; bundleForProductId?: string; consumableRole?: "syringe" | "water_for_injection" | "cannula" }> }) => Promise<MedicationOrder>;
  startOrder: (orderNumber: string) => Promise<MedicationOrder>;
  fulfillItem: (input: { orderNumber: string; itemId: string; quantity: number; doses?: number; dose?: string; route?: string; site?: string; notes?: string }) => Promise<MedicationOrder>;
  authorizeOrder: (
    orderNumber: string,
    decision: "approve" | "reject",
    reason: string,
    itemIds: string[],
    coverage?: {
      coverageMode?: "full" | "percentage" | "fixed" | "itemized";
      percentage?: number;
      fixedAmount?: number;
      authorizationCode?: string;
      itemCoverage?: Array<{ itemId: string; mode: "full" | "percentage" | "fixed" | "excluded"; percentage?: number; fixedAmount?: number; note?: string }>;
    },
  ) => Promise<MedicationOrder>;
  resolveDeniedOrder: (input: { orderNumber: string; itemIds: string[]; resolution: "cancel" | "patient_pay"; reason: string; patientConsent: boolean }) => Promise<void>;
  cancelOrder: (orderNumber: string, reason: string) => Promise<MedicationOrder>;
  invalidate: () => void;
};

const requestKeys = new Map<string, IdempotencyInput>();
const productLoadRequests = new Map<string, Promise<InventoryProduct[]>>();
let prescriptionLoadRequest: Promise<PharmacyPrescription[]> | null = null;
let deniedOrdersRequest: Promise<MedicationOrder[]> | null = null;
const orderLoadRequests = new Map<string, Promise<MedicationOrder[]>>();
let pharmacyCacheGeneration = 0;

function requestKey(subject: string, input: unknown) {
  const signature = JSON.stringify(input);
  const current = requestKeys.get(subject);
  if (current?.signature === signature) return current.key;
  const key = crypto.randomUUID();
  requestKeys.set(subject, { signature, key });
  return key;
}

function replaceOrder(orders: MedicationOrder[], order: MedicationOrder) {
  return [order, ...orders.filter((item) => item.id !== order.id)]
    .sort((left, right) =>
      Date.parse(right.createdAt) - Date.parse(left.createdAt) ||
      right.id.localeCompare(left.id),
    );
}

function invalidatePharmacyReceivers(order: MedicationOrder) {
  void import("@/lib/client/stores/billing-store").then(({ useBillingStore }) => {
    useBillingStore.getState().clearCache();
  });
  void import("@/lib/client/stores/clinical-store").then(({ useClinicalStore }) => {
    useClinicalStore.getState().invalidateQueue();
  });
  void import("@/lib/client/stores/appointment-store").then(({ useAppointmentStore }) => {
    useAppointmentStore.getState().invalidateWorkflowStatus(order.patient.id);
  });
  void import("@/lib/client/stores/inpatient-store").then(({ useInpatientStore }) => {
    useInpatientStore.getState().invalidate();
  });
  void import("@/lib/client/stores/dashboard-store").then(({ useDashboardStore }) => {
    useDashboardStore.getState().clearCache();
  });
  void import("@/lib/client/stores/hmo-store").then(({ useHmoStore }) => {
    useHmoStore.getState().clearCache();
  });
  usePatientStore.getState().invalidatePatient(order.patient.id);
}

export const usePharmacyStore = create<PharmacyStore>((set, get) => ({
  products: [],
  productsLoadedType: null,
  prescriptions: [],
  prescriptionsLoaded: false,
  orders: [],
  ordersLoaded: false,
  ordersHasLoaded: false,
  ordersLastQueryKey: null,
  deniedOrders: [],
  deniedOrdersLoaded: false,
  deniedOrdersLoading: false,
  pendingLoads: 0,
  isLoading: false,
  error: null,

  loadProducts: async (type, refresh = false) => {
    const generation = pharmacyCacheGeneration;
    const key = type ?? "all";
    if (!refresh && get().productsLoadedType === key) return get().products;
    const pending = productLoadRequests.get(key);
    if (pending) return pending;
    let request!: Promise<InventoryProduct[]>;
    request = (async () => {
      set((state) => ({ pendingLoads: state.pendingLoads + 1, isLoading: true, error: null }));
      try {
        const query = type ? `?type=${type}` : "";
        const { products } = await apiRequest<{ products: InventoryProduct[] }>(`/api/pharmacy/catalog${query}`);
        if (generation === pharmacyCacheGeneration) set({ products, productsLoadedType: key });
        return products;
      } catch (error) {
        if (generation === pharmacyCacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load inventory." });
        throw error;
      } finally {
        if (generation === pharmacyCacheGeneration) set((state) => { const pendingLoads = Math.max(0, state.pendingLoads - 1); return { pendingLoads, isLoading: pendingLoads > 0 }; });
        if (productLoadRequests.get(key) === request) productLoadRequests.delete(key);
      }
    })();
    productLoadRequests.set(key, request);
    return request;
  },

  searchProducts: async (query) => {
    const params = new URLSearchParams({ q: query.trim(), type: "medicine" });
    const { products } = await apiRequest<{ products: InventoryProduct[] }>(`/api/pharmacy/catalog?${params}`);
    set((state) => ({
      products: [...products, ...state.products.filter((item) => !products.some((product) => product.id === item.id))],
    }));
    return products;
  },

  loadPrescriptions: async (refresh = false) => {
    const generation = pharmacyCacheGeneration;
    if (get().prescriptionsLoaded && !refresh) return get().prescriptions;
    if (prescriptionLoadRequest) return prescriptionLoadRequest;
    let request!: Promise<PharmacyPrescription[]>;
    request = (async () => {
      set((state) => ({ pendingLoads: state.pendingLoads + 1, isLoading: true, error: null }));
      try {
        const { prescriptions } = await apiRequest<{ prescriptions: PharmacyPrescription[] }>("/api/pharmacy/prescriptions");
        if (generation === pharmacyCacheGeneration) set({ prescriptions, prescriptionsLoaded: true });
        return prescriptions;
      } catch (error) {
        if (generation === pharmacyCacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load prescriptions." });
        throw error;
      } finally {
        if (generation === pharmacyCacheGeneration) set((state) => { const pendingLoads = Math.max(0, state.pendingLoads - 1); return { pendingLoads, isLoading: pendingLoads > 0 }; });
        if (prescriptionLoadRequest === request) prescriptionLoadRequest = null;
      }
    })();
    prescriptionLoadRequest = request;
    return request;
  },

  loadOrders: async (status, refresh = false) => {
    const queryKey = status ?? "all";
    if (!refresh && get().ordersHasLoaded && get().ordersLastQueryKey === queryKey) return get().orders;
    const pending = orderLoadRequests.get(queryKey);
    if (pending) return pending;
    const generation = pharmacyCacheGeneration;
    let request!: Promise<MedicationOrder[]>;
    request = (async () => {
      set((state) => ({ pendingLoads: state.pendingLoads + 1, isLoading: true, error: null }));
      try {
        const query = status ? `?status=${encodeURIComponent(status)}` : "";
        const { orders } = await apiRequest<{ orders: MedicationOrder[] }>(`/api/pharmacy/orders${query}`);
        const newestFirst = [...orders].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id.localeCompare(left.id));
        if (generation === pharmacyCacheGeneration) set({ orders: newestFirst, ordersLoaded: !status, ordersHasLoaded: true, ordersLastQueryKey: queryKey });
        return newestFirst;
      } catch (error) {
        if (generation === pharmacyCacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load pharmacy orders." });
        throw error;
      } finally {
        if (generation === pharmacyCacheGeneration) set((state) => { const pendingLoads = Math.max(0, state.pendingLoads - 1); return { pendingLoads, isLoading: pendingLoads > 0 }; });
        if (orderLoadRequests.get(queryKey) === request) orderLoadRequests.delete(queryKey);
      }
    })();
    orderLoadRequests.set(queryKey, request);
    return request;
  },
  loadDeniedOrders: async (refresh = false) => {
    if (!refresh && get().deniedOrdersLoaded) return get().deniedOrders;
    if (deniedOrdersRequest) return deniedOrdersRequest;
    set({ deniedOrdersLoading: true, error: null });
    const generation = pharmacyCacheGeneration;
    let request!: Promise<MedicationOrder[]>;
    request = (async () => {
      try {
        const { orders } = await apiRequest<{ orders: MedicationOrder[] }>("/api/pharmacy/orders?status=authorization_denied");
        if (generation === pharmacyCacheGeneration) set({ deniedOrders: orders, deniedOrdersLoaded: true });
        return orders;
      } catch (error) {
        if (generation === pharmacyCacheGeneration) set({ error: error instanceof Error ? error.message : "Unable to load denied pharmacy orders." });
        throw error;
      } finally {
        if (generation === pharmacyCacheGeneration) set({ deniedOrdersLoading: false });
        if (deniedOrdersRequest === request) deniedOrdersRequest = null;
      }
    })();
    deniedOrdersRequest = request;
    return request;
  },

  saveProduct: async (input) => {
    const { product } = await apiRequest<{ product: InventoryProduct }>("/api/pharmacy/catalog", {
      method: input.code ? "PATCH" : "POST",
      body: JSON.stringify(input),
    });
    set((state) => ({
      products: [product, ...state.products.filter((item) => item.id !== product.id)],
      productsLoadedType: null,
    }));
    return product;
  },

  deactivateProduct: async (code) => {
    await apiRequest(`/api/pharmacy/catalog/${encodeURIComponent(code)}`, { method: "DELETE" });
    set((state) => ({ products: state.products.filter((item) => item.id !== code), productsLoadedType: null }));
  },

  receiveStock: async (input) => {
    const key = requestKey(`receipt:${input.productCode}:${input.batchNumber}`, input);
    await apiRequest("/api/pharmacy/inventory/receipts", {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: key }),
    });
    requestKeys.delete(`receipt:${input.productCode}:${input.batchNumber}`);
    set({ productsLoadedType: null });
  },

  adjustStock: async (input) => {
    const key = requestKey(`adjustment:${input.productCode}:${input.batchNumber}`, input);
    await apiRequest("/api/pharmacy/inventory/adjustments", {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: key }),
    });
    requestKeys.delete(`adjustment:${input.productCode}:${input.batchNumber}`);
    set({ productsLoadedType: null });
  },

  createOrder: async (input) => {
    const key = requestKey(`order:${input.visitPrescriptionId}`, input);
    const { order } = await apiRequest<{ order: MedicationOrder }>("/api/pharmacy/orders", {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: key }),
    });
    requestKeys.delete(`order:${input.visitPrescriptionId}`);
    set((state) => ({
      orders: replaceOrder(state.orders, order),
      ordersLoaded: true,
      ordersHasLoaded: false,
      ordersLastQueryKey: null,
      prescriptions: state.prescriptions.filter((item) => item.prescriptionId !== input.visitPrescriptionId),
      productsLoadedType: null,
    }));
    usePatientStore.getState().invalidatePatient(order.patient.id);
    useAppointmentStore.getState().invalidateWorkflowStatus(order.patient.id);
    invalidatePharmacyReceivers(order);
    return order;
  },

  startOrder: async (orderNumber) => {
    const { order } = await apiRequest<{ order: MedicationOrder }>(`/api/pharmacy/orders/${encodeURIComponent(orderNumber)}/prepare`, { method: "POST" });
    set((state) => ({ orders: replaceOrder(state.orders, order) }));
    invalidatePharmacyReceivers(order);
    return order;
  },

  fulfillItem: async (input) => {
    const key = requestKey(`fulfillment:${input.itemId}`, input);
    const { order } = await apiRequest<{ order: MedicationOrder }>(`/api/pharmacy/orders/${encodeURIComponent(input.orderNumber)}/fulfill`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey: key }),
    });
    requestKeys.delete(`fulfillment:${input.itemId}`);
    set((state) => ({ orders: replaceOrder(state.orders, order), productsLoadedType: null }));
    usePatientStore.getState().invalidatePatient(order.patient.id);
    useAppointmentStore.getState().invalidateWorkflowStatus(order.patient.id);
    invalidatePharmacyReceivers(order);
    return order;
  },

  authorizeOrder: async (orderNumber, decision, reason, itemIds, coverage) => {
    const { order } = await apiRequest<{ order: MedicationOrder }>(`/api/pharmacy/orders/${encodeURIComponent(orderNumber)}/authorization`, {
      method: "POST",
      body: JSON.stringify({ decision, reason, itemIds, ...coverage }),
    });
    set((state) => ({ orders: replaceOrder(state.orders, order) }));
    usePatientStore.getState().invalidatePatient(order.patient.id);
    useAppointmentStore.getState().invalidateWorkflowStatus(order.patient.id);
    invalidatePharmacyReceivers(order);
    return order;
  },
  resolveDeniedOrder: async (input) => {
    const signature = JSON.stringify(input);
    const idempotencyKey = requestKey(`denied-resolution:${input.orderNumber}`, signature);
    await apiRequest<{ order: MedicationOrder; patientPayOrder?: MedicationOrder }>(`/api/pharmacy/orders/${encodeURIComponent(input.orderNumber)}/resolution`, {
      method: "POST",
      body: JSON.stringify({ ...input, idempotencyKey }),
    });
    requestKeys.delete(`denied-resolution:${input.orderNumber}`);
    set({ ordersLoaded: false, ordersHasLoaded: false, ordersLastQueryKey: null });
    void import("@/lib/client/stores/billing-store").then(({ useBillingStore }) => useBillingStore.getState().clearCache());
  },

  cancelOrder: async (orderNumber, reason) => {
    const input = { orderNumber, reason };
    const key = requestKey(`cancel:${orderNumber}`, input);
    const { order } = await apiRequest<{ order: MedicationOrder }>(`/api/pharmacy/orders/${encodeURIComponent(orderNumber)}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason, idempotencyKey: key }),
    });
    requestKeys.delete(`cancel:${orderNumber}`);
    set((state) => ({ orders: replaceOrder(state.orders, order), productsLoadedType: null }));
    usePatientStore.getState().invalidatePatient(order.patient.id);
    useAppointmentStore.getState().invalidateWorkflowStatus(order.patient.id);
    return order;
  },

  invalidate: () => {
    pharmacyCacheGeneration += 1;
    productLoadRequests.clear();
    prescriptionLoadRequest = null;
    deniedOrdersRequest = null;
    orderLoadRequests.clear();
    set({
    products: [],
    prescriptions: [],
    orders: [],
    productsLoadedType: null,
    prescriptionsLoaded: false,
    ordersLoaded: false,
    ordersHasLoaded: false,
    ordersLastQueryKey: null,
    deniedOrders: [],
    deniedOrdersLoaded: false,
    deniedOrdersLoading: false,
    pendingLoads: 0,
    isLoading: false,
    error: null,
    });
  },
}));
