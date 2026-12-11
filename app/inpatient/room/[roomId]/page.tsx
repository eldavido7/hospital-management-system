"use client";

import { use, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/use-toast";
import { useInpatientStore } from "@/lib/client/stores/inpatient-store";
import { usePharmacyStore, type InventoryProduct } from "@/lib/client/stores/pharmacy-store";
import { useLaboratoryStore } from "@/lib/client/stores/laboratory-store";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import { ArrowLeft, Loader2, RefreshCw } from "lucide-react";

export default function RoomPage({ params }: { params: Promise<{ roomId: string }> }) {
  const resolved = use(params);
  const router = useRouter();
  const { toast } = useToast();
  const {
    admissions,
    beds,
    isLoaded,
    isLoading,
    error,
    load,
    transfer,
    observe,
    orderTreatment,
    administerTreatment,
    recordWardNote,
    initiateClinicalDischarge,
    checkout,
    cancelAdmission,
    markBedReady,
    orderInpatientMedication,
  } = useInpatientStore();
  const { products, loadProducts, searchProducts } = usePharmacyStore();
  const { tests, loadTests, createRequest } = useLaboratoryStore();
  const admission = admissions.find((item) => item.id === resolved.roomId || item.bed.id === resolved.roomId);
  const [transferBedId, setTransferBedId] = useState("");
  const [transferReason, setTransferReason] = useState("");
  const [observation, setObservation] = useState({ temperature: "", bloodPressure: "", pulseRate: "", respiratoryRate: "", oxygenSaturation: "", weight: "", height: "", remarks: "" });
  const [treatment, setTreatment] = useState({ description: "", medicationType: "", route: "", dosage: "", duration: "", frequency: "", instructions: "", quantity: "1" });
  const [productQuery, setProductQuery] = useState("");
  const debouncedProductQuery = useDebouncedSearch(productQuery);
  const [productResults, setProductResults] = useState<InventoryProduct[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<InventoryProduct | null>(null);
  const [selectedConsumableIds, setSelectedConsumableIds] = useState<string[]>([]);
  const [wardNote, setWardNote] = useState({ category: "DOCTOR_ROUND" as "DOCTOR_ROUND" | "NURSING_MORNING" | "NURSING_AFTERNOON" | "NURSING_NIGHT" | "INCIDENT_PROCEDURE", note: "" });
  const [clinicalDischarge, setClinicalDischarge] = useState({ dischargeSummary: "", finalDiagnosis: "" });
  const [takeHomeMedication, setTakeHomeMedication] = useState({ productId: "", medication: "", quantity: "1", dosage: "", route: "", frequency: "", duration: "", notes: "" });
  const [takeHomeMedications, setTakeHomeMedications] = useState<Array<{ productId: string; medication: string; quantity: number; dosage?: string; route?: string; frequency?: string; duration?: string; notes?: string }>>([]);
  const [checkoutOverrideReason, setCheckoutOverrideReason] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [labTestIds, setLabTestIds] = useState<string[]>([]);
  const [labNotes, setLabNotes] = useState("");
  const [medicationQuery, setMedicationQuery] = useState("");
  const debouncedMedicationQuery = useDebouncedSearch(medicationQuery);
  const [medicationResults, setMedicationResults] = useState<InventoryProduct[]>([]);
  const [selectedMedication, setSelectedMedication] = useState<InventoryProduct | null>(null);
  const [medicationQuantity, setMedicationQuantity] = useState("1");
  const [administration, setAdministration] = useState<Record<string, { quantity: string; dose: string; route: string; site: string; notes: string }>>({});
  const [pendingActions, setPendingActions] = useState<Record<string, boolean>>({});
  const [isRefreshing, setIsRefreshing] = useState(false);
  const pageSize = 5;
  const [observationPage, setObservationPage] = useState(1);
  const [treatmentPage, setTreatmentPage] = useState(1);
  const visibleObservations = admission?.observations.slice(
    (observationPage - 1) * pageSize,
    observationPage * pageSize,
  ) ?? [];
  const visibleTreatmentOrders = admission?.treatmentOrders.slice(
    (treatmentPage - 1) * pageSize,
    treatmentPage * pageSize,
  ) ?? [];
  const consumables = useMemo(
    () => products.filter((product) => product.type === "consumable" && product.active),
    [products],
  );
  const syringes = consumables.filter((product) => /syringe/i.test(`${product.name} ${product.category}`));
  const waterProducts = consumables.filter((product) => /water for injection|\bwfi\b/i.test(`${product.name} ${product.category}`));
  const cannulas = consumables.filter((product) => /cannula/i.test(`${product.name} ${product.category}`));

  useEffect(() => {
    void load().catch(() => undefined);
    void loadProducts("consumable").catch(() => undefined);
    void loadTests().catch(() => undefined);
  }, [load]);

  useEffect(() => {
    let active = true;
    if (debouncedProductQuery.trim().length < 3) {
      setProductResults([]);
      return () => { active = false; };
    }
    void searchProducts(debouncedProductQuery)
      .then((results) => { if (active) setProductResults(results.filter((item) => item.type !== "vaccine").slice(0, 5)); })
      .catch(() => { if (active) setProductResults([]); });
    return () => { active = false; };
  }, [debouncedProductQuery, searchProducts]);

  useEffect(() => {
    let active = true;
    if (debouncedMedicationQuery.trim().length < 3) {
      setMedicationResults([]);
      return () => { active = false; };
    }
    void searchProducts(debouncedMedicationQuery)
      .then((results) => { if (active) setMedicationResults(results.filter((item) => item.type === "medicine").slice(0, 5)); })
      .catch(() => { if (active) setMedicationResults([]); });
    return () => { active = false; };
  }, [debouncedMedicationQuery, searchProducts]);

  async function submitTransfer() {
    if (!admission || !transferBedId || !transferReason.trim()) return;
    setPendingActions((current) => ({ ...current, transfer: true }));
    try {
      await transfer(admission.id, transferBedId, transferReason);
      setTransferReason("");
      setTransferBedId("");
      toast({ title: "Patient transferred" });
    } catch (error) {
      toast({ title: "Unable to transfer patient", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    } finally {
      setPendingActions((current) => ({ ...current, transfer: false }));
    }
  }

  async function submitObservation() {
    if (!admission) return;
    setPendingActions((current) => ({ ...current, observation: true }));
    try {
      await observe(admission.id, {
        temperature: observation.temperature ? Number(observation.temperature) : undefined,
        bloodPressure: observation.bloodPressure || undefined,
        pulseRate: observation.pulseRate ? Number(observation.pulseRate) : undefined,
        respiratoryRate: observation.respiratoryRate ? Number(observation.respiratoryRate) : undefined,
        oxygenSaturation: observation.oxygenSaturation ? Number(observation.oxygenSaturation) : undefined,
        weight: observation.weight ? Number(observation.weight) : undefined,
        height: observation.height ? Number(observation.height) : undefined,
        remarks: observation.remarks || undefined,
      });
      setObservation({ temperature: "", bloodPressure: "", pulseRate: "", respiratoryRate: "", oxygenSaturation: "", weight: "", height: "", remarks: "" });
      toast({ title: "Observation recorded" });
    } catch (error) {
      toast({ title: "Unable to record observation", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    } finally {
      setPendingActions((current) => ({ ...current, observation: false }));
    }
  }

  async function submitTreatment() {
    if (!admission) return;
    if (!selectedProduct) {
      toast({ title: "Select an inventory product", variant: "destructive" });
      return;
    }
    setPendingActions((current) => ({ ...current, treatment: true }));
    try {
      await orderTreatment(admission.id, {
        productId: selectedProduct.id,
        description: treatment.description || selectedProduct.name,
        medicationType: treatment.medicationType || undefined,
        route: treatment.route || undefined,
        dosage: treatment.dosage || undefined,
        duration: treatment.duration || undefined,
        frequency: treatment.frequency || undefined,
        instructions: treatment.instructions || undefined,
        quantity: Number(treatment.quantity),
        consumables: selectedProduct.form.toLowerCase() === "injection"
          ? selectedConsumableIds.map((productId) => {
              const product = consumables.find((item) => item.id === productId);
              const role = syringes.some((item) => item.id === productId)
                ? "syringe"
                : waterProducts.some((item) => item.id === productId)
                  ? "water_for_injection"
                  : "cannula";
              return { productId, quantity: 1, role };
            })
          : undefined,
      });
      setTreatment({ description: "", medicationType: "", route: "", dosage: "", duration: "", frequency: "", instructions: "", quantity: "1" });
      setSelectedProduct(null);
      setProductQuery("");
      setSelectedConsumableIds([]);
      toast({ title: "Treatment order created" });
    } catch (error) {
      toast({ title: "Unable to create treatment", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    } finally {
      setPendingActions((current) => ({ ...current, treatment: false }));
    }
  }

  async function submitAdministration(orderNumber: string) {
    if (!admission) return;
    const detail = administration[orderNumber] ?? { quantity: "1", dose: "", route: "", site: "", notes: "" };
    setPendingActions((current) => ({ ...current, [orderNumber]: true }));
    try {
      await administerTreatment(admission.id, orderNumber, {
        quantity: Number(detail.quantity),
        dose: detail.dose || undefined,
        route: detail.route || undefined,
        site: detail.site || undefined,
        notes: detail.notes || undefined,
      });
      toast({ title: "Treatment administration recorded" });
    } catch (error) {
      toast({ title: "Unable to record administration", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    } finally {
      setPendingActions((current) => ({ ...current, [orderNumber]: false }));
    }
  }

  async function submitWardNote() {
      if (!admission || !wardNote.note.trim()) return;
      setPendingActions((current) => ({ ...current, wardNote: true }));
      try {
        await recordWardNote(admission.id, wardNote);
        setWardNote({ category: "DOCTOR_ROUND", note: "" });
        toast({ title: "Ward note recorded" });
      } catch (error) {
        toast({ title: "Unable to record ward note", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
      } finally {
        setPendingActions((current) => ({ ...current, wardNote: false }));
      }
  }

  async function submitClinicalDischarge() {
      if (!admission || !clinicalDischarge.dischargeSummary.trim() || !clinicalDischarge.finalDiagnosis.trim()) return;
      setPendingActions((current) => ({ ...current, clinicalDischarge: true }));
      try {
        await initiateClinicalDischarge(admission.id, {
          ...clinicalDischarge,
          takeHomeMedications: takeHomeMedications.length ? takeHomeMedications : undefined,
        });
        toast({ title: "Clinical discharge initiated", description: "Final billing and HMO clearance is now required." });
      } catch (error) {
        toast({ title: "Unable to initiate clinical discharge", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
      } finally {
        setPendingActions((current) => ({ ...current, clinicalDischarge: false }));
      }
  }

  async function submitCheckout() {
      if (!admission) return;
      setPendingActions((current) => ({ ...current, checkout: true }));
      try {
        await checkout(admission.id, checkoutOverrideReason.trim() || undefined);
        toast({ title: "Admission finalized", description: "The bed is now awaiting cleaning/ready status." });
        router.push("/inpatient/patients");
      } catch (error) {
        toast({ title: "Unable to finalize admission", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
      } finally {
        setPendingActions((current) => ({ ...current, checkout: false }));
      }
  }

  async function submitCancel() {
      if (!admission || !cancelReason.trim()) return;
      setPendingActions((current) => ({ ...current, cancel: true }));
      try {
        await cancelAdmission(admission.id, cancelReason);
        toast({ title: "Admission cancelled" });
        router.push("/inpatient/patients");
      } catch (error) {
        toast({ title: "Unable to cancel admission", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
      } finally {
        setPendingActions((current) => ({ ...current, cancel: false }));
      }
  }

  async function submitLabOrder() {
      if (!admission || !admission.visitNumber || labTestIds.length === 0) return;
      setPendingActions((current) => ({ ...current, lab: true }));
      try {
        await createRequest({
          patientId: admission.patientId,
          visitId: admission.visitNumber,
          admissionNumber: admission.id,
          testIds: labTestIds,
          notes: labNotes || undefined,
        });
        setLabTestIds([]);
        setLabNotes("");
        toast({ title: "Inpatient laboratory order created" });
      } catch (error) {
        toast({ title: "Unable to order laboratory tests", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
      } finally {
        setPendingActions((current) => ({ ...current, lab: false }));
      }
  }

  async function submitMedicationOrder() {
      if (!admission || !selectedMedication) return;
      setPendingActions((current) => ({ ...current, medication: true }));
      try {
        await orderInpatientMedication(admission.id, [{
          productId: selectedMedication.id,
          quantity: Number(medicationQuantity),
        }]);
        setSelectedMedication(null);
        setMedicationQuery("");
        setMedicationQuantity("1");
        toast({ title: "Inpatient medication order created" });
      } catch (error) {
        toast({ title: "Unable to order medication", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
      } finally {
        setPendingActions((current) => ({ ...current, medication: false }));
    }
  }

  async function refresh() {
    setIsRefreshing(true);
    try {
      await load(true);
    } catch (refreshError) {
      toast({ title: "Unable to refresh admission", description: refreshError instanceof Error ? refreshError.message : "Please retry.", variant: "destructive" });
    } finally {
      setIsRefreshing(false);
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <Button variant="outline" size="sm" onClick={() => router.push("/inpatient/patients")}><ArrowLeft className="mr-2 h-4 w-4" /> Back to patients</Button>
          <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={isRefreshing || isLoading}>{isRefreshing || isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isRefreshing || isLoading ? "Refreshing..." : "Refresh"}</Button>
        </div>
        {error && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{error}</p><Button variant="outline" disabled={isRefreshing || isLoading} onClick={() => void refresh()}>{isRefreshing || isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isRefreshing || isLoading ? "Retrying..." : "Retry"}</Button></div>}
        {isLoading && !isLoaded && <p className="text-sm text-muted-foreground">Loading admission...</p>}
        {!admission && isLoaded && !error && <Card><CardContent className="py-8 text-center text-muted-foreground">Admission or bed not found.</CardContent></Card>}
        {admission && (
          <>
            <div className="grid gap-4 md:grid-cols-3">
              <Card><CardHeader><CardTitle>Patient</CardTitle></CardHeader><CardContent className="space-y-1 text-sm"><p><strong>{admission.patientName}</strong></p><p>{admission.patientId} · {admission.age} / {admission.gender}</p><p className="text-muted-foreground">{admission.diagnosis || "No diagnosis recorded"}</p></CardContent></Card>
              <Card><CardHeader><CardTitle>Bed</CardTitle></CardHeader><CardContent className="space-y-1 text-sm"><p>{admission.bed.wardName} · Bed {admission.bed.number}</p><p>{admission.bed.type}</p><p>₦{admission.bed.dailyRate.toLocaleString()} / day</p></CardContent></Card>
              <Card><CardHeader><CardTitle>Stay and bill</CardTitle></CardHeader><CardContent className="space-y-1 text-sm"><p>Admitted {new Date(admission.admittedAt).toLocaleString()}</p><p>Doctor {admission.doctor}</p><p>Bill {admission.billNumber ?? "—"} · {admission.billStatus ?? "—"} · ₦{admission.billTotal?.toLocaleString() ?? "0"}</p></CardContent></Card>
            </div>

            {admission.status === "admitted" && <Card><CardHeader><CardTitle>Transfer</CardTitle></CardHeader><CardContent className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
              <div className="space-y-2"><Label>Destination bed</Label><Select disabled={pendingActions.transfer} value={transferBedId} onValueChange={setTransferBedId}><SelectTrigger><SelectValue placeholder="Choose available bed" /></SelectTrigger><SelectContent>{beds.filter((bed) => bed.status === "available").map((bed) => <SelectItem key={bed.id} value={bed.id}>{bed.wardName} · {bed.number}</SelectItem>)}</SelectContent></Select></div>
              <div className="space-y-2"><Label>Reason</Label><Input disabled={pendingActions.transfer} value={transferReason} onChange={(event) => setTransferReason(event.target.value)} /></div>
              <Button onClick={() => void submitTransfer()} disabled={pendingActions.transfer || !transferBedId || !transferReason.trim()}>{pendingActions.transfer && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingActions.transfer ? "Transferring..." : "Transfer"}</Button>
            </CardContent></Card>}

            {admission.status === "admitted" && <Tabs defaultValue="observations">
              <TabsList><TabsTrigger value="observations">Observations</TabsTrigger><TabsTrigger value="treatments">Treatment orders</TabsTrigger></TabsList>
              <TabsContent value="observations" className="space-y-4 pt-4">
                <Card><CardHeader><CardTitle>Record observation</CardTitle></CardHeader><CardContent className="grid gap-3 md:grid-cols-4">
                  {([
                    ["temperature", "Temperature"], ["bloodPressure", "Blood pressure"], ["pulseRate", "Pulse"], ["respiratoryRate", "Respiratory rate"],
                    ["oxygenSaturation", "O₂ saturation"], ["weight", "Weight"], ["height", "Height"],
                  ] as const).map(([key, label]) => <div key={key} className="space-y-2"><Label>{label}</Label><Input disabled={pendingActions.observation} value={observation[key]} onChange={(event) => setObservation((current) => ({ ...current, [key]: event.target.value }))} /></div>)}
                  <div className="space-y-2 md:col-span-3"><Label>Remarks</Label><Textarea disabled={pendingActions.observation} value={observation.remarks} onChange={(event) => setObservation((current) => ({ ...current, remarks: event.target.value }))} /></div>
                  <Button className="self-end" disabled={pendingActions.observation} onClick={() => void submitObservation()}>{pendingActions.observation && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingActions.observation ? "Recording..." : "Record observation"}</Button>
                </CardContent></Card>
                <Card><CardHeader><CardTitle>Observation history</CardTitle></CardHeader><CardContent className="space-y-2">{visibleObservations.map((entry) => <div key={entry.id} className="rounded border p-3 text-sm"><div className="flex justify-between"><strong>{entry.nurse}</strong><span className="text-muted-foreground">{new Date(entry.recordedAt).toLocaleString()}</span></div><p>{entry.bloodPressure ? `BP ${entry.bloodPressure}` : ""} {entry.temperature ? `· ${entry.temperature}°C` : ""} {entry.pulseRate ? `· ${entry.pulseRate} bpm` : ""}</p>{entry.remarks && <p className="text-muted-foreground">{entry.remarks}</p>}</div>)}<PaginationControls page={observationPage} pageSize={pageSize} totalItems={admission.observations.length} onPageChange={setObservationPage} />{admission.observations.length === 0 && <p className="py-4 text-center text-muted-foreground">No observations recorded.</p>}</CardContent></Card>
                <Card><CardHeader><CardTitle>Clinical ward notes</CardTitle></CardHeader><CardContent className="space-y-3">
                  <div className="grid gap-3 md:grid-cols-[220px_1fr_auto] md:items-end">
                    <Select value={wardNote.category} onValueChange={(value) => setWardNote((current) => ({ ...current, category: value as typeof current.category }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["DOCTOR_ROUND","NURSING_MORNING","NURSING_AFTERNOON","NURSING_NIGHT","INCIDENT_PROCEDURE"].map((category) => <SelectItem key={category} value={category}>{category.replaceAll("_"," ")}</SelectItem>)}</SelectContent></Select>
                    <Textarea value={wardNote.note} onChange={(event) => setWardNote((current) => ({ ...current, note: event.target.value }))} />
                    <Button disabled={pendingActions.wardNote || !wardNote.note.trim()} onClick={() => void submitWardNote()}>{pendingActions.wardNote && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingActions.wardNote ? "Saving..." : "Add note"}</Button>
                  </div>
                  {admission.wardNotes.map((note) => <article key={note.id} className="rounded border p-3"><div className="flex justify-between gap-2"><strong>{note.category.replaceAll("_"," ")}</strong><span className="text-xs text-muted-foreground">{new Date(note.recordedAt).toLocaleString()}</span></div><p className="mt-1 text-sm">{note.note}</p><p className="text-xs text-muted-foreground">{note.author} · {note.authorRole}</p></article>)}
                  {admission.wardNotes.length === 0 && <p className="text-sm text-muted-foreground">No ward notes recorded.</p>}
                </CardContent></Card>
                <Card><CardHeader><CardTitle>Order laboratory tests</CardTitle></CardHeader><CardContent className="space-y-3">
                  <div className="grid gap-2 md:grid-cols-2">{tests.map((test) => <label key={test.id} className="flex items-center gap-2 rounded border p-2 text-sm"><input type="checkbox" checked={labTestIds.includes(test.id)} onChange={(event) => setLabTestIds((current) => event.target.checked ? [...current, test.id] : current.filter((id) => id !== test.id))} />{test.name} · ₦{test.price.toLocaleString()}</label>)}</div>
                  <Label>Notes<Textarea value={labNotes} onChange={(event) => setLabNotes(event.target.value)} /></Label>
                  <Button disabled={pendingActions.lab || labTestIds.length === 0} onClick={() => void submitLabOrder()}>{pendingActions.lab && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingActions.lab ? "Ordering..." : "Order inpatient lab tests"}</Button>
                </CardContent></Card>
                <Card><CardHeader><CardTitle>Order pharmacy medication</CardTitle></CardHeader><CardContent className="space-y-3">
                  <Label>Medication search (3+ characters)<Input value={medicationQuery} onChange={(event) => { setMedicationQuery(event.target.value); setSelectedMedication(null); }} /></Label>
                  {medicationResults.map((product) => <button key={product.id} type="button" onClick={() => { setSelectedMedication(product); setMedicationQuery(product.name); setMedicationResults([]); }} className="w-full rounded border p-2 text-left hover:bg-muted">{product.name} · {product.id} · ₦{product.price.toLocaleString()} · available {product.available}</button>)}
                  {selectedMedication && <p className="text-sm">Selected: <strong>{selectedMedication.name}</strong></p>}
                  <Label>Quantity<Input type="number" min="0.001" step="0.001" value={medicationQuantity} onChange={(event) => setMedicationQuantity(event.target.value)} /></Label>
                  <Button disabled={pendingActions.medication || !selectedMedication} onClick={() => void submitMedicationOrder()}>{pendingActions.medication && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingActions.medication ? "Ordering..." : "Order inpatient medication"}</Button>
                </CardContent></Card>
              </TabsContent>
              <TabsContent value="treatments" className="space-y-4 pt-4">
                <Card><CardHeader><CardTitle>Create treatment order</CardTitle></CardHeader><CardContent className="grid gap-3 md:grid-cols-3">
                  <div className="space-y-2 md:col-span-2"><Label>Inventory product (3+ characters)</Label><Input disabled={pendingActions.treatment} value={productQuery} onChange={(event) => { setProductQuery(event.target.value); setSelectedProduct(null); }} />{productResults.map((product) => <button key={product.id} type="button" onClick={() => {
                    setSelectedProduct(product);
                    setProductQuery(product.name);
                    setProductResults([]);
                    if (product.form.toLowerCase() === "injection") {
                      setSelectedConsumableIds([
                        ...(syringes[0] ? [syringes[0].id] : []),
                        ...(waterProducts[0] ? [waterProducts[0].id] : []),
                      ]);
                    }
                  }} className="w-full rounded border p-2 text-left hover:bg-muted">{product.name} · {product.id} · ₦{product.price.toLocaleString()} · {product.form}</button>)}</div>
                  {selectedProduct && <p className="text-sm text-muted-foreground md:col-span-2">Selected: {selectedProduct.name} · available {selectedProduct.available}</p>}
                  <div className="space-y-2"><Label>Quantity</Label><Input disabled={pendingActions.treatment} type="number" min="0.001" step="0.001" value={treatment.quantity} onChange={(event) => setTreatment((current) => ({ ...current, quantity: event.target.value }))} /></div>
                  <div className="space-y-2"><Label>Type</Label><Input disabled={pendingActions.treatment} value={treatment.medicationType} onChange={(event) => setTreatment((current) => ({ ...current, medicationType: event.target.value }))} /></div>
                  <div className="space-y-2"><Label>Route</Label><Input disabled={pendingActions.treatment} value={treatment.route} onChange={(event) => setTreatment((current) => ({ ...current, route: event.target.value }))} /></div>
                  <div className="space-y-2"><Label>Dosage</Label><Input disabled={pendingActions.treatment} value={treatment.dosage} onChange={(event) => setTreatment((current) => ({ ...current, dosage: event.target.value }))} /></div>
                  <div className="space-y-2 md:col-span-2"><Label>Duration</Label><Input disabled={pendingActions.treatment} value={treatment.duration} onChange={(event) => setTreatment((current) => ({ ...current, duration: event.target.value }))} /></div>
                  <div className="space-y-2"><Label>Frequency</Label><Input disabled={pendingActions.treatment} value={treatment.frequency} onChange={(event) => setTreatment((current) => ({ ...current, frequency: event.target.value }))} /></div>
                  <div className="space-y-2 md:col-span-2"><Label>Instructions</Label><Textarea disabled={pendingActions.treatment} value={treatment.instructions} onChange={(event) => setTreatment((current) => ({ ...current, instructions: event.target.value }))} /></div>
                  {selectedProduct?.form.toLowerCase() === "injection" && <div className="space-y-2 md:col-span-3"><Label>Required & optional consumables</Label>{[...syringes, ...waterProducts, ...cannulas].map((product) => <label key={product.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedConsumableIds.includes(product.id)} onChange={(event) => setSelectedConsumableIds((current) => event.target.checked ? [...current, product.id] : current.filter((id) => id !== product.id))} />{product.name} · {product.available} available</label>)}</div>}
                  <Button className="self-end" onClick={() => void submitTreatment()} disabled={pendingActions.treatment || !selectedProduct}>{pendingActions.treatment && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingActions.treatment ? "Creating..." : "Create order"}</Button>
                </CardContent></Card>
                <Card><CardHeader><CardTitle>Treatment chart</CardTitle></CardHeader><CardContent className="space-y-3">
                  {visibleTreatmentOrders.map((order) => {
                    const detail = administration[order.id] ?? { quantity: String(order.quantity), dose: order.dosage, route: order.route, site: "", notes: "" };
                    return <div key={order.id} className="rounded border p-3">
                      <div className="flex justify-between gap-2"><div><strong>{order.description}</strong><p className="text-sm text-muted-foreground">{order.id} · {order.quantity} · ₦{order.lineTotal.toLocaleString()} · {order.status}</p></div></div>
                      {order.status === "ordered" && <div className="mt-3 grid gap-2 md:grid-cols-5 md:items-end">
                        {(["quantity", "dose", "route", "site", "notes"] as const).map((key) => <div key={key} className="space-y-1"><Label>{key[0].toUpperCase() + key.slice(1)}</Label><Input disabled={pendingActions[order.id]} value={detail[key]} onChange={(event) => setAdministration((current) => ({ ...current, [order.id]: { ...(current[order.id] ?? detail), [key]: event.target.value } }))} /></div>)}
                        <Button disabled={pendingActions[order.id]} onClick={() => void submitAdministration(order.id)}>{pendingActions[order.id] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingActions[order.id] ? "Administering..." : "Administer"}</Button>
                      </div>}
                      {order.administrations.map((entry) => <p key={entry.id} className="mt-2 text-sm text-muted-foreground">Administered {entry.quantity} by {entry.administeredBy} · {new Date(entry.administeredAt).toLocaleString()}</p>)}
                    </div>;
                  })}
                  <PaginationControls page={treatmentPage} pageSize={pageSize} totalItems={admission.treatmentOrders.length} onPageChange={setTreatmentPage} />
                  {admission.treatmentOrders.length === 0 && <p className="py-4 text-center text-muted-foreground">No treatment orders.</p>}
                </CardContent></Card>
              </TabsContent>
            </Tabs>}

            {admission.status === "admitted" && <Card><CardHeader><CardTitle>Step 1 — Clinical discharge</CardTitle></CardHeader><CardContent className="space-y-3">
              <Label>Discharge summary<Textarea disabled={pendingActions.clinicalDischarge} value={clinicalDischarge.dischargeSummary} onChange={(event) => setClinicalDischarge((current) => ({ ...current, dischargeSummary: event.target.value }))} /></Label>
              <Label>Final diagnosis<Input disabled={pendingActions.clinicalDischarge} value={clinicalDischarge.finalDiagnosis} onChange={(event) => setClinicalDischarge((current) => ({ ...current, finalDiagnosis: event.target.value }))} /></Label>
              <div className="grid gap-3 md:grid-cols-3">
                <Label>Take-home medication code<Input value={takeHomeMedication.productId} onChange={(event) => setTakeHomeMedication((current) => ({ ...current, productId: event.target.value }))} /></Label>
                <Label>Medication label<Input value={takeHomeMedication.medication} onChange={(event) => setTakeHomeMedication((current) => ({ ...current, medication: event.target.value }))} /></Label>
                <Label>Quantity<Input type="number" min="0.001" step="0.001" value={takeHomeMedication.quantity} onChange={(event) => setTakeHomeMedication((current) => ({ ...current, quantity: event.target.value }))} /></Label>
                <Label>Dosage<Input value={takeHomeMedication.dosage} onChange={(event) => setTakeHomeMedication((current) => ({ ...current, dosage: event.target.value }))} /></Label>
                <Label>Route<Input value={takeHomeMedication.route} onChange={(event) => setTakeHomeMedication((current) => ({ ...current, route: event.target.value }))} /></Label>
                <Label>Frequency<Input value={takeHomeMedication.frequency} onChange={(event) => setTakeHomeMedication((current) => ({ ...current, frequency: event.target.value }))} /></Label>
              </div>
              <Button variant="outline" onClick={() => {
                if (!takeHomeMedication.productId.trim() || !takeHomeMedication.medication.trim()) return;
                setTakeHomeMedications((current) => [...current, { ...takeHomeMedication, quantity: Number(takeHomeMedication.quantity) }]);
                setTakeHomeMedication({ productId: "", medication: "", quantity: "1", dosage: "", route: "", frequency: "", duration: "", notes: "" });
              }}>Add take-home medication</Button>
              {takeHomeMedications.map((item, index) => <p key={`${item.productId}-${index}`} className="text-sm">{item.medication} · {item.quantity} · {item.productId}</p>)}
              <div className="flex flex-wrap gap-2"><Button variant="destructive" disabled={pendingActions.clinicalDischarge || !clinicalDischarge.dischargeSummary.trim() || !clinicalDischarge.finalDiagnosis.trim()} onClick={() => void submitClinicalDischarge()}>{pendingActions.clinicalDischarge && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingActions.clinicalDischarge ? "Initiating..." : "Initiate clinical discharge"}</Button><Button variant="outline" disabled={pendingActions.cancel || !cancelReason.trim()} onClick={() => void submitCancel()}>Cancel admission</Button></div>
              <Label>Cancellation reason<Input value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} /></Label>
            </CardContent></Card>}
            {admission.status === "discharge_initiated" && <Card><CardHeader><CardTitle>Step 2 — Final billing / HMO checkout</CardTitle></CardHeader><CardContent className="space-y-3">
              <p className="text-sm">Running bill: ₦{admission.billTotal?.toLocaleString() ?? "0"} · balance paid: ₦{admission.balancePaid.toLocaleString()} · net due: ₦{admission.netBalanceDue.toLocaleString()}</p>
              {admission.hmoOverrunFlag && <p className="text-sm text-destructive">{admission.hmoOverrunReason}</p>}
              <Label>Super-admin / manager override reason (only when settlement is intentionally waived)<Input value={checkoutOverrideReason} onChange={(event) => setCheckoutOverrideReason(event.target.value)} /></Label>
              <div className="flex gap-2"><Button disabled={pendingActions.checkout} onClick={() => void submitCheckout()}>{pendingActions.checkout && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingActions.checkout ? "Finalizing..." : "Finalize discharge"}</Button><Button variant="outline" disabled={pendingActions.cancel || !cancelReason.trim()} onClick={() => void submitCancel()}>Cancel admission</Button></div>
              <Label>Cancellation reason<Input value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} /></Label>
            </CardContent></Card>}
            {(admission.status === "discharged" || admission.status === "cancelled") && <Card><CardHeader><CardTitle>Read-only admission history</CardTitle></CardHeader><CardContent className="space-y-2 text-sm"><p>Status: <strong>{admission.status}</strong></p>{admission.dischargeSummary && <p>Discharge summary: {admission.dischargeSummary}</p>}{admission.finalDiagnosis && <p>Final diagnosis: {admission.finalDiagnosis}</p>}{admission.emergencyBypassReason && <p>Emergency bypass: {admission.emergencyBypassReason}</p>}</CardContent></Card>}
            {admission.bed.status === "cleaning" && <Button variant="outline" onClick={() => void markBedReady(admission.bed.id)}>Mark bed ready</Button>}
          </>
        )}
      </div>
    </MainLayout>
  );
}
