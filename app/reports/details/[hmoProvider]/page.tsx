"use client";

import { use, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { MainLayout } from "@/components/layout/main-layout";
import { PageLoading } from "@/components/ui/page-loading";
import { PaginationControls } from "@/components/pagination-controls";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/components/ui/use-toast";
import { useReportStore } from "@/lib/client/stores/report-store";
import { downloadCsv } from "@/lib/client/csv";
import { ArrowLeft, Download, Loader2, RefreshCw } from "lucide-react";

export default function HMODetailsPage({ params }: { params: Promise<{ hmoProvider: string }> }) {
  const resolved = use(params);
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const { hmoReport, hmoReportKey, hmoReportHasLoaded, isLoading, error, loadHmoReport } = useReportStore();
  const providerName = decodeURIComponent(resolved.hmoProvider);
  const from = searchParams.get("from") || undefined;
  const to = searchParams.get("to") || undefined;
  const [claimPage, setClaimPage] = useState(1);
  const pageSize = 5;
  const visibleClaims = hmoReport?.claims.slice((claimPage - 1) * pageSize, claimPage * pageSize) ?? [];

  useEffect(() => {
    setClaimPage(1);
    const key = `${providerName}:${from ?? ""}:${to ?? ""}`;
    if (!error && !(hmoReportHasLoaded && hmoReportKey === key)) {
      void loadHmoReport(providerName, { from, to }).catch((loadError) => toast({
        title: "Unable to load HMO report",
        description: loadError instanceof Error ? loadError.message : "Please retry.",
        variant: "destructive",
      }));
    }
  }, [providerName, from, to, hmoReportKey, hmoReportHasLoaded, error, loadHmoReport, toast]);

  async function refresh() {
    try {
      await loadHmoReport(providerName, { from, to }, true);
    } catch (loadError) {
      toast({
        title: "Unable to refresh HMO report",
        description: loadError instanceof Error ? loadError.message : "Please retry.",
        variant: "destructive",
      });
    }

  }

  function exportClaimsCsv() {
    if (!hmoReport) return;
    downloadCsv(`hmo-${providerName}-${from}-${to}.csv`, [
      ["Claim", "Patient", "Policy", "Source", "Status", "Approval Code", "Item", "Quantity", "Submitted", "Approved", "Item Status"],
      ...hmoReport.claims.flatMap((claim) =>
        claim.items.map((item) => [
          claim.id,
          `${claim.patientName} (${claim.patientId})`,
          claim.policyNumber ?? "",
          `${claim.sourceType} ${claim.sourceId}`,
          claim.status,
          claim.approvalCode ?? "",
          item.description,
          item.quantity,
          item.submittedAmount,
          item.approvedAmount ?? "",
          item.status,
        ]),
      ),
    ]);
  }

  if (isLoading && !hmoReport && !hmoReportHasLoaded) {
    return <MainLayout><PageLoading label="Loading HMO report..." /></MainLayout>;
  }

  if (!hmoReportHasLoaded && error) {
    return (
      <MainLayout>
        <div className="mx-auto flex min-h-64 max-w-lg flex-col items-center justify-center gap-3 text-center">
          <p className="font-medium">Unable to load HMO report</p>
          <p className="text-sm text-muted-foreground">{error}</p>
          <Button variant="outline" onClick={() => void refresh()}><RefreshCw className="mr-2 h-4 w-4" />Retry</Button>
        </div>
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h1 className="text-3xl font-bold tracking-tight">HMO Report: {providerName}</h1><p className="text-muted-foreground">{from && to ? `${from} through ${to}` : "All Time"}</p></div>
          <div className="flex gap-2"><Button variant="outline" asChild><a href="/reports"><ArrowLeft className="mr-2 h-4 w-4" /> Back</a></Button><Button variant="outline" onClick={exportClaimsCsv} disabled={!hmoReport}><Download className="mr-2 h-4 w-4" />Export Claims CSV</Button><Button variant="outline" onClick={() => void refresh()} disabled={isLoading}>{isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isLoading ? "Refreshing..." : "Refresh"}</Button></div>
        </div>
        {error && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{error}</p><Button variant="outline" disabled={isLoading} onClick={() => void refresh()}>{isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isLoading ? "Retrying..." : "Retry"}</Button></div>}
        {isLoading && !hmoReport && <p className="text-sm text-muted-foreground">Loading HMO report...</p>}
        {hmoReport && (
          <>
            <div className="grid gap-4 md:grid-cols-3">
              <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Claims</CardTitle></CardHeader><CardContent className="text-2xl font-bold">{hmoReport.summary.totalClaims}</CardContent></Card>
              <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Submitted</CardTitle></CardHeader><CardContent className="text-2xl font-bold">₦{hmoReport.summary.submitted.toLocaleString()}</CardContent></Card>
              <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Approved</CardTitle></CardHeader><CardContent className="text-2xl font-bold">₦{hmoReport.summary.approved.toLocaleString()}</CardContent></Card>
            </div>
            <Card>
              <CardHeader><CardTitle>Claim approval progress</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-1"><div className="flex justify-between text-sm"><span>Approved / submitted</span><strong>₦{hmoReport.summary.approved.toLocaleString()} / ₦{hmoReport.summary.submitted.toLocaleString()}</strong></div><div className="h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-emerald-500" style={{ width: `${Math.min(100, (hmoReport.summary.approved / Math.max(hmoReport.summary.submitted, 1)) * 100)}%` }} /></div></div>
                {(["submitted", "approved", "rejected", "cancelled"] as const).map((status) => {
                  const count = hmoReport.claims.filter((claim) => claim.status === status).length;
                  return <div key={status} className="space-y-1"><div className="flex justify-between text-xs"><span className="capitalize">{status}</span><strong>{count}</strong></div><div className="h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-violet-500" style={{ width: `${Math.min(100, (count / Math.max(hmoReport.claims.length, 1)) * 100)}%` }} /></div></div>;
                })}
              </CardContent>
            </Card>
            <Card><CardHeader><CardTitle>Claim detail</CardTitle></CardHeader><CardContent className="space-y-3">
              {visibleClaims.map((claim) => (
                <article key={claim.id} className="rounded border p-4">
                  <div className="flex flex-wrap justify-between gap-2"><div><strong>{claim.patientName} · {claim.patientId}</strong><p className="text-sm text-muted-foreground">{claim.id} · {claim.sourceType} {claim.sourceId}{claim.approvalCode ? ` · approval ${claim.approvalCode}` : ""}</p></div><Badge variant="outline">{claim.status}</Badge></div>
                  <Table className="mt-3"><TableHeader><TableRow><TableHead>Item</TableHead><TableHead>Submitted</TableHead><TableHead>Approved</TableHead><TableHead>Status</TableHead></TableRow></TableHeader><TableBody>{claim.items.map((item) => <TableRow key={item.id}><TableCell>{item.description}</TableCell><TableCell>₦{item.submittedAmount.toLocaleString()}</TableCell><TableCell>₦{(item.approvedAmount ?? 0).toLocaleString()}</TableCell><TableCell>{item.status}</TableCell></TableRow>)}</TableBody></Table>
                  {claim.rejectionReason && <p className="mt-2 text-sm text-destructive">Rejected: {claim.rejectionReason}</p>}
                </article>
              ))}
              <PaginationControls page={claimPage} pageSize={pageSize} totalItems={hmoReport.claims.length} onPageChange={setClaimPage} />
              {hmoReport.claims.length === 0 && <p className="py-6 text-center text-muted-foreground">No claims found for this provider in range.</p>}
            </CardContent></Card>
          </>
        )}
      </div>
    </MainLayout>
  );
}
