"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardList, FlaskConical, Plus, Search } from "lucide-react";
import { MainLayout } from "@/components/layout/main-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { useAuth } from "@/context/auth-context";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import { useLaboratoryStore } from "@/lib/client/stores/laboratory-store";
import { usePatientStore } from "@/lib/client/stores/patient-store";
import type { LabRequestDto } from "@/lib/client/types/laboratory";
import type { PatientSearchResult } from "@/lib/client/stores/patient-store";

type ResultDraft = { value: string; notes: string; parameters: Record<string, string> };

const requestStatuses: { value: string; label: string }[] = [
  { value: "all", label: "All requests" },
  { value: "awaiting_payment", label: "Awaiting payment" },
  { value: "awaiting_authorization", label: "Awaiting HMO authorization" },
  { value: "authorization_denied", label: "Authorization denied" },
  { value: "authorized", label: "Ready for work" },
  { value: "in_progress", label: "In progress" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

export default function LaboratoryPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { toast } = useToast();
  const tests = useLaboratoryStore((state) => state.tests);
  const testsLoaded = useLaboratoryStore((state) => state.testsLoaded);
  const requests = useLaboratoryStore((state) => state.requests);
  const requestsLoadedKey = useLaboratoryStore((state) => state.requestsLoadedKey);
  const total = useLaboratoryStore((state) => state.requestTotal);
  const isLoading = useLaboratoryStore((state) => state.isLoading);
  const error = useLaboratoryStore((state) => state.error);
  const loadTests = useLaboratoryStore((state) => state.loadTests);
  const loadRequests = useLaboratoryStore((state) => state.loadRequests);
  const createRequest = useLaboratoryStore((state) => state.createRequest);
  const startWork = useLaboratoryStore((state) => state.startWork);
  const enterResults = useLaboratoryStore((state) => state.enterResults);
  const amendResult = useLaboratoryStore((state) => state.amendResult);
  const searchPatientsPage = usePatientStore((state) => state.searchPatientsPage);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedSearch(search);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [patientSearch, setPatientSearch] = useState("");
  const debouncedPatientSearch = useDebouncedSearch(patientSearch);
  const [patientResults, setPatientResults] = useState<PatientSearchResult[]>([]);
  const [patientSearchLoading, setPatientSearchLoading] = useState(false);
  const [selectedPatient, setSelectedPatient] = useState<PatientSearchResult | null>(null);
  const [selectedTestIds, setSelectedTestIds] = useState<string[]>([]);
  const [orderNotes, setOrderNotes] = useState("");
  const [resultDrafts, setResultDrafts] = useState<Record<string, ResultDraft>>({});
  const [resultNotes, setResultNotes] = useState("");
  const [amendmentItem, setAmendmentItem] = useState<string | null>(null);
  const [amendmentParameter, setAmendmentParameter] = useState("");
  const [correctedValue, setCorrectedValue] = useState("");
  const [amendmentReason, setAmendmentReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isManager = user?.role === "manager" || user?.role === "super_admin";
  const canCreateOrder = user?.role === "lab" || isManager;

  useEffect(() => {
    void loadTests().catch(() => undefined);
  }, [loadTests]);

  useEffect(() => {
    const status = statusFilter === "all" ? undefined : statusFilter as LabRequestDto["status"];
    const searchTerm = debouncedSearch.trim().length >= 3 ? debouncedSearch.trim() : undefined;
    void loadRequests({ status, search: searchTerm, page: currentPage, pageSize: 100 }).catch(() => undefined);
  }, [currentPage, debouncedSearch, loadRequests, statusFilter]);

  useEffect(() => {
    if (debouncedPatientSearch.trim().length < 3 || selectedPatient) {
      setPatientResults([]);
      return;
    }
    let active = true;
    setPatientSearchLoading(true);
    void searchPatientsPage(debouncedPatientSearch, "name", 1, 10)
      .then((result) => {
        if (active) setPatientResults(result.patients);
      })
      .catch(() => {
        if (active) setPatientResults([]);
      })
      .finally(() => {
        if (active) setPatientSearchLoading(false);
      });
    return () => {
      active = false;
    };
  }, [debouncedPatientSearch, searchPatientsPage, selectedPatient]);

  const activeTests = useMemo(() => tests.filter((test) => test.active), [tests]);
  const selectedRequest = requests.find((request) => request.id === selectedRequestId) ?? null;
  const approvedItems = selectedRequest?.tests.filter((test) =>
    test.authorizationStatus === "approved" || test.authorizationStatus === "not_required",
  ) ?? [];
  const requestParams = new URLSearchParams();
  if (statusFilter !== "all") requestParams.set("status", statusFilter);
  if (debouncedSearch.trim().length >= 3) requestParams.set("search", debouncedSearch.trim());
  requestParams.set("page", String(currentPage));
  requestParams.set("pageSize", "100");
  const currentPageKey = requestParams.toString();
  const pageCount = Math.max(1, Math.ceil(total / 100));
  const hasLoadedRequests = requestsLoadedKey === currentPageKey;

  function chooseRequest(request: LabRequestDto) {
    setSelectedRequestId(request.id);
    setResultDrafts(Object.fromEntries(request.tests.map((test) => [test.id, {
      value: test.result ?? "",
      notes: test.resultNotes ?? "",
      parameters: Object.fromEntries(test.ranges.map((range) => [
        range.name,
        test.parameterResults.find((result) => result.name === range.name)?.result ?? "",
      ])),
    }])));
    setResultNotes(request.results);
    setAmendmentItem(null);
    setAmendmentParameter("");
    setCorrectedValue("");
    setAmendmentReason("");
  }

  async function submitNewRequest() {
    if (!selectedPatient || selectedTestIds.length === 0) {
      toast({ title: "Select a patient and tests", description: "At least one test is required.", variant: "destructive" });
      return;
    }
    setIsSubmitting(true);
    try {
      const request = await createRequest({
        patientId: selectedPatient.id,
        testIds: selectedTestIds,
        notes: orderNotes,
      });
      setCreateDialogOpen(false);
      setSelectedRequestId(request.id);
      setPatientSearch("");
      setPatientResults([]);
      setSelectedPatient(null);
      setSelectedTestIds([]);
      setOrderNotes("");
      setCurrentPage(1);
      await loadRequests({
        status: statusFilter === "all" ? undefined : statusFilter as LabRequestDto["status"],
        search: debouncedSearch.trim().length >= 3 ? debouncedSearch.trim() : undefined,
        page: 1,
        pageSize: 100,
      }, true);
      toast({
        title: request.patientType === "hmo" ? "Authorization requested" : "Laboratory bill created",
        description: request.patientType === "hmo"
          ? "The tests are held until the HMO desk authorizes them."
          : `Send bill ${request.billId ?? ""} to the cash point. Work remains blocked until paid.`,
      });
    } catch (createError) {
      toast({
        title: "Unable to create laboratory request",
        description: createError instanceof Error ? createError.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function beginWork() {
    if (!selectedRequest) return;
    setIsSubmitting(true);
    try {
      const updated = await startWork(selectedRequest.id);
      chooseRequest(updated);
      toast({ title: "Laboratory work started" });
    } catch (startError) {
      toast({ title: "Unable to start laboratory work", description: startError instanceof Error ? startError.message : "Please try again.", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function finalizeResults() {
    if (!selectedRequest) return;
    setIsSubmitting(true);
    try {
      const results = approvedItems.map((test) => ({
        itemId: test.id,
        value: resultDrafts[test.id]?.value ?? "",
        notes: resultDrafts[test.id]?.notes ?? "",
        parameters: test.ranges.map((range) => ({
          name: range.name,
          value: resultDrafts[test.id]?.parameters[range.name] ?? "",
        })),
      }));
      const updated = await enterResults(selectedRequest.id, results, resultNotes);
      chooseRequest(updated);
      toast({ title: "Results finalized", description: "Finalized results are append-only and have been returned to the ordering doctor." });
    } catch (resultError) {
      toast({ title: "Unable to finalize results", description: resultError instanceof Error ? resultError.message : "Please review all required values.", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function submitAmendment() {
    if (!selectedRequest || !amendmentItem || !correctedValue.trim() || amendmentReason.trim().length < 5) return;
    setIsSubmitting(true);
    try {
      const updated = await amendResult({
        requestNumber: selectedRequest.id,
        itemId: amendmentItem,
        parameterId: amendmentParameter || undefined,
        correctedValue,
        reason: amendmentReason,
      });
      chooseRequest(updated);
      toast({ title: "Result amendment recorded", description: "The original finalized value remains in the audit history." });
    } catch (amendError) {
      toast({ title: "Unable to amend result", description: amendError instanceof Error ? amendError.message : "Please try again.", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Laboratory</h1>
            <p className="text-muted-foreground">Manage authorized test work and finalized results.</p>
          </div>
          <div className="flex gap-2">
            {isManager ? <Button variant="outline" onClick={() => router.push("/laboratory/tests")}>Manage Test Catalog</Button> : null}
            {canCreateOrder ? <Button onClick={() => setCreateDialogOpen(true)}><Plus className="mr-2 h-4 w-4" />New Request</Button> : null}
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          <div className="relative min-w-64 flex-1">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="pl-8" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search patient or request (3+ characters)" />
          </div>
          <Select value={statusFilter} onValueChange={(value) => {
            setStatusFilter(value);
            setCurrentPage(1);
          }}>
            <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
            <SelectContent>{requestStatuses.map((status) => <SelectItem key={status.value} value={status.value}>{status.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>

        <div className="grid gap-6 xl:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>Laboratory Requests</CardTitle>
              <CardDescription>{total} matching requests</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {isLoading && !hasLoadedRequests ? <p className="text-sm text-muted-foreground">Loading requests…</p> : null}
              {error ? (
                <div className="space-y-2 text-sm text-destructive">
                  <p>{error}</p>
                  <Button variant="outline" size="sm" onClick={() => void loadRequests({ status: statusFilter === "all" ? undefined : statusFilter as LabRequestDto["status"], search: debouncedSearch.trim().length >= 3 ? debouncedSearch.trim() : undefined, page: currentPage, pageSize: 100 }, true).catch(() => undefined)}>Retry</Button>
                </div>
              ) : null}
              {hasLoadedRequests && requests.length === 0 && !error ? (
                <div className="py-8 text-center text-muted-foreground">
                  <ClipboardList className="mx-auto mb-2 h-12 w-12 opacity-30" />
                  <p>No laboratory requests match this view.</p>
                </div>
              ) : null}
              {requests.map((request) => (
                <button
                  type="button"
                  key={request.id}
                  onClick={() => chooseRequest(request)}
                  className={`w-full rounded-md border p-4 text-left ${selectedRequestId === request.id ? "border-primary bg-primary/5" : "hover:bg-muted"}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold">{request.patientName}</span>
                    <Badge variant={request.status === "completed" ? "default" : request.status === "authorization_denied" ? "destructive" : "secondary"}>
                      {request.status.replaceAll("_", " ")}
                    </Badge>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{request.patientId} · {request.id} · {request.patientType.toUpperCase()}</p>
                  <p className="mt-1 text-sm">{request.tests.map((test) => test.name).join(", ")}</p>
                  {request.billId ? <p className="mt-1 text-xs text-muted-foreground">Bill {request.billId} · {request.billStatus}</p> : null}
                </button>
              ))}
              {pageCount > 1 ? (
                <div className="flex items-center justify-between gap-2 pt-2">
                  <Button size="sm" variant="outline" disabled={currentPage === 1} onClick={() => setCurrentPage((page) => page - 1)}>Previous</Button>
                  <span className="text-xs">Page {currentPage} of {pageCount}</span>
                  <Button size="sm" variant="outline" disabled={currentPage === pageCount} onClick={() => setCurrentPage((page) => page + 1)}>Next</Button>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card className="xl:col-span-2">
            <CardHeader>
              <CardTitle>{selectedRequest ? `Request ${selectedRequest.id}` : "Request Details"}</CardTitle>
              <CardDescription>
                {selectedRequest
                  ? `${selectedRequest.patientName} · ${selectedRequest.doctorName} · ${selectedRequest.date}`
                  : "Select a laboratory request to review."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {!selectedRequest ? (
                <div className="py-12 text-center text-muted-foreground">
                  <FlaskConical className="mx-auto mb-2 h-12 w-12 opacity-30" />
                  <p>Request details and result entry will appear here.</p>
                </div>
              ) : (
                <>
                  {selectedRequest.notes ? <p className="text-sm"><strong>Order notes:</strong> {selectedRequest.notes}</p> : null}
                  <div className="space-y-3">
                    {selectedRequest.tests.map((test) => {
                      const draft = resultDrafts[test.id] ?? { value: "", notes: "", parameters: {} };
                      const resultIsFinal = Boolean(test.resultFinalizedAt);
                      const canEnter = selectedRequest.status === "in_progress" && (test.authorizationStatus === "approved" || test.authorizationStatus === "not_required");
                      return (
                        <div key={test.id} className="space-y-3 rounded-md border p-4">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <h3 className="font-semibold">{test.name}</h3>
                              <p className="text-sm text-muted-foreground">{test.category} · ₦{test.price.toLocaleString()}</p>
                            </div>
                            <Badge variant={test.authorizationStatus === "rejected" ? "destructive" : "outline"}>{test.authorizationStatus.replaceAll("_", " ")}</Badge>
                          </div>
                          {test.authorizationStatus === "rejected" ? <p className="text-sm text-destructive">{test.authorizationReason || "This test was not authorized."} {test.rejectionResolution !== "unresolved" ? `Resolution: ${test.rejectionResolution.replaceAll("_", " ")}.` : ""}</p> : null}
                          {resultIsFinal ? (
                            <div className="space-y-2">
                              <p className="text-sm"><strong>Finalized result:</strong> {test.result || "—"}</p>
                              {test.parameterResults.map((parameter) => (
                                <div key={parameter.id} className="rounded bg-muted/50 p-2 text-sm">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span><strong>{parameter.name}:</strong> {parameter.result} {parameter.unit} <span className="text-muted-foreground">(reference: {parameter.normalRange})</span></span>
                                    {parameter.isAbnormal ? <Badge variant="destructive">Outside reference range</Badge> : null}
                                  </div>
                                  {parameter.amendments.length ? (
                                    <ul className="mt-1 list-inside list-disc text-xs text-muted-foreground">
                                      {parameter.amendments.map((amendment) => <li key={amendment.id}>{amendment.previousValue} → {amendment.correctedValue}; {amendment.reason} ({amendment.amendedBy})</li>)}
                                    </ul>
                                  ) : null}
                                </div>
                              ))}
                              {test.amendments.map((amendment) => <p key={amendment.id} className="text-xs text-muted-foreground">Amended {amendment.previousValue} → {amendment.correctedValue}: {amendment.reason} ({amendment.amendedBy})</p>)}
                              {user?.role === "lab" || isManager ? (
                                <div className="grid gap-2 rounded border border-dashed p-3 sm:grid-cols-2">
                                  <Label className="sm:col-span-2">Append correction</Label>
                                  <Select value={amendmentItem === test.id ? amendmentParameter || "overall" : "overall"} onValueChange={(value) => {
                                    setAmendmentItem(test.id);
                                    setAmendmentParameter(value === "overall" ? "" : value);
                                  }}>
                                    <SelectTrigger><SelectValue placeholder="Select result field" /></SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="overall">Overall result</SelectItem>
                                      {test.parameterResults.map((parameter) => <SelectItem key={parameter.id} value={parameter.id}>{parameter.name}</SelectItem>)}
                                    </SelectContent>
                                  </Select>
                                  <Input placeholder="Corrected value" value={amendmentItem === test.id ? correctedValue : ""} onChange={(event) => {
                                    setAmendmentItem(test.id);
                                    setCorrectedValue(event.target.value);
                                  }} />
                                  <Textarea className="sm:col-span-2" placeholder="Reason for correction (required)" value={amendmentItem === test.id ? amendmentReason : ""} onChange={(event) => {
                                    setAmendmentItem(test.id);
                                    setAmendmentReason(event.target.value);
                                  }} />
                                  <Button className="sm:col-span-2" type="button" disabled={isSubmitting || amendmentItem !== test.id || amendmentReason.trim().length < 5 || !correctedValue.trim()} onClick={() => void submitAmendment()}>
                                    Add audited amendment
                                  </Button>
                                </div>
                              ) : null}
                            </div>
                          ) : canEnter ? (
                            <div className="space-y-3">
                              {test.ranges.length ? test.ranges.map((range) => (
                                <div key={range.name} className="grid gap-2 sm:grid-cols-[1fr_2fr] sm:items-center">
                                  <Label htmlFor={`${test.id}-${range.name}`}>{range.name} <span className="text-muted-foreground">({range.normalRange}{range.unit ? ` ${range.unit}` : ""})</span></Label>
                                  <Input
                                    id={`${test.id}-${range.name}`}
                                    value={draft.parameters[range.name] ?? ""}
                                    onChange={(event) => setResultDrafts((current) => ({
                                      ...current,
                                      [test.id]: { ...draft, parameters: { ...draft.parameters, [range.name]: event.target.value } },
                                    }))}
                                  />
                                </div>
                              )) : null}
                              <div className="space-y-2">
                                <Label htmlFor={`result-${test.id}`}>Overall result {test.ranges.length ? "(optional summary)" : "*"}</Label>
                                <Input id={`result-${test.id}`} required={!test.ranges.length} value={draft.value} onChange={(event) => setResultDrafts((current) => ({ ...current, [test.id]: { ...draft, value: event.target.value } }))} />
                              </div>
                              <Textarea placeholder="Test-specific notes" value={draft.notes} onChange={(event) => setResultDrafts((current) => ({ ...current, [test.id]: { ...draft, notes: event.target.value } }))} />
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>

                  {selectedRequest.status === "authorized" ? (
                    <Button disabled={isSubmitting} onClick={() => void beginWork()}>Start laboratory work</Button>
                  ) : null}
                  {selectedRequest.status === "in_progress" ? (
                    <div className="space-y-3 border-t pt-4">
                      <div className="space-y-2">
                        <Label htmlFor="resultsNotes">Request result notes</Label>
                        <Textarea id="resultsNotes" value={resultNotes} onChange={(event) => setResultNotes(event.target.value)} />
                      </div>
                      <Button disabled={isSubmitting || approvedItems.length === 0} onClick={() => void finalizeResults()}>
                        Finalize results and return to doctor
                      </Button>
                    </div>
                  ) : null}
                  {selectedRequest.status === "awaiting_payment" ? (
                    <p className="rounded-md bg-muted p-3 text-sm">Work cannot start until bill {selectedRequest.billId ?? ""} is fully paid at the cash point.</p>
                  ) : null}
                  {selectedRequest.status === "awaiting_authorization" ? (
                    <p className="rounded-md bg-muted p-3 text-sm">Work cannot start until the HMO desk completes pre-authorization.</p>
                  ) : null}
                  {selectedRequest.status === "completed" ? (
                    <p className="rounded-md bg-muted p-3 text-sm">Results finalized {selectedRequest.completedAt ? new Date(selectedRequest.completedAt).toLocaleString() : ""} by {selectedRequest.completedBy || "laboratory staff"}; returned to the ordering doctor.</p>
                  ) : null}
                </>
              )}
            </CardContent>
          </Card>
        </div>

        <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>New Laboratory Request</DialogTitle>
              <DialogDescription>Cash patient requests create a bill; HMO requests wait for pre-authorization.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="patientSearch">Find patient</Label>
                <Input id="patientSearch" value={selectedPatient ? `${selectedPatient.name} (${selectedPatient.id})` : patientSearch} onChange={(event) => {
                  setSelectedPatient(null);
                  setPatientSearch(event.target.value);
                }} placeholder="Search by name, patient ID, or phone (3+ characters)" />
                {patientSearchLoading ? <p className="text-xs text-muted-foreground">Searching patients…</p> : null}
                {patientResults.length ? (
                  <div className="max-h-48 overflow-y-auto rounded-md border">
                    {patientResults.map((patient) => (
                      <button key={patient.id} type="button" className="flex w-full items-center justify-between border-b p-3 text-left text-sm last:border-0 hover:bg-muted" onClick={() => {
                        setSelectedPatient(patient);
                        setPatientSearch("");
                        setPatientResults([]);
                      }}>
                        <span>{patient.name} · {patient.id}</span>
                        <Badge variant="outline">{patient.patientType.toUpperCase()}</Badge>
                      </button>
                    ))}
                  </div>
                ) : null}
                {debouncedPatientSearch.length >= 3 && !patientSearchLoading && patientResults.length === 0 && !selectedPatient ? <p className="text-xs text-muted-foreground">No matching patients found.</p> : null}
                {selectedPatient ? <p className="text-sm">Selected: <strong>{selectedPatient.name}</strong> · {selectedPatient.patientType.toUpperCase()}</p> : null}
              </div>

              <section className="space-y-2">
                <Label>Tests</Label>
                {!testsLoaded ? <p className="text-sm text-muted-foreground">Loading test catalog…</p> : null}
                {activeTests.map((test) => (
                  <label key={test.id} className="flex items-center justify-between gap-3 rounded border p-3 text-sm">
                    <span className="flex items-center gap-2">
                      <Checkbox checked={selectedTestIds.includes(test.id)} onCheckedChange={(checked) => setSelectedTestIds((current) =>
                        checked === true ? [...current, test.id] : current.filter((id) => id !== test.id),
                      )} />
                      {test.name} · {test.category}
                    </span>
                    <span>₦{test.price.toLocaleString()}</span>
                  </label>
                ))}
              </section>
              <div className="space-y-2">
                <Label htmlFor="orderNotes">Clinical notes</Label>
                <Textarea id="orderNotes" value={orderNotes} onChange={(event) => setOrderNotes(event.target.value)} />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setCreateDialogOpen(false)}>Cancel</Button>
              <Button disabled={isSubmitting || !selectedPatient || selectedTestIds.length === 0} onClick={() => void submitNewRequest()}>
                {isSubmitting ? "Submitting…" : "Create request"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </MainLayout>
  );
}
