"use client";

import { useEffect, useMemo, useState } from "react";
import { ClipboardList, Loader2, RefreshCw, Stethoscope } from "lucide-react";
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
import { useAuth } from "@/context/auth-context";
import OrderAdmissionDialog from "@/components/order-admission-dialog";
import { PatientCareStatusBadge } from "@/components/patient-care-status-badge";
import { useClinicalStore } from "@/lib/client/stores/clinical-store";
import { useLaboratoryStore } from "@/lib/client/stores/laboratory-store";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default function DoctorQueuePage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const visits = useClinicalStore((state) => state.doctorQueue);
  const queueLoaded = useClinicalStore((state) => state.queueLoaded.doctor);
  const isLoading = useClinicalStore((state) => state.isLoading);
  const error = useClinicalStore((state) => state.error);
  const loadQueue = useClinicalStore((state) => state.loadQueue);
  const saveConsultation = useClinicalStore((state) => state.saveConsultation);
  const assignVisit = useClinicalStore((state) => state.assignVisit);
  const resubmitVisitAuthorization = useClinicalStore((state) => state.resubmitVisitAuthorization);
  const resolveDeniedVisit = useClinicalStore((state) => state.resolveDeniedVisit);
  const resolveRejectedLabItems = useClinicalStore((state) => state.resolveRejectedLabItems);
  const labTests = useLaboratoryStore((state) => state.tests);
  const labTestsLoaded = useLaboratoryStore((state) => state.testsLoaded);
  const labError = useLaboratoryStore((state) => state.error);
  const loadLabTests = useLaboratoryStore((state) => state.loadTests);
  const [activeVisitId, setActiveVisitId] = useState<string | null>(null);
  const [diagnosis, setDiagnosis] = useState("");
  const [physicalExamination, setPhysicalExamination] = useState("");
  const [notes, setNotes] = useState("");
  const [treatmentPlan, setTreatmentPlan] = useState("");
  const [prescriptions, setPrescriptions] = useState("");
  const [selectedTests, setSelectedTests] = useState<string[]>([]);
  const [assignmentCode, setAssignmentCode] = useState("");
  const [authorizationReason, setAuthorizationReason] = useState("");
  const [patientPayReason, setPatientPayReason] = useState("Patient chose private payment after HMO denial");
  const [cancellationReason, setCancellationReason] = useState("HMO denied - patient declined cash payment");
  const [patientConsent, setPatientConsent] = useState(false);
  const [selectedLabItemIds, setSelectedLabItemIds] = useState<string[]>([]);
  const [submittingAction, setSubmittingAction] = useState<string | null>(null);
  const isSubmitting = submittingAction !== null;
  const [isRetryingCatalog, setIsRetryingCatalog] = useState(false);
  const [page, setPage] = useState(1);
  const [queueTab, setQueueTab] = useState<"waiting" | "in_progress" | "completed" | "auto_closed">("waiting");
  const pageSize = 5;
  const activeVisit = visits.find((visit) => visit.id === activeVisitId) ?? null;
  const canAssign = ["doctor", "manager", "super_admin"].includes(user?.role ?? "");
  const tabVisits = visits.filter((visit) => {
    if (queueTab === "waiting") return ["in_progress", "authorization_denied"].includes(visit.workflowStatus) && !visit.autoClosedReason;
    if (queueTab === "in_progress") return visit.workflowStatus === "ongoing_treatment" && !visit.autoClosedReason;
    if (queueTab === "completed") return ["completed", "admission_pending", "admitted"].includes(visit.workflowStatus) && !visit.autoClosedReason;
    return Boolean(visit.autoClosedReason);
  });
  const visibleVisits = tabVisits.slice((page - 1) * pageSize, page * pageSize);
  const canEditConsultation = activeVisit?.workflowStatus === "in_progress" && activeVisit.doctorReviewRequired;
  const prescriptionItems = useMemo(() => prescriptions.split("\n").map((line) => {
    const [medication, ...instruction] = line.split(" - ");
    return { medication: medication.trim(), instructions: instruction.join(" - ").trim() };
  }).filter((item) => item.medication), [prescriptions]);
  const consultationAction = selectedTests.length
    ? "send_to_lab"
    : prescriptionItems.length
      ? "send_to_pharmacy"
      : "complete";

  useEffect(() => {
    let active = true;
    void loadQueue("doctor").catch((loadError) => {
      if (active) toast({ title: "Unable to load doctor queue", description: loadError instanceof Error ? loadError.message : "Refresh and retry.", variant: "destructive" });
    });
    return () => { active = false; };
  }, [loadQueue, toast]);

  useEffect(() => {
    let active = true;
    void loadLabTests().catch((loadError) => {
      if (active) toast({ title: "Unable to load laboratory catalog", description: loadError instanceof Error ? loadError.message : "Refresh and retry.", variant: "destructive" });
    });
    return () => { active = false; };
  }, [loadLabTests, toast]);

  useEffect(() => {
    if (!activeVisit) return;
    setDiagnosis(activeVisit.diagnosis);
    setPhysicalExamination(activeVisit.physicalExamination);
    setNotes(activeVisit.notes);
    setTreatmentPlan(activeVisit.treatmentPlan);
    setPrescriptions(activeVisit.prescriptions.join("\n"));
    setSelectedTests([]);
    setAuthorizationReason("");
    setPatientPayReason("Patient chose private payment after HMO denial");
    setCancellationReason("HMO denied - patient declined cash payment");
    setPatientConsent(false);
    setSelectedLabItemIds([]);
  }, [activeVisit?.id]);

  const activeTests = useMemo(() => labTests.filter((test) => test.active), [labTests]);
  const unresolvedLabGroups = activeVisit?.labRequests.map((request) => ({
    requestNumber: request.id,
    tests: request.tests.filter((test) =>
      test.authorizationStatus === "rejected" && test.rejectionResolution === "unresolved",
    ),
  })).filter((group) => group.tests.length > 0) ?? [];

  async function retryLabCatalog() {
    setIsRetryingCatalog(true);
    try {
      await loadLabTests(true);
    } catch (catalogError) {
      toast({
        title: "Unable to load laboratory catalog",
        description: catalogError instanceof Error ? catalogError.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setIsRetryingCatalog(false);
    }
  }

  async function submitConsultation(action: "send_to_lab" | "send_to_pharmacy" | "complete") {
    if (!activeVisit) return;
    if (!diagnosis.trim()) {
      toast({ title: "Diagnosis required", description: "Enter a diagnosis before saving or completing the encounter.", variant: "destructive" });
      return;
    }
    setSubmittingAction("consultation");
    try {
      await saveConsultation(activeVisit.id, {
        diagnosis,
        physicalExamination,
        notes,
        treatmentPlan,
        prescriptions: action === "send_to_lab" ? [] : prescriptionItems,
        labTestIds: action === "send_to_lab" ? selectedTests : [],
        action,
      });
      toast({
        title: action === "complete"
          ? "Encounter completed"
          : action === "send_to_lab"
            ? "Laboratory request submitted"
            : "Prescription sent to Pharmacy",
        description: action === "complete"
          ? "The encounter has been closed and saved to the clinical record."
          : action === "send_to_lab"
            ? "The consultation notes and laboratory request were saved."
            : "The consultation and prescription were saved for Pharmacy.",
      });
      setActiveVisitId(null);
    } catch (submitError) {
      toast({
        title: "Unable to save consultation",
        description: submitError instanceof Error ? submitError.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  async function submitAssignment() {
    if (!activeVisit || !assignmentCode.trim()) return;
    setSubmittingAction("assignment");
    try {
      await assignVisit(activeVisit.id, assignmentCode.trim());
      toast({ title: "Encounter assigned", description: `Assigned to ${assignmentCode.trim()}.` });
      setAssignmentCode("");
    } catch (assignmentError) {
      toast({
        title: "Unable to assign encounter",
        description: assignmentError instanceof Error ? assignmentError.message : "Please check the staff code.",
        variant: "destructive",
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  async function submitAuthorizationResubmission() {
    if (!activeVisit || !authorizationReason.trim()) return;
    setSubmittingAction("authorization");
    try {
      await resubmitVisitAuthorization(activeVisit.id, authorizationReason);
      toast({ title: "Authorization resubmitted", description: "The encounter was returned to the HMO desk." });
      setAuthorizationReason("");
    } catch (resubmitError) {
      toast({
        title: "Unable to resubmit authorization",
        description: resubmitError instanceof Error ? resubmitError.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  async function resolveDeniedVisitSession(resolution: "cancel" | "patient_pay") {
    if (!activeVisit) return;
    const reason = resolution === "patient_pay" ? patientPayReason : cancellationReason;
    if (!reason.trim()) return;
    if (resolution === "patient_pay" && !patientConsent) {
      toast({
        title: "Patient consent required",
        description: "Record the patient's consent before converting this visit to patient-pay.",
        variant: "destructive",
      });
      return;
    }
    setSubmittingAction(resolution === "cancel" ? "visit_cancel" : "visit_patient_pay");
    try {
      await resolveDeniedVisit(activeVisit.id, {
        resolution,
        reason,
        patientConsent: resolution === "patient_pay" && patientConsent,
      });
      toast({
        title: resolution === "cancel" ? "Denied visit cancelled" : "Visit converted to patient-pay",
        description: resolution === "cancel"
          ? "The visit was cancelled with the HMO denial reason recorded."
          : "The consultation bill is ready at Cash Point; the patient's HMO profile remains unchanged.",
      });
      setPatientPayReason("Patient chose private payment after HMO denial");
      setCancellationReason("HMO denied - patient declined cash payment");
      setPatientConsent(false);
    } catch (resolutionError) {
      toast({
        title: "Unable to resolve denied visit",
        description: resolutionError instanceof Error ? resolutionError.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  async function resolveDeniedItems(
    requestNumber: string,
    itemIds: string[],
    resolution: "cancel" | "patient_pay",
  ) {
    const reason = resolution === "patient_pay" ? patientPayReason : cancellationReason;
    if (!activeVisit || !itemIds.length || !reason.trim()) return;
    if (resolution === "patient_pay" && !patientConsent) {
      toast({
        title: "Patient consent required",
        description: "Record the patient's consent before creating a separate patient-pay lab bill.",
        variant: "destructive",
      });
      return;
    }
    setSubmittingAction(resolution === "cancel" ? "resolve_cancel" : "resolve_patient_pay");
    try {
      await resolveRejectedLabItems({
        requestNumber,
        itemIds,
        resolution,
        reason,
        patientConsent: resolution === "patient_pay" && patientConsent,
      });
      setSelectedLabItemIds((current) => current.filter((id) => !itemIds.includes(id)));
      toast({
        title: resolution === "cancel" ? "Denied tests cancelled" : "Patient-pay request created",
        description: resolution === "cancel"
          ? "The rejected HMO tests were cancelled with an audit record."
          : "A separate cash bill was created for the selected tests with recorded consent.",
      });
      setPatientPayReason("Patient chose private payment after HMO denial");
      setCancellationReason("HMO denied - patient declined cash payment");
      setPatientConsent(false);
    } catch (resolutionError) {
      toast({
        title: "Unable to resolve denied tests",
        description: resolutionError instanceof Error ? resolutionError.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
          <h1 className="text-3xl font-bold tracking-tight">Doctor&apos;s Queue</h1>
          <p className="text-muted-foreground">Review authorized encounters and record consultations.</p>
          </div>
          <Button variant="outline" disabled={isLoading} onClick={() => void loadQueue("doctor", true).then(() => toast({ title: "Doctor queue refreshed" })).catch((refreshError) => toast({ title: "Unable to refresh queue", description: refreshError instanceof Error ? refreshError.message : "Please retry.", variant: "destructive" }))}>
            {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isLoading ? "Refreshing..." : "Refresh queue"}
          </Button>
        </div>

        <Tabs value={queueTab} onValueChange={(value) => { setQueueTab(value as typeof queueTab); setPage(1); setActiveVisitId(null); }}>
          <TabsList className="grid w-full grid-cols-2 md:w-[36rem] md:grid-cols-4">
            <TabsTrigger value="waiting">Waiting</TabsTrigger>
            <TabsTrigger value="in_progress">In Progress</TabsTrigger>
            <TabsTrigger value="completed">Completed / Admitted</TabsTrigger>
            <TabsTrigger value="auto_closed">Auto-Closed</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>Encounter Queue</CardTitle>
              <CardDescription>Assigned encounters requiring doctor review</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {isLoading && !queueLoaded ? <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading queue…</div> : null}
              {error ? (
                <div className="space-y-2 text-sm text-destructive">
                  <p>{error}</p>
                  <Button variant="outline" size="sm" disabled={isLoading} onClick={() => void loadQueue("doctor", true).catch((retryError) => toast({ title: "Unable to refresh queue", description: retryError instanceof Error ? retryError.message : "Please retry.", variant: "destructive" }))}>{isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isLoading ? "Retrying..." : "Retry"}</Button>
                </div>
              ) : null}
              {queueLoaded && tabVisits.length === 0 && !error ? (
                <div className="py-8 text-center text-muted-foreground">
                  <ClipboardList className="mx-auto mb-2 h-12 w-12 opacity-30" />
                  <p>No encounters in this queue.</p>
                </div>
              ) : null}
              {visibleVisits.map((visit) => (
                <button
                  type="button"
                  key={visit.id}
                  onClick={() => setActiveVisitId(visit.id)}
                  className={`w-full rounded-md border p-4 text-left ${
                    activeVisitId === visit.id ? "border-primary bg-primary/5" : "hover:bg-muted"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold">{visit.patient.name}</span>
                    <Badge variant={visit.workflowStatus === "authorization_denied" ? "destructive" : "secondary"}>
                      {visit.workflowStatus.replaceAll("_", " ")}
                    </Badge>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {visit.patient.id} · {visit.id} · {visit.patient.patientType.toUpperCase()}
                  </p>
                  <p className="mt-1 line-clamp-2 text-sm">{visit.presentingComplaints || "Consultation"}</p>
                </button>
              ))}
              <PaginationControls page={page} pageSize={pageSize} totalItems={tabVisits.length} onPageChange={setPage} />
            </CardContent>
          </Card>

          <Card className="xl:col-span-2">
            <CardHeader>
              <CardTitle>{activeVisit ? `Encounter ${activeVisit.id}` : "Consultation"}</CardTitle>
              <CardDescription>{activeVisit ? `${activeVisit.patient.name} · ${activeVisit.patient.id}` : "Select an encounter to review."}</CardDescription>
            </CardHeader>
            <CardContent>
              {!activeVisit ? (
                <div className="py-12 text-center text-muted-foreground">
                  <Stethoscope className="mx-auto mb-2 h-12 w-12 opacity-30" />
                  <p>Choose an encounter from the queue.</p>
                </div>
              ) : (
                <div className="space-y-6">
                  <section className="rounded-md border p-4">
                    <h2 className="font-semibold">Encounter summary</h2>
                    <p className="mt-2 text-sm"><strong>Presenting complaint:</strong> {activeVisit.presentingComplaints || "Not recorded"}</p>
                    <p className="mt-1 text-sm"><strong>History:</strong> {activeVisit.historyOfComplaints || "Not recorded"}</p>
                    <p className="mt-1 text-sm"><strong>Vitals:</strong> {activeVisit.vitals.bloodPressure || "Not recorded"} · {activeVisit.vitals.temperature || "—"} · {activeVisit.vitals.heartRate || "—"}</p>
                    <p className="mt-1 text-sm"><strong>Allergies:</strong> {Array.isArray(activeVisit.patient.allergies) ? activeVisit.patient.allergies.join(", ") || "None recorded" : "See patient record"}</p>
                    {activeVisit.authorizationReason ? <p className="mt-2 text-sm text-destructive"><strong>HMO response:</strong> {activeVisit.authorizationReason}</p> : null}
                    {activeVisit.autoClosedReason && (
                      <Badge variant="secondary" className="mt-2">
                        Auto-Closed / Expired
                      </Badge>
                    )}
                    {activeVisit.careStatus && <PatientCareStatusBadge status={activeVisit.careStatus} />}
                  </section>

                  {activeVisit.assignmentChanges.length > 0 && (
                    <section className="space-y-2 rounded-md border p-4">
                      <h2 className="font-semibold">Assignment History</h2>
                      {activeVisit.assignmentChanges.map((change) => (
                        <div key={change.id} className="rounded bg-muted/40 p-3 text-sm">
                          <p>
                            {change.fromDoctorId ?? "Unassigned"} →{" "}
                            {change.toDoctorId ?? "Unassigned"}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {change.actor} ({change.actorCode}) ·{" "}
                            {new Date(change.createdAt).toLocaleString()}
                          </p>
                          {change.reason && (
                            <p className="text-xs text-muted-foreground">
                              Reason: {change.reason}
                            </p>
                          )}
                        </div>
                      ))}
                    </section>
                  )}

                  {canAssign ? (
                    <section className="flex flex-wrap items-end gap-2 rounded-md border p-4">
                      <div className="min-w-52 flex-1 space-y-2">
                        <Label htmlFor="doctorStaffCode">Assign to doctor (staff code)</Label>
                        <Input id="doctorStaffCode" disabled={isSubmitting} value={assignmentCode} onChange={(event) => setAssignmentCode(event.target.value)} placeholder="e.g. DOC-001" />
                      </div>
                      <Button type="button" variant="outline" disabled={isSubmitting || !assignmentCode.trim() || !["awaiting_vitals", "in_progress"].includes(activeVisit.workflowStatus)} onClick={() => void submitAssignment()}>
                        {submittingAction === "assignment" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        {submittingAction === "assignment" ? "Assigning..." : "Assign"}
                      </Button>
                    </section>
                  ) : null}

                  {activeVisit.workflowStatus === "authorization_denied" ? (
                    <section className="space-y-3 rounded-md border border-destructive/40 p-4">
                      <h2 className="font-semibold">Resubmit HMO authorization</h2>
                      <Textarea disabled={isSubmitting} value={authorizationReason} onChange={(event) => setAuthorizationReason(event.target.value)} placeholder="Explain why authorization should be reconsidered." />
                      <Button type="button" disabled={isSubmitting || !authorizationReason.trim()} onClick={() => void submitAuthorizationResubmission()}>
                        {submittingAction === "authorization" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        {submittingAction === "authorization" ? "Resubmitting..." : "Resubmit to HMO Desk"}
                      </Button>
                      <div className="space-y-3 border-t pt-3">
                        <h3 className="font-medium">Resolve HMO denial</h3>
                        <Label htmlFor="visitPatientPayReason">Reason for private payment</Label>
                        <Textarea id="visitPatientPayReason" disabled={isSubmitting} value={patientPayReason} onChange={(event) => setPatientPayReason(event.target.value)} />
                        <label className="flex items-center gap-2 text-sm">
                          <Checkbox disabled={isSubmitting} checked={patientConsent} onCheckedChange={(checked) => setPatientConsent(checked === true)} />
                          Patient/representative consented to private cash payment
                        </label>
                        <div className="space-y-2">
                          <Label htmlFor="visitCancellationReason">Cancellation reason</Label>
                          <Textarea id="visitCancellationReason" disabled={isSubmitting} value={cancellationReason} onChange={(event) => setCancellationReason(event.target.value)} />
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button type="button" disabled={isSubmitting || !patientPayReason.trim() || !patientConsent} onClick={() => void resolveDeniedVisitSession("patient_pay")}>
                            {submittingAction === "visit_patient_pay" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            {submittingAction === "visit_patient_pay" ? "Converting..." : "Convert visit to cash"}
                          </Button>
                          <Button type="button" variant="outline" disabled={isSubmitting || !cancellationReason.trim()} onClick={() => void resolveDeniedVisitSession("cancel")}>
                            {submittingAction === "visit_cancel" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            {submittingAction === "visit_cancel" ? "Cancelling..." : "Decline cash and cancel visit"}
                          </Button>
                        </div>
                      </div>
                    </section>
                  ) : null}

                  {unresolvedLabGroups.length > 0 ? (
                    <section className="space-y-3 rounded-md border border-amber-500/40 p-4">
                      <h2 className="font-semibold">Denied HMO laboratory tests</h2>
                      {unresolvedLabGroups.map((group) => {
                        const selectedItemIds = group.tests
                          .filter((test) => selectedLabItemIds.includes(test.id))
                          .map((test) => test.id);
                        return (
                          <div key={group.requestNumber} className="space-y-2 rounded-md border p-3">
                            {group.tests.map((item) => (
                              <label key={item.id} className="flex items-center gap-2 text-sm">
                                <Checkbox
                                  disabled={isSubmitting}
                                  checked={selectedLabItemIds.includes(item.id)}
                                  onCheckedChange={(checked) => setSelectedLabItemIds((current) =>
                                    checked === true
                                      ? [...current, item.id]
                                      : current.filter((id) => id !== item.id),
                                  )}
                                />
                                {item.name}
                              </label>
                            ))}
                            <div className="space-y-2">
                              <Label htmlFor={`labPatientPayReason-${group.requestNumber}`}>Reason for private payment</Label>
                              <Textarea id={`labPatientPayReason-${group.requestNumber}`} disabled={isSubmitting} value={patientPayReason} onChange={(event) => setPatientPayReason(event.target.value)} />
                              <Label htmlFor={`labCancellationReason-${group.requestNumber}`}>Cancellation reason</Label>
                              <Textarea id={`labCancellationReason-${group.requestNumber}`} disabled={isSubmitting} value={cancellationReason} onChange={(event) => setCancellationReason(event.target.value)} />
                            </div>
                            <label className="flex items-center gap-2 text-sm">
                              <Checkbox disabled={isSubmitting} checked={patientConsent} onCheckedChange={(checked) => setPatientConsent(checked === true)} />
                              Patient/representative consented to private cash payment
                            </label>
                            <div className="flex flex-wrap gap-2">
                              <Button type="button" variant="outline" disabled={isSubmitting || selectedItemIds.length === 0 || !cancellationReason.trim()} onClick={() => void resolveDeniedItems(group.requestNumber, selectedItemIds, "cancel")}>
                                {submittingAction === "resolve_cancel" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                {submittingAction === "resolve_cancel" ? "Cancelling..." : "Cancel selected tests"}
                              </Button>
                              <Button type="button" disabled={isSubmitting || selectedItemIds.length === 0 || !patientPayReason.trim() || !patientConsent} onClick={() => void resolveDeniedItems(group.requestNumber, selectedItemIds, "patient_pay")}>
                                {submittingAction === "resolve_patient_pay" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                {submittingAction === "resolve_patient_pay" ? "Creating bill..." : "Convert selected to patient-pay"}
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </section>
                  ) : null}

                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="diagnosis">Diagnosis *</Label>
                      <Textarea id="diagnosis" required disabled={!canEditConsultation || isSubmitting} value={diagnosis} onChange={(event) => setDiagnosis(event.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="physicalExamination">Physical examination</Label>
                      <Textarea id="physicalExamination" disabled={!canEditConsultation || isSubmitting} value={physicalExamination} onChange={(event) => setPhysicalExamination(event.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="treatmentPlan">Treatment plan</Label>
                      <Textarea id="treatmentPlan" disabled={!canEditConsultation || isSubmitting} value={treatmentPlan} onChange={(event) => setTreatmentPlan(event.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="prescriptions">Prescriptions (one per line; optional instructions after “ - ”)</Label>
                      <Textarea id="prescriptions" disabled={!canEditConsultation || isSubmitting || selectedTests.length > 0} value={prescriptions} onChange={(event) => setPrescriptions(event.target.value)} placeholder="Medicine name - dose and schedule" />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="clinicalNotes">Consultation notes</Label>
                      <Textarea id="clinicalNotes" disabled={!canEditConsultation || isSubmitting} value={notes} onChange={(event) => setNotes(event.target.value)} />
                    </div>

                    <section className="space-y-3 rounded-md border p-4">
                      <div>
                        <h2 className="font-semibold">Laboratory orders</h2>
                        <p className="text-sm text-muted-foreground">Cash orders require payment; HMO orders require pre-authorization.</p>
                      </div>
                      {!labTestsLoaded ? (
                        <div className="space-y-2 text-sm text-destructive">
                          <p>{labError || "Laboratory catalog is loading or unavailable."}</p>
                          <Button type="button" variant="outline" size="sm" disabled={isRetryingCatalog} onClick={() => void retryLabCatalog()}>{isRetryingCatalog && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isRetryingCatalog ? "Retrying..." : "Retry catalog"}</Button>
                        </div>
                      ) : (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {activeTests.map((test) => (
                            <label key={test.id} className="flex items-start gap-2 rounded border p-2 text-sm">
                              <Checkbox
                                checked={selectedTests.includes(test.id)}
                                disabled={!canEditConsultation || isSubmitting}
                                onCheckedChange={(checked) => {
                                  if (checked === true && prescriptionItems.length > 0) {
                                    toast({
                                      title: "Choose one handoff",
                                      description: "Clear the prescription before selecting laboratory tests.",
                                      variant: "destructive",
                                    });
                                    return;
                                  }
                                  setSelectedTests((current) => checked === true
                                    ? [...current, test.id]
                                    : current.filter((testId) => testId !== test.id));
                                }}
                              />
                              <span>{test.name} · {test.price.toLocaleString()}</span>
                            </label>
                          ))}
                          {activeTests.length === 0 ? <p className="text-sm text-muted-foreground">No active tests available.</p> : null}
                        </div>
                      )}
                    </section>

                    {activeVisit.labRequests.length ? (
                      <section className="space-y-2 rounded-md border p-4">
                        <h2 className="font-semibold">Existing laboratory work</h2>
                        {activeVisit.labRequests.map((request) => (
                          <div key={request.id} className="text-sm">
                            <div className="flex flex-wrap items-center gap-2">
                              <strong>{request.id}</strong>
                              <Badge variant="outline">{request.status.replaceAll("_", " ")}</Badge>
                              {request.billId ? <span>Bill {request.billId}</span> : null}
                            </div>
                            <p>{request.tests.map((test) => test.name).join(", ")}</p>
                            {request.tests.some((test) => test.result) ? (
                              <p className="text-muted-foreground">
                                Results: {request.tests.filter((test) => test.result).map((test) => `${test.name}: ${test.result}`).join(" · ")}
                              </p>
                            ) : null}
                          </div>
                        ))}
                      </section>
                    ) : null}

                    <div className="flex flex-wrap justify-end gap-2">
                      {activeVisit.careStatus ? (
                        <PatientCareStatusBadge status={activeVisit.careStatus} />
                      ) : (
                        <OrderAdmissionDialog
                          patientId={activeVisit.patient.id}
                          patientName={activeVisit.patient.name}
                          visitNumber={activeVisit.id}
                          encounterDocumentation={{ diagnosis, physicalExamination, notes, treatmentPlan }}
                          disabled={!canEditConsultation || isSubmitting}
                        />
                      )}
                      <Button type="button" disabled={isSubmitting || !canEditConsultation} onClick={() => void submitConsultation(consultationAction)}>
                        {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                        {isSubmitting
                          ? consultationAction === "complete"
                            ? "Completing encounter…"
                            : consultationAction === "send_to_lab"
                              ? "Sending to Lab…"
                              : "Sending to Pharmacy…"
                          : consultationAction === "complete"
                            ? "Complete encounter"
                            : consultationAction === "send_to_lab"
                              ? "Send selected tests to Lab"
                              : "Send prescription to Pharmacy"}
                      </Button>
                    </div>
                  </div>

                  {activeVisit.clinicalNotes.length ? (
                    <section className="space-y-2 border-t pt-4">
                      <h2 className="font-semibold">Prior clinical notes</h2>
                      {activeVisit.clinicalNotes.map((note) => (
                        <div key={note.id} className="rounded border p-3 text-sm">
                          <div className="flex flex-wrap justify-between gap-2">
                            <strong>{note.diagnosis}</strong>
                            <span className="text-muted-foreground">{note.authoredBy} · {new Date(note.createdAt).toLocaleString()}</span>
                          </div>
                          {note.notes ? <p className="mt-2">{note.notes}</p> : null}
                        </div>
                      ))}
                    </section>
                  ) : null}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </MainLayout>
  );
}
