"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { MainLayout } from "@/components/layout/main-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/use-toast";
import { usePharmacyStore } from "@/lib/client/stores/pharmacy-store";
import { apiRequest } from "@/lib/client/api/request";
import { ArrowRight, Loader2, Package, Pill, RefreshCw } from "lucide-react";

type CartLine = { productId: string; quantity: number; dosage: string; route: string; frequency: string; duration: string };

export default function PharmacyPage() {
  const { toast } = useToast();
  const {
    products, prescriptions, orders, isLoading, error,
    loadProducts, loadPrescriptions, loadOrders, createOrder, startOrder, fulfillItem, cancelOrder,
  } = usePharmacyStore();
  const [selectedPrescriptionId, setSelectedPrescriptionId] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [query, setQuery] = useState("");
  const [orderSearch, setOrderSearch] = useState("");
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [fulfillmentDetails, setFulfillmentDetails] = useState<Record<string, { dose: string; route: string; site: string }>>({});
  const selectedPrescription = prescriptions.find((item) => item.prescriptionId === selectedPrescriptionId);

  const activeProducts = useMemo(() => products.filter((product) => product.active), [products]);
  const filteredPrescriptions = prescriptions.filter((item) =>
    `${item.patient.name} ${item.patient.id} ${item.visitNumber}`.toLowerCase().includes(query.toLowerCase()),
  );
  const filteredOrders = orders.filter((order) =>
    `${order.patient.name} ${order.patient.id} ${order.id}`.toLowerCase().includes(orderSearch.toLowerCase()),
  );

  async function refresh() {
    await Promise.all([loadProducts(undefined, true), loadPrescriptions(true), loadOrders(undefined, true)]);
  }

  useEffect(() => {
    void Promise.all([loadProducts(), loadPrescriptions(), loadOrders()]).catch((cause) => {
      toast({ title: "Unable to load pharmacy data", description: cause instanceof Error ? cause.message : "Try refreshing.", variant: "destructive" });
    });
  }, [loadProducts, loadPrescriptions, loadOrders, toast]);

  function addProduct(productId: string) {
    const product = activeProducts.find((item) => item.id === productId);
    if (!product) return;
    setCart((current) => {
      const line = current.find((item) => item.productId === productId);
      if (line) return current.map((item) => item.productId === productId ? { ...item, quantity: item.quantity + 1 } : item);
      return [...current, {
        productId,
        quantity: 1,
        dosage: product.dosage,
        route: product.form.toLowerCase() === "injection" ? "IM" : "",
        frequency: "",
        duration: "",
      }];
    });
  }

  async function submitOrder() {
    if (!selectedPrescription || cart.length === 0) return;
    try {
      const order = await createOrder({
        visitNumber: selectedPrescription.visitNumber,
        visitPrescriptionId: selectedPrescription.prescriptionId,
        items: cart,
      });
      setCart([]);
      setSelectedPrescriptionId("");
      toast({ title: "Pharmacy bill created", description: `${order.id} is ${order.status.replaceAll("_", " ")}. Bill ${order.billNumber ?? ""} is ready for payment or HMO authorization.` });
      await Promise.all([loadPrescriptions(true), loadOrders(undefined, true), loadProducts(undefined, true)]);
    } catch (cause) {
      toast({ title: "Order could not be created", description: cause instanceof Error ? cause.message : "Please review the order.", variant: "destructive" });
    }
  }

  async function start(orderNumber: string) {
    try {
      await startOrder(orderNumber);
      toast({ title: "Order preparation started", description: orderNumber });
    } catch (cause) {
      toast({ title: "Unable to prepare order", description: cause instanceof Error ? cause.message : "Please retry.", variant: "destructive" });
    }
  }

  async function fulfill(orderNumber: string, itemId: string) {
    const item = orders.flatMap((order) => order.items).find((candidate) => candidate.id === itemId);
    if (!item) return;
    const quantity = Number(quantities[itemId] ?? (item.quantity - item.fulfilledQuantity));
    const injection = item.form.toLowerCase() === "injection";
    const details = fulfillmentDetails[itemId] ?? { dose: item.dosage, route: item.route, site: "" };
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
    }
  }

  async function cancel(orderNumber: string) {
    const reason = window.prompt("Why is this pharmacy order being cancelled?");
    if (!reason?.trim()) return;
    try {
      await cancelOrder(orderNumber, reason.trim());
      toast({ title: "Order cancelled", description: orderNumber });
      await Promise.all([loadOrders(undefined, true), loadProducts(undefined, true)]);
    } catch (cause) {
      toast({ title: "Unable to cancel order", description: cause instanceof Error ? cause.message : "Please retry.", variant: "destructive" });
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
            <Button variant="outline" onClick={() => void refresh()} disabled={isLoading}><RefreshCw className="mr-2 h-4 w-4" /> Refresh</Button>
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Tabs defaultValue="prescriptions">
          <TabsList><TabsTrigger value="prescriptions">Prescriptions ({prescriptions.length})</TabsTrigger><TabsTrigger value="orders">Orders ({orders.length})</TabsTrigger><TabsTrigger value="stock">Stock ({activeProducts.length})</TabsTrigger></TabsList>
          <TabsContent value="prescriptions" className="space-y-4">
            <Card>
              <CardHeader><CardTitle>Prescriptions awaiting pharmacy order</CardTitle><CardDescription>Choose catalog products and quantities to create an itemized bill. Cash orders wait for payment; HMO orders wait for authorization.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <Input aria-label="Search prescriptions" placeholder="Search patient, patient number, or visit" value={query} onChange={(event) => setQuery(event.target.value)} />
                {filteredPrescriptions.length === 0 ? <p className="py-8 text-center text-muted-foreground">{isLoading ? "Loading prescriptions..." : "No prescriptions are waiting for an order."}</p> : (
                  <div className="grid gap-3 md:grid-cols-2">
                    {filteredPrescriptions.map((item) => (
                      <button key={item.prescriptionId} type="button" onClick={() => { setSelectedPrescriptionId(item.prescriptionId); setCart([]); }} className={`rounded-lg border p-4 text-left ${selectedPrescriptionId === item.prescriptionId ? "border-primary bg-primary/5" : ""}`}>
                        <div className="flex justify-between gap-2"><strong>{item.patient.name}</strong><Badge variant={item.patient.type === "hmo" ? "secondary" : "outline"}>{item.patient.type.toUpperCase()}</Badge></div>
                        <div className="mt-1 text-sm text-muted-foreground">{item.patient.id} · Visit {item.visitNumber} · Dr. {item.doctorName}</div>
                        <ul className="mt-3 list-inside list-disc text-sm">{item.instructions.map((instruction, index) => <li key={`${instruction.medication}-${index}`}>{instruction.medication}{instruction.instructions ? ` — ${instruction.instructions}` : ""}</li>)}</ul>
                      </button>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
            {selectedPrescription && <Card>
              <CardHeader><CardTitle>Build order for {selectedPrescription.patient.name}</CardTitle><CardDescription>Catalog products share batch-tracked inventory with consumables and injections.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <div className="flex gap-2">
                  <Select onValueChange={addProduct}><SelectTrigger><SelectValue placeholder="Add a medicine or consumable" /></SelectTrigger><SelectContent>{activeProducts.filter((product) => product.type !== "vaccine").map((product) => <SelectItem key={product.id} value={product.id} disabled={product.available <= 0}>{product.name} · {product.id} · available {product.available}</SelectItem>)}</SelectContent></Select>
                </div>
                {cart.map((line) => {
                  const product = activeProducts.find((candidate) => candidate.id === line.productId);
                  if (!product) return null;
                  return <div key={line.productId} className="grid gap-2 rounded border p-3 md:grid-cols-6 md:items-end">
                    <div className="md:col-span-2"><div className="font-medium">{product.name}</div><div className="text-xs text-muted-foreground">{product.id} · available {product.available} · ₦{product.price.toLocaleString()}</div></div>
                    <label className="text-sm">Quantity<Input type="number" min="0.001" step="0.001" max={product.available} value={line.quantity} onChange={(event) => setCart((current) => current.map((item) => item.productId === line.productId ? { ...item, quantity: Number(event.target.value) } : item))} /></label>
                    <label className="text-sm">Dosage<Input value={line.dosage} onChange={(event) => setCart((current) => current.map((item) => item.productId === line.productId ? { ...item, dosage: event.target.value } : item))} /></label>
                    <label className="text-sm">Route / frequency<Input value={[line.route, line.frequency].filter(Boolean).join(" / ")} onChange={(event) => setCart((current) => current.map((item) => item.productId === line.productId ? { ...item, route: event.target.value } : item))} /></label>
                    <Button variant="ghost" onClick={() => setCart((current) => current.filter((item) => item.productId !== line.productId))}>Remove</Button>
                  </div>;
                })}
                <div className="flex justify-end"><Button onClick={() => void submitOrder()} disabled={isLoading || cart.length === 0}><ArrowRight className="mr-2 h-4 w-4" /> Create bill and reserve stock</Button></div>
              </CardContent>
            </Card>}
          </TabsContent>
          <TabsContent value="orders">
            <Card><CardHeader><CardTitle>Pharmacy orders</CardTitle><CardDescription>Order fulfillment updates the stock ledger and allows partial quantities.</CardDescription></CardHeader><CardContent className="space-y-4">
              <Input aria-label="Search pharmacy orders" placeholder="Search patient or order" value={orderSearch} onChange={(event) => setOrderSearch(event.target.value)} />
              {filteredOrders.map((order) => <article key={order.id} className="space-y-3 rounded-lg border p-4">
                <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold">{order.patient.name} <span className="font-normal text-muted-foreground">({order.patient.id})</span></h3><p className="text-sm text-muted-foreground">{order.id} · Visit {order.visitNumber} · {order.patient.type.toUpperCase()} · Bill {order.billNumber ?? "—"} ({order.billStatus ?? "—"})</p></div><Badge variant={order.status === "completed" ? "secondary" : "outline"}>{order.status.replaceAll("_", " ")}</Badge></div>
                <div className="flex flex-wrap gap-2">{["authorized"].includes(order.status) && <Button size="sm" onClick={() => void start(order.id)}>Start preparation</Button>}{!["completed", "cancelled"].includes(order.status) && <Button size="sm" variant="outline" onClick={() => void cancel(order.id)}>Cancel order</Button>}</div>
                <div className="space-y-3">{order.items.map((item) => {
                  const outstanding = item.quantity - item.fulfilledQuantity;
                  const injection = item.form.toLowerCase() === "injection";
                  const details = fulfillmentDetails[item.id] ?? { dose: item.dosage, route: item.route, site: "" };
                  return <div key={item.id} className="grid gap-2 rounded border p-3 md:grid-cols-6 md:items-end">
                    <div className="md:col-span-2"><strong>{item.name}</strong><p className="text-xs text-muted-foreground">{item.productId} · {item.dosage} · {item.fulfilledQuantity}/{item.quantity} fulfilled</p>{item.reservedBatches.map((batch) => <p key={`${item.id}-${batch.batchNumber}`} className="text-xs text-muted-foreground">Reserved {batch.batchNumber} · expires {batch.expiresAt ?? "not set"} · {batch.quantity}</p>)}</div>
                    <label className="text-sm">Fulfill quantity<Input type="number" min="0.001" step="0.001" max={outstanding} value={quantities[item.id] ?? String(outstanding)} onChange={(event) => setQuantities((current) => ({ ...current, [item.id]: event.target.value }))} /></label>
                    {injection ? <><label className="text-sm">Dose<Input value={details.dose} onChange={(event) => setFulfillmentDetails((current) => ({ ...current, [item.id]: { ...details, dose: event.target.value } }))} /></label><label className="text-sm">Route<Input value={details.route} onChange={(event) => setFulfillmentDetails((current) => ({ ...current, [item.id]: { ...details, route: event.target.value } }))} /></label><label className="text-sm">Site<Input value={details.site} onChange={(event) => setFulfillmentDetails((current) => ({ ...current, [item.id]: { ...details, site: event.target.value } }))} /></label><p className="text-xs text-muted-foreground">Administer in the injection room.</p></> : <div className="flex items-end"><Button size="sm" disabled={outstanding <= 0 || !["in_progress", "partially_fulfilled"].includes(order.status)} onClick={() => void fulfill(order.id, item.id)}><Loader2 className="mr-2 h-4 w-4" /> Dispense</Button></div>}
                  </div>;
                })}</div>
              </article>)}
              {filteredOrders.length === 0 && <p className="py-8 text-center text-muted-foreground">No pharmacy orders found.</p>}
            </CardContent></Card>
          </TabsContent>
          <TabsContent value="stock"><Card><CardHeader><CardTitle>Shared inventory summary</CardTitle><CardDescription>Available stock excludes reserved and expired batches.</CardDescription></CardHeader><CardContent><div className="grid gap-3 md:grid-cols-2">{activeProducts.map((product) => <div key={product.id} className="flex justify-between rounded border p-3"><div><strong>{product.name}</strong><p className="text-sm text-muted-foreground">{product.id} · {product.type} · {product.batches.length} batches</p></div><div className="text-right"><div>{product.available} available</div><div className="text-xs text-muted-foreground">{product.reserved} reserved / {product.stock} on hand</div></div></div>)}</div></CardContent></Card></TabsContent>
        </Tabs>
      </div>
    </MainLayout>
  );
}
