"use client";

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { MainLayout } from "@/components/layout/main-layout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/use-toast";
import { useInpatientStore } from "@/lib/client/stores/inpatient-store";
import { ArrowLeft, RefreshCw } from "lucide-react";

export default function RoomPage({ params }: { params: Promise<{ roomId: string }> }) {
  const resolved = use(params);
  const router = useRouter();
  const { toast } = useToast();
  const { admissions, beds, isLoaded, isLoading, error, load, transfer, observe, orderTreatment, administerTreatment, discharge } = useInpatientStore();
  const admission = admissions.find((item) => item.id === resolved.roomId || item.bed.id === resolved.roomId);
  const [transferBedId, setTransferBedId] = useState("");
  const [transferReason, setTransferReason] = useState("");
  const [observation, setObservation] = useState({ temperature: "", bloodPressure: "", pulseRate: "", respiratoryRate: "", oxygenSaturation: "", weight: "", height: "", remarks: "" });
  const [treatment, setTreatment] = useState({ description: "", medicationType: "", route: "", dosage: "", duration: "", quantity: "1" });
  const [administration, setAdministration] = useState<Record<string, { quantity: string; dose: string; route: string; site: string; notes: string }>>({});
  const [dischargeSummary, setDischargeSummary] = useState("");

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  async function submitTransfer() {
    if (!admission || !transferBedId || !transferReason.trim()) return;
    try {
      await transfer(admission.id, transferBedId, transferReason);
      setTransferReason("");
      setTransferBedId("");
      toast({ title: "Patient transferred" });
    } catch (error) {
      toast({ title: "Unable to transfer patient", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    }
  }

  async function submitObservation() {
    if (!admission) return;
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
    }
  }

  async function submitTreatment() {
    if (!admission) return;
    try {
      await orderTreatment(admission.id, {
        description: treatment.description,
        medicationType: treatment.medicationType || undefined,
        route: treatment.route || undefined,
        dosage: treatment.dosage || undefined,
        duration: treatment.duration || undefined,
        quantity: Number(treatment.quantity),
      });
      setTreatment({ description: "", medicationType: "", route: "", dosage: "", duration: "", quantity: "1" });
      toast({ title: "Treatment order created" });
    } catch (error) {
      toast({ title: "Unable to create treatment", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    }
  }

  async function submitAdministration(orderNumber: string) {
    if (!admission) return;
    const detail = administration[orderNumber] ?? { quantity: "1", dose: "", route: "", site: "", notes: "" };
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
    }
  }

  async function submitDischarge() {
    if (!admission) return;
    try {
      await discharge(admission.id, dischargeSummary);
      setDischargeSummary("");
      toast({ title: "Patient discharged", description: "Bed released and room charges posted." });
      router.push("/inpatient/patients");
    } catch (error) {
      toast({ title: "Unable to discharge patient", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <Button variant="outline" size="sm" onClick={() => router.push("/inpatient/patients")}><ArrowLeft className="mr-2 h-4 w-4" /> Back to patients</Button>
          <Button variant="outline" size="sm" onClick={() => void load(true)} disabled={isLoading}><RefreshCw className="mr-2 h-4 w-4" /> Refresh</Button>
        </div>
        {error && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{error}</p><Button variant="outline" onClick={() => void load(true)}>Retry</Button></div>}
        {isLoading && !isLoaded && <p className="text-sm text-muted-foreground">Loading admission...</p>}
        {!admission && isLoaded && !error && <Card><CardContent className="py-8 text-center text-muted-foreground">Admission or bed not found.</CardContent></Card>}
        {admission && (
          <>
            <div className="grid gap-4 md:grid-cols-3">
              <Card><CardHeader><CardTitle>Patient</CardTitle></CardHeader><CardContent className="space-y-1 text-sm"><p><strong>{admission.patientName}</strong></p><p>{admission.patientId} · {admission.age} / {admission.gender}</p><p className="text-muted-foreground">{admission.diagnosis || "No diagnosis recorded"}</p></CardContent></Card>
              <Card><CardHeader><CardTitle>Bed</CardTitle></CardHeader><CardContent className="space-y-1 text-sm"><p>{admission.bed.wardName} · Bed {admission.bed.number}</p><p>{admission.bed.type}</p><p>₦{admission.bed.dailyRate.toLocaleString()} / day</p></CardContent></Card>
              <Card><CardHeader><CardTitle>Stay and bill</CardTitle></CardHeader><CardContent className="space-y-1 text-sm"><p>Admitted {new Date(admission.admittedAt).toLocaleString()}</p><p>Doctor {admission.doctor}</p><p>Bill {admission.billNumber ?? "—"} · {admission.billStatus ?? "—"} · ₦{admission.billTotal?.toLocaleString() ?? "0"}</p></CardContent></Card>
            </div>

            <Card><CardHeader><CardTitle>Transfer</CardTitle></CardHeader><CardContent className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
              <div className="space-y-2"><Label>Destination bed</Label><Select value={transferBedId} onValueChange={setTransferBedId}><SelectTrigger><SelectValue placeholder="Choose available bed" /></SelectTrigger><SelectContent>{beds.filter((bed) => bed.status === "available").map((bed) => <SelectItem key={bed.id} value={bed.id}>{bed.wardName} · {bed.number}</SelectItem>)}</SelectContent></Select></div>
              <div className="space-y-2"><Label>Reason</Label><Input value={transferReason} onChange={(event) => setTransferReason(event.target.value)} /></div>
              <Button onClick={() => void submitTransfer()} disabled={!transferBedId || !transferReason.trim()}>Transfer</Button>
            </CardContent></Card>

            <Tabs defaultValue="observations">
              <TabsList><TabsTrigger value="observations">Observations</TabsTrigger><TabsTrigger value="treatments">Treatment orders</TabsTrigger></TabsList>
              <TabsContent value="observations" className="space-y-4 pt-4">
                <Card><CardHeader><CardTitle>Record observation</CardTitle></CardHeader><CardContent className="grid gap-3 md:grid-cols-4">
                  {([
                    ["temperature", "Temperature"], ["bloodPressure", "Blood pressure"], ["pulseRate", "Pulse"], ["respiratoryRate", "Respiratory rate"],
                    ["oxygenSaturation", "O₂ saturation"], ["weight", "Weight"], ["height", "Height"],
                  ] as const).map(([key, label]) => <div key={key} className="space-y-2"><Label>{label}</Label><Input value={observation[key]} onChange={(event) => setObservation((current) => ({ ...current, [key]: event.target.value }))} /></div>)}
                  <div className="space-y-2 md:col-span-3"><Label>Remarks</Label><Textarea value={observation.remarks} onChange={(event) => setObservation((current) => ({ ...current, remarks: event.target.value }))} /></div>
                  <Button className="self-end" onClick={() => void submitObservation()}>Record observation</Button>
                </CardContent></Card>
                <Card><CardHeader><CardTitle>Observation history</CardTitle></CardHeader><CardContent className="space-y-2">{admission.observations.map((entry) => <div key={entry.id} className="rounded border p-3 text-sm"><div className="flex justify-between"><strong>{entry.nurse}</strong><span className="text-muted-foreground">{new Date(entry.recordedAt).toLocaleString()}</span></div><p>{entry.bloodPressure ? `BP ${entry.bloodPressure}` : ""} {entry.temperature ? `· ${entry.temperature}°C` : ""} {entry.pulseRate ? `· ${entry.pulseRate} bpm` : ""}</p>{entry.remarks && <p className="text-muted-foreground">{entry.remarks}</p>}</div>)}{admission.observations.length === 0 && <p className="py-4 text-center text-muted-foreground">No observations recorded.</p>}</CardContent></Card>
              </TabsContent>
              <TabsContent value="treatments" className="space-y-4 pt-4">
                <Card><CardHeader><CardTitle>Create treatment order</CardTitle></CardHeader><CardContent className="grid gap-3 md:grid-cols-3">
                  <div className="space-y-2 md:col-span-2"><Label>Description</Label><Input value={treatment.description} onChange={(event) => setTreatment((current) => ({ ...current, description: event.target.value }))} /></div>
                  <div className="space-y-2"><Label>Quantity</Label><Input type="number" min="0.001" step="0.001" value={treatment.quantity} onChange={(event) => setTreatment((current) => ({ ...current, quantity: event.target.value }))} /></div>
                  <div className="space-y-2"><Label>Type</Label><Input value={treatment.medicationType} onChange={(event) => setTreatment((current) => ({ ...current, medicationType: event.target.value }))} /></div>
                  <div className="space-y-2"><Label>Route</Label><Input value={treatment.route} onChange={(event) => setTreatment((current) => ({ ...current, route: event.target.value }))} /></div>
                  <div className="space-y-2"><Label>Dosage</Label><Input value={treatment.dosage} onChange={(event) => setTreatment((current) => ({ ...current, dosage: event.target.value }))} /></div>
                  <div className="space-y-2 md:col-span-2"><Label>Duration</Label><Input value={treatment.duration} onChange={(event) => setTreatment((current) => ({ ...current, duration: event.target.value }))} /></div>
                  <Button className="self-end" onClick={() => void submitTreatment()} disabled={!treatment.description.trim()}>Create order</Button>
                </CardContent></Card>
                <Card><CardHeader><CardTitle>Treatment chart</CardTitle></CardHeader><CardContent className="space-y-3">
                  {admission.treatmentOrders.map((order) => {
                    const detail = administration[order.id] ?? { quantity: String(order.quantity), dose: order.dosage, route: order.route, site: "", notes: "" };
                    return <div key={order.id} className="rounded border p-3">
                      <div className="flex justify-between gap-2"><div><strong>{order.description}</strong><p className="text-sm text-muted-foreground">{order.id} · {order.quantity} · ₦{order.lineTotal.toLocaleString()} · {order.status}</p></div></div>
                      {order.status === "ordered" && <div className="mt-3 grid gap-2 md:grid-cols-5 md:items-end">
                        {(["quantity", "dose", "route", "site", "notes"] as const).map((key) => <div key={key} className="space-y-1"><Label>{key[0].toUpperCase() + key.slice(1)}</Label><Input value={detail[key]} onChange={(event) => setAdministration((current) => ({ ...current, [order.id]: { ...(current[order.id] ?? detail), [key]: event.target.value } }))} /></div>)}
                        <Button onClick={() => void submitAdministration(order.id)}>Administer</Button>
                      </div>}
                      {order.administrations.map((entry) => <p key={entry.id} className="mt-2 text-sm text-muted-foreground">Administered {entry.quantity} by {entry.administeredBy} · {new Date(entry.administeredAt).toLocaleString()}</p>)}
                    </div>;
                  })}
                  {admission.treatmentOrders.length === 0 && <p className="py-4 text-center text-muted-foreground">No treatment orders.</p>}
                </CardContent></Card>
              </TabsContent>
            </Tabs>

            <Card><CardHeader><CardTitle>Discharge</CardTitle></CardHeader><CardContent className="space-y-3"><Label>Discharge summary</Label><Textarea value={dischargeSummary} onChange={(event) => setDischargeSummary(event.target.value)} /><Button variant="destructive" disabled={!dischargeSummary.trim()} onClick={() => void submitDischarge()}>Discharge patient and release bed</Button></CardContent></Card>
          </>
        )}
      </div>
    </MainLayout>
  );
}
