"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ClipboardList, Stethoscope } from "lucide-react";
import { MainLayout } from "@/components/layout/main-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { useAuth } from "@/context/auth-context";
import { useClinicalStore } from "@/lib/client/stores/clinical-store";
import { useLaboratoryStore } from "@/lib/client/stores/laboratory-store";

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
  const [resolutionReason, setResolutionReason] = useState("");
  const [patientConsent, setPatientConsent] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const activeVisit = visits.find((visit) => visit.id === activeVisitId) ?? null;

  useEffect(() => {
    void loadQueue("doctor").catch(() => undefined);
  }, [loadQueue]);

  useEffect(() => {
    void loadLabTests().catch(() => undefined);
  }, [loadLabTests]);

  useEffect(() => {
    if (!activeVisit) return;
    setDiagnosis(activeVisit.diagnosis);
    setPhysicalExamination(activeVisit.physicalExamination);
    setNotes(activeVisit.notes);
    setTreatmentPlan(activeVisit.treatmentPlan);
    setPrescriptions(activeVisit.prescriptions.join("\n"));
    setSelectedTests([]);
    setResolutionReason("");
    setPatientConsent(false);
  }, [activeVisit?.id]);

  const activeTests = useMemo(() => labTests.filter((test) => test.active), [labTests]);
  const unresolvedHmoItems = activeVisit?.labRequests.flatMap((request) =>
    request.tests
      .filter((test) => test.authorizationStatus === "rejected" && test.rejectionResolution === "unresolved")
      .map((test) => ({ ...test, requestNumber: request.id })),
  ) ?? [];

  async function submitConsultation(action: "save" | "send_to_lab" | "complete", event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!activeVisit) return;
    if (!diagnosis.trim()) {
      toast({ title: "Diagnosis required", description: "Enter a diagnosis before saving or completing the encounter.", variant: "destructive" });
      return;
    }
    setIsSubmitting(true);
    try {
      await saveConsultation(activeVisit.id, {
        diagnosis,
        physicalExamination,
        notes,
        treatmentPlan,
        prescriptions: prescriptions.split("\n").map((line) => {
          const [medication, ...instruction] = line.split(" - ");
          return { medication: medication.trim(), instructions: instruction.join(" - ").trim() };
        }).filter((item) => item.medication),
        labTestIds: action === "send_to_lab" ? selectedTests : [],
        action,
      });
      toast({
        title: action === "complete" ? "Encounter completed" : action === "send_to_lab" ? "Laboratory request submitted" : "Consultation saved",
        description: action === "complete" ? "The encounter has been closed." : "Changes were saved to the clinical record.",
      });
      if (action === "complete") setActiveVisitId(null);
    } catch (submitError) {
      toast({
        title: "Unable to save consultation",
        description: submitError instanceof Error ? submitError.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function submitAssignment() {
    if (!activeVisit || !assignmentCode.trim()) return;
    setIsSubmitting(true);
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
      setIsSubmitting(false);
    }
  }

  async function submitAuthorizationResubmission() {
    if (!activeVisit || !resolutionReason.trim()) return;
    setIsSubmitting(true);
    try {
      await resubmitVisitAuthorization(activeVisit.id, resolutionReason);
      toast({ title: "Authorization resubmitted", description: "The encounter was returned to the HMO desk." });
      setResolutionReason("");
    } catch (resubmitError) {
      toast({
        title: "Unable to resubmit authorization",
        description: resubmitError instanceof Error ? resubmitError.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function resolveDeniedItems(resolution: "cancel" | "patient_pay") {
    if (!activeVisit || !unresolvedHmoItems.length || !resolutionReason.trim()) return;
    if (resolution === "patient_pay" && !patientConsent) {
      toast({
        title: "Patient consent required",
        description: "Record the patient's consent before creating a separate patient-pay lab bill.",
        variant: "destructive",
      });
      return;
    }
    const requestNumber = unresolvedHmoItems[0].requestNumber;
    const itemIds = unresolvedHmoItems.filter((item) => item.requestNumber === requestNumber).map((item) => item.id);
    setIsSubmitting(true);
    try {
      await resolveRejectedLabItems({
        requestNumber,
        itemIds,
        resolution,
        reason: resolutionReason,
        patientConsent: resolution === "patient_pay" && patientConsent,
      });
      toast({
        title: resolution === "cancel" ? "Denied tests cancelled" : "Patient-pay request created",
        description: resolution === "cancel"
          ? "The rejected HMO tests were cancelled with an audit record."
          : "A separate cash bill was created for the tests with recorded consent.",
      });
      setResolutionReason("");
      setPatientConsent(false);
    } catch (resolutionError) {
      toast({
        title: "Unable to resolve denied tests",
        description: resolutionError instanceof Error ? resolutionError.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Doctor&apos;s Queue</h1>
          <p className="text-muted-foreground">Review authorized encounters and record consultations.</p>
        </div>

        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>Encounter Queue</CardTitle>
              <CardDescription>Assigned encounters requiring doctor review</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {isLoading && !queueLoaded ? <p className="text-sm text-muted-foreground">Loading queue…</p> : null}
              {error ? (
                <div className="space-y-2 text-sm text-destructive">
                  <p>{error}</p>
                  <Button variant="outline" size="sm" onClick={() => void loadQueue("doctor", true).catch(() => undefined)}>Retry</Button>
                </div>
              ) : null}
              {queueLoaded && visits.length === 0 && !error ? (
                <div className="py-8 text-center text-muted-foreground">
                  <ClipboardList className="mx-auto mb-2 h-12 w-12 opacity-30" />
                  <p>No encounters require review.</p>
                </div>
              ) : null}
              {visits.map((visit) => (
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
                  </section>

                  {user?.role === "manager" || user?.role === "super_admin" ? (
                    <section className="flex flex-wrap items-end gap-2 rounded-md border p-4">
                      <div className="min-w-52 flex-1 space-y-2">
                        <Label htmlFor="doctorStaffCode">Assign to doctor (staff code)</Label>
                        <Input id="doctorStaffCode" value={assignmentCode} onChange={(event) => setAssignmentCode(event.target.value)} placeholder="e.g. DOC-001" />
                      </div>
                      <Button type="button" variant="outline" disabled={isSubmitting || !assignmentCode.trim()} onClick={() => void submitAssignment()}>
                        Assign
                      </Button>
                    </section>
                  ) : null}

                  {activeVisit.workflowStatus === "authorization_denied" ? (
                    <section className="space-y-3 rounded-md border border-destructive/40 p-4">
                      <h2 className="font-semibold">Resubmit HMO authorization</h2>
                      <Textarea value={resolutionReason} onChange={(event) => setResolutionReason(event.target.value)} placeholder="Explain why authorization should be reconsidered." />
                      <Button type="button" disabled={isSubmitting || !resolutionReason.trim()} onClick={() => void submitAuthorizationResubmission()}>
                        Resubmit to HMO Desk
                      </Button>
                    </section>
                  ) : null}

                  {unresolvedHmoItems.length > 0 ? (
                    <section className="space-y-3 rounded-md border border-amber-500/40 p-4">
                      <h2 className="font-semibold">Denied HMO laboratory tests</h2>
                      <ul className="list-inside list-disc text-sm">
                        {unresolvedHmoItems.map((item) => <li key={item.id}>{item.name}</li>)}
                      </ul>
                      <Textarea value={resolutionReason} onChange={(event) => setResolutionReason(event.target.value)} placeholder="Document the clinical decision." />
                      <label className="flex items-center gap-2 text-sm">
                        <Checkbox checked={patientConsent} onCheckedChange={(checked) => setPatientConsent(checked === true)} />
                        Patient explicitly consents to a separate patient-pay bill.
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="outline" disabled={isSubmitting || !resolutionReason.trim()} onClick={() => void resolveDeniedItems("cancel")}>
                          Cancel denied tests
                        </Button>
                        <Button type="button" disabled={isSubmitting || !resolutionReason.trim() || !patientConsent} onClick={() => void resolveDeniedItems("patient_pay")}>
                          Create separate patient-pay bill
                        </Button>
                      </div>
                    </section>
                  ) : null}

                  <form className="space-y-4" onSubmit={(event) => void submitConsultation("save", event)}>
                    <div className="space-y-2">
                      <Label htmlFor="diagnosis">Diagnosis *</Label>
                      <Textarea id="diagnosis" required value={diagnosis} onChange={(event) => setDiagnosis(event.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="physicalExamination">Physical examination</Label>
                      <Textarea id="physicalExamination" value={physicalExamination} onChange={(event) => setPhysicalExamination(event.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="treatmentPlan">Treatment plan</Label>
                      <Textarea id="treatmentPlan" value={treatmentPlan} onChange={(event) => setTreatmentPlan(event.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="prescriptions">Prescriptions (one per line; optional instructions after “ - ”)</Label>
                      <Textarea id="prescriptions" value={prescriptions} onChange={(event) => setPrescriptions(event.target.value)} placeholder="Medicine name - dose and schedule" />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="clinicalNotes">Consultation notes</Label>
                      <Textarea id="clinicalNotes" value={notes} onChange={(event) => setNotes(event.target.value)} />
                    </div>

                    <section className="space-y-3 rounded-md border p-4">
                      <div>
                        <h2 className="font-semibold">Laboratory orders</h2>
                        <p className="text-sm text-muted-foreground">Cash orders require payment; HMO orders require pre-authorization.</p>
                      </div>
                      {!labTestsLoaded ? (
                        <div className="space-y-2 text-sm text-destructive">
                          <p>{labError || "Laboratory catalog is loading or unavailable."}</p>
                          <Button type="button" variant="outline" size="sm" onClick={() => void loadLabTests(true).catch(() => undefined)}>Retry catalog</Button>
                        </div>
                      ) : (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {activeTests.map((test) => (
                            <label key={test.id} className="flex items-start gap-2 rounded border p-2 text-sm">
                              <Checkbox
                                checked={selectedTests.includes(test.id)}
                                onCheckedChange={(checked) => setSelectedTests((current) =>
                                  checked === true
                                    ? [...current, test.id]
                                    : current.filter((testId) => testId !== test.id),
                                )}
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
                      <Button type="submit" variant="outline" disabled={isSubmitting || activeVisit.workflowStatus !== "in_progress"}>
                        Save consultation
                      </Button>
                      <Button type="button" variant="secondary" disabled={isSubmitting || !selectedTests.length || activeVisit.workflowStatus !== "in_progress"} onClick={() => void submitConsultation("send_to_lab")}>
                        Send selected tests
                      </Button>
                      <Button type="button" disabled={isSubmitting || activeVisit.workflowStatus !== "in_progress"} onClick={() => void submitConsultation("complete")}>
                        Complete encounter
                      </Button>
                    </div>
                  </form>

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
