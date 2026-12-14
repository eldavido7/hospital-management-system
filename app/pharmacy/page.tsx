"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { usePharmacyStore } from "@/lib/client/stores/pharmacy-store";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import { ArrowRight, Loader2, Package, Pill, RefreshCw } from "lucide-react";

type CartLine = {
  productId: string;
  quantity: number;
  dosesOrdered: number;
  dosage: string;
  route: string;
  frequency: string;
  duration: string;
  syringeProductId: string;
  syringeQuantity: number;
  waterProductId: string;
  waterQuantity: number;
  includeCannula: boolean;
  cannulaProductId: string;
  cannulaQuantity: number;
};
type OrderItemInput = {
  productId: string;
  quantity: number;
  dosesOrdered?: number;
  dosage?: string;
  route?: string;
  frequency?: string;
  duration?: string;
  bundleForProductId?: string;
  consumableRole?: "syringe" | "water_for_injection" | "cannula";
};
type PendingOrderAction = {
  type: "prepare" | "fulfill" | "dispense_all" | "cancel";
  itemId?: string;
};

export default function PharmacyPage() {
  const { toast } = useToast();
  const {
    products, prescriptions, orders, isLoading, error,
    loadProducts, searchProducts, loadPrescriptions, loadOrders, createOrder, startOrder, fulfillItem, cancelOrder,
  } = usePharmacyStore();
  const [selectedPrescriptionId, setSelectedPrescriptionId] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [medicineSearch, setMedicineSearch] = useState("");
  const [searchResults, setSearchResults] = useState<ReturnType<typeof usePharmacyStore.getState>["products"]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingOrderActions, setPendingOrderActions] = useState<Record<string, PendingOrderAction>>({});
  const debouncedMedicineSearch = useDebouncedSearch(medicineSearch, 300);
  const [query, setQuery] = useState("");
  const [orderSearch, setOrderSearch] = useState("");
  const [prescriptionPage, setPrescriptionPage] = useState(1);
  const [orderPage, setOrderPage] = useState(1);
  const [stockPage, setStockPage] = useState(1);
  const pageSize = 5;
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancelOrderNumber, setCancelOrderNumber] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [fulfillmentDetails, setFulfillmentDetails] = useState<Record<string, { dose: string; route: string; site: string }>>({});
  const selectedPrescription = prescriptions.find((item) => item.prescriptionId === selectedPrescriptionId);

  const activeProducts = useMemo(() => products.filter((product) => product.active), [products]);
  const consumables = activeProducts.filter((product) => product.type === "consumable");
  const syringes = consumables.filter((product) => /syringe/i.test(`${product.name} ${product.category}`));
  const waterProducts = consumables.filter((product) => /water for injection|\bwfi\b/i.test(`${product.name} ${product.category}`));
  const cannulas = consumables.filter((product) => /cannula/i.test(`${product.name} ${product.category}`));
  const filteredPrescriptions = prescriptions.filter((item) =>
    `${item.patient.name} ${item.patient.id} ${item.visitNumber}`.toLowerCase().includes(query.toLowerCase()),
  );
  const filteredOrders = orders.filter((order) =>
    `${order.patient.name} ${order.patient.id} ${order.id}`.toLowerCase().includes(orderSearch.toLowerCase()),
  ).sort((left, right) =>
    Date.parse(right.createdAt) - Date.parse(left.createdAt) ||
    right.id.localeCompare(left.id),
  );
  const visiblePrescriptions = filteredPrescriptions.slice((prescriptionPage - 1) * pageSize, prescriptionPage * pageSize);
  const visibleOrders = filteredOrders.slice((orderPage - 1) * pageSize, orderPage * pageSize);
  const visibleStock = activeProducts.slice((stockPage - 1) * pageSize, stockPage * pageSize);

  useEffect(() => {
    let active = true;
    if (!debouncedMedicineSearch) {
      setSearchResults([]);
      setIsSearching(false);
      return () => { active = false; };
    }
    setIsSearching(true);
    void searchProducts(debouncedMedicineSearch)
      .then((result) => {
        if (active) setSearchResults(result.filter((product) => product.active));
      })
      .catch((cause) => {
        if (active) toast({ title: "Unable to search medicines", description: cause instanceof Error ? cause.message : "Try again.", variant: "destructive" });
      })
      .finally(() => { if (active) setIsSearching(false); });
    return () => { active = false; };
  }, [debouncedMedicineSearch, searchProducts, toast]);

  async function refresh() {
    await Promise.all([loadProducts(undefined, true), loadPrescriptions(true), loadOrders(undefined, true)]);
  }

  useEffect(() => {
    void Promise.all([loadProducts(), loadPrescriptions(), loadOrders()]).catch((cause) => {
      toast({ title: "Unable to load pharmacy data", description: cause instanceof Error ? cause.message : "Try refreshing.", variant: "destructive" });
    });
  }, [loadProducts, loadPrescriptions, loadOrders, toast]);

  function addProduct(productId: string) {
    const product = searchResults.find((item) => item.id === productId);
    if (!product) return;
    setCart((current) => {
      const line = current.find((item) => item.productId === productId);
      if (line) return current.map((item) => item.productId === productId ? { ...item, quantity: item.quantity + 1 } : item);
      const isInjection = product.form.toLowerCase() === "injection";
      return [...current, {
        productId,
        quantity: 1,
        dosesOrdered: 1,
        dosage: product.dosage,
        route: isInjection ? "IM" : "",
        frequency: "",
        duration: "",
        syringeProductId: syringes.find((item) => item.available > 0)?.id ?? "",
        syringeQuantity: 1,
        waterProductId: waterProducts.find((item) => item.available > 0)?.id ?? "",
        waterQuantity: 1,
        includeCannula: false,
        cannulaProductId: cannulas.find((item) => item.available > 0)?.id ?? "",
        cannulaQuantity: 1,
      }];
    });
    setMedicineSearch("");
    setSearchResults([]);
  }

  async function submitOrder() {
    if (!selectedPrescription || cart.length === 0) return;
    setIsSubmitting(true);
    try {
      const order = await createOrder({
        visitNumber: selectedPrescription.visitNumber,
        visitPrescriptionId: selectedPrescription.prescriptionId,
        items: cart.flatMap((line) => {
          const product = activeProducts.find((item) => item.id === line.productId);
          if (!product || product.form.toLowerCase() !== "injection") return [{ productId: line.productId, quantity: line.quantity, dosage: line.dosage, route: line.route, frequency: line.frequency, duration: line.duration }];
          const items: OrderItemInput[] = [{
            productId: line.productId,
            quantity: line.quantity,
            dosesOrdered: line.dosesOrdered,
            dosage: line.dosage,
            route: line.route,
            frequency: line.frequency,
            duration: line.duration,
          }];
          if (line.syringeProductId) items.push({ productId: line.syringeProductId, quantity: line.syringeQuantity, bundleForProductId: line.productId, consumableRole: "syringe" as const });
          if (product.requiresWaterForInjection && line.waterProductId) items.push({ productId: line.waterProductId, quantity: line.waterQuantity, bundleForProductId: line.productId, consumableRole: "water_for_injection" as const });
          if (line.includeCannula && line.cannulaProductId) items.push({ productId: line.cannulaProductId, quantity: line.cannulaQuantity, bundleForProductId: line.productId, consumableRole: "cannula" as const });
          return items;
        }),
      });
      setCart([]);
      setSelectedPrescriptionId("");
      toast({ title: "Pharmacy bill created", description: `${order.id} is ${order.status.replaceAll("_", " ")}. Bill ${order.billNumber ?? ""} is ready for payment or HMO authorization.` });
      await Promise.all([loadPrescriptions(true), loadOrders(undefined, true), loadProducts(undefined, true)]);
    } catch (cause) {
      toast({ title: "Order could not be created", description: cause instanceof Error ? cause.message : "Please review the order.", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  }

  function updateLine(productId: string, updates: Partial<CartLine>) {
    setCart((current) => current.map((line) => line.productId === productId ? { ...line, ...updates } : line));
  }

  async function start(orderNumber: string) {
    setPendingOrderActions((current) => ({ ...current, [orderNumber]: { type: "prepare" } }));
    try {
      await startOrder(orderNumber);
      toast({ title: "Order preparation started", description: orderNumber });
    } catch (cause) {
      toast({ title: "Unable to prepare order", description: cause instanceof Error ? cause.message : "Please retry.", variant: "destructive" });
    } finally {
      setPendingOrderActions((current) => {
        const next = { ...current };
        delete next[orderNumber];
        return next;
      });
    }
  }

  async function fulfill(orderNumber: string, itemId: string) {
    const item = orders.flatMap((order) => order.items).find((candidate) => candidate.id === itemId);
    if (!item) return;
    const quantity = Number(quantities[itemId] ?? (item.quantity - item.fulfilledQuantity));
    const injection = item.form.toLowerCase() === "injection";
    const details = fulfillmentDetails[itemId] ?? { dose: item.dosage, route: item.route, site: "" };
    setPendingOrderActions((current) => ({ ...current, [orderNumber]: { type: "fulfill", itemId } }));
    try {
      await fulfillItem({
        orderNumber,
        itemId,
        quantity,
        ...(injection ? details : {}),
      });
      toast({ title: injection ? "Injection recorded" : "Medicine dispensed", description: `${item.name}: ${quantity}` });
      await Promise.all([loadOrders(undefined, true), loadProducts(undefined, true)]);
    } catch (cause) {
      toast({ title: "Unable to complete fulfillment", description: cause instanceof Error ? cause.message : "Please retry.", variant: "destructive" });
    } finally {
      setPendingOrderActions((current) => {
        const next = { ...current };
        delete next[orderNumber];
        return next;
      });
    }
  }

  async function dispenseAll(orderNumber: string) {
    const order = orders.find((candidate) => candidate.id === orderNumber);
    if (!order || order.items.some((item) => item.form.toLowerCase() === "injection")) return;
    const outstandingItems = order.items.filter((item) => item.quantity > item.fulfilledQuantity);
    if (outstandingItems.length === 0) return;
    setPendingOrderActions((current) => ({ ...current, [orderNumber]: { type: "dispense_all" } }));
    try {
      for (const item of outstandingItems) {
        await fulfillItem({
          orderNumber,
          itemId: item.id,
          quantity: item.quantity - item.fulfilledQuantity,
        });
      }
      toast({ title: "Order dispensed", description: `${orderNumber}: all remaining medicines were dispensed.` });
      await Promise.all([loadOrders(undefined, true), loadProducts(undefined, true)]);
    } catch (cause) {
      await Promise.allSettled([loadOrders(undefined, true), loadProducts(undefined, true)]);
      toast({ title: "Unable to dispense the full order", description: cause instanceof Error ? cause.message : "Some items may have been dispensed; refresh the order to confirm.", variant: "destructive" });
    } finally {
      setPendingOrderActions((current) => {
        const next = { ...current };
        delete next[orderNumber];
        return next;
      });
    }
  }

  async function cancel(orderNumber: string) {
    setCancelOrderNumber(orderNumber);
    setCancelReason("");
    setCancelDialogOpen(true);
  }

  async function submitCancelOrder() {
    if (!cancelOrderNumber || !cancelReason.trim()) return;
    const orderNumber = cancelOrderNumber;
    setPendingOrderActions((current) => ({ ...current, [orderNumber]: { type: "cancel" } }));
    try {
      await cancelOrder(orderNumber, cancelReason.trim());
      toast({ title: "Order cancelled", description: orderNumber });
      setCancelDialogOpen(false);
      setCancelOrderNumber("");
      setCancelReason("");
      await Promise.all([loadOrders(undefined, true), loadProducts(undefined, true)]);
    } catch (cause) {
      toast({ title: "Unable to cancel order", description: cause instanceof Error ? cause.message : "Please retry.", variant: "destructive" });
    } finally {
      setPendingOrderActions((current) => {
        const next = { ...current };
        delete next[orderNumber];
        return next;
      });
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Pharmacy</h1>
            <p className="text-muted-foreground">Create itemized orders, verify payment or HMO authorization, and dispense from reserved stock.</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" asChild><Link href="/pharmacy/medicines"><Pill className="mr-2 h-4 w-4" /> Medicines</Link></Button>
            <Button variant="outline" asChild><Link href="/pharmacy/consumables"><Package className="mr-2 h-4 w-4" /> Consumables</Link></Button>
            <Button variant="outline" onClick={() => void refresh()} disabled={isLoading}>{isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />} Refresh</Button>
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Tabs defaultValue="prescriptions">
          <TabsList><TabsTrigger value="prescriptions">Prescriptions ({prescriptions.length})</TabsTrigger><TabsTrigger value="orders">Orders ({orders.length})</TabsTrigger><TabsTrigger value="stock">Stock ({activeProducts.length})</TabsTrigger></TabsList>
          <TabsContent value="prescriptions" className="space-y-4">
            <Card>
              <CardHeader><CardTitle>Prescriptions awaiting pharmacy order</CardTitle><CardDescription>Choose catalog products and quantities to create an itemized bill. Cash orders wait for payment; HMO orders wait for authorization.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <Input aria-label="Search prescriptions" placeholder="Search patient, patient number, or visit" value={query} onChange={(event) => { setQuery(event.target.value); setPrescriptionPage(1); }} />
                {filteredPrescriptions.length === 0 ? (isLoading ? <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading prescriptions...</div> : <p className="py-8 text-center text-muted-foreground">No prescriptions are waiting for an order.</p>) : (
                  <div className="grid gap-3 md:grid-cols-2">
                    {visiblePrescriptions.map((item) => (
                      <button key={item.prescriptionId} type="button" onClick={() => { setSelectedPrescriptionId(item.prescriptionId); setCart([]); }} className={`rounded-lg border p-4 text-left ${selectedPrescriptionId === item.prescriptionId ? "border-primary bg-primary/5" : ""}`}>
                        <div className="flex justify-between gap-2"><strong>{item.patient.name}</strong><Badge variant={item.patient.type === "hmo" ? "secondary" : "outline"}>{item.patient.type.toUpperCase()}</Badge></div>
                        <div className="mt-1 text-sm text-muted-foreground">{item.patient.id} · Visit {item.visitNumber} · Dr. {item.doctorName}</div>
                        <ul className="mt-3 list-inside list-disc text-sm">{item.instructions.map((instruction, index) => <li key={`${instruction.medication}-${index}`}>{instruction.medication}{instruction.instructions ? ` — ${instruction.instructions}` : ""}</li>)}</ul>
                      </button>
                    ))}
                  </div>
                )}
                <PaginationControls page={prescriptionPage} pageSize={pageSize} totalItems={filteredPrescriptions.length} onPageChange={setPrescriptionPage} />
              </CardContent>
            </Card>
            {selectedPrescription && <Card>
              <CardHeader><CardTitle>Build order for {selectedPrescription.patient.name}</CardTitle><CardDescription>Catalog products share batch-tracked inventory with consumables and injections.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Input aria-label="Search medicines" placeholder="Search medicines (type at least 3 characters)" value={medicineSearch} disabled={isSearching || isSubmitting} onChange={(event) => setMedicineSearch(event.target.value)} />
                  {medicineSearch.trim().length > 0 && medicineSearch.trim().length < 3 && <p className="text-sm text-muted-foreground">Enter at least 3 characters to search the medicine catalog.</p>}
                  {isSearching && <p className="text-sm text-muted-foreground">Searching medicines…</p>}
                  {searchResults.length > 0 && <div className="max-h-56 overflow-y-auto rounded-md border">
                    {searchResults.map((product) => <button key={product.id} type="button" disabled={isSubmitting || product.available <= 0} onClick={() => addProduct(product.id)} className="flex w-full items-center justify-between gap-3 border-b p-3 text-left last:border-0 hover:bg-muted disabled:opacity-50">
                      <span><strong>{product.name}</strong><span className="ml-2 text-sm text-muted-foreground">{product.id} · {product.dosage} · {product.form}</span></span>
                      <span className="text-right text-sm">{product.available} available · ₦{product.price.toLocaleString()}</span>
                    </button>)}
                  </div>}
                  {!isSearching && debouncedMedicineSearch && searchResults.length === 0 && <p className="text-sm text-muted-foreground">No active medicines matched this search.</p>}
                </div>
                {cart.map((line) => {
                  const product = activeProducts.find((candidate) => candidate.id === line.productId);
                  if (!product) return null;
                  const injection = product.form.toLowerCase() === "injection";
                  return <div key={line.productId} className="grid gap-2 rounded border p-3 md:grid-cols-6 md:items-end">
                    <div className="md:col-span-6 flex items-start justify-between"><div><div className="font-medium">{product.name}</div><div className="text-xs text-muted-foreground">{product.id} · available {product.available} · ₦{product.price.toLocaleString()}</div></div><Button variant="ghost" disabled={isSubmitting} onClick={() => setCart((current) => current.filter((item) => item.productId !== line.productId))}>Remove</Button></div>
                    <label className="text-sm">{injection ? "Medicine quantity" : "Quantity"}<Input type="number" min="0.001" step="0.001" max={product.available} disabled={isSubmitting} value={line.quantity} onChange={(event) => updateLine(line.productId, { quantity: Number(event.target.value) })} /></label>
                    <label className="text-sm">Dosage<Input disabled={isSubmitting} value={line.dosage} onChange={(event) => updateLine(line.productId, { dosage: event.target.value })} /></label>
                    {injection ? <label className="text-sm">Route<Select disabled={isSubmitting} value={line.route} onValueChange={(route) => updateLine(line.productId, { route, includeCannula: route === "IV" ? line.includeCannula : false })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="IM">IM</SelectItem><SelectItem value="IV">IV</SelectItem><SelectItem value="SC">SC</SelectItem></SelectContent></Select></label> : null}
                    <label className="text-sm">Frequency<Input disabled={isSubmitting} placeholder="e.g. once daily" value={line.frequency} onChange={(event) => updateLine(line.productId, { frequency: event.target.value })} /></label>
                    <label className="text-sm">{injection ? "Duration / schedule" : "Duration"}<Input disabled={isSubmitting} placeholder={injection ? "e.g. 5 days" : "e.g. 7 days"} value={line.duration} onChange={(event) => updateLine(line.productId, { duration: event.target.value })} /></label>
                    {injection && <>
                      <label className="text-sm">Total doses<Input disabled={isSubmitting} type="number" min="1" step="1" value={line.dosesOrdered} onChange={(event) => {
                        const dosesOrdered = Number(event.target.value);
                          updateLine(line.productId, { dosesOrdered, syringeQuantity: dosesOrdered, waterQuantity: dosesOrdered });
                      }} /></label>
                      <div className="space-y-3 rounded-md bg-muted/40 p-3 md:col-span-6">
                        <div><strong className="text-sm">Required &amp; optional consumables</strong><p className="text-xs text-muted-foreground">Required items are added to the same bill and reserved with the medicine.</p></div>
                        <div className="grid gap-3 md:grid-cols-2">
                          <div className="grid grid-cols-[1fr_120px] items-end gap-2">
                            <label className="text-sm">Required syringe<Select disabled={isSubmitting} value={line.syringeProductId} onValueChange={(syringeProductId) => updateLine(line.productId, { syringeProductId })}><SelectTrigger><SelectValue placeholder="Select syringe" /></SelectTrigger><SelectContent>{syringes.map((item) => <SelectItem key={item.id} value={item.id} disabled={item.available <= 0}>{item.name} · {item.available} available</SelectItem>)}</SelectContent></Select></label>
                            <label className="text-sm">Quantity<Input disabled={isSubmitting} type="number" min="1" step="1" value={line.syringeQuantity} onChange={(event) => updateLine(line.productId, { syringeQuantity: Number(event.target.value) })} /></label>
                          </div>
                          {product.requiresWaterForInjection && <div className="grid grid-cols-[1fr_120px] items-end gap-2">
                            <label className="text-sm">Required Water for Injection<Select disabled={isSubmitting} value={line.waterProductId} onValueChange={(waterProductId) => updateLine(line.productId, { waterProductId })}><SelectTrigger><SelectValue placeholder="Select Water for Injection" /></SelectTrigger><SelectContent>{waterProducts.map((item) => <SelectItem key={item.id} value={item.id} disabled={item.available <= 0}>{item.name} · {item.available} available</SelectItem>)}</SelectContent></Select></label>
                            <label className="text-sm">Quantity<Input disabled={isSubmitting} type="number" min="1" step="1" value={line.waterQuantity} onChange={(event) => updateLine(line.productId, { waterQuantity: Number(event.target.value) })} /></label>
                          </div>}
                          <div className="grid grid-cols-[1fr_120px] items-end gap-2">
                            <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={line.includeCannula} disabled={isSubmitting || line.route !== "IV"} onChange={(event) => updateLine(line.productId, { includeCannula: event.target.checked })} /> Optional cannula {line.route === "IV" && <Badge variant="secondary">Suggested for IV</Badge>}</label>
                            <label className="text-sm">Quantity<Input type="number" min="1" step="1" disabled={isSubmitting || !line.includeCannula} value={line.cannulaQuantity} onChange={(event) => updateLine(line.productId, { cannulaQuantity: Number(event.target.value) })} /></label>
                            {line.includeCannula && <label className="text-sm md:col-span-2">Cannula<Select disabled={isSubmitting} value={line.cannulaProductId} onValueChange={(cannulaProductId) => updateLine(line.productId, { cannulaProductId })}><SelectTrigger><SelectValue placeholder="Select cannula" /></SelectTrigger><SelectContent>{cannulas.map((item) => <SelectItem key={item.id} value={item.id} disabled={item.available <= 0}>{item.name} · {item.available} available</SelectItem>)}</SelectContent></Select></label>}
                          </div>
                        </div>
                        {syringes.length === 0 && <p role="alert" className="text-sm text-destructive">No active syringe product is configured. Add one to inventory before ordering an injection.</p>}
                        {product.requiresWaterForInjection && waterProducts.length === 0 && <p role="alert" className="text-sm text-destructive">This medicine requires Water for Injection, but no active WFI product is configured.</p>}
                      </div>
                    </>}
                  </div>;
                })}
                <div className="flex justify-end"><Button onClick={() => void submitOrder()} disabled={isLoading || isSubmitting || cart.length === 0 || cart.some((line) => {
                  const product = activeProducts.find((item) => item.id === line.productId);
                  if (!product || !Number.isFinite(line.quantity) || line.quantity <= 0 || line.quantity > product.available) return true;
                  if (product.form.toLowerCase() !== "injection") return false;
                  const syringe = activeProducts.find((item) => item.id === line.syringeProductId);
                  const water = activeProducts.find((item) => item.id === line.waterProductId);
                  const cannula = activeProducts.find((item) => item.id === line.cannulaProductId);
                  return !["IM", "IV", "SC"].includes(line.route) || !Number.isInteger(line.dosesOrdered) || line.dosesOrdered < 1 ||
                    !syringe || line.syringeQuantity < 1 || line.syringeQuantity > syringe.available ||
                    (product.requiresWaterForInjection && (!water || line.waterQuantity < 1 || line.waterQuantity > water.available)) ||
                    (line.includeCannula && (!cannula || line.cannulaQuantity < 1 || line.cannulaQuantity > cannula.available));
                })}>{isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-2 h-4 w-4" />} {isSubmitting ? "Creating order..." : "Create bill and reserve stock"}</Button></div>
              </CardContent>
            </Card>}
          </TabsContent>
          <TabsContent value="orders">
            <Card><CardHeader><CardTitle>Pharmacy orders</CardTitle><CardDescription>Order fulfillment updates the stock ledger and allows partial quantities.</CardDescription></CardHeader><CardContent className="space-y-4">
              <Input aria-label="Search pharmacy orders" placeholder="Search patient or order" value={orderSearch} onChange={(event) => { setOrderSearch(event.target.value); setOrderPage(1); }} />
              {visibleOrders.map((order) => {
                const pendingAction = pendingOrderActions[order.id];
                const orderIsBusy = Boolean(pendingAction);
                return <article key={order.id} className="space-y-3 rounded-lg border p-4">
                <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold">{order.patient.name} <span className="font-normal text-muted-foreground">({order.patient.id})</span></h3><p className="text-sm text-muted-foreground">{order.id} · Visit {order.visitNumber} · {order.patient.type.toUpperCase()} · Bill {order.billNumber ?? "—"} ({order.billStatus ?? "—"})</p>{order.admissionNumber ? <Badge variant="outline">INPATIENT · {order.admissionWard} / Bed {order.admissionBed}</Badge> : null}</div><Badge variant={order.status === "completed" ? "secondary" : "outline"}>{order.status.replaceAll("_", " ")}</Badge></div>
                {order.patientPayConsent ? <div className="rounded border border-amber-500/50 bg-amber-500/10 p-3 text-sm"><strong>Patient-pay conversion — consent recorded</strong><p>Reason: {order.patientPayConsent.reason}</p></div> : null}
                <div className="flex flex-wrap gap-2">{["authorized"].includes(order.status) && <Button size="sm" disabled={orderIsBusy} onClick={() => void start(order.id)}>{pendingAction?.type === "prepare" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingAction?.type === "prepare" ? "Starting..." : "Start preparation"}</Button>}{!["completed", "cancelled", "authorization_denied"].includes(order.status) && <Button size="sm" variant="outline" disabled={orderIsBusy} onClick={() => void cancel(order.id)}>{pendingAction?.type === "cancel" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingAction?.type === "cancel" ? "Cancelling..." : "Cancel order"}</Button>}{!order.items.some((item) => item.form.toLowerCase() === "injection") && order.items.some((item) => item.quantity > item.fulfilledQuantity) && ["in_progress", "partially_fulfilled"].includes(order.status) && <Button size="sm" variant="secondary" disabled={orderIsBusy} onClick={() => void dispenseAll(order.id)}>{pendingAction?.type === "dispense_all" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingAction?.type === "dispense_all" ? "Dispensing..." : "Dispense all remaining"}</Button>}</div>
                <div className="space-y-3">{order.items.map((item) => {
                  const outstanding = item.quantity - item.fulfilledQuantity;
                  const injection = item.form.toLowerCase() === "injection";
                  const canFulfill = !orderIsBusy && !injection && outstanding > 0 && ["in_progress", "partially_fulfilled"].includes(order.status);
                  const details = fulfillmentDetails[item.id] ?? { dose: item.dosage, route: item.route, site: "" };
                  return <div key={item.id} className="grid gap-2 rounded border p-3 md:grid-cols-6 md:items-end">
                    <div className="md:col-span-2"><strong>{item.name}</strong><p className="text-xs text-muted-foreground">{item.productId} · {item.dosage} · {item.fulfilledQuantity}/{item.quantity} fulfilled</p>{item.patientPayConsent ? <p className="text-xs text-amber-700 dark:text-amber-300">Patient-pay conversion — consent recorded · {item.patientPayConsent.reason}</p> : null}{item.reservedBatches.map((batch) => <p key={`${item.id}-${batch.batchNumber}`} className="text-xs text-muted-foreground">Reserved {batch.batchNumber} · expires {batch.expiresAt ?? "not set"} · {batch.quantity}</p>)}</div>
                    {injection ? <p className="text-sm text-muted-foreground md:col-span-4">Administer one released dose at a time in the Injection Room. Paid doses: {item.dosesPaid}/{item.dosesOrdered}.</p> : <><label className="text-sm">Fulfill quantity<Input type="number" min="0.001" step="0.001" max={outstanding} disabled={!canFulfill} value={quantities[item.id] ?? String(outstanding)} onChange={(event) => setQuantities((current) => ({ ...current, [item.id]: event.target.value }))} /></label><div className="flex items-end"><Button size="sm" disabled={!canFulfill} onClick={() => void fulfill(order.id, item.id)}>{pendingAction?.type === "fulfill" && pendingAction.itemId === item.id && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingAction?.type === "fulfill" && pendingAction.itemId === item.id ? "Dispensing..." : "Dispense"}</Button></div></>}
                  </div>;
                })}</div>
              </article>;
              })}
              <PaginationControls page={orderPage} pageSize={pageSize} totalItems={filteredOrders.length} onPageChange={setOrderPage} />
              {filteredOrders.length === 0 && <p className="py-8 text-center text-muted-foreground">No pharmacy orders found.</p>}
            </CardContent></Card>
          </TabsContent>
          <TabsContent value="stock"><Card><CardHeader><CardTitle>Shared inventory summary</CardTitle><CardDescription>Available stock excludes reserved and expired batches.</CardDescription></CardHeader><CardContent><div className="grid gap-3 md:grid-cols-2">{visibleStock.map((product) => <div key={product.id} className="flex justify-between rounded border p-3"><div><strong>{product.name}</strong><p className="text-sm text-muted-foreground">{product.id} · {product.type} · {product.batches.length} batches</p></div><div className="text-right"><div>{product.available} available</div><div className="text-xs text-muted-foreground">{product.reserved} reserved / {product.stock} on hand</div></div></div>)}</div><PaginationControls page={stockPage} pageSize={pageSize} totalItems={activeProducts.length} onPageChange={setStockPage} /></CardContent></Card></TabsContent>
        </Tabs>
      </div>
      <Dialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel Pharmacy Order</DialogTitle>
            <DialogDescription>
              Record why {cancelOrderNumber} is being cancelled.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label>Cancellation reason</Label>
            <Textarea
              value={cancelReason}
              onChange={(event) => setCancelReason(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={Boolean(pendingOrderActions[cancelOrderNumber])}
              onClick={() => setCancelDialogOpen(false)}
            >
              Back
            </Button>
            <Button
              variant="destructive"
              disabled={
                !cancelReason.trim() ||
                Boolean(pendingOrderActions[cancelOrderNumber])
              }
              onClick={() => void submitCancelOrder()}
            >
              Cancel Order
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </MainLayout>
  );
}
