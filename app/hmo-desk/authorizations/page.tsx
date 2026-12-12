"use client";

import { useEffect, useState } from "react";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { usePharmacyStore } from "@/lib/client/stores/pharmacy-store";
import type { MedicationOrder } from "@/lib/client/stores/pharmacy-store";
import { useVaccinationStore } from "@/lib/client/stores/vaccination-store";
import { Check, Loader2, RefreshCw, X } from "lucide-react";

export default function HmoAuthorizationsPage() {
  const { toast } = useToast();
  const pharmacy = usePharmacyStore();
  const vaccinations = useVaccinationStore();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [selectedAuthorizationItems, setSelectedAuthorizationItems] = useState<Record<string, string[]>>({});
  const [pharmacyPage, setPharmacyPage] = useState(1);
  const [deniedPharmacyPage, setDeniedPharmacyPage] = useState(1);
  const [vaccinationPage, setVaccinationPage] = useState(1);
  const [pendingDecisions, setPendingDecisions] = useState<Record<string, boolean>>({});
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [deniedPharmacyOrders, setDeniedPharmacyOrders] = useState<MedicationOrder[]>([]);
  const [selectedDeniedItems, setSelectedDeniedItems] = useState<Record<string, string[]>>({});
  const [patientPayReasons, setPatientPayReasons] = useState<Record<string, string>>({});
  const [cancellationReasons, setCancellationReasons] = useState<Record<string, string>>({});
  const [patientConsents, setPatientConsents] = useState<Record<string, boolean>>({});
  const pageSize = 5;
  const visiblePharmacyOrders = pharmacy.orders.slice((pharmacyPage - 1) * pageSize, pharmacyPage * pageSize);
  const visibleDeniedPharmacyOrders = deniedPharmacyOrders.slice((deniedPharmacyPage - 1) * pageSize, deniedPharmacyPage * pageSize);
  const visibleVaccinationOrders = vaccinations.orders.slice((vaccinationPage - 1) * pageSize, vaccinationPage * pageSize);

  async function refresh(force = false) {
    setIsRefreshing(true);
    try {
      const [, deniedOrders] = await Promise.all([
        pharmacy.loadOrders("awaiting_authorization", force),
        pharmacy.loadDeniedOrders(),
        vaccinations.loadOrders("awaiting_authorization", force),
      ]);
      setDeniedPharmacyOrders(deniedOrders);
    } finally {
      setIsRefreshing(false);
    }
  }

  useEffect(() => {
    void refresh().catch((error) => toast({ title: "Unable to load authorizations", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" }));
  }, []);

  async function decide(kind: "pharmacy" | "vaccination", id: string, decision: "approve" | "reject") {
    const reason = reasons[id]?.trim();
    if (!reason) {
      toast({ title: "Reason required", description: "Record the authorization reference or reason for the decision.", variant: "destructive" });
      return;
    }
    const itemIds = selectedAuthorizationItems[id] ?? [];
    if (kind === "pharmacy" && itemIds.length === 0) {
      toast({ title: "Select pharmacy items", description: "Choose at least one item for this authorization decision.", variant: "destructive" });
      return;
    }
    const key = `${kind}:${id}`;
    setPendingDecisions((current) => ({ ...current, [key]: true }));
    try {
      if (kind === "pharmacy") await pharmacy.authorizeOrder(id, decision, reason, itemIds);
      else await vaccinations.authorize(id, decision, reason);
      if (kind === "pharmacy") {
        setSelectedAuthorizationItems((current) => ({ ...current, [id]: [] }));
      }
      toast({ title: decision === "approve" ? "Service authorized" : "Authorization rejected", description: id });
      await refresh();
    } catch (error) {
      toast({ title: "Unable to save HMO decision", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" });
    } finally {
      setPendingDecisions((current) => ({ ...current, [key]: false }));
    }
  }

  async function resolveDeniedPharmacyItems(order: MedicationOrder, resolution: "cancel" | "patient_pay") {
    const itemIds = selectedDeniedItems[order.id] ?? [];
    const reason = resolution === "patient_pay"
      ? patientPayReasons[order.id] ?? "Patient chose private payment after HMO denial"
      : cancellationReasons[order.id] ?? "HMO denied - patient declined cash payment";
    if (!itemIds.length || !reason.trim()) return;
    if (resolution === "patient_pay" && !patientConsents[order.id]) {
      toast({ title: "Patient consent required", description: "Confirm patient or representative consent before creating a cash bill.", variant: "destructive" });
      return;
    }
    const key = `resolve:${order.id}`;
    setPendingDecisions((current) => ({ ...current, [key]: true }));
    try {
      await pharmacy.resolveDeniedOrder({
        orderNumber: order.id,
        itemIds,
        resolution,
        reason,
        patientConsent: resolution === "patient_pay" && patientConsents[order.id] === true,
      });
      toast({
        title: resolution === "patient_pay" ? "Patient-pay order created" : "Denied items cancelled",
        description: resolution === "patient_pay"
          ? "The selected items are available at Cash Point as a separate bill."
          : "The selected items were cancelled and the rejection remains in the audit trail.",
      });
      setSelectedDeniedItems((current) => ({ ...current, [order.id]: [] }));
      setPatientConsents((current) => ({ ...current, [order.id]: false }));
      await refresh();
    } catch (error) {
      toast({ title: "Unable to resolve denied pharmacy items", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" });
    } finally {
      setPendingDecisions((current) => ({ ...current, [key]: false }));
    }
  }

  return <MainLayout>
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3"><div><h1 className="text-3xl font-bold tracking-tight">HMO Service Authorizations</h1><p className="text-muted-foreground">Pre-service decisions release pharmacy fulfillment or vaccination administration. These are not post-service claims or settlement.</p></div><Button variant="outline" disabled={isRefreshing} onClick={() => void refresh(true)}>{isRefreshing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isRefreshing ? "Refreshing..." : "Refresh"}</Button></div>
      <Card><CardHeader><CardTitle>Pharmacy authorizations ({pharmacy.orders.length})</CardTitle><CardDescription>Orders remain blocked until an HMO decision is recorded.</CardDescription></CardHeader><CardContent className="space-y-3">
        {visiblePharmacyOrders.map((order) => {
          const key = `pharmacy:${order.id}`;
          const busy = pendingDecisions[key];
          const selected = selectedAuthorizationItems[order.id] ?? [];
          const pendingItems = order.items.filter((item) => item.authorizationStatus === "pending");
          return <article key={order.id} className="space-y-3 rounded border p-4">
            <div className="flex justify-between gap-2"><div><strong>{order.patient.name} · {order.patient.id}</strong><p className="text-sm text-muted-foreground">{order.id} · {order.patient.hmoProvider ?? "HMO"} · bill {order.billNumber} · ₦{order.total?.toLocaleString()}</p></div><Badge variant="outline">Awaiting authorization</Badge></div>
            <div className="space-y-2">{pendingItems.map((item) => <label key={item.id} className="flex items-center gap-2 text-sm">
              <Checkbox disabled={busy} checked={selected.includes(item.id)} onCheckedChange={(checked) => setSelectedAuthorizationItems((current) => {
                const currentIds = current[order.id] ?? [];
                return {
                  ...current,
                  [order.id]: checked === true
                    ? currentIds.includes(item.id) ? currentIds : [...currentIds, item.id]
                    : currentIds.filter((id) => id !== item.id),
                };
              })} />
              {item.name} · {item.dosage} · quantity {item.quantity}{item.bundleRole ? ` · ${item.bundleRole.replaceAll("_", " ")}` : ""}
            </label>)}</div>
            <Label>Authorization reference or decision reason<Input disabled={busy} value={reasons[order.id] ?? ""} onChange={(event) => setReasons((current) => ({ ...current, [order.id]: event.target.value }))} /></Label>
            <div className="flex gap-2"><Button size="sm" disabled={busy || selected.length === 0} onClick={() => void decide("pharmacy", order.id, "approve")}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}{busy ? "Saving..." : "Approve selected"}</Button><Button size="sm" variant="destructive" disabled={busy || selected.length === 0} onClick={() => void decide("pharmacy", order.id, "reject")}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <X className="mr-2 h-4 w-4" />}{busy ? "Saving..." : "Reject selected"}</Button></div>
          </article>;
        })}
        <PaginationControls page={pharmacyPage} pageSize={pageSize} totalItems={pharmacy.orders.length} onPageChange={setPharmacyPage} />
        {!pharmacy.orders.length && <p className="py-5 text-center text-muted-foreground">No pharmacy authorization requests.</p>}
      </CardContent></Card>
      <Card><CardHeader><CardTitle>Denied pharmacy items ({deniedPharmacyOrders.length})</CardTitle><CardDescription>Resolve selected rejected items as patient-pay or cancel them explicitly. Injection consumables are included with their parent dose.</CardDescription></CardHeader><CardContent className="space-y-3">
        {visibleDeniedPharmacyOrders.map((order) => {
          const itemKey = `resolve:${order.id}`;
          const busy = pendingDecisions[itemKey] || isRefreshing;
          const unresolvedItems = order.items.filter((item) =>
            item.authorizationStatus === "rejected" && item.rejectionResolution === "unresolved",
          );
          const selected = selectedDeniedItems[order.id] ?? [];
          return <article key={order.id} className="space-y-3 rounded border p-4">
            <div className="flex justify-between gap-2"><div><strong>{order.patient.name} · {order.patient.id}</strong><p className="text-sm text-muted-foreground">{order.id} · {order.patient.hmoProvider ?? "HMO"} · {order.rejectionReason}</p></div><Badge variant="destructive">Authorization rejected</Badge></div>
            <div className="space-y-2">{unresolvedItems.map((item) => <label key={item.id} className="flex items-center gap-2 text-sm">
              <Checkbox disabled={busy} checked={selected.includes(item.id)} onCheckedChange={(checked) => setSelectedDeniedItems((current) => {
                const currentIds = current[order.id] ?? [];
                return {
                  ...current,
                  [order.id]: checked === true
                    ? currentIds.includes(item.id) ? currentIds : [...currentIds, item.id]
                    : currentIds.filter((id) => id !== item.id),
                };
              })} />
              {item.name} · {item.dosage} · quantity {item.quantity}{item.bundleRole ? ` · ${item.bundleRole.replaceAll("_", " ")}` : ""}
            </label>)}</div>
            <div className="grid gap-3 md:grid-cols-2">
              <Label>Reason for private payment<Textarea disabled={busy} value={patientPayReasons[order.id] ?? "Patient chose private payment after HMO denial"} onChange={(event) => setPatientPayReasons((current) => ({ ...current, [order.id]: event.target.value }))} /></Label>
              <Label>Cancellation reason<Textarea disabled={busy} value={cancellationReasons[order.id] ?? "HMO denied - patient declined cash payment"} onChange={(event) => setCancellationReasons((current) => ({ ...current, [order.id]: event.target.value }))} /></Label>
            </div>
            <label className="flex items-center gap-2 text-sm"><Checkbox disabled={busy} checked={patientConsents[order.id] === true} onCheckedChange={(checked) => setPatientConsents((current) => ({ ...current, [order.id]: checked === true }))} />Patient/representative consented to private cash payment</label>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy || selected.length === 0} onClick={() => void resolveDeniedPharmacyItems(order, "cancel")}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <X className="mr-2 h-4 w-4" />}{busy ? "Saving..." : "Cancel selected items"}</Button>
              <Button size="sm" disabled={busy || selected.length === 0 || !patientConsents[order.id]} onClick={() => void resolveDeniedPharmacyItems(order, "patient_pay")}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}{busy ? "Saving..." : "Convert selected to cash"}</Button>
            </div>
          </article>;
        })}
        <PaginationControls page={deniedPharmacyPage} pageSize={pageSize} totalItems={deniedPharmacyOrders.length} onPageChange={setDeniedPharmacyPage} />
        {!deniedPharmacyOrders.length && <p className="py-5 text-center text-muted-foreground">No unresolved pharmacy denials.</p>}
      </CardContent></Card>
      <Card><CardHeader><CardTitle>Vaccination authorizations ({vaccinations.orders.length})</CardTitle><CardDescription>Vaccinations remain blocked until an HMO decision is recorded.</CardDescription></CardHeader><CardContent className="space-y-3">
        {visibleVaccinationOrders.map((order) => { const key = `vaccination:${order.id}`; const busy = pendingDecisions[key]; return <article key={order.id} className="space-y-3 rounded border p-4"><div className="flex justify-between gap-2"><div><strong>{order.patientName} · {order.patientId}</strong><p className="text-sm text-muted-foreground">{order.id} · {order.hmoProvider ?? "HMO"} · {order.vaccineName} · {order.doseType} · bill {order.billNumber} · ₦{order.price.toLocaleString()}</p></div><Badge variant="outline">Awaiting authorization</Badge></div><Label>Authorization reference or decision reason<Input disabled={busy} value={reasons[order.id] ?? ""} onChange={(event) => setReasons((current) => ({ ...current, [order.id]: event.target.value }))} /></Label><div className="flex gap-2"><Button size="sm" disabled={busy} onClick={() => void decide("vaccination", order.id, "approve")}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}{busy ? "Saving..." : "Approve"}</Button><Button size="sm" variant="destructive" disabled={busy} onClick={() => void decide("vaccination", order.id, "reject")}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <X className="mr-2 h-4 w-4" />}{busy ? "Saving..." : "Reject"}</Button></div></article>; })}
        <PaginationControls page={vaccinationPage} pageSize={pageSize} totalItems={vaccinations.orders.length} onPageChange={setVaccinationPage} />
        {!vaccinations.orders.length && <p className="py-5 text-center text-muted-foreground">No vaccination authorization requests.</p>}
      </CardContent></Card>
    </div>
  </MainLayout>;
}
