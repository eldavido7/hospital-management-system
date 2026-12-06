"use client";

import { create } from "zustand";
import { apiRequest } from "@/lib/client/api/request";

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
  doctorName: string;
  prescription: Array<{ medication: string; instructions: string }>;
  billNumber?: string;
  billStatus?: string;
  total?: number;
  authorizationReason?: string;
  rejectionReason?: string;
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

type ProductInput = Omit<InventoryProduct, "id" | "stock" | "reserved" | "available" | "batches" | "governmentProvided" | "active"> & { code?: string; governmentProvided?: boolean; active?: boolean };
type IdempotencyInput = { signature: string; key: string };
type PharmacyStore = {
  products: InventoryProduct[];
  productsLoadedType: "medicine" | "consumable" | "vaccine" | "all" | null;
  prescriptions: PharmacyPrescription[];
  prescriptionsLoaded: boolean;
  orders: MedicationOrder[];
  ordersLoaded: boolean;
  pendingLoads: number;
  isLoading: boolean;
  error: string | null;
  loadProducts: (type?: ProductInput["type"], refresh?: boolean) => Promise<InventoryProduct[]>;
  loadPrescriptions: (refresh?: boolean) => Promise<PharmacyPrescription[]>;
  loadOrders: (status?: string, refresh?: boolean) => Promise<MedicationOrder[]>;
  saveProduct: (input: ProductInput) => Promise<InventoryProduct>;
  deactivateProduct: (code: string) => Promise<void>;
  receiveStock: (input: { productCode: string; batchNumber: string; expiresAt?: string; quantity: number; reason: string }) => Promise<void>;
  adjustStock: (input: { productCode: string; batchNumber: string; type: "return" | "wastage" | "adjustment"; quantity: number; reason: string }) => Promise<void>;
  createOrder: (input: { visitNumber: string; visitPrescriptionId: string; items: Array<{ productId: string; quantity: number; dosage?: string; route?: string; frequency?: string; duration?: string; notes?: string }> }) => Promise<MedicationOrder>;
  startOrder: (orderNumber: string) => Promise<MedicationOrder>;
  fulfillItem: (input: { orderNumber: string; itemId: string; quantity: number; dose?: string; route?: string; site?: string; notes?: string }) => Promise<MedicationOrder>;
  authorizeOrder: (orderNumber: string, decision: "approve" | "reject", reason: string) => Promise<MedicationOrder>;
  cancelOrder: (orderNumber: string, reason: string) => Promise<MedicationOrder>;
  invalidate: () => void;
};

const requestKeys = new Map<string, IdempotencyInput>();

function requestKey(subject: string, input: unknown) {
  const signature = JSON.stringify(input);
  const current = requestKeys.get(subject);
  if (current?.signature === signature) return current.key;
  const key = crypto.randomUUID();
  requestKeys.set(subject, { signature, key });
  return key;
}

function replaceOrder(orders: MedicationOrder[], order: MedicationOrder) {
  return [order, ...orders.filter((item) => item.id !== order.id)];
}

export const usePharmacyStore = create<PharmacyStore>((set, get) => ({
  products: [],
  productsLoadedType: null,
  prescriptions: [],
  prescriptionsLoaded: false,
  orders: [],
  ordersLoaded: false,
  pendingLoads: 0,
  isLoading: false,
  error: null,

  loadProducts: async (type, refresh = false) => {
    const key = type ?? "all";
    if (!refresh && get().productsLoadedType === key) return get().products;
    set((state) => ({ pendingLoads: state.pendingLoads + 1, isLoading: true, error: null }));
    try {
      const query = type ? `?type=${type}` : "";
      const { products } = await apiRequest<{ products: InventoryProduct[] }>(`/api/pharmacy/catalog${query}`);
      set({ products, productsLoadedType: key });
      return products;
    } catch (error) {
      set({ error: error instanceof Error ? error.message : "Unable to load inventory." });
      throw error;
    } finally {
      set((state) => {
        const pendingLoads = Math.max(0, state.pendingLoads - 1);
        return { pendingLoads, isLoading: pendingLoads > 0 };
      });
    }
  },

  loadPrescriptions: async (refresh = false) => {
    if (get().prescriptionsLoaded && !refresh) return get().prescriptions;
    set((state) => ({ pendingLoads: state.pendingLoads + 1, isLoading: true, error: null }));
    try {
      const { prescriptions } = await apiRequest<{ prescriptions: PharmacyPrescription[] }>("/api/pharmacy/prescriptions");
      set({ prescriptions, prescriptionsLoaded: true });
      return prescriptions;
    } catch (error) {
      set({ error: error instanceof Error ? error.message : "Unable to load prescriptions." });
      throw error;
    } finally {
      set((state) => {
        const pendingLoads = Math.max(0, state.pendingLoads - 1);
        return { pendingLoads, isLoading: pendingLoads > 0 };
      });
    }
  },

  loadOrders: async (status, refresh = false) => {
    if (get().ordersLoaded && !refresh && !status) return get().orders;
    set((state) => ({ pendingLoads: state.pendingLoads + 1, isLoading: true, error: null }));
    try {
      const query = status ? `?status=${encodeURIComponent(status)}` : "";
      const { orders } = await apiRequest<{ orders: MedicationOrder[] }>(`/api/pharmacy/orders${query}`);
      set({ orders, ordersLoaded: !status });
      return orders;
    } catch (error) {
      set({ error: error instanceof Error ? error.message : "Unable to load pharmacy orders." });
      throw error;
    } finally {
      set((state) => {
        const pendingLoads = Math.max(0, state.pendingLoads - 1);
        return { pendingLoads, isLoading: pendingLoads > 0 };
      });
    }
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
      prescriptions: state.prescriptions.filter((item) => item.prescriptionId !== input.visitPrescriptionId),
      productsLoadedType: null,
    }));
    return order;
  },

  startOrder: async (orderNumber) => {
    const { order } = await apiRequest<{ order: MedicationOrder }>(`/api/pharmacy/orders/${encodeURIComponent(orderNumber)}/prepare`, { method: "POST" });
    set((state) => ({ orders: replaceOrder(state.orders, order) }));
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
    return order;
  },

  authorizeOrder: async (orderNumber, decision, reason) => {
    const { order } = await apiRequest<{ order: MedicationOrder }>(`/api/pharmacy/orders/${encodeURIComponent(orderNumber)}/authorization`, {
      method: "POST",
      body: JSON.stringify({ decision, reason }),
    });
    set((state) => ({ orders: replaceOrder(state.orders, order) }));
    return order;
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
    return order;
  },

  invalidate: () => set({
    productsLoadedType: null,
    prescriptionsLoaded: false,
    ordersLoaded: false,
    pendingLoads: 0,
    isLoading: false,
    error: null,
  }),
}));
