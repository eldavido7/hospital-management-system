"use client";

import { useEffect, useMemo, useState } from "react";
import { ClipboardList, Loader2, RefreshCw, UserRound } from "lucide-react";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/use-toast";
import { useAuth } from "@/context/auth-context";
import { hasFeatureRole } from "@/lib/client/permissions";
import { useClinicalStore } from "@/lib/client/stores/clinical-store";
import { useVaccinationStore } from "@/lib/client/stores/vaccination-store";
import type { ClinicalVitals } from "@/lib/client/types/clinical";

const emptyVitals: ClinicalVitals = {
  bloodPressure: "",
  temperature: "",
  heartRate: "",
  respiratoryRate: "",
  oxygenSaturation: "",
  weight: "",
  height: "",
};

export default function VitalsPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const canReviewVaccinations = hasFeatureRole(user?.role, "vaccinationReview");
  const visits = useClinicalStore((state) => state.vitalsQueue);
  const isLoading = useClinicalStore((state) => state.isLoading);
  const error = useClinicalStore((state) => state.error);
  const queueLoaded = useClinicalStore((state) => state.queueLoaded.vitals);
  const loadQueue = useClinicalStore((state) => state.loadQueue);
  const recordVitals = useClinicalStore((state) => state.recordVitals);
  const vaccinationOrders = useVaccinationStore((state) => state.orders);
  const loadVaccinations = useVaccinationStore((state) => state.loadOrders);
  const reviewVaccination = useVaccinationStore((state) => state.review);
  const [vaccinationReasons, setVaccinationReasons] = useState<Record<string, string>>({});
  const [eligibilityOverrides, setEligibilityOverrides] = useState<Record<string, string>>({});
  const [activeVisitId, setActiveVisitId] = useState<string | null>(null);
  const [vitals, setVitals] = useState(emptyVitals);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingReviews, setPendingReviews] = useState<Record<string, boolean>>({});
  const [isRefreshing, setIsRefreshing] = useState(false);
  const pageSize = 5;
  const [queuePage, setQueuePage] = useState(1);
  const [vaccinationPage, setVaccinationPage] = useState(1);
  const visibleVisits = visits.slice((queuePage - 1) * pageSize, queuePage * pageSize);
  const visibleVaccinationOrders = vaccinationOrders.slice(
    (vaccinationPage - 1) * pageSize,
    vaccinationPage * pageSize,
  );

  useEffect(() => {
    if (!canReviewVaccinations) return;
    let active = true;
    void loadQueue("vitals").catch((loadError) => {
      if (active) toast({ title: "Unable to load vitals queue", description: loadError instanceof Error ? loadError.message : "Refresh and retry.", variant: "destructive" });
    });
    return () => { active = false; };
  }, [loadQueue, toast]);

  useEffect(() => {
    let active = true;
    void loadVaccinations("awaiting_review").catch((loadError) => {
      if (active) toast({
        title: "Unable to load vaccination review queue",
        description: loadError instanceof Error ? loadError.message : "Refresh and retry.",
        variant: "destructive",
      });
    });
    return () => { active = false; };
  }, [canReviewVaccinations, loadVaccinations, toast]);

  const activeVisit = visits.find((visit) => visit.id === activeVisitId) ?? null;
  const bmi = useMemo(() => {
    const weight = Number.parseFloat(vitals.weight);
    const heightMeters = Number.parseFloat(vitals.height) / 100;
    if (!Number.isFinite(weight) || !Number.isFinite(heightMeters) || weight <= 0 || heightMeters <= 0) return null;
    return Number((weight / (heightMeters * heightMeters)).toFixed(1));
  }, [vitals.height, vitals.weight]);

  function updateVital(field: keyof ClinicalVitals, value: string) {
    setVitals((current) => ({ ...current, [field]: value }));
  }

  async function submitVitals(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeVisit) return;
    setIsSubmitting(true);
    try {
      await recordVitals(activeVisit.id, vitals);
      toast({
        title: "Vitals recorded",
        description: `${activeVisit.patient.name} is now in the doctor's queue.`,
      });
      setActiveVisitId(null);
      setVitals(emptyVitals);
    } catch (submitError) {
      toast({
        title: "Unable to record vitals",
        description: submitError instanceof Error ? submitError.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function submitVaccinationReview(orderNumber: string, decision: "approve" | "deny") {
    setPendingReviews((current) => ({ ...current, [orderNumber]: true }));
    try {
      await reviewVaccination({
        orderNumber,
        decision,
        reason: vaccinationReasons[orderNumber] ?? "",
        eligibilityOverrideReason: eligibilityOverrides[orderNumber],
      });
      toast({ title: decision === "approve" ? "Vaccination approved" : "Vaccination denied" });
      await loadVaccinations("awaiting_review", true);
    } catch (reviewError) {
      toast({
        title: "Unable to save vaccination review",
        description: reviewError instanceof Error ? reviewError.message : "Please review the required details.",
        variant: "destructive",
      });
    } finally {
      setPendingReviews((current) => ({ ...current, [orderNumber]: false }));
    }
  }

  async function refreshQueue() {
    setIsRefreshing(true);
    try {
      await Promise.all([loadQueue("vitals", true), loadVaccinations("awaiting_review", true)]);
    } catch (refreshError) {
      toast({
        title: "Unable to refresh queue",
        description: refreshError instanceof Error ? refreshError.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsRefreshing(false);
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Vitals Station</h1>
          <p className="text-muted-foreground">Record patient vitals before doctor consultation.</p>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          <Card className="md:col-span-1">
            <CardHeader>
              <CardTitle>Patient Queue</CardTitle>
              <CardDescription>Authorized encounters waiting for vitals</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {isLoading && !queueLoaded ? <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading vitals queue…</div> : null}
              {error ? (
                <div className="space-y-2 text-sm text-destructive">
                  <p>{error}</p>
                  <Button variant="outline" size="sm" disabled={isRefreshing || isLoading} onClick={() => void refreshQueue()}>
                    {isRefreshing || isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                    {isRefreshing || isLoading ? "Refreshing..." : "Retry"}
                  </Button>
                </div>
              ) : null}
              {queueLoaded && visits.length === 0 && !error ? (
                <div className="py-8 text-center text-muted-foreground">
                  <ClipboardList className="mx-auto mb-2 h-12 w-12 opacity-30" />
                  <p>No patients are waiting for vitals.</p>
                </div>
              ) : null}
              {visibleVisits.map((visit) => (
                <button
                  key={visit.id}
                  type="button"
                  className={`w-full rounded-md border p-4 text-left transition-colors ${
                    activeVisitId === visit.id ? "border-primary bg-primary/5" : "hover:bg-muted"
                  }`}
                  onClick={() => {
                    setActiveVisitId(visit.id);
                    setVitals(emptyVitals);
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold">{visit.patient.name}</span>
                    <Badge variant={visit.patient.patientType === "hmo" ? "secondary" : "outline"}>
                      {visit.patient.patientType.toUpperCase()}
                    </Badge>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {visit.patient.id} · {visit.patient.gender} · {visit.id}
                  </p>
                  <p className="mt-1 line-clamp-2 text-sm">{visit.presentingComplaints || "Consultation"}</p>
                </button>
              ))}
              <PaginationControls page={queuePage} pageSize={pageSize} totalItems={visits.length} onPageChange={setQueuePage} />
            </CardContent>
          </Card>

          <Card className="md:col-span-2">
            <CardHeader>
              <CardTitle>Record Vitals</CardTitle>
              <CardDescription>
                {activeVisit ? `Recording for ${activeVisit.patient.name}` : "Select an encounter from the queue."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {!activeVisit ? (
                <div className="py-12 text-center text-muted-foreground">
                  <UserRound className="mx-auto mb-2 h-12 w-12 opacity-30" />
                  <p>Select a patient from the queue to begin.</p>
                </div>
              ) : (
                <form className="space-y-6" onSubmit={submitVitals}>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="bloodPressure">Blood Pressure (mmHg) *</Label>
                      <Input id="bloodPressure" required disabled={isSubmitting} placeholder="120/80" value={vitals.bloodPressure} onChange={(event) => updateVital("bloodPressure", event.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="temperature">Temperature (°C) *</Label>
                      <Input id="temperature" required disabled={isSubmitting} type="number" step="0.1" min="25" max="45" placeholder="36.8" value={vitals.temperature} onChange={(event) => updateVital("temperature", event.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="heartRate">Heart Rate (bpm) *</Label>
                      <Input id="heartRate" required disabled={isSubmitting} type="number" min="20" max="250" placeholder="72" value={vitals.heartRate} onChange={(event) => updateVital("heartRate", event.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="respiratoryRate">Respiratory Rate (rpm)</Label>
                      <Input id="respiratoryRate" disabled={isSubmitting} type="number" min="4" max="80" placeholder="16" value={vitals.respiratoryRate} onChange={(event) => updateVital("respiratoryRate", event.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="oxygenSaturation">Oxygen Saturation (%)</Label>
                      <Input id="oxygenSaturation" disabled={isSubmitting} type="number" min="0" max="100" step="0.1" placeholder="98" value={vitals.oxygenSaturation} onChange={(event) => updateVital("oxygenSaturation", event.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="weight">Weight (kg)</Label>
                      <Input id="weight" disabled={isSubmitting} type="number" min="0.1" max="500" step="0.1" placeholder="70" value={vitals.weight} onChange={(event) => updateVital("weight", event.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="height">Height (cm)</Label>
                      <Input id="height" disabled={isSubmitting} type="number" min="1" max="300" step="0.1" placeholder="170" value={vitals.height} onChange={(event) => updateVital("height", event.target.value)} />
                    </div>
                  </div>

                  {bmi !== null ? (
                    <div className="rounded-md bg-primary/5 p-3 text-sm">
                      BMI preview: <strong>{bmi}</strong>. The server records the calculated value with the vitals.
                    </div>
                  ) : null}
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" onClick={() => setActiveVisitId(null)} disabled={isSubmitting}>
                      Cancel
                    </Button>
                    <Button type="submit" disabled={isSubmitting}>
                      {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                      {isSubmitting ? "Saving…" : "Record Vitals"}
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>
        </div>

        {canReviewVaccinations ? <Card>
          <CardHeader>
            <CardTitle>Vaccination clinical review</CardTitle>
            <CardDescription>Eligibility exceptions require a recorded clinical override reason. Approved appointments still require payment or HMO authorization before administration.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {visibleVaccinationOrders.map((order) => (
              <article key={order.id} className="space-y-3 rounded-md border p-4">
                <div className="flex flex-wrap justify-between gap-2">
                  <div>
                    <strong>{order.patientName} · {order.patientId}</strong>
                    <p className="text-sm text-muted-foreground">{order.vaccineName} · {order.doseType} · {order.date}</p>
                    {order.eligibilityIssue ? <p className="text-sm text-amber-700">{order.eligibilityIssue}</p> : null}
                  </div>
                  <Badge variant="outline">{order.status.replaceAll("_", " ")}</Badge>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <Label>Clinical note / denial reason
                    <Input disabled={pendingReviews[order.id]} value={vaccinationReasons[order.id] ?? ""} onChange={(event) => setVaccinationReasons((current) => ({ ...current, [order.id]: event.target.value }))} placeholder="Optional clinical note" />
                  </Label>
                  {order.eligibilityIssue ? <Label>Eligibility override reason
                    <Input required disabled={pendingReviews[order.id]} value={eligibilityOverrides[order.id] ?? ""} onChange={(event) => setEligibilityOverrides((current) => ({ ...current, [order.id]: event.target.value }))} placeholder="Clinical justification required" />
                  </Label> : null}
                </div>
                <div className="flex gap-2">
                  <Button size="sm" disabled={pendingReviews[order.id]} onClick={() => void submitVaccinationReview(order.id, "approve")}>{pendingReviews[order.id] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingReviews[order.id] ? "Saving..." : "Approve"}</Button>
                  <Button size="sm" variant="destructive" disabled={pendingReviews[order.id] || !vaccinationReasons[order.id]?.trim()} onClick={() => void submitVaccinationReview(order.id, "deny")}>{pendingReviews[order.id] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingReviews[order.id] ? "Saving..." : "Deny"}</Button>
                </div>
              </article>
            ))}
            <PaginationControls page={vaccinationPage} pageSize={pageSize} totalItems={vaccinationOrders.length} onPageChange={setVaccinationPage} />
            {vaccinationOrders.length === 0 ? <p className="py-4 text-center text-muted-foreground">No vaccinations are waiting for clinical review.</p> : null}
          </CardContent>
        </Card> : null}
      </div>
    </MainLayout>
  );
}
