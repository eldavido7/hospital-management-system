"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { MainLayout } from "@/components/layout/main-layout";
import { PageLoading } from "@/components/ui/page-loading";
import { PaginationControls } from "@/components/pagination-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { useAuth } from "@/context/auth-context";
import { useHmoStore, type HmoClaim } from "@/lib/client/stores/hmo-store";
import { ArrowRight, Loader2, RefreshCw } from "lucide-react";

export default function HMODeskPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const canViewServiceAuthorizations =
    user?.role === "super_admin" ||
    user?.role === "manager" ||
    user?.role === "hmo_desk" ||
    user?.role === "hmo_admin";
  const { claims, claimsLoaded, isLoading, error, loadClaims, createClaim, decideClaim, resolveClaimItems } = useHmoStore();
  const [sourceType, setSourceType] = useState<HmoClaim["sourceType"]>("visit");
  const [sourceId, setSourceId] = useState("");
  const [approvalCodes, setApprovalCodes] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [selectedItems, setSelectedItems] = useState<Record<string, string[]>>({});
  const [coverageModes, setCoverageModes] = useState<Record<string, "full" | "percentage" | "fixed" | "itemized">>({});
  const [coveragePercentages, setCoveragePercentages] = useState<Record<string, string>>({});
  const [coverageFixedAmounts, setCoverageFixedAmounts] = useState<Record<string, string>>({});
  const [itemCoverageModes, setItemCoverageModes] = useState<Record<string, "full" | "percentage" | "fixed" | "excluded">>({});
  const [itemCoverageValues, setItemCoverageValues] = useState<Record<string, string>>({});
  const [selectedRejectedItems, setSelectedRejectedItems] = useState<Record<string, string[]>>({});
  const [patientPayReasons, setPatientPayReasons] = useState<Record<string, string>>({});
  const [cancellationReasons, setCancellationReasons] = useState<Record<string, string>>({});
  const [patientConsents, setPatientConsents] = useState<Record<string, boolean>>({});
  const [submittingClaim, setSubmittingClaim] = useState(false);
  const [pendingDecision, setPendingDecision] = useState<string | null>(null);
  const [pendingDecisions, setPendingDecisions] = useState<Record<string, boolean>>({});
  const [pendingPage, setPendingPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const pageSize = 5;

  useEffect(() => {
    let active = true;
    void loadClaims().catch((loadError) => {
      if (active) toast({ title: "Unable to load HMO claims", description: loadError instanceof Error ? loadError.message : "Refresh and retry.", variant: "destructive" });
    });
    return () => { active = false; };
  }, [loadClaims, toast]);

  const pending = useMemo(() => claims.filter((claim) => claim.status === "submitted"), [claims]);
  const decided = useMemo(() => claims.filter((claim) => ["approved", "rejected", "cancelled"].includes(claim.status)), [claims]);
  const visiblePending = pending.slice((pendingPage - 1) * pageSize, pendingPage * pageSize);
  const visibleDecided = decided.slice((historyPage - 1) * pageSize, historyPage * pageSize);
  const selectableClaimItemIds = (claim: HmoClaim) =>
    claim.items
      .filter((item) => item.status === "submitted" && item.resolution === "unresolved")
      .map((item) => item.id);

  async function submitClaim() {
    if (!sourceId.trim()) return;
    setSubmittingClaim(true);
    try {
      await createClaim({ sourceType, sourceId: sourceId.trim() });
      setSourceId("");
      toast({ title: "Post-service claim submitted" });
    } catch (reviewError) {
      toast({ title: "Unable to submit claim", description: reviewError instanceof Error ? reviewError.message : "Please retry.", variant: "destructive" });
    } finally {
      setSubmittingClaim(false);
    }
  }

  async function decide(claim: HmoClaim, decision: "approve" | "reject") {
    const selectableIds = selectableClaimItemIds(claim);
    const itemIds = (selectedItems[claim.id] ?? selectableIds).filter((id) => selectableIds.includes(id));
    if (!itemIds.length) return;
    const coverageMode = coverageModes[claim.id] ?? "full";
    const itemCoverage = coverageMode === "itemized"
      ? claim.items.filter((item) => itemIds.includes(item.id)).map((item) => {
          const itemKey = `${claim.id}:${item.id}`;
          const mode = itemCoverageModes[itemKey] ?? "full";
          const value = Number(itemCoverageValues[itemKey] ?? "");
          return {
            itemId: item.id,
            mode,
            ...(mode === "percentage" ? { percentage: value } : {}),
            ...(mode === "fixed" ? { fixedAmount: value } : {}),
            note: reasons[claim.id]?.trim(),
          };
        })
      : undefined;
    const actionKey = `claim:${claim.id}:${decision}`;
    setPendingDecision(actionKey);
    try {
      await decideClaim({
        claimNumber: claim.id,
        decision,
        approvalCode: approvalCodes[claim.id]?.trim(),
        reason: reasons[claim.id]?.trim(),
        itemIds,
        coverageMode,
        percentage: coverageMode === "percentage" ? Number(coveragePercentages[claim.id] ?? "100") : undefined,
        fixedAmount: coverageMode === "fixed" ? Number(coverageFixedAmounts[claim.id] ?? "0") : undefined,
        itemCoverage,
      });
      toast({ title: decision === "approve" ? "Claim approved" : "Claim rejected" });
    } catch (reviewError) {
      toast({ title: "Unable to decide claim", description: reviewError instanceof Error ? reviewError.message : "Please retry.", variant: "destructive" });
    } finally {
      setPendingDecision((current) => current === actionKey ? null : current);
    }

  }

  function splitPreview(claim: HmoClaim) {
    const mode = coverageModes[claim.id] ?? "full";
    const selected = new Set(selectedItems[claim.id] ?? selectableClaimItemIds(claim));
    const selectedLines = claim.items.filter((item) => selected.has(item.id));
    const gross = selectedLines.reduce((sum, item) => sum + item.submittedAmount, 0);
    if (mode === "full") return { covered: gross, patient: 0 };
    if (mode === "percentage") {
      const percent = Math.max(0, Math.min(100, Number(coveragePercentages[claim.id] ?? 100)));
      const covered = Math.round(gross * percent) / 100;
      return { covered, patient: Math.max(0, gross - covered) };
    }
    if (mode === "fixed") {
      const covered = Math.max(0, Math.min(gross, Number(coverageFixedAmounts[claim.id] ?? 0)));
      return { covered, patient: gross - covered };
    }
    const lines = selectedLines.map((item) => {
      const itemKey = `${claim.id}:${item.id}`;
      const itemMode = itemCoverageModes[itemKey] ?? "full";
      const value = Number(itemCoverageValues[itemKey] ?? 0);
      const covered = itemMode === "full"
        ? item.submittedAmount
        : itemMode === "excluded"
          ? 0
          : itemMode === "percentage"
            ? Math.round(item.submittedAmount * Math.max(0, Math.min(100, value))) / 100
            : Math.max(0, Math.min(item.submittedAmount, value));
      return { covered, patient: item.submittedAmount - covered };
    });
    return {
      covered: lines.reduce((sum, line) => sum + line.covered, 0),
      patient: lines.reduce((sum, line) => sum + line.patient, 0),
    };
  }

  async function resolveRejectedItems(claim: HmoClaim, resolution: "cancel" | "patient_pay") {
    const itemIds = selectedRejectedItems[claim.id] ?? [];
    const reason = resolution === "patient_pay"
      ? patientPayReasons[claim.id] ?? "Patient chose private payment after HMO denial"
      : cancellationReasons[claim.id] ?? "HMO denied - patient declined cash payment";
    if (!itemIds.length || !reason.trim()) return;
    if (resolution === "patient_pay" && !patientConsents[claim.id]) {
      toast({ title: "Patient consent required", description: "Confirm patient or representative consent before creating a cash bill.", variant: "destructive" });
      return;
    }
    const key = `resolve:${claim.id}`;
    setPendingDecisions((current) => ({ ...current, [key]: true }));
    try {
      await resolveClaimItems({
        claimNumber: claim.id,
        itemIds,
        resolution,
        reason,
        patientConsent: resolution === "patient_pay" && patientConsents[claim.id] === true,
      });
      setSelectedRejectedItems((current) => ({ ...current, [claim.id]: [] }));
      setPatientConsents((current) => ({ ...current, [claim.id]: false }));
      toast({
        title: resolution === "patient_pay" ? "Patient-pay bill created" : "Rejected claim items cancelled",
        description: resolution === "patient_pay"
          ? "The original HMO claim remains rejected; the separate bill is available at Cash Point."
          : "The selected claim items were cancelled with an audit record.",
      });
    } catch (reviewError) {
      toast({ title: "Unable to resolve rejected claim items", description: reviewError instanceof Error ? reviewError.message : "Please retry.", variant: "destructive" });
    } finally {
      setPendingDecisions((current) => ({ ...current, [key]: false }));
    }
  }

  if (!claimsLoaded && isLoading) {
    return <MainLayout><PageLoading label="Loading HMO claims..." /></MainLayout>;
  }

  if (!claimsLoaded && error) {
    return (
      <MainLayout>
        <div className="mx-auto flex min-h-64 max-w-lg flex-col items-center justify-center gap-3 text-center">
          <p className="font-medium">Unable to load HMO claims</p>
          <p className="text-sm text-muted-foreground">{error}</p>
          <Button variant="outline" onClick={() => void loadClaims(true).catch((loadError) => toast({ title: "Unable to refresh HMO claims", description: loadError instanceof Error ? loadError.message : "Please retry.", variant: "destructive" }))}>
            <RefreshCw className="mr-2 h-4 w-4" />Retry
          </Button>
        </div>
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">HMO Claims Desk</h1>
            <p className="text-muted-foreground">Post-service claims only. Pre-service decisions remain on the Authorizations page.</p>
          </div>
          <div className="flex gap-2">
            {canViewServiceAuthorizations && (
              <Button variant="outline" asChild>
                <Link href="/hmo-desk/authorizations">
                  Service Authorizations
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Link>
              </Button>
            )}
            <Button variant="outline" onClick={() => void loadClaims(true).catch((loadError) => toast({ title: "Unable to refresh claims", description: loadError instanceof Error ? loadError.message : "Please retry.", variant: "destructive" }))} disabled={isLoading}>{isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isLoading ? "Refreshing..." : "Refresh"}</Button>
          </div>
        </div>

        {error && (
          <div role="alert" className="space-y-2 text-sm text-destructive">
            <p>{error}</p>
            <Button variant="outline" disabled={isLoading} onClick={() => void loadClaims(true).catch((loadError) => toast({ title: "Unable to refresh claims", description: loadError instanceof Error ? loadError.message : "Please retry.", variant: "destructive" }))}>{isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isLoading ? "Retrying..." : "Retry"}</Button>
          </div>
        )}

        <Card>
          <CardHeader><CardTitle>Create post-service claim</CardTitle><CardDescription>Submit once for a completed HMO source record.</CardDescription></CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-[220px_1fr_auto] md:items-end">
            <div className="space-y-2">
              <Label>Source type</Label>
              <Select disabled={submittingClaim} value={sourceType} onValueChange={(value) => setSourceType(value as HmoClaim["sourceType"])}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="visit">Visit</SelectItem>
                  <SelectItem value="lab">Laboratory</SelectItem>
                  <SelectItem value="pharmacy">Pharmacy</SelectItem>
                  <SelectItem value="vaccination">Vaccination</SelectItem>
                  <SelectItem value="inpatient">Inpatient admission</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2"><Label>Source number</Label><Input disabled={submittingClaim} value={sourceId} onChange={(event) => setSourceId(event.target.value)} placeholder="Visit, request, order or admission number" /></div>
            <Button onClick={() => void submitClaim()} disabled={!sourceId.trim() || submittingClaim}>{submittingClaim ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}{submittingClaim ? "Submitting..." : "Submit claim"}</Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Pending claims ({pending.length})</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {isLoading && !claimsLoaded && <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading claims...</div>}
            {claimsLoaded && pending.length === 0 && !error && <p className="py-6 text-center text-muted-foreground">No submitted claims are pending.</p>}
            {visiblePending.map((claim) => (
              <article key={claim.id} className="space-y-3 rounded border p-4">
                <div className="flex flex-wrap justify-between gap-2">
                  <div><strong>{claim.patientName} · {claim.patientId}</strong><p className="text-sm text-muted-foreground">{claim.id} · {claim.providerName} · {claim.sourceType === "inpatient" ? "Inpatient final discharge" : claim.sourceType} {claim.sourceId}</p></div>
                  <Badge variant="outline">
                    {claim.sourceType === "inpatient" ? "Awaiting final discharge authorization" : "Submitted"}
                  </Badge>
                </div>
                <div className="grid gap-3 rounded bg-muted/40 p-3 md:grid-cols-3">
                  <label className="space-y-1 text-sm">Coverage mode
                    <select className="w-full rounded border bg-background p-2" disabled={pendingDecision?.startsWith(`claim:${claim.id}:`) ?? false} value={coverageModes[claim.id] ?? "full"} onChange={(event) => setCoverageModes((current) => ({ ...current, [claim.id]: event.target.value as "full" | "percentage" | "fixed" | "itemized" }))}>
                      <option value="full">Full 100%</option>
                      <option value="percentage">Percentage split</option>
                      <option value="fixed">Fixed amount cap</option>
                      <option value="itemized">Item-by-item</option>
                    </select>
                  </label>
                  {coverageModes[claim.id] === "percentage" && <label className="space-y-1 text-sm">HMO coverage %
                    <Input type="number" min="0" max="100" step="0.01" value={coveragePercentages[claim.id] ?? "100"} onChange={(event) => setCoveragePercentages((current) => ({ ...current, [claim.id]: event.target.value }))} />
                  </label>}
                  {coverageModes[claim.id] === "fixed" && <label className="space-y-1 text-sm">HMO coverage cap (₦)
                    <Input type="number" min="0" max={claim.items.filter((item) => (selectedItems[claim.id] ?? selectableClaimItemIds(claim)).includes(item.id)).reduce((sum, item) => sum + item.submittedAmount, 0)} step="0.01" value={coverageFixedAmounts[claim.id] ?? ""} onChange={(event) => setCoverageFixedAmounts((current) => ({ ...current, [claim.id]: event.target.value }))} />
                  </label>}
                  <div className="text-sm md:col-span-3">
                    <strong>HMO Covered:</strong> ₦{splitPreview(claim).covered.toLocaleString()} · <strong>Patient Pays:</strong> ₦{splitPreview(claim).patient.toLocaleString()} · <strong>Already Paid:</strong> ₦{claim.alreadyPaidAmount.toLocaleString()}
                  </div>
                </div>
                <div className="space-y-2">
                  {claim.items.map((item) => (
                    <label key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm">
                      <span><input type="checkbox" className="mr-2" disabled={(pendingDecision?.startsWith(`claim:${claim.id}:`) ?? false) || item.status !== "submitted" || item.resolution !== "unresolved"} checked={(selectedItems[claim.id] ?? selectableClaimItemIds(claim)).includes(item.id)} onChange={(event) => setSelectedItems((current) => {
                        const currentIds = current[claim.id] ?? selectableClaimItemIds(claim);
                        return { ...current, [claim.id]: event.target.checked ? [...currentIds, item.id] : currentIds.filter((id) => id !== item.id) };
                      })} />{item.description}</span>
                      <span>₦{item.submittedAmount.toLocaleString()} · {item.status}{item.resolution !== "unresolved" ? ` · ${item.resolution.replaceAll("_", " ")}` : ""}</span>
                      {coverageModes[claim.id] === "itemized" && item.status === "submitted" && <span className="flex gap-2">
                        <select className="rounded border bg-background p-1" disabled={pendingDecision?.startsWith(`claim:${claim.id}:`) ?? false} value={itemCoverageModes[`${claim.id}:${item.id}`] ?? "full"} onChange={(event) => setItemCoverageModes((current) => ({ ...current, [`${claim.id}:${item.id}`]: event.target.value as "full" | "percentage" | "fixed" | "excluded" }))}>
                          <option value="full">Approve 100%</option><option value="percentage">Partial %</option><option value="fixed">Partial ₦</option><option value="excluded">Reject / uncovered</option>
                        </select>
                        {["percentage", "fixed"].includes(itemCoverageModes[`${claim.id}:${item.id}`] ?? "") && <Input className="w-28" type="number" min="0" step="0.01" max={itemCoverageModes[`${claim.id}:${item.id}`] === "percentage" ? 100 : item.submittedAmount} value={itemCoverageValues[`${claim.id}:${item.id}`] ?? ""} onChange={(event) => setItemCoverageValues((current) => ({ ...current, [`${claim.id}:${item.id}`]: event.target.value }))} />}
                      </span>}
                    </label>
                  ))}
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="space-y-2"><Label>Authorization code</Label><Input disabled={pendingDecision?.startsWith(`claim:${claim.id}:`) ?? false} value={approvalCodes[claim.id] ?? ""} onChange={(event) => setApprovalCodes((current) => ({ ...current, [claim.id]: event.target.value }))} /></div>
                  <div className="space-y-2"><Label>Decision note (required for partial/uncovered amounts)</Label><Textarea disabled={pendingDecision?.startsWith(`claim:${claim.id}:`) ?? false} value={reasons[claim.id] ?? ""} onChange={(event) => setReasons((current) => ({ ...current, [claim.id]: event.target.value }))} /></div>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" disabled={(pendingDecision?.startsWith(`claim:${claim.id}:`) ?? false) || selectableClaimItemIds(claim).length === 0} onClick={() => void decide(claim, "reject")}>{pendingDecision === `claim:${claim.id}:reject` && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingDecision === `claim:${claim.id}:reject` ? "Rejecting..." : "Reject"}</Button>
                  <Button disabled={(pendingDecision?.startsWith(`claim:${claim.id}:`) ?? false) || selectableClaimItemIds(claim).length === 0} onClick={() => void decide(claim, "approve")}>{pendingDecision === `claim:${claim.id}:approve` && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingDecision === `claim:${claim.id}:approve` ? "Approving..." : "Approve selected"}</Button>
                </div>
              </article>
            ))}
            <PaginationControls page={pendingPage} pageSize={pageSize} totalItems={pending.length} onPageChange={setPendingPage} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Claim history</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {claimsLoaded && decided.length === 0 && !error && <p className="py-6 text-center text-muted-foreground">No decided claims.</p>}
            {visibleDecided.map((claim) => (
              <article key={claim.id} className="space-y-3 rounded border p-3">
                <div className="flex flex-wrap justify-between gap-2">
                  <div><strong>{claim.patientName} · {claim.id}</strong><p className="text-sm text-muted-foreground">{claim.providerName} · {claim.sourceType} {claim.sourceId}{claim.approvalCode ? ` · approval ${claim.approvalCode}` : ""}</p></div>
                  <Badge variant="outline">{claim.status}</Badge>
                </div>
                {claim.items.map((item) => {
                  const unresolved = claim.status === "rejected" && item.status === "rejected" && item.resolution === "unresolved";
                  const selected = selectedRejectedItems[claim.id] ?? [];
                  return <label key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm">
                    <span className="flex items-center gap-2">
                      {unresolved ? <Checkbox
                        disabled={pendingDecisions[`resolve:${claim.id}`]}
                        checked={selected.includes(item.id)}
                        onCheckedChange={(checked) => setSelectedRejectedItems((current) => {
                          const currentIds = current[claim.id] ?? [];
                          return {
                            ...current,
                            [claim.id]: checked === true
                              ? currentIds.includes(item.id) ? currentIds : [...currentIds, item.id]
                              : currentIds.filter((id) => id !== item.id),
                          };
                        })}
                      /> : null}
                      {item.description} · {item.status}{item.resolution !== "unresolved" ? ` · ${item.resolution.replaceAll("_", " ")}` : ""}
                      {item.resolutionReason ? ` · ${item.resolutionReason}` : ""}
                    </span>
                    <span>HMO ₦{item.hmoCoveredAmount.toLocaleString()} · Patient ₦{item.patientShareAmount.toLocaleString()} · Paid ₦{item.patientPaidAmount.toLocaleString()}{item.patientPayBillId ? ` · ${item.patientPayBillId}` : ""}</span>
                  </label>;
                })}
                {claim.status === "rejected" && claim.items.some((item) => item.status === "rejected" && item.resolution === "unresolved") ? (
                  <div className="space-y-3 border-t pt-3">
                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="space-y-2"><Label>Reason for private payment</Label><Textarea disabled={pendingDecisions[`resolve:${claim.id}`]} value={patientPayReasons[claim.id] ?? "Patient chose private payment after HMO denial"} onChange={(event) => setPatientPayReasons((current) => ({ ...current, [claim.id]: event.target.value }))} /></div>
                      <div className="space-y-2"><Label>Cancellation reason</Label><Textarea disabled={pendingDecisions[`resolve:${claim.id}`]} value={cancellationReasons[claim.id] ?? "HMO denied - patient declined cash payment"} onChange={(event) => setCancellationReasons((current) => ({ ...current, [claim.id]: event.target.value }))} /></div>
                    </div>
                    <label className="flex items-center gap-2 text-sm"><Checkbox disabled={pendingDecisions[`resolve:${claim.id}`]} checked={patientConsents[claim.id] === true} onCheckedChange={(checked) => setPatientConsents((current) => ({ ...current, [claim.id]: checked === true }))} />Patient/representative consented to private cash payment</label>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" disabled={pendingDecisions[`resolve:${claim.id}`] || (selectedRejectedItems[claim.id] ?? []).length === 0} onClick={() => void resolveRejectedItems(claim, "cancel")}>{pendingDecisions[`resolve:${claim.id}`] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingDecisions[`resolve:${claim.id}`] ? "Saving..." : "Cancel selected rejected items"}</Button>
                      <Button disabled={pendingDecisions[`resolve:${claim.id}`] || (selectedRejectedItems[claim.id] ?? []).length === 0 || !patientConsents[claim.id]} onClick={() => void resolveRejectedItems(claim, "patient_pay")}>{pendingDecisions[`resolve:${claim.id}`] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingDecisions[`resolve:${claim.id}`] ? "Saving..." : "Convert selected to patient-pay"}</Button>
                    </div>
                  </div>
                ) : null}
              </article>
            ))}
            <PaginationControls page={historyPage} pageSize={pageSize} totalItems={decided.length} onPageChange={setHistoryPage} />
          </CardContent>
        </Card>
      </div>
    </MainLayout>
  );
}
