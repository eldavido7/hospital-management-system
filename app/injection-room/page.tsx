"use client";

import { useEffect, useState } from "react";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/use-toast";
import { usePharmacyStore } from "@/lib/client/stores/pharmacy-store";
import type { MedicationOrder } from "@/lib/client/stores/pharmacy-store";
import { useVaccinationStore } from "@/lib/client/stores/vaccination-store";
import { Loader2, RefreshCw, Syringe } from "lucide-react";
import { apiRequest } from "@/lib/client/api/request";

export default function InjectionRoomPage() {
  const { toast } = useToast();
  const pharmacy = usePharmacyStore();
  const vaccination = useVaccinationStore();
  const [values, setValues] = useState<Record<string, { quantity: string; dose: string; route: string; site: string; notes: string }>>({});
  const [medicationPage, setMedicationPage] = useState(1);
  const [ongoingPage, setOngoingPage] = useState(1);
  const [completedPage, setCompletedPage] = useState(1);
  const [vaccinePage, setVaccinePage] = useState(1);
  const [search, setSearch] = useState("");
  const [submitting, setSubmitting] = useState<Record<string, boolean>>({});
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [dressings, setDressings] = useState<Array<{ visitNumber: string; patientName: string; patientNumber: string; notes: string }>>([]);
  const [dressingDetails, setDressingDetails] = useState<Record<string, { notes: string; consumables: string }>>({});
  const pageSize = 5;

  async function refresh() {
    setIsRefreshing(true);
    try {
      await Promise.all([pharmacy.loadOrders(undefined, true), vaccination.loadOrders(undefined, true), loadDressings()]);
    } finally {
      setIsRefreshing(false);
    }
  }

  async function loadDressings() { const result = await apiRequest<{ visits: typeof dressings }>("/api/injection-room/wound-dressings"); setDressings(result.visits); }
  async function completeDressing(visitNumber: string) {
    const detail = dressingDetails[visitNumber];
    if (!detail?.notes.trim()) { toast({ title: "Dressing notes required", variant: "destructive" }); return; }
    setSubmitting(current => ({ ...current, [visitNumber]: true }));
    try { await apiRequest("/api/injection-room/wound-dressings", { method: "POST", body: JSON.stringify({ visitNumber, notes: detail.notes, consumables: detail.consumables }) }); await loadDressings(); toast({ title: "Dressing completed", description: visitNumber }); }
    catch (error) { toast({ title: "Unable to complete dressing", description: error instanceof Error ? error.message : "Try again.", variant: "destructive" }); }
    finally { setSubmitting(current => ({ ...current, [visitNumber]: false })); }
  }

  useEffect(() => {
    void Promise.all([
      pharmacy.loadOrders(),
      vaccination.loadOrders(),
      loadDressings(),
    ]).catch((error) => toast({
      title: "Unable to load injection queue",
      description: error instanceof Error ? error.message : "Refresh and try again.",
      variant: "destructive",
    }));
  }, []);

  const injectionOrders = pharmacy.orders.filter((order) =>
    order.items.some((item) => item.form.toLowerCase() === "injection") &&
    !["awaiting_payment", "awaiting_authorization", "authorization_denied", "cancelled"].includes(order.status),
  );
  const matchingInjectionOrders = injectionOrders.filter((order) =>
    `${order.patient.name} ${order.patient.id} ${order.id}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const readyOrders = matchingInjectionOrders.filter((order) =>
    order.items.some((item) => item.form.toLowerCase() === "injection" && item.dosesPaid + item.dosesAuthorized > item.dosesAdministered),
  );
  const ongoingOrders = matchingInjectionOrders.filter((order) =>
    order.visitStatus === "ongoing_treatment" && order.items.some((item) =>
      item.form.toLowerCase() === "injection" && item.dosesAdministered < item.dosesOrdered,
    ),
  );
  const completedInjectionOrders = matchingInjectionOrders.filter((order) =>
    order.items.filter((item) => item.form.toLowerCase() === "injection").every((item) => item.dosesOrdered > 0 && item.dosesAdministered >= item.dosesOrdered),
  );
  const vaccineOrders = vaccination.orders.filter((order) => ["authorized", "in_progress"].includes(order.status));
  const visibleInjectionOrders = readyOrders.slice((medicationPage - 1) * pageSize, medicationPage * pageSize);
  const visibleOngoingOrders = ongoingOrders.slice((ongoingPage - 1) * pageSize, ongoingPage * pageSize);
  const visibleCompletedOrders = completedInjectionOrders.slice((completedPage - 1) * pageSize, completedPage * pageSize);
  const visibleVaccineOrders = vaccineOrders.slice((vaccinePage - 1) * pageSize, vaccinePage * pageSize);

  async function prepare(orderNumber: string) {
    setSubmitting((current) => ({ ...current, [orderNumber]: true }));
    try {
      await pharmacy.startOrder(orderNumber);
      toast({ title: "Order ready for administration", description: orderNumber });
    } catch (error) {
      toast({ title: "Unable to start order", description: error instanceof Error ? error.message : "Refresh and try again.", variant: "destructive" });
    } finally {
      setSubmitting((current) => ({ ...current, [orderNumber]: false }));
    }
  }

  async function administerMedicine(orderNumber: string, item: typeof pharmacy.orders[number]["items"][number]) {
    const detail = values[item.id] ?? { quantity: "1", dose: item.dosage, route: item.route, site: "", notes: "" };
    setSubmitting((current) => ({ ...current, [item.id]: true }));
    try {
      await pharmacy.fulfillItem({
        orderNumber,
        itemId: item.id,
        quantity: Number(item.quantity / Math.max(1, item.dosesOrdered)),
        doses: 1,
        dose: detail.dose,
        route: detail.route,
        site: detail.site,
        notes: detail.notes,
      });
      toast({ title: "Injection administration recorded" });
      await pharmacy.loadOrders(undefined, true);
    } catch (error) {
      toast({ title: "Unable to record injection", description: error instanceof Error ? error.message : "Review the required details.", variant: "destructive" });
    } finally {
      setSubmitting((current) => ({ ...current, [item.id]: false }));
    }
  }

  async function administerVaccine(orderNumber: string) {
    const detail = values[orderNumber] ?? { quantity: "1", dose: "", route: "", site: "", notes: "" };
    setSubmitting((current) => ({ ...current, [orderNumber]: true }));
    try {
      await vaccination.administer({ orderNumber, dose: detail.dose, route: detail.route, site: detail.site, notes: detail.notes });
      toast({ title: "Vaccination administration recorded" });
      await vaccination.loadOrders(undefined, true);
    } catch (error) {
      toast({ title: "Unable to administer vaccine", description: error instanceof Error ? error.message : "Review payment, eligibility, and required fields.", variant: "destructive" });
    } finally {
      setSubmitting((current) => ({ ...current, [orderNumber]: false }));
    }
  }

  function update(id: string, field: "quantity" | "dose" | "route" | "site" | "notes", value: string) {
    setValues((current) => {
      const previous = current[id] ?? { quantity: "1", dose: "", route: "", site: "", notes: "" };
      return { ...current, [id]: { ...previous, [field]: value } };
    });
  }

  function renderMedicationOrders(queue: MedicationOrder[], completed = false) {
    return <>
      {queue.map((order) => <article key={order.id} className="space-y-4 rounded-lg border p-4">
        <div className="flex flex-wrap justify-between gap-2"><div><h2 className="font-semibold">{order.patient.name} · {order.patient.id}</h2><p className="text-sm text-muted-foreground">{order.id} · Visit {order.visitNumber} · Bill {order.billNumber ?? "—"} ({order.billStatus ?? "—"})</p>{order.admissionNumber ? <Badge variant="outline">INPATIENT · {order.admissionWard} / Bed {order.admissionBed}</Badge> : null}</div><Badge>{order.visitStatus === "ongoing_treatment" ? "ongoing treatment" : order.status.replaceAll("_", " ")}</Badge></div>
        {order.patientPayConsent ? <div className="rounded border border-amber-500/50 bg-amber-500/10 p-3 text-sm"><strong>Patient-pay conversion — consent recorded</strong><p>Reason: {order.patientPayConsent.reason}</p></div> : null}
        {order.status === "authorized" && !completed && <Button size="sm" disabled={submitting[order.id]} onClick={() => void prepare(order.id)}>{submitting[order.id] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Start administration</Button>}
        <div className="space-y-3">{order.items.filter((item) => item.form.toLowerCase() === "injection").map((item) => {
          const released = item.dosesPaid + item.dosesAuthorized;
          const remainingReleased = Math.max(0, released - item.dosesAdministered);
          const remainingCourse = Math.max(0, item.dosesOrdered - item.dosesAdministered);
          const canAdminister = !completed && !submitting[item.id] && remainingReleased > 0 && ["in_progress", "partially_fulfilled"].includes(order.status);
          const detail = values[item.id] ?? { quantity: "1", dose: item.dosage, route: item.route, site: "", notes: "" };
          return <div key={item.id} className="grid gap-2 rounded border p-3 md:grid-cols-5 md:items-end">
            <div className="md:col-span-2"><strong>{item.name}</strong><p className="text-xs text-muted-foreground">{[item.dosage, item.route, item.frequency, item.duration].filter(Boolean).join(" · ")}</p><p className="text-xs text-muted-foreground">Administered {item.dosesAdministered}/{item.dosesOrdered} · Paid: {item.dosesPaid}/{item.dosesOrdered}{order.patient.type === "hmo" ? ` · HMO-authorized: ${item.dosesAuthorized}/${item.dosesOrdered}` : ""}</p>{item.patientPayConsent ? <p className="text-xs text-amber-700 dark:text-amber-300">Patient-pay conversion — consent recorded · {item.patientPayConsent.reason}</p> : null}</div>
            {item.fulfillments.filter((entry) => entry.type === "administer").map((entry) => <p key={entry.id} className="text-xs text-muted-foreground md:col-span-5">Recorded {new Date(entry.fulfilledAt).toLocaleString()} by {entry.actor} · {entry.dose} · {entry.route} · {entry.site}{entry.notes ? ` · ${entry.notes}` : ""}</p>)}
            <label className="text-sm">Dose<Input disabled={!canAdminister} value={detail.dose} onChange={(event) => update(item.id, "dose", event.target.value)} /></label>
            <label className="text-sm">Route<Input disabled={!canAdminister} value={detail.route} onChange={(event) => update(item.id, "route", event.target.value)} /></label>
            <label className="text-sm">Administration site<Input disabled={!canAdminister} value={detail.site} onChange={(event) => update(item.id, "site", event.target.value)} /></label>
            <label className="text-sm md:col-span-4">Administration notes (required)<Textarea required disabled={!canAdminister} value={detail.notes} onChange={(event) => update(item.id, "notes", event.target.value)} rows={2} /></label>
            {!completed && order.visitStatus === "ongoing_treatment" && remainingReleased === 0 && remainingCourse > 0 && order.patient.type === "cash" && <div className="md:col-span-5"><Badge variant="outline">Awaiting payment for next dose at Cash Point</Badge></div>}
            <div className="md:col-span-5 md:text-right">{!completed && <Button disabled={!canAdminister || submitting[item.id]} onClick={() => void administerMedicine(order.id, item)}>{submitting[item.id] ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Syringe className="mr-2 h-4 w-4" />}Record administration</Button>}</div>
          </div>;
        })}</div>
      </article>)}
      {queue.length === 0 && (pharmacy.isLoading && !pharmacy.ordersLoaded
        ? <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading injection orders...</div>
        : <p className="py-6 text-center text-muted-foreground">No injection orders in this queue.</p>)}
    </>;
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div><h1 className="text-3xl font-bold tracking-tight">Injection Room</h1><p className="text-muted-foreground">Authorized injection orders and vaccinations, with batch-tracked stock and administration records.</p></div>
          <Button variant="outline" disabled={isRefreshing} onClick={() => void refresh()}>{isRefreshing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isRefreshing ? "Refreshing..." : "Refresh queue"}</Button>
        </div>
        <Card>
          <CardHeader><CardTitle>Medication injections</CardTitle><CardDescription>Search returning patients by name, patient ID, or order ID. Only paid doses and HMO-authorized doses can be administered.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            <Input aria-label="Search injection patients or orders" placeholder="Patient name, P-xxxx, or RXO-xxxx" value={search} onChange={(event) => { setSearch(event.target.value); setMedicationPage(1); setOngoingPage(1); setCompletedPage(1); }} />
            <Tabs defaultValue="ready">
              <TabsList><TabsTrigger value="ready">Ready to Administer ({readyOrders.length})</TabsTrigger><TabsTrigger value="ongoing">Ongoing Treatments ({ongoingOrders.length})</TabsTrigger><TabsTrigger value="completed">Completed ({completedInjectionOrders.length})</TabsTrigger></TabsList>
              <TabsContent value="ready" className="space-y-4">
                {renderMedicationOrders(visibleInjectionOrders)}
                <PaginationControls page={medicationPage} pageSize={pageSize} totalItems={readyOrders.length} onPageChange={setMedicationPage} />
              </TabsContent>
              <TabsContent value="ongoing" className="space-y-4">
                {renderMedicationOrders(visibleOngoingOrders)}
                <PaginationControls page={ongoingPage} pageSize={pageSize} totalItems={ongoingOrders.length} onPageChange={setOngoingPage} />
              </TabsContent>
              <TabsContent value="completed" className="space-y-4">
                {renderMedicationOrders(visibleCompletedOrders, true)}
                <PaginationControls page={completedPage} pageSize={pageSize} totalItems={completedInjectionOrders.length} onPageChange={setCompletedPage} />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
        <Card><CardHeader><CardTitle>Wound Dressing / Nursing Tasks</CardTitle><CardDescription>Paid or authorized post-operative dressing visits ready for nursing care.</CardDescription></CardHeader><CardContent className="space-y-3">
          {dressings.map(task => <div key={task.visitNumber} className="space-y-2 rounded border p-3"><strong>{task.patientName}</strong><span className="ml-2 text-sm text-muted-foreground">{task.patientNumber} · {task.visitNumber}</span>{task.notes && <p className="text-sm">Intake notes: {task.notes}</p>}<Textarea placeholder="Dressing notes (required)" value={dressingDetails[task.visitNumber]?.notes ?? ""} onChange={event => setDressingDetails(current => ({ ...current, [task.visitNumber]: { notes: event.target.value, consumables: current[task.visitNumber]?.consumables ?? "" } }))} /><Input placeholder="Consumables used (optional)" value={dressingDetails[task.visitNumber]?.consumables ?? ""} onChange={event => setDressingDetails(current => ({ ...current, [task.visitNumber]: { notes: current[task.visitNumber]?.notes ?? "", consumables: event.target.value } }))} /><Button disabled={!!submitting[task.visitNumber]} onClick={() => void completeDressing(task.visitNumber)}>{submitting[task.visitNumber] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Complete Dressing</Button></div>)}
          {dressings.length === 0 && <p className="text-sm text-muted-foreground">No dressing tasks are ready.</p>}
        </CardContent></Card>
        <Card>
          <CardHeader><CardTitle>Vaccinations ready for administration</CardTitle><CardDescription>Clinical review and payment/HMO authorization must be complete before administration.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            {visibleVaccineOrders.map((order) => {
              const detail = values[order.id] ?? { quantity: "1", dose: `${order.doseType} dose`, route: "", site: "", notes: "" };
              return <article key={order.id} className="space-y-3 rounded-lg border p-4">
                <div className="flex flex-wrap justify-between gap-2"><div><h2 className="font-semibold">{order.patientName} · {order.patientId}</h2><p className="text-sm text-muted-foreground">{order.vaccineName} · {order.doseType} · {order.date} · {order.patientType.toUpperCase()} · Bill {order.billNumber ?? "—"} ({order.billStatus ?? "—"})</p></div><Badge>{order.status.replaceAll("_", " ")}</Badge></div>
                <div className="grid gap-2 md:grid-cols-4">
                  <label className="text-sm">Dose<Input disabled={submitting[order.id]} value={detail.dose} onChange={(event) => update(order.id, "dose", event.target.value)} /></label>
                  <label className="text-sm">Route<Input disabled={submitting[order.id]} value={detail.route} onChange={(event) => update(order.id, "route", event.target.value)} /></label>
                  <label className="text-sm">Site<Input disabled={submitting[order.id]} value={detail.site} onChange={(event) => update(order.id, "site", event.target.value)} /></label>
                  <label className="text-sm">Administration notes (required)<Input required disabled={submitting[order.id]} value={detail.notes} onChange={(event) => update(order.id, "notes", event.target.value)} /></label>
                </div>
                <Button disabled={submitting[order.id] || !detail.dose.trim() || !detail.route.trim() || !detail.site.trim() || !detail.notes.trim()} onClick={() => void administerVaccine(order.id)}>{submitting[order.id] ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Syringe className="mr-2 h-4 w-4" />}{submitting[order.id] ? "Recording..." : "Record vaccination"}</Button>
              </article>;
            })}
            <PaginationControls page={vaccinePage} pageSize={pageSize} totalItems={vaccineOrders.length} onPageChange={setVaccinePage} />
            {vaccineOrders.length === 0 && (vaccination.isLoading && !vaccination.ordersLoaded
              ? <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading vaccination orders...</div>
              : <p className="py-6 text-center text-muted-foreground">No vaccinations are ready for administration.</p>)}
          </CardContent>
        </Card>
      </div>
    </MainLayout>
  );
}
