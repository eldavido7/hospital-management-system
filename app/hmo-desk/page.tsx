"use client";

import { useEffect, useMemo, useState } from "react";
import { MainLayout } from "@/components/layout/main-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { useHmoStore, type HmoClaim } from "@/lib/client/stores/hmo-store";
import { RefreshCw } from "lucide-react";

export default function HMODeskPage() {
  const { toast } = useToast();
  const { claims, isLoaded, isLoading, error, loadClaims, createClaim, decideClaim } = useHmoStore();
  const [sourceType, setSourceType] = useState<HmoClaim["sourceType"]>("visit");
  const [sourceId, setSourceId] = useState("");
  const [approvalCodes, setApprovalCodes] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [selectedItems, setSelectedItems] = useState<Record<string, string[]>>({});

  useEffect(() => {
    void loadClaims().catch(() => undefined);
  }, [loadClaims]);

  const pending = useMemo(() => claims.filter((claim) => claim.status === "submitted"), [claims]);
  const decided = useMemo(() => claims.filter((claim) => ["approved", "rejected", "cancelled"].includes(claim.status)), [claims]);

  async function submitClaim() {
    if (!sourceId.trim()) return;
    try {
      await createClaim({ sourceType, sourceId: sourceId.trim() });
      setSourceId("");
      toast({ title: "Post-service claim submitted" });
    } catch (reviewError) {
      toast({ title: "Unable to submit claim", description: reviewError instanceof Error ? reviewError.message : "Please retry.", variant: "destructive" });
    }
  }

  async function decide(claim: HmoClaim, decision: "approve" | "reject") {
    const itemIds = selectedItems[claim.id] ?? claim.items.map((item) => item.id);
    try {
      await decideClaim({
        claimNumber: claim.id,
        decision,
        approvalCode: approvalCodes[claim.id]?.trim(),
        reason: reasons[claim.id]?.trim(),
        itemIds,
      });
      toast({ title: decision === "approve" ? "Claim approved" : "Claim rejected" });
    } catch (reviewError) {
      toast({ title: "Unable to decide claim", description: reviewError instanceof Error ? reviewError.message : "Please retry.", variant: "destructive" });
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">HMO Claims Desk</h1>
            <p className="text-muted-foreground">Post-service claims only. Pre-service decisions remain on the Authorizations page.</p>
          </div>
          <Button variant="outline" onClick={() => void loadClaims(true)} disabled={isLoading}><RefreshCw className="mr-2 h-4 w-4" /> Refresh</Button>
        </div>

        {error && (
          <div role="alert" className="space-y-2 text-sm text-destructive">
            <p>{error}</p>
            <Button variant="outline" onClick={() => void loadClaims(true)}>Retry</Button>
          </div>
        )}

        <Card>
          <CardHeader><CardTitle>Create post-service claim</CardTitle><CardDescription>Submit once for a completed HMO source record.</CardDescription></CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-[220px_1fr_auto] md:items-end">
            <div className="space-y-2">
              <Label>Source type</Label>
              <Select value={sourceType} onValueChange={(value) => setSourceType(value as HmoClaim["sourceType"])}>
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
            <div className="space-y-2"><Label>Source number</Label><Input value={sourceId} onChange={(event) => setSourceId(event.target.value)} placeholder="Visit, request, order or admission number" /></div>
            <Button onClick={() => void submitClaim()} disabled={!sourceId.trim()}>Submit claim</Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Pending claims ({pending.length})</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {isLoading && !isLoaded && <p className="py-6 text-center text-muted-foreground">Loading claims...</p>}
            {isLoaded && pending.length === 0 && !error && <p className="py-6 text-center text-muted-foreground">No submitted claims are pending.</p>}
            {pending.map((claim) => (
              <article key={claim.id} className="space-y-3 rounded border p-4">
                <div className="flex flex-wrap justify-between gap-2">
                  <div><strong>{claim.patientName} · {claim.patientId}</strong><p className="text-sm text-muted-foreground">{claim.id} · {claim.providerName} · {claim.sourceType} {claim.sourceId}</p></div>
                  <Badge variant="outline">Submitted</Badge>
                </div>
                <div className="space-y-2">
                  {claim.items.map((item) => (
                    <label key={item.id} className="flex items-center justify-between rounded border p-2 text-sm">
                      <span><input type="checkbox" className="mr-2" checked={(selectedItems[claim.id] ?? claim.items.map((row) => row.id)).includes(item.id)} onChange={(event) => setSelectedItems((current) => {
                        const currentIds = current[claim.id] ?? claim.items.map((row) => row.id);
                        return { ...current, [claim.id]: event.target.checked ? [...currentIds, item.id] : currentIds.filter((id) => id !== item.id) };
                      })} />{item.description}</span>
                      <span>₦{item.submittedAmount.toLocaleString()}</span>
                    </label>
                  ))}
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="space-y-2"><Label>Approval code</Label><Input value={approvalCodes[claim.id] ?? ""} onChange={(event) => setApprovalCodes((current) => ({ ...current, [claim.id]: event.target.value }))} /></div>
                  <div className="space-y-2"><Label>Decision reason</Label><Textarea value={reasons[claim.id] ?? ""} onChange={(event) => setReasons((current) => ({ ...current, [claim.id]: event.target.value }))} /></div>
                </div>
                <div className="flex gap-2"><Button variant="outline" onClick={() => void decide(claim, "reject")}>Reject</Button><Button onClick={() => void decide(claim, "approve")}>Approve selected</Button></div>
              </article>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Claim history</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {isLoaded && decided.length === 0 && !error && <p className="py-6 text-center text-muted-foreground">No decided claims.</p>}
            {decided.map((claim) => (
              <div key={claim.id} className="flex flex-wrap justify-between gap-2 rounded border p-3">
                <div><strong>{claim.patientName} · {claim.id}</strong><p className="text-sm text-muted-foreground">{claim.providerName} · {claim.sourceType} {claim.sourceId}{claim.approvalCode ? ` · approval ${claim.approvalCode}` : ""}</p></div>
                <Badge variant="outline">{claim.status}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </MainLayout>
  );
}
