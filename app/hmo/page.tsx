"use client";

import { useEffect, useMemo, useState } from "react";
import { ClipboardList, Loader2, RefreshCw, Search } from "lucide-react";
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
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import { useHmoStore } from "@/lib/client/stores/hmo-store";
import type { LabRequestDto } from "@/lib/client/types/laboratory";

export default function HMOPage() {
  const { toast } = useToast();
  const visits = useHmoStore((state) => state.visits);
  const labRequests = useHmoStore((state) => state.labRequests);
  const isLoaded = useHmoStore((state) => state.isLoaded);
  const isLoading = useHmoStore((state) => state.isLoading);
  const error = useHmoStore((state) => state.error);
  const loadAuthorizations = useHmoStore((state) => state.loadAuthorizations);
  const decideVisit = useHmoStore((state) => state.decideVisit);
  const decideLabItems = useHmoStore((state) => state.decideLabItems);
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
  const [visitPage, setVisitPage] = useState(1);
  const [labPage, setLabPage] = useState(1);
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
  const visibleVisits = filteredVisits.slice((visitPage - 1) * pageSize, visitPage * pageSize);
  const visibleLabRequests = filteredLabRequests.slice((labPage - 1) * pageSize, labPage * pageSize);

  async function reviewVisit(visitNumber: string, decision: "approve" | "deny") {
    const reason = visitReasons[visitNumber]?.trim() ?? "";
    if (!reason) {
      toast({ title: "Reason required", description: "Enter an authorization note before submitting the decision.", variant: "destructive" });
      return;
    }
    setSubmitting(visitNumber);
    try {
      await decideVisit(visitNumber, decision, reason);
      toast({ title: decision === "approve" ? "Encounter authorized" : "Encounter denied", description: "The doctor queue was updated." });
      setVisitReasons((current) => ({ ...current, [visitNumber]: "" }));
    } catch (reviewError) {
      toast({ title: "Unable to review encounter", description: reviewError instanceof Error ? reviewError.message : "Please try again.", variant: "destructive" });
    } finally {
      setSubmitting(null);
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
    setSubmitting(requestNumber);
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
      setSubmitting(null);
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

  return (
    <MainLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">HMO Authorization Desk</h1>
          <p className="text-muted-foreground">Review pre-service encounter and laboratory authorizations. Post-service claims are handled on the HMO Claims Desk.</p>
        </div>

        <div className="relative max-w-md">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" value={search} onChange={(event) => { setSearch(event.target.value); setVisitPage(1); setLabPage(1); }} placeholder="Search patient, encounter, or request" />
        </div>

        {isLoading && !isLoaded ? <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading authorization queue…</div> : null}
        {error ? (
          <div className="space-y-2 text-sm text-destructive">
            <p>{error}</p>
            <Button variant="outline" disabled={isLoading} onClick={() => void loadAuthorizations(true).catch((loadError) => toast({ title: "Unable to refresh authorizations", description: loadError instanceof Error ? loadError.message : "Please retry.", variant: "destructive" }))}>{isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isLoading ? "Retrying..." : "Retry"}</Button>
          </div>
        ) : null}

        <div className="grid gap-6 xl:grid-cols-2">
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
                    <Textarea id={`visit-reason-${visit.id}`} disabled={submitting === visit.id} value={visitReasons[visit.id] ?? ""} onChange={(event) => setVisitReasons((current) => ({ ...current, [visit.id]: event.target.value }))} />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" disabled={submitting === visit.id} onClick={() => void reviewVisit(visit.id, "deny")}>{submitting === visit.id && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{submitting === visit.id ? "Saving..." : "Deny"}</Button>
                    <Button disabled={submitting === visit.id} onClick={() => void reviewVisit(visit.id, "approve")}>{submitting === visit.id && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{submitting === visit.id ? "Saving..." : "Authorize for vitals"}</Button>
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
                          <Checkbox disabled={submitting === request.id} checked={chosen.includes(test.id)} onCheckedChange={(checked) => setSelectedItems((current) => {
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
                            <select className="rounded border bg-background p-1" disabled={submitting === request.id} value={itemCoverageModes[`${request.id}:${test.id}`] ?? "full"} onChange={(event) => setItemCoverageModes((current) => ({ ...current, [`${request.id}:${test.id}`]: event.target.value as "full" | "percentage" | "fixed" | "excluded" }))}>
                              <option value="full">Approve 100%</option><option value="percentage">Partial %</option><option value="fixed">Partial ₦</option><option value="excluded">Uncovered</option>
                            </select>
                            {["percentage", "fixed"].includes(itemCoverageModes[`${request.id}:${test.id}`] ?? "") && <Input className="w-24" type="number" min="0" step="0.01" max={itemCoverageModes[`${request.id}:${test.id}`] === "percentage" ? 100 : test.price} value={itemCoverageValues[`${request.id}:${test.id}`] ?? ""} onChange={(event) => setItemCoverageValues((current) => ({ ...current, [`${request.id}:${test.id}`]: event.target.value }))} />}
                          </span>}
                        </label>
                      ))}
                    </div>
                    <div className="grid gap-3 md:grid-cols-3">
                      <Label>Coverage mode<select className="mt-1 w-full rounded border bg-background p-2" disabled={submitting === request.id} value={coverageModes[request.id] ?? "full"} onChange={(event) => setCoverageModes((current) => ({ ...current, [request.id]: event.target.value as "full" | "percentage" | "fixed" | "itemized" }))}>
                        <option value="full">Full 100%</option><option value="percentage">Percentage split</option><option value="fixed">Fixed amount cap</option><option value="itemized">Item-by-item</option>
                      </select></Label>
                      {coverageModes[request.id] === "percentage" && <Label>HMO coverage %<Input type="number" min="0" max="100" step="0.01" value={coveragePercentages[request.id] ?? "100"} onChange={(event) => setCoveragePercentages((current) => ({ ...current, [request.id]: event.target.value }))} /></Label>}
                      {coverageModes[request.id] === "fixed" && <Label>Coverage cap (₦)<Input type="number" min="0" max={pendingTests.filter((test) => chosen.includes(test.id)).reduce((sum, test) => sum + test.price, 0)} step="0.01" value={coverageFixedAmounts[request.id] ?? ""} onChange={(event) => setCoverageFixedAmounts((current) => ({ ...current, [request.id]: event.target.value }))} /></Label>}
                      <p className="self-end text-sm">HMO covered ₦{labSplitPreview(request.id, pendingTests).covered.toLocaleString()} · Patient pays ₦{labSplitPreview(request.id, pendingTests).patient.toLocaleString()} · Already paid ₦0</p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={`lab-auth-code-${request.id}`}>HMO authorization code {labSplitPreview(request.id, pendingTests).covered > 0 ? "*" : ""}</Label>
                      <Input id={`lab-auth-code-${request.id}`} disabled={submitting === request.id} value={labAuthorizationCodes[request.id] ?? ""} onChange={(event) => setLabAuthorizationCodes((current) => ({ ...current, [request.id]: event.target.value }))} />
                      <Label htmlFor={`lab-reason-${request.id}`}>Decision notes *</Label>
                      <Textarea id={`lab-reason-${request.id}`} disabled={submitting === request.id} value={labReasons[request.id] ?? ""} onChange={(event) => setLabReasons((current) => ({ ...current, [request.id]: event.target.value }))} />
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" disabled={submitting === request.id} onClick={() => void reviewLabRequest(request.id, "reject")}>{submitting === request.id && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{submitting === request.id ? "Saving..." : "Deny selected"}</Button>
                      <Button disabled={submitting === request.id} onClick={() => void reviewLabRequest(request.id, "approve")}>{submitting === request.id && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{submitting === request.id ? "Saving..." : "Authorize selected"}</Button>
                    </div>
                  </section>
                );
              })}
              <PaginationControls page={labPage} pageSize={pageSize} totalItems={filteredLabRequests.length} onPageChange={setLabPage} />
            </CardContent>
          </Card>
        </div>
      </div>
    </MainLayout>
  );
}
