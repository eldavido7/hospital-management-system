"use client";

import { useEffect, useState } from "react";
import { MainLayout } from "@/components/layout/main-layout";
import { PageLoading } from "@/components/ui/page-loading";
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
import { useHmoStore } from "@/lib/client/stores/hmo-store";
import { Check, Loader2, RefreshCw, X } from "lucide-react";

export default function HmoAuthorizationsPage() {
  const { toast } = useToast();
  const pharmacy = usePharmacyStore();
  const vaccinations = useVaccinationStore();
  const serviceAuthorizationsLoaded = useHmoStore((state) => state.serviceAuthorizationsLoaded);
  const serviceAuthorizationsLoading = useHmoStore((state) => state.serviceAuthorizationsLoading);
  const serviceAuthorizationsError = useHmoStore((state) => state.serviceAuthorizationsError);
  const loadServiceAuthorizations = useHmoStore((state) => state.loadServiceAuthorizations);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [authorizationCodes, setAuthorizationCodes] = useState<Record<string, string>>({});
  const [selectedAuthorizationItems, setSelectedAuthorizationItems] = useState<Record<string, string[]>>({});
  const [pharmacyPage, setPharmacyPage] = useState(1);
  const [deniedPharmacyPage, setDeniedPharmacyPage] = useState(1);
  const [vaccinationPage, setVaccinationPage] = useState(1);
  const [pendingDecisions, setPendingDecisions] = useState<Record<string, boolean>>({});
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [selectedDeniedItems, setSelectedDeniedItems] = useState<Record<string, string[]>>({});
  const [patientPayReasons, setPatientPayReasons] = useState<Record<string, string>>({});
  const [cancellationReasons, setCancellationReasons] = useState<Record<string, string>>({});
  const [patientConsents, setPatientConsents] = useState<Record<string, boolean>>({});
  const [coverageModes, setCoverageModes] = useState<Record<string, "full" | "percentage" | "fixed" | "itemized">>({});
  const [coveragePercentages, setCoveragePercentages] = useState<Record<string, string>>({});
  const [coverageFixedAmounts, setCoverageFixedAmounts] = useState<Record<string, string>>({});
  const [itemCoverageModes, setItemCoverageModes] = useState<Record<string, "full" | "percentage" | "fixed" | "excluded">>({});
  const [itemCoverageValues, setItemCoverageValues] = useState<Record<string, string>>({});
  const pageSize = 5;
  const deniedPharmacyOrders = pharmacy.deniedOrders;
  const visiblePharmacyOrders = pharmacy.orders.slice((pharmacyPage - 1) * pageSize, pharmacyPage * pageSize);
  const visibleDeniedPharmacyOrders = deniedPharmacyOrders.slice((deniedPharmacyPage - 1) * pageSize, deniedPharmacyPage * pageSize);
  const visibleVaccinationOrders = vaccinations.orders.slice((vaccinationPage - 1) * pageSize, vaccinationPage * pageSize);

  async function refresh(force = false) {
    setIsRefreshing(true);
    try {
      await loadServiceAuthorizations(force);
    } catch (error) {
      throw error;
    } finally {
      setIsRefreshing(false);
    }
  }

  useEffect(() => {
    if (!serviceAuthorizationsLoaded && !serviceAuthorizationsError) {
      void refresh(false).catch((error) => toast({ title: "Unable to load authorizations", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" }));
    }
  }, [serviceAuthorizationsLoaded, serviceAuthorizationsError, loadServiceAuthorizations, toast]);

  async function decide(kind: "pharmacy" | "vaccination", id: string, decision: "approve" | "reject") {
    const reason = reasons[id]?.trim();
    if (!reason) {
      toast({ title: "Reason required", description: "Record the authorization reference or reason for the decision.", variant: "destructive" });
      return;
    }
    const itemIds = selectedAuthorizationItems[id] ?? [];
    const coverageMode = coverageModes[id] ?? "full";
    const itemCoverage = kind === "pharmacy" && coverageMode === "itemized"
      ? pharmacy.orders.find((order) => order.id === id)?.items.filter((item) => itemIds.includes(item.id)).map((item) => {
          const itemKey = `${id}:${item.id}`;
          const mode = itemCoverageModes[itemKey] ?? "full";
          const value = Number(itemCoverageValues[itemKey] ?? "");
          return {
            itemId: item.id,
            mode,
            ...(mode === "percentage" ? { percentage: value } : {}),
            ...(mode === "fixed" ? { fixedAmount: value } : {}),
            note: reason,
          };
        })
      : undefined;
    const vaccinationOrder = kind === "vaccination"
      ? vaccinations.orders.find((order) => order.id === id)
      : undefined;
    const vaccinationItemCoverage = kind === "vaccination" && coverageMode === "itemized"
      ? (vaccinationOrder?.billItems ?? []).map((item) => {
          const itemKey = `${id}:${item.id}`;
          const mode = itemCoverageModes[itemKey] ?? "full";
          const value = Number(itemCoverageValues[itemKey] ?? "");
          return {
            itemId: item.id,
            mode,
            ...(mode === "percentage" ? { percentage: value } : {}),
            ...(mode === "fixed" ? { fixedAmount: value } : {}),
            note: reason,
          };
        })
      : undefined;
    const authorizationCode = authorizationCodes[id]?.trim() ?? "";
    const pharmacyCoverageRequested = kind === "pharmacy" && decision === "approve" && (
      coverageMode === "full"
      || (coverageMode === "percentage" && Number(coveragePercentages[id] ?? "100") > 0)
      || (coverageMode === "fixed" && Number(coverageFixedAmounts[id] ?? "0") > 0)
      || (coverageMode === "itemized" && vaccinationItemCoverage?.some((item) =>
        item.mode === "full"
        || (item.mode === "percentage" && (item.percentage ?? 0) > 0)
        || (item.mode === "fixed" && (item.fixedAmount ?? 0) > 0),
      ) === true)
      || (coverageMode === "itemized" && itemCoverage?.some((item) =>
        item.mode === "full"
        || (item.mode === "percentage" && (item.percentage ?? 0) > 0)
        || (item.mode === "fixed" && (item.fixedAmount ?? 0) > 0),
      ) === true)
    );
    const vaccinationCoverageRequested = kind === "vaccination" && decision === "approve" && (
      coverageMode === "full"
      || (coverageMode === "percentage" && Number(coveragePercentages[id] ?? "100") > 0)
      || (coverageMode === "fixed" && Number(coverageFixedAmounts[id] ?? "0") > 0)
    );
    if (kind === "pharmacy" && itemIds.length === 0) {
      toast({ title: "Select pharmacy items", description: "Choose at least one item for this authorization decision.", variant: "destructive" });
      return;
    }
    if ((pharmacyCoverageRequested || vaccinationCoverageRequested) && !authorizationCode) {
      toast({ title: "Authorization code required", description: "Enter the HMO authorization code for covered items.", variant: "destructive" });
      return;
    }
    const key = `${kind}:${id}:${decision}`;
    setPendingDecisions((current) => ({ ...current, [key]: true }));
    try {
      if (kind === "pharmacy") await pharmacy.authorizeOrder(id, decision, reason, itemIds, {
        coverageMode,
        percentage: coverageMode === "percentage" ? Number(coveragePercentages[id] ?? "100") : undefined,
        fixedAmount: coverageMode === "fixed" ? Number(coverageFixedAmounts[id] ?? "0") : undefined,
        authorizationCode,
        itemCoverage,
      });
      else await vaccinations.authorize(id, decision, reason, {
        coverageMode,
        percentage: coverageMode === "percentage" ? Number(coveragePercentages[id] ?? "100") : undefined,
        fixedAmount: coverageMode === "fixed" ? Number(coverageFixedAmounts[id] ?? "0") : undefined,
        authorizationCode,
        itemCoverage: vaccinationItemCoverage,
      });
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

  if (serviceAuthorizationsLoading && !serviceAuthorizationsLoaded) {
    return <MainLayout><PageLoading label="Loading HMO service authorizations..." /></MainLayout>;
  }

  if (!serviceAuthorizationsLoaded && serviceAuthorizationsError) {
    return (
      <MainLayout>
        <div className="mx-auto flex min-h-64 max-w-lg flex-col items-center justify-center gap-3 text-center">
          <p className="font-medium">Unable to load HMO service authorizations</p>
          <p className="text-sm text-muted-foreground">{serviceAuthorizationsError}</p>
          <Button variant="outline" onClick={() => void refresh(true).catch((error) => toast({ title: "Unable to refresh HMO authorizations", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" }))}>
            <RefreshCw className="mr-2 h-4 w-4" />Retry
          </Button>
        </div>
      </MainLayout>
    );
  }

  return <MainLayout>
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3"><div><h1 className="text-3xl font-bold tracking-tight">HMO Service Authorizations</h1><p className="text-muted-foreground">Pre-service decisions release pharmacy fulfillment or vaccination administration. These are not post-service claims or settlement.</p></div><Button variant="outline" disabled={isRefreshing} onClick={() => void refresh(true)}>{isRefreshing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isRefreshing ? "Refreshing..." : "Refresh"}</Button></div>
      <Card><CardHeader><CardTitle>Pharmacy authorizations ({pharmacy.orders.length})</CardTitle><CardDescription>Orders remain blocked until an HMO decision is recorded.</CardDescription></CardHeader><CardContent className="space-y-3">
        {visiblePharmacyOrders.map((order) => {
          const key = `pharmacy:${order.id}`;
          const busy = pendingDecisions[`pharmacy:${order.id}:approve`] || pendingDecisions[`pharmacy:${order.id}:reject`];
          const selected = selectedAuthorizationItems[order.id] ?? [];
          const pendingItems = order.items.filter((item) => item.authorizationStatus === "pending");
          const selectedItems = pendingItems.filter((item) => selected.includes(item.id));
          const selectedGross = selectedItems.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
          const coverageMode = coverageModes[order.id] ?? "full";
          const selectedHmoCovered = coverageMode === "full"
            ? selectedGross
            : coverageMode === "percentage"
              ? Math.round(selectedGross * Math.max(0, Math.min(100, Number(coveragePercentages[order.id] ?? "100")))) / 100
              : coverageMode === "fixed"
                ? Math.max(0, Math.min(selectedGross, Number(coverageFixedAmounts[order.id] ?? 0)))
                : selectedItems.reduce((sum, item) => {
                    const itemKey = `${order.id}:${item.id}`;
                    const itemMode = itemCoverageModes[itemKey] ?? "full";
                    const value = Number(itemCoverageValues[itemKey] ?? "0");
                    const lineTotal = item.unitPrice * item.quantity;
                    const covered = itemMode === "full"
                      ? lineTotal
                      : itemMode === "percentage"
                        ? Math.round(lineTotal * Math.max(0, Math.min(100, value))) / 100
                        : itemMode === "fixed"
                          ? Math.max(0, Math.min(lineTotal, value))
                          : 0;
                    return sum + covered;
                  }, 0);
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
              <span className="flex-1">{item.name} · {item.dosage} · quantity {item.quantity}{item.bundleRole ? ` · ${item.bundleRole.replaceAll("_", " ")}` : ""}</span>
              {coverageModes[order.id] === "itemized" && <span className="flex gap-2">
                <select className="rounded border bg-background p-1" disabled={busy} value={itemCoverageModes[`${order.id}:${item.id}`] ?? "full"} onChange={(event) => setItemCoverageModes((current) => ({ ...current, [`${order.id}:${item.id}`]: event.target.value as "full" | "percentage" | "fixed" | "excluded" }))}>
                  <option value="full">Approve 100%</option><option value="percentage">Partial %</option><option value="fixed">Partial ₦</option><option value="excluded">Uncovered</option>
                </select>
                {["percentage", "fixed"].includes(itemCoverageModes[`${order.id}:${item.id}`] ?? "") && <Input className="w-24" type="number" min="0" step="0.01" max={itemCoverageModes[`${order.id}:${item.id}`] === "percentage" ? 100 : item.unitPrice * item.quantity} value={itemCoverageValues[`${order.id}:${item.id}`] ?? ""} onChange={(event) => setItemCoverageValues((current) => ({ ...current, [`${order.id}:${item.id}`]: event.target.value }))} />}
              </span>}
            </label>)}</div>
            <div className="grid gap-3 md:grid-cols-3">
              <Label>Coverage mode<select className="mt-1 w-full rounded border bg-background p-2" disabled={busy} value={coverageModes[order.id] ?? "full"} onChange={(event) => setCoverageModes((current) => ({ ...current, [order.id]: event.target.value as "full" | "percentage" | "fixed" | "itemized" }))}>
                <option value="full">Full 100%</option><option value="percentage">Percentage split</option><option value="fixed">Fixed amount cap</option><option value="itemized">Item-by-item</option>
              </select></Label>
              {coverageModes[order.id] === "percentage" && <Label>HMO coverage %<Input type="number" min="0" max="100" step="0.01" value={coveragePercentages[order.id] ?? "100"} onChange={(event) => setCoveragePercentages((current) => ({ ...current, [order.id]: event.target.value }))} /></Label>}
              {coverageModes[order.id] === "fixed" && <Label>Coverage cap (₦)<Input type="number" min="0" max={selectedGross} step="0.01" value={coverageFixedAmounts[order.id] ?? ""} onChange={(event) => setCoverageFixedAmounts((current) => ({ ...current, [order.id]: event.target.value }))} /></Label>}
            </div>
            <p className="text-sm text-muted-foreground">Selected gross ₦{selectedGross.toLocaleString()} · HMO covered ₦{selectedHmoCovered.toLocaleString()} · Patient pays ₦{Math.max(0, selectedGross - selectedHmoCovered).toLocaleString()} · Already paid ₦{(order.alreadyPaidAmount ?? 0).toLocaleString()} · Balance due ₦{Math.max(0, selectedGross - selectedHmoCovered - (order.alreadyPaidAmount ?? 0)).toLocaleString()}</p>
            <Label>Authorization reference or decision reason<Input disabled={busy} value={reasons[order.id] ?? ""} onChange={(event) => setReasons((current) => ({ ...current, [order.id]: event.target.value }))} /></Label>
            <Label>HMO authorization code (required when coverage is above ₦0)<Input disabled={busy} value={authorizationCodes[order.id] ?? ""} onChange={(event) => setAuthorizationCodes((current) => ({ ...current, [order.id]: event.target.value }))} /></Label>
            <div className="flex gap-2">
              <Button size="sm" disabled={busy || selected.length === 0} onClick={() => void decide("pharmacy", order.id, "approve")}>{pendingDecisions[`pharmacy:${order.id}:approve`] ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}{pendingDecisions[`pharmacy:${order.id}:approve`] ? "Approving..." : "Approve selected"}</Button>
              <Button size="sm" variant="destructive" disabled={busy || selected.length === 0} onClick={() => void decide("pharmacy", order.id, "reject")}>{pendingDecisions[`pharmacy:${order.id}:reject`] ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <X className="mr-2 h-4 w-4" />}{pendingDecisions[`pharmacy:${order.id}:reject`] ? "Rejecting..." : "Reject selected"}</Button>
            </div>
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
        {visibleVaccinationOrders.map((order) => {
          const key = `vaccination:${order.id}`;
          const busy = pendingDecisions[`vaccination:${order.id}:approve`] || pendingDecisions[`vaccination:${order.id}:reject`];
          const mode = coverageModes[order.id] ?? "full";
          const vaccinationItems = order.billItems.length
            ? order.billItems
            : [{ id: order.id, description: order.vaccineName, amount: order.price }];
          const percent = Number(coveragePercentages[order.id] ?? "100");
          const covered = mode === "full"
            ? order.price
            : mode === "percentage"
              ? Math.round(order.price * Math.max(0, Math.min(100, percent))) / 100
              : mode === "fixed"
                ? Math.max(0, Math.min(order.price, Number(coverageFixedAmounts[order.id] ?? 0)))
                : vaccinationItems.reduce((sum, item) => {
                    const itemKey = `${order.id}:${item.id}`;
                    const itemMode = itemCoverageModes[itemKey] ?? "full";
                    const value = Number(itemCoverageValues[itemKey] ?? "0");
                    const lineCovered = itemMode === "full"
                      ? item.amount
                      : itemMode === "percentage"
                        ? Math.round(item.amount * Math.max(0, Math.min(100, value))) / 100
                        : itemMode === "fixed"
                          ? Math.max(0, Math.min(item.amount, value))
                          : 0;
                    return sum + lineCovered;
                  }, 0);
          return <article key={order.id} className="space-y-3 rounded border p-4">
            <div className="flex justify-between gap-2"><div><strong>{order.patientName} · {order.patientId}</strong><p className="text-sm text-muted-foreground">{order.id} · {order.hmoProvider ?? "HMO"} · {order.vaccineName} · {order.doseType} · bill {order.billNumber} · ₦{order.price.toLocaleString()}</p></div><Badge variant="outline">Awaiting authorization</Badge></div>
            <div className="grid gap-3 md:grid-cols-3">
              <Label>Coverage mode<select className="mt-1 w-full rounded border bg-background p-2" disabled={busy} value={mode} onChange={(event) => setCoverageModes((current) => ({ ...current, [order.id]: event.target.value as "full" | "percentage" | "fixed" | "itemized" }))}>
                <option value="full">Full 100%</option><option value="percentage">Percentage split</option><option value="fixed">Fixed amount cap</option><option value="itemized">Item-by-item</option>
              </select></Label>
              {mode === "percentage" && <Label>HMO coverage %<Input type="number" min="0" max="100" step="0.01" value={coveragePercentages[order.id] ?? "100"} onChange={(event) => setCoveragePercentages((current) => ({ ...current, [order.id]: event.target.value }))} /></Label>}
              {mode === "fixed" && <Label>Coverage cap (₦)<Input type="number" min="0" max={order.price} step="0.01" value={coverageFixedAmounts[order.id] ?? ""} onChange={(event) => setCoverageFixedAmounts((current) => ({ ...current, [order.id]: event.target.value }))} /></Label>}
              <p className="self-end text-sm">HMO covered ₦{covered.toLocaleString()} · Patient pays ₦{Math.max(0, order.price - covered).toLocaleString()} · Already paid ₦{(order.alreadyPaidAmount ?? 0).toLocaleString()} · Balance due ₦{Math.max(0, order.price - covered - (order.alreadyPaidAmount ?? 0)).toLocaleString()}</p>
            </div>
            {mode === "itemized" && <div className="space-y-2">
              {vaccinationItems.map((item) => {
                const itemKey = `${order.id}:${item.id}`;
                const itemMode = itemCoverageModes[itemKey] ?? "full";
                return <div key={item.id} className="flex flex-wrap items-center gap-2 rounded border p-2 text-sm">
                  <span className="min-w-40 flex-1">{item.description} · ₦{item.amount.toLocaleString()}</span>
                  <select className="rounded border bg-background p-1" disabled={busy} value={itemMode} onChange={(event) => setItemCoverageModes((current) => ({ ...current, [itemKey]: event.target.value as "full" | "percentage" | "fixed" | "excluded" }))}>
                    <option value="full">Approve 100%</option><option value="percentage">Partial %</option><option value="fixed">Partial ₦</option><option value="excluded">Uncovered</option>
                  </select>
                  {["percentage", "fixed"].includes(itemMode) && <Input className="w-24" type="number" min="0" step="0.01" max={itemMode === "percentage" ? 100 : item.amount} value={itemCoverageValues[itemKey] ?? ""} onChange={(event) => setItemCoverageValues((current) => ({ ...current, [itemKey]: event.target.value }))} />}
                </div>;
              })}
            </div>}
            <Label>Authorization reference or decision reason<Input disabled={busy} value={reasons[order.id] ?? ""} onChange={(event) => setReasons((current) => ({ ...current, [order.id]: event.target.value }))} /></Label>
            <Label>HMO authorization code (required when coverage is above ₦0)<Input disabled={busy} value={authorizationCodes[order.id] ?? ""} onChange={(event) => setAuthorizationCodes((current) => ({ ...current, [order.id]: event.target.value }))} /></Label>
            <div className="flex gap-2">
              <Button size="sm" disabled={busy} onClick={() => void decide("vaccination", order.id, "approve")}>{pendingDecisions[`vaccination:${order.id}:approve`] ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}{pendingDecisions[`vaccination:${order.id}:approve`] ? "Authorizing..." : "Authorize coverage"}</Button>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => void decide("vaccination", order.id, "reject")}>{pendingDecisions[`vaccination:${order.id}:reject`] ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <X className="mr-2 h-4 w-4" />}{pendingDecisions[`vaccination:${order.id}:reject`] ? "Rejecting..." : "Reject"}</Button>
            </div>
          </article>;
        })}
        <PaginationControls page={vaccinationPage} pageSize={pageSize} totalItems={vaccinations.orders.length} onPageChange={setVaccinationPage} />
        {!vaccinations.orders.length && <p className="py-5 text-center text-muted-foreground">No vaccination authorization requests.</p>}
      </CardContent></Card>
    </div>
  </MainLayout>;
}
