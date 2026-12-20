"use client";

import { useEffect, useMemo, useState } from "react";
import { ClipboardList, Loader2, RefreshCw, Search } from "lucide-react";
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
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import { useHmoStore } from "@/lib/client/stores/hmo-store";
import type { LabRequestDto } from "@/lib/client/types/laboratory";

export default function HMOPage() {
  const { toast } = useToast();
  const visits = useHmoStore((state) => state.visits);
  const labRequests = useHmoStore((state) => state.labRequests);
  const admissionRequests = useHmoStore((state) => state.admissionRequests);
  const activeAdmissions = useHmoStore((state) => state.activeAdmissions);
  const isLoaded = useHmoStore((state) => state.isLoaded);
  const isLoading = useHmoStore((state) => state.isLoading);
  const error = useHmoStore((state) => state.error);
  const loadAuthorizations = useHmoStore((state) => state.loadAuthorizations);
  const decideVisit = useHmoStore((state) => state.decideVisit);
  const decideLabItems = useHmoStore((state) => state.decideLabItems);
  const authorizeAdmissionRequest = useHmoStore((state) => state.authorizeAdmissionRequest);
  const resolveAdmissionRequest = useHmoStore((state) => state.resolveAdmissionRequest);
  const extendAdmissionAuthorization = useHmoStore((state) => state.extendAdmissionAuthorization);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedSearch(search);
  const [visitReasons, setVisitReasons] = useState<Record<string, string>>({});
  const [labReasons, setLabReasons] = useState<Record<string, string>>({});
  const [labAuthorizationCodes, setLabAuthorizationCodes] = useState<Record<string, string>>({});
  const [selectedItems, setSelectedItems] = useState<Record<string, string[]>>({});
  const [coverageModes, setCoverageModes] = useState<Record<string, "full" | "percentage" | "fixed" | "itemized">>({});
  const [coveragePercentages, setCoveragePercentages] = useState<Record<string, string>>({});
  const [coverageFixedAmounts, setCoverageFixedAmounts] = useState<Record<string, string>>({});
  const [itemCoverageModes, setItemCoverageModes] = useState<Record<string, "full" | "percentage" | "fixed" | "excluded">>({});
  const [itemCoverageValues, setItemCoverageValues] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState<string | null>(null);
  const pendingKey = (id: string, action: string) => `hmo:${id}:${action}`;
  const isPending = (id: string, action: string) => submitting === pendingKey(id, action);
  const isCardPending = (id: string) => submitting?.startsWith(`hmo:${id}:`) ?? false;
  const [visitPage, setVisitPage] = useState(1);
  const [labPage, setLabPage] = useState(1);
  const [admissionPage, setAdmissionPage] = useState(1);
  const [admissionAuth, setAdmissionAuth] = useState<Record<string, { code: string; tier: string; days: string; reason: string }>>({});
  const [admissionResolution, setAdmissionResolution] = useState<Record<string, { reason: string; consent: boolean }>>({});
  const [extension, setExtension] = useState<Record<string, { code: string; days: string; tier: string; reason: string }>>({});
  const [cashPreauth, setCashPreauth] = useState<Record<string, { code: string; days: string; tier: string; reason: string }>>({});
  const pageSize = 5;

  useEffect(() => {
    let active = true;
    void loadAuthorizations().catch((loadError) => {
      if (active) toast({ title: "Unable to load authorizations", description: loadError instanceof Error ? loadError.message : "Refresh and retry.", variant: "destructive" });
    });
    return () => { active = false; };
  }, [loadAuthorizations, toast]);

  const query = debouncedSearch.trim().toLowerCase();
  const filteredVisits = useMemo(() => visits.filter((visit) =>
    !query || [visit.patient.name, visit.patient.id, visit.id, visit.patient.hmoProvider ?? ""]
      .some((value) => value.toLowerCase().includes(query)),
  ), [query, visits]);
  const filteredLabRequests = useMemo(() => labRequests.filter((request) =>
    !query || [request.patientName, request.patientId, request.id, request.hmoProvider ?? ""]
      .some((value) => value.toLowerCase().includes(query)),
  ), [labRequests, query]);
  const filteredAdmissionRequests = useMemo(() => admissionRequests.filter((request) =>
    !query || [request.patientName, request.patientId, request.id, request.provisionalDiagnosis]
      .some((value) => value.toLowerCase().includes(query)),
  ), [admissionRequests, query]);
  const visibleVisits = filteredVisits.slice((visitPage - 1) * pageSize, visitPage * pageSize);
  const visibleLabRequests = filteredLabRequests.slice((labPage - 1) * pageSize, labPage * pageSize);
  const visibleAdmissionRequests = filteredAdmissionRequests.slice((admissionPage - 1) * pageSize, admissionPage * pageSize);

  async function reviewVisit(visitNumber: string, decision: "approve" | "deny") {
    const reason = visitReasons[visitNumber]?.trim() ?? "";
    if (!reason) {
      toast({ title: "Reason required", description: "Enter an authorization note before submitting the decision.", variant: "destructive" });
      return;
    }
    const actionKey = pendingKey(visitNumber, decision);
    setSubmitting(actionKey);
    try {
      await decideVisit(visitNumber, decision, reason);
      toast({ title: decision === "approve" ? "Encounter authorized" : "Encounter denied", description: "The doctor queue was updated." });
      setVisitReasons((current) => ({ ...current, [visitNumber]: "" }));
    } catch (reviewError) {
      toast({ title: "Unable to review encounter", description: reviewError instanceof Error ? reviewError.message : "Please try again.", variant: "destructive" });
    } finally {
      setSubmitting((current) => current === actionKey ? null : current);
    }
  }

  async function reviewLabRequest(requestNumber: string, decision: "approve" | "reject") {
    const request = labRequests.find((item) => item.id === requestNumber);
    const itemIds = (selectedItems[requestNumber] ?? request?.tests
      .filter((test) => test.authorizationStatus === "pending")
      .map((test) => test.id) ?? []);
    const reason = labReasons[requestNumber]?.trim() ?? "";
    const authorizationCode = labAuthorizationCodes[requestNumber]?.trim() ?? "";
    const coverageMode = coverageModes[requestNumber] ?? "full";
    const itemCoverage = coverageMode === "itemized"
      ? request?.tests.filter((test) => itemIds.includes(test.id)).map((test) => {
          const itemKey = `${requestNumber}:${test.id}`;
          const mode = itemCoverageModes[itemKey] ?? "full";
          const value = Number(itemCoverageValues[itemKey] ?? "");
          return {
            itemId: test.id,
            mode,
            ...(mode === "percentage" ? { percentage: value } : {}),
            ...(mode === "fixed" ? { fixedAmount: value } : {}),
            note: reason,
          };
        })
      : undefined;
    if (!itemIds.length || !reason) {
      toast({ title: "Tests and reason required", description: "Select at least one pending test and enter an authorization note.", variant: "destructive" });
      return;
    }
    if (decision === "approve" && labSplitPreview(requestNumber, request?.tests ?? []).covered > 0 && !authorizationCode) {
      toast({ title: "Authorization code required", description: "Enter the HMO authorization code for covered tests.", variant: "destructive" });
      return;
    }
    const actionKey = pendingKey(requestNumber, decision);
    setSubmitting(actionKey);
    try {
      await decideLabItems({
        requestNumber,
        decision,
        reason,
        itemIds,
        coverageMode,
        percentage: coverageMode === "percentage" ? Number(coveragePercentages[requestNumber] ?? "100") : undefined,
        fixedAmount: coverageMode === "fixed" ? Number(coverageFixedAmounts[requestNumber] ?? "0") : undefined,
        authorizationCode,
        itemCoverage,
      });
      toast({ title: decision === "approve" ? "Tests authorized" : "Tests denied", description: "The laboratory and doctor queues were updated." });
      setLabReasons((current) => ({ ...current, [requestNumber]: "" }));
      setSelectedItems((current) => ({ ...current, [requestNumber]: [] }));
    } catch (reviewError) {
      toast({ title: "Unable to review tests", description: reviewError instanceof Error ? reviewError.message : "Please try again.", variant: "destructive" });
    } finally {
      setSubmitting((current) => current === actionKey ? null : current);
    }
  }

  function labSplitPreview(requestNumber: string, tests: LabRequestDto["tests"]) {
    const selected = new Set(selectedItems[requestNumber] ?? tests.filter((test) => test.authorizationStatus === "pending").map((test) => test.id));
    const gross = tests.filter((test) => selected.has(test.id)).reduce((sum, test) => sum + test.price, 0);
    const mode = coverageModes[requestNumber] ?? "full";
    if (mode === "full") return { covered: gross, patient: 0 };
    if (mode === "percentage") {
      const covered = Math.round(gross * Math.max(0, Math.min(100, Number(coveragePercentages[requestNumber] ?? "100")))) / 100;
      return { covered, patient: gross - covered };
    }
    if (mode === "fixed") {
      const covered = Math.max(0, Math.min(gross, Number(coverageFixedAmounts[requestNumber] ?? 0)));
      return { covered, patient: gross - covered };
    }
    const splits = tests.filter((test) => selected.has(test.id)).map((test) => {
      const key = `${requestNumber}:${test.id}`;
      const itemMode = itemCoverageModes[key] ?? "full";
      const value = Number(itemCoverageValues[key] ?? 0);
      const covered = itemMode === "full"
        ? test.price
        : itemMode === "excluded"
          ? 0
          : itemMode === "percentage"
            ? Math.round(test.price * Math.max(0, Math.min(100, value))) / 100
            : Math.max(0, Math.min(test.price, value));
      return { covered, patient: test.price - covered };
    });
    return {
      covered: splits.reduce((sum, line) => sum + line.covered, 0),
      patient: splits.reduce((sum, line) => sum + line.patient, 0),
    };
  }

  if (!isLoaded && isLoading) {
    return <MainLayout><PageLoading label="Loading HMO authorization queue..." /></MainLayout>;
  }

  if (!isLoaded && error) {
    return (
      <MainLayout>
        <div className="mx-auto flex min-h-64 max-w-lg flex-col items-center justify-center gap-3 text-center">
          <p className="font-medium">Unable to load HMO authorizations</p>
          <p className="text-sm text-muted-foreground">{error}</p>
          <Button variant="outline" onClick={() => void loadAuthorizations(true).catch((loadError) => toast({ title: "Unable to refresh authorizations", description: loadError instanceof Error ? loadError.message : "Please retry.", variant: "destructive" }))}>
            <RefreshCw className="mr-2 h-4 w-4" />Retry
          </Button>
        </div>
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">HMO Authorization Desk</h1>
          <p className="text-muted-foreground">Review pre-service encounter and laboratory authorizations. Post-service claims are handled on the HMO Claims Desk.</p>
        </div>

        <div className="relative max-w-md">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" value={search} onChange={(event) => { setSearch(event.target.value); setVisitPage(1); setLabPage(1); setAdmissionPage(1); }} placeholder="Search patient, encounter, or request" />
        </div>

        {isLoading && !isLoaded ? <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading authorization queue…</div> : null}
        {error ? (
          <div className="space-y-2 text-sm text-destructive">
            <p>{error}</p>
            <Button variant="outline" disabled={isLoading} onClick={() => void loadAuthorizations(true).catch((loadError) => toast({ title: "Unable to refresh authorizations", description: loadError instanceof Error ? loadError.message : "Please retry.", variant: "destructive" }))}>{isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isLoading ? "Retrying..." : "Retry"}</Button>
          </div>
        ) : null}

        <div className="grid gap-6 xl:grid-cols-2">
          {activeAdmissions.filter((admission) => admission.paymentMode === "cash").length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Active Cash Admissions - HMO Pre-Authorization</CardTitle>
                <CardDescription>Record approved HMO details before manager/super-admin payer conversion</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {activeAdmissions.filter((admission) => admission.paymentMode === "cash").map((admission) => {
                  const value = cashPreauth[admission.admissionNumber] ?? { code: "", tier: "", days: "", reason: "" };
                  return (
                    <section key={admission.admissionNumber} className="space-y-3 rounded-md border p-4">
                      <h2 className="font-semibold">{admission.patientName}</h2>
                      <p className="text-sm text-muted-foreground">{admission.patientId} · {admission.admissionNumber}</p>
                      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                        <Label>Auth code<Input value={value.code} onChange={(event) => setCashPreauth((current) => ({ ...current, [admission.admissionNumber]: { ...value, code: event.target.value } }))} /></Label>
                        <Label>Approved tier<Input value={value.tier} onChange={(event) => setCashPreauth((current) => ({ ...current, [admission.admissionNumber]: { ...value, tier: event.target.value } }))} /></Label>
                        <Label>Approved days<Input type="number" min="1" value={value.days} onChange={(event) => setCashPreauth((current) => ({ ...current, [admission.admissionNumber]: { ...value, days: event.target.value } }))} /></Label>
                        <Label>Authorization note<Textarea value={value.reason} onChange={(event) => setCashPreauth((current) => ({ ...current, [admission.admissionNumber]: { ...value, reason: event.target.value } }))} /></Label>
                      </div>
                      <div className="flex justify-end">
                        <Button disabled={isCardPending(admission.admissionNumber) || !value.code.trim() || !value.tier.trim() || Number(value.days) < 1} onClick={async () => {
                          const actionKey = pendingKey(admission.admissionNumber, "cash-preauth");
                          setSubmitting(actionKey);
                          try {
                            await extendAdmissionAuthorization(admission.admissionNumber, { preAuthCode: value.code, approvedTier: value.tier, approvedDays: Number(value.days), reason: value.reason });
                            toast({ title: "Cash admission HMO pre-authorisation recorded" });
                          } catch (error) {
                            toast({ title: "Unable to record pre-authorisation", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
                          } finally { setSubmitting((current) => current === actionKey ? null : current); }
                        }}>{isPending(admission.admissionNumber, "cash-preauth") && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isPending(admission.admissionNumber, "cash-preauth") ? "Saving..." : "Record pre-authorisation"}</Button>
                      </div>
                    </section>
                  );
                })}
              </CardContent>
            </Card>
          )}

          {activeAdmissions.filter((admission) => admission.paymentMode === "hmo" && admission.overstayDays > 0).length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Overstay / Extension Needed</CardTitle>
                <CardDescription>Active HMO admissions exceeding approved days</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {activeAdmissions.filter((admission) => admission.paymentMode === "hmo" && admission.overstayDays > 0).map((admission) => {
                  const value = extension[admission.admissionNumber] ?? {
                    code: admission.preAuthCode ?? "",
                    tier: admission.approvedTier ?? "",
                    days: String(admission.approvedDays),
                    reason: "",
                  };
                  return (
                    <section key={admission.admissionNumber} className="space-y-3 rounded-md border p-4">
                      <div className="flex justify-between gap-2">
                        <div><h2 className="font-semibold">{admission.patientName}</h2><p className="text-sm text-muted-foreground">{admission.patientId} · {admission.admissionNumber}</p></div>
                        <Badge variant="destructive">{admission.overstayDays} overstay day(s)</Badge>
                      </div>
                      <p className="text-sm">Accrued {admission.accruedDays} days · Approved {admission.approvedDays} · HMO ₦{admission.hmoCoveredAmount.toLocaleString()} · Patient share ₦{admission.patientShareAmount.toLocaleString()}</p>
                      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                        <Label>Auth code<Input value={value.code} onChange={(event) => setExtension((current) => ({ ...current, [admission.admissionNumber]: { ...value, code: event.target.value } }))} /></Label>
                        <Label>Approved tier<Input value={value.tier} onChange={(event) => setExtension((current) => ({ ...current, [admission.admissionNumber]: { ...value, tier: event.target.value } }))} /></Label>
                        <Label>Approved days<Input type="number" min={admission.approvedDays} value={value.days} onChange={(event) => setExtension((current) => ({ ...current, [admission.admissionNumber]: { ...value, days: event.target.value } }))} /></Label>
                        <Label>Extension note<Textarea value={value.reason} onChange={(event) => setExtension((current) => ({ ...current, [admission.admissionNumber]: { ...value, reason: event.target.value } }))} /></Label>
                      </div>
                      <div className="flex justify-end">
                        <Button disabled={isCardPending(admission.admissionNumber) || !value.code.trim() || !value.tier.trim() || Number(value.days) <= admission.approvedDays || !value.reason.trim()} onClick={async () => {
                          const actionKey = pendingKey(admission.admissionNumber, "extend");
                          setSubmitting(actionKey);
                          try { await extendAdmissionAuthorization(admission.admissionNumber, { preAuthCode: value.code, approvedTier: value.tier, approvedDays: Number(value.days), reason: value.reason }); toast({ title: "HMO approval extended" }); }
                          catch (error) { toast({ title: "Unable to extend approval", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" }); }
                          finally { setSubmitting((current) => current === actionKey ? null : current); }
                        }}>{isPending(admission.admissionNumber, "extend") && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isPending(admission.admissionNumber, "extend") ? "Extending..." : "Extend approved days"}</Button>
                      </div>
                    </section>
                  );
                })}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Encounter authorization</CardTitle>
              <CardDescription>{filteredVisits.length} visits awaiting a decision</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {isLoaded && filteredVisits.length === 0 && !error ? (
                <div className="py-8 text-center text-muted-foreground">
                  <ClipboardList className="mx-auto mb-2 h-12 w-12 opacity-30" />
                  <p>No encounter authorizations are pending.</p>
                </div>
              ) : null}
              {visibleVisits.map((visit) => (
                <section key={visit.id} className="space-y-3 rounded-md border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="font-semibold">{visit.patient.name}</h2>
                      <p className="text-sm text-muted-foreground">{visit.patient.id} · {visit.id} · {visit.patient.hmoProvider || "HMO provider not recorded"}</p>
                    </div>
                    <Badge variant="outline">Encounter</Badge>
                  </div>
                  <p className="text-sm"><strong>Presenting complaint:</strong> {visit.presentingComplaints || "Not recorded"}</p>
                  <p className="text-sm"><strong>Assigned doctor:</strong> {visit.doctor || "Unassigned"}</p>
                  <div className="space-y-2">
                    <Label htmlFor={`visit-reason-${visit.id}`}>Decision notes *</Label>
                    <Textarea id={`visit-reason-${visit.id}`} disabled={isCardPending(visit.id)} value={visitReasons[visit.id] ?? ""} onChange={(event) => setVisitReasons((current) => ({ ...current, [visit.id]: event.target.value }))} />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" disabled={isCardPending(visit.id)} onClick={() => void reviewVisit(visit.id, "deny")}>{isPending(visit.id, "deny") && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isPending(visit.id, "deny") ? "Denying..." : "Deny"}</Button>
                    <Button disabled={isCardPending(visit.id)} onClick={() => void reviewVisit(visit.id, "approve")}>{isPending(visit.id, "approve") && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isPending(visit.id, "approve") ? "Authorizing..." : "Authorize for vitals"}</Button>
                  </div>
                </section>
              ))}
              <PaginationControls page={visitPage} pageSize={pageSize} totalItems={filteredVisits.length} onPageChange={setVisitPage} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Laboratory pre-authorization</CardTitle>
              <CardDescription>{filteredLabRequests.length} lab requests awaiting review</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {isLoaded && filteredLabRequests.length === 0 && !error ? (
                <div className="py-8 text-center text-muted-foreground">
                  <ClipboardList className="mx-auto mb-2 h-12 w-12 opacity-30" />
                  <p>No laboratory authorizations are pending.</p>
                </div>
              ) : null}
              {visibleLabRequests.map((request) => {
                const pendingTests = request.tests.filter((test) => test.authorizationStatus === "pending");
                const chosen = selectedItems[request.id] ?? pendingTests.map((test) => test.id);
                return (
                  <section key={request.id} className="space-y-3 rounded-md border p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h2 className="font-semibold">{request.patientName}</h2>
                        <p className="text-sm text-muted-foreground">{request.patientId} · {request.id} · {request.hmoProvider || "HMO provider not recorded"}</p>
                      </div>
                      <Badge variant="outline">Laboratory</Badge>
                    </div>
                    <div className="space-y-2">
                      {pendingTests.map((test) => (
                            <label key={test.id} className="flex items-start gap-2 rounded border p-2 text-sm">
                          <Checkbox disabled={isCardPending(request.id)} checked={chosen.includes(test.id)} onCheckedChange={(checked) => setSelectedItems((current) => {
                            const currentIds = current[request.id] ?? pendingTests.map((item) => item.id);
                            return {
                              ...current,
                              [request.id]: checked === true
                                ? [...currentIds, test.id]
                                : currentIds.filter((id) => id !== test.id),
                            };
                          })} />
                          <span className="flex-1">{test.name} · ₦{test.price.toLocaleString()}</span>
                          {coverageModes[request.id] === "itemized" && <span className="flex gap-2">
                            <select className="rounded border bg-background p-1" disabled={isCardPending(request.id)} value={itemCoverageModes[`${request.id}:${test.id}`] ?? "full"} onChange={(event) => setItemCoverageModes((current) => ({ ...current, [`${request.id}:${test.id}`]: event.target.value as "full" | "percentage" | "fixed" | "excluded" }))}>
                              <option value="full">Approve 100%</option><option value="percentage">Partial %</option><option value="fixed">Partial ₦</option><option value="excluded">Uncovered</option>
                            </select>
                            {["percentage", "fixed"].includes(itemCoverageModes[`${request.id}:${test.id}`] ?? "") && <Input className="w-24" type="number" min="0" step="0.01" max={itemCoverageModes[`${request.id}:${test.id}`] === "percentage" ? 100 : test.price} value={itemCoverageValues[`${request.id}:${test.id}`] ?? ""} onChange={(event) => setItemCoverageValues((current) => ({ ...current, [`${request.id}:${test.id}`]: event.target.value }))} />}
                          </span>}
                        </label>
                      ))}
                    </div>
                    <div className="grid gap-3 md:grid-cols-3">
                      <Label>Coverage mode<select className="mt-1 w-full rounded border bg-background p-2" disabled={isCardPending(request.id)} value={coverageModes[request.id] ?? "full"} onChange={(event) => setCoverageModes((current) => ({ ...current, [request.id]: event.target.value as "full" | "percentage" | "fixed" | "itemized" }))}>
                        <option value="full">Full 100%</option><option value="percentage">Percentage split</option><option value="fixed">Fixed amount cap</option><option value="itemized">Item-by-item</option>
                      </select></Label>
                      {coverageModes[request.id] === "percentage" && <Label>HMO coverage %<Input type="number" min="0" max="100" step="0.01" value={coveragePercentages[request.id] ?? "100"} onChange={(event) => setCoveragePercentages((current) => ({ ...current, [request.id]: event.target.value }))} /></Label>}
                      {coverageModes[request.id] === "fixed" && <Label>Coverage cap (₦)<Input type="number" min="0" max={pendingTests.filter((test) => chosen.includes(test.id)).reduce((sum, test) => sum + test.price, 0)} step="0.01" value={coverageFixedAmounts[request.id] ?? ""} onChange={(event) => setCoverageFixedAmounts((current) => ({ ...current, [request.id]: event.target.value }))} /></Label>}
                      <p className="self-end text-sm">HMO covered ₦{labSplitPreview(request.id, pendingTests).covered.toLocaleString()} · Patient pays ₦{labSplitPreview(request.id, pendingTests).patient.toLocaleString()} · Already paid ₦0</p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`lab-auth-code-${request.id}`}>HMO authorization code {labSplitPreview(request.id, pendingTests).covered > 0 ? "*" : ""}</Label>
                      <Input id={`lab-auth-code-${request.id}`} disabled={isCardPending(request.id)} value={labAuthorizationCodes[request.id] ?? ""} onChange={(event) => setLabAuthorizationCodes((current) => ({ ...current, [request.id]: event.target.value }))} />
                      <Label htmlFor={`lab-reason-${request.id}`}>Decision notes *</Label>
                      <Textarea id={`lab-reason-${request.id}`} disabled={isCardPending(request.id)} value={labReasons[request.id] ?? ""} onChange={(event) => setLabReasons((current) => ({ ...current, [request.id]: event.target.value }))} />
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" disabled={isCardPending(request.id)} onClick={() => void reviewLabRequest(request.id, "reject")}>{isPending(request.id, "reject") && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isPending(request.id, "reject") ? "Denying..." : "Deny selected"}</Button>
                      <Button disabled={isCardPending(request.id)} onClick={() => void reviewLabRequest(request.id, "approve")}>{isPending(request.id, "approve") && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isPending(request.id, "approve") ? "Authorizing..." : "Authorize selected"}</Button>
                    </div>
                  </section>
                );
              })}
              <PaginationControls page={labPage} pageSize={pageSize} totalItems={filteredLabRequests.length} onPageChange={setLabPage} />
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Admission pre-authorizations</CardTitle>
            <CardDescription>{filteredAdmissionRequests.length} pending HMO admission requests</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {isLoaded && filteredAdmissionRequests.length === 0 && !error ? (
              <div className="py-8 text-center text-muted-foreground">No admission pre-authorizations are pending.</div>
            ) : null}
            {visibleAdmissionRequests.map((request) => {
              const auth = admissionAuth[request.id] ?? { code: "", tier: "", days: "", reason: "" };
              const resolution = admissionResolution[request.id] ?? { reason: "", consent: false };
              return (
                <section key={request.id} className="space-y-3 rounded-md border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="font-semibold">{request.patientName}</h2>
                      <p className="text-sm text-muted-foreground">{request.patientId} · {request.id} · {request.recommendedWard || "Ward not specified"}</p>
                    </div>
                    <Badge variant="outline">Inpatient admission</Badge>
                  </div>
                  <p className="text-sm"><strong>Diagnosis:</strong> {request.provisionalDiagnosis}</p>
                  {request.status === "hmo_pending" && (
                    <div className="grid gap-3 md:grid-cols-4">
                      <Label>Authorization code<Input value={auth.code} disabled={isCardPending(request.id)} onChange={(event) => setAdmissionAuth((current) => ({ ...current, [request.id]: { ...auth, code: event.target.value } }))} /></Label>
                      <Label>Approved tier<Input value={auth.tier} disabled={isCardPending(request.id)} onChange={(event) => setAdmissionAuth((current) => ({ ...current, [request.id]: { ...auth, tier: event.target.value } }))} /></Label>
                      <Label>Approved days<Input type="number" min="1" value={auth.days} disabled={isCardPending(request.id)} onChange={(event) => setAdmissionAuth((current) => ({ ...current, [request.id]: { ...auth, days: event.target.value } }))} /></Label>
                      <Label>Reason<Textarea value={auth.reason} disabled={isCardPending(request.id)} onChange={(event) => setAdmissionAuth((current) => ({ ...current, [request.id]: { ...auth, reason: event.target.value } }))} /></Label>
                    </div>
                  )}
                  <div className="grid gap-3 md:grid-cols-2">
                    <Label>Conversion / cancellation reason<Textarea value={resolution.reason} disabled={isCardPending(request.id)} onChange={(event) => setAdmissionResolution((current) => ({ ...current, [request.id]: { ...resolution, reason: event.target.value } }))} /></Label>
                    <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={resolution.consent} disabled={isCardPending(request.id)} onChange={(event) => setAdmissionResolution((current) => ({ ...current, [request.id]: { ...resolution, consent: event.target.checked } }))} />Patient/representative consent for patient-pay conversion</label>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button variant="outline" disabled={isCardPending(request.id) || !resolution.reason.trim()} onClick={async () => {
                      const actionKey = pendingKey(request.id, "cancel");
                      setSubmitting(actionKey);
                      try { await resolveAdmissionRequest(request.id, { resolution: "cancel", reason: resolution.reason }); toast({ title: "Admission request cancelled" }); }
                      catch (error) { toast({ title: "Unable to cancel request", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" }); }
                      finally { setSubmitting((current) => current === actionKey ? null : current); }
                    }}>{isPending(request.id, "cancel") && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isPending(request.id, "cancel") ? "Cancelling..." : "Cancel request"}</Button>
                    <Button variant="outline" disabled={isCardPending(request.id) || !resolution.reason.trim() || !resolution.consent} onClick={async () => {
                      const actionKey = pendingKey(request.id, "convert-cash");
                      setSubmitting(actionKey);
                      try { await resolveAdmissionRequest(request.id, { resolution: "patient_pay", reason: resolution.reason, patientConsent: true }); toast({ title: "Admission converted to patient-pay" }); }
                      catch (error) { toast({ title: "Unable to convert request", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" }); }
                      finally { setSubmitting((current) => current === actionKey ? null : current); }
                    }}>{isPending(request.id, "convert-cash") && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isPending(request.id, "convert-cash") ? "Converting..." : "Convert to patient-pay"}</Button>
                    <Button disabled={isCardPending(request.id) || !auth.code.trim() || !auth.tier.trim() || Number(auth.days) < 1} onClick={async () => {
                      const actionKey = pendingKey(request.id, "preauth");
                      setSubmitting(actionKey);
                      try { await authorizeAdmissionRequest(request.id, { preAuthCode: auth.code, approvedTier: auth.tier, approvedDays: Number(auth.days), reason: auth.reason || undefined }); toast({ title: "HMO pre-authorisation recorded" }); }
                      catch (error) { toast({ title: "Unable to pre-authorize admission", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" }); }
                      finally { setSubmitting((current) => current === actionKey ? null : current); }
                    }}>{isPending(request.id, "preauth") && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isPending(request.id, "preauth") ? "Saving..." : "Pre-authorize"}</Button>
                  </div>
                </section>
              );
            })}
            <PaginationControls page={admissionPage} pageSize={pageSize} totalItems={filteredAdmissionRequests.length} onPageChange={setAdmissionPage} />
          </CardContent>
        </Card>
      </div>
    </MainLayout>
  );
}
