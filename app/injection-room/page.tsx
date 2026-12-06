"use client";

import { useEffect, useState } from "react";
import { MainLayout } from "@/components/layout/main-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { usePharmacyStore } from "@/lib/client/stores/pharmacy-store";
import { useVaccinationStore } from "@/lib/client/stores/vaccination-store";
import { RefreshCw, Syringe } from "lucide-react";

export default function InjectionRoomPage() {
  const { toast } = useToast();
  const pharmacy = usePharmacyStore();
  const vaccination = useVaccinationStore();
  const [values, setValues] = useState<Record<string, { quantity: string; dose: string; route: string; site: string; notes: string }>>({});

  async function refresh() {
    await Promise.all([pharmacy.loadOrders(undefined, true), vaccination.loadOrders(undefined, true)]);
  }

  useEffect(() => {
    void refresh().catch((error) => toast({
      title: "Unable to load injection queue",
      description: error instanceof Error ? error.message : "Refresh and try again.",
      variant: "destructive",
    }));
  }, []);

  const injectionOrders = pharmacy.orders.filter((order) => order.items.some((item) => item.form.toLowerCase() === "injection"));
  const vaccineOrders = vaccination.orders.filter((order) => ["authorized", "in_progress"].includes(order.status));

  async function prepare(orderNumber: string) {
    try {
      await pharmacy.startOrder(orderNumber);
      toast({ title: "Order ready for administration", description: orderNumber });
    } catch (error) {
      toast({ title: "Unable to start order", description: error instanceof Error ? error.message : "Refresh and try again.", variant: "destructive" });
    }
  }

  async function administerMedicine(orderNumber: string, itemId: string, remaining: number) {
    const detail = values[itemId] ?? { quantity: String(remaining), dose: "", route: "", site: "", notes: "" };
    try {
      await pharmacy.fulfillItem({
        orderNumber,
        itemId,
        quantity: Number(detail.quantity),
        dose: detail.dose,
        route: detail.route,
        site: detail.site,
        notes: detail.notes,
      });
      toast({ title: "Injection administration recorded" });
      await pharmacy.loadOrders(undefined, true);
    } catch (error) {
      toast({ title: "Unable to record injection", description: error instanceof Error ? error.message : "Review the required details.", variant: "destructive" });
    }
  }

  async function administerVaccine(orderNumber: string) {
    const detail = values[orderNumber] ?? { quantity: "1", dose: "", route: "", site: "", notes: "" };
    try {
      await vaccination.administer({ orderNumber, dose: detail.dose, route: detail.route, site: detail.site, notes: detail.notes });
      toast({ title: "Vaccination administration recorded" });
      await vaccination.loadOrders(undefined, true);
    } catch (error) {
      toast({ title: "Unable to administer vaccine", description: error instanceof Error ? error.message : "Review payment, eligibility, and required fields.", variant: "destructive" });
    }
  }

  function update(id: string, field: "quantity" | "dose" | "route" | "site" | "notes", value: string) {
    setValues((current) => {
      const previous = current[id] ?? { quantity: "1", dose: "", route: "", site: "", notes: "" };
      return { ...current, [id]: { ...previous, [field]: value } };
    });
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div><h1 className="text-3xl font-bold tracking-tight">Injection Room</h1><p className="text-muted-foreground">Authorized injection orders and vaccinations, with batch-tracked stock and administration records.</p></div>
          <Button variant="outline" onClick={() => void refresh()}><RefreshCw className="mr-2 h-4 w-4" /> Refresh queue</Button>
        </div>
        <Card>
          <CardHeader><CardTitle>Medication injections</CardTitle><CardDescription>Only paid or HMO-authorized orders are shown. Dose, route, and site are required for every administration.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            {injectionOrders.map((order) => <article key={order.id} className="space-y-4 rounded-lg border p-4">
              <div className="flex flex-wrap justify-between gap-2"><div><h2 className="font-semibold">{order.patient.name} · {order.patient.id}</h2><p className="text-sm text-muted-foreground">{order.id} · Visit {order.visitNumber} · Bill {order.billNumber ?? "—"} ({order.billStatus ?? "—"})</p></div><Badge>{order.status.replaceAll("_", " ")}</Badge></div>
              {order.status === "authorized" && <Button size="sm" onClick={() => void prepare(order.id)}>Start administration</Button>}
              <div className="space-y-3">{order.items.filter((item) => item.form.toLowerCase() === "injection").map((item) => {
                const remaining = item.quantity - item.fulfilledQuantity;
                const detail = values[item.id] ?? { quantity: String(remaining), dose: item.dosage, route: item.route, site: "", notes: "" };
                return <div key={item.id} className="grid gap-2 rounded border p-3 md:grid-cols-6 md:items-end">
                  <div className="md:col-span-2"><strong>{item.name}</strong><p className="text-xs text-muted-foreground">{item.productId} · administered {item.fulfilledQuantity}/{item.quantity}</p></div>
                  <label className="text-sm">Quantity<Input type="number" min="0.001" step="0.001" max={remaining} value={detail.quantity} onChange={(event) => update(item.id, "quantity", event.target.value)} /></label>
                  <label className="text-sm">Dose<Input value={detail.dose} onChange={(event) => update(item.id, "dose", event.target.value)} /></label>
                  <label className="text-sm">Route<Input value={detail.route} onChange={(event) => update(item.id, "route", event.target.value)} /></label>
                  <label className="text-sm">Administration site<Input value={detail.site} onChange={(event) => update(item.id, "site", event.target.value)} /></label>
                  <label className="text-sm md:col-span-4">Administration notes (required)<Textarea required value={detail.notes} onChange={(event) => update(item.id, "notes", event.target.value)} rows={2} /></label>
                  <div className="md:col-span-2 md:text-right"><Button disabled={remaining <= 0 || !["in_progress", "partially_fulfilled"].includes(order.status)} onClick={() => void administerMedicine(order.id, item.id, remaining)}><Syringe className="mr-2 h-4 w-4" /> Record administration</Button></div>
                </div>;
              })}</div>
            </article>)}
            {injectionOrders.length === 0 && <p className="py-6 text-center text-muted-foreground">{pharmacy.isLoading ? "Loading..." : "No authorized injection orders."}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Vaccinations ready for administration</CardTitle><CardDescription>Clinical review and payment/HMO authorization must be complete before administration.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            {vaccineOrders.map((order) => {
              const detail = values[order.id] ?? { quantity: "1", dose: `${order.doseType} dose`, route: "", site: "", notes: "" };
              return <article key={order.id} className="space-y-3 rounded-lg border p-4">
                <div className="flex flex-wrap justify-between gap-2"><div><h2 className="font-semibold">{order.patientName} · {order.patientId}</h2><p className="text-sm text-muted-foreground">{order.vaccineName} · {order.doseType} · {order.date} · {order.patientType.toUpperCase()} · Bill {order.billNumber ?? "—"} ({order.billStatus ?? "—"})</p></div><Badge>{order.status.replaceAll("_", " ")}</Badge></div>
                <div className="grid gap-2 md:grid-cols-4">
                  <label className="text-sm">Dose<Input value={detail.dose} onChange={(event) => update(order.id, "dose", event.target.value)} /></label>
                  <label className="text-sm">Route<Input value={detail.route} onChange={(event) => update(order.id, "route", event.target.value)} /></label>
                  <label className="text-sm">Site<Input value={detail.site} onChange={(event) => update(order.id, "site", event.target.value)} /></label>
                  <label className="text-sm">Administration notes (required)<Input required value={detail.notes} onChange={(event) => update(order.id, "notes", event.target.value)} /></label>
                </div>
                <Button onClick={() => void administerVaccine(order.id)}><Syringe className="mr-2 h-4 w-4" /> Record vaccination</Button>
              </article>;
            })}
            {vaccineOrders.length === 0 && <p className="py-6 text-center text-muted-foreground">{vaccination.isLoading ? "Loading..." : "No vaccinations are ready for administration."}</p>}
          </CardContent>
        </Card>
      </div>
    </MainLayout>
  );
}
