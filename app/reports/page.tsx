"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MainLayout } from "@/components/layout/main-layout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/components/ui/use-toast";
import { useReportStore } from "@/lib/client/stores/report-store";
import { downloadCsv } from "@/lib/client/csv";
import { Download, Loader2, RefreshCw } from "lucide-react";

function isoDate(offsetDays = 0) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

export default function ReportsPage() {
  const { toast } = useToast();
  const { overview, isLoading, error, loadOverview } = useReportStore();
  const [from, setFrom] = useState(() => isoDate(-30));
  const [to, setTo] = useState(() => isoDate());

  useEffect(() => {
    void loadOverview({ from, to }).catch((loadError) => toast({
      title: "Unable to load reports",
      description: loadError instanceof Error ? loadError.message : "Please retry.",
      variant: "destructive",
    }));
  }, []);

  async function refresh() {
    try {
      await loadOverview({ from, to }, true);
    } catch (loadError) {
      toast({
        title: "Unable to refresh reports",
        description: loadError instanceof Error ? loadError.message : "Please retry.",
        variant: "destructive",
      });
    }

  }

  function exportRevenueCsv() {
    if (!overview) return;
    downloadCsv(`revenue-${from}-${to}.csv`, [
      ["Metric", "Amount", "Transactions"],
      ["Paid revenue", overview.revenue.paid, overview.revenue.paidTransactions],
      ["Billed", overview.revenue.billed, ""],
      ["Outstanding", overview.revenue.outstanding, ""],
      [],
      ["Bill type", "Count", "Billed"],
      ...overview.billBreakdown.map((row) => [
        row.type,
        row.count,
        row.billed,
      ]),
    ]);
  }

  function exportClaimsCsv() {
    if (!overview) return;
    downloadCsv(`hmo-claims-${from}-${to}.csv`, [
      ["Status", "Count", "Submitted", "Approved"],
      ...overview.claimBreakdown.map((row) => [
        row.status,
        row.count,
        row.submitted,
        row.approved,
      ]),
    ]);
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h1 className="text-3xl font-bold tracking-tight">Reports</h1><p className="text-muted-foreground">Server-derived financial and operational reporting for the selected date range.</p></div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={exportRevenueCsv} disabled={!overview}>{<Download className="mr-2 h-4 w-4" />}Export Revenue CSV</Button>
            <Button variant="outline" onClick={exportClaimsCsv} disabled={!overview}>{<Download className="mr-2 h-4 w-4" />}Export HMO Claims CSV</Button>
            <Button variant="outline" onClick={() => void refresh()} disabled={isLoading}>{isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isLoading ? "Refreshing..." : "Refresh"}</Button>
          </div>
        </div>
        <Card><CardHeader><CardTitle>Report range</CardTitle></CardHeader><CardContent className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <div className="space-y-2"><Label>From</Label><Input disabled={isLoading} type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></div>
          <div className="space-y-2"><Label>To</Label><Input disabled={isLoading} type="date" value={to} onChange={(event) => setTo(event.target.value)} /></div>
          <Button onClick={() => void refresh()} disabled={!from || !to || isLoading}>{isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isLoading ? "Applying..." : "Apply range"}</Button>
        </CardContent></Card>
        {error && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{error}</p><Button variant="outline" disabled={isLoading} onClick={() => void refresh()}>{isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isLoading ? "Retrying..." : "Retry"}</Button></div>}
        {isLoading && !overview && <p className="text-sm text-muted-foreground">Loading reports...</p>}
        {overview && (
          <>
            <div className="grid gap-4 md:grid-cols-4">
              <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Paid revenue</CardTitle></CardHeader><CardContent className="text-2xl font-bold">₦{overview.revenue.paid.toLocaleString()}</CardContent></Card>
              <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Billed</CardTitle></CardHeader><CardContent className="text-2xl font-bold">₦{overview.revenue.billed.toLocaleString()}</CardContent></Card>
              <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Outstanding</CardTitle></CardHeader><CardContent className="text-2xl font-bold">₦{overview.revenue.outstanding.toLocaleString()}</CardContent></Card>
              <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Payment transactions</CardTitle></CardHeader><CardContent className="text-2xl font-bold">{overview.revenue.paidTransactions}</CardContent></Card>
            </div>
            <Card>
              <CardHeader><CardTitle>Revenue mix</CardTitle><CardDescription>Paid, billed, and outstanding totals for the selected range.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                {([
                  ["Paid", overview.revenue.paid, "bg-emerald-500"],
                  ["Billed", overview.revenue.billed, "bg-blue-500"],
                  ["Outstanding", overview.revenue.outstanding, "bg-amber-500"],
                ] as const).map(([label, value, color]) => {
                  const max = Math.max(overview.revenue.billed, overview.revenue.paid, overview.revenue.outstanding, 1);
                  return <div key={label} className="space-y-1"><div className="flex justify-between text-sm"><span>{label}</span><strong>₦{value.toLocaleString()}</strong></div><div className="h-2 rounded-full bg-muted"><div className={`h-2 rounded-full ${color}`} style={{ width: `${Math.min(100, (value / max) * 100)}%` }} /></div></div>;
                })}
              </CardContent>
            </Card>
            <div className="grid gap-4 md:grid-cols-3">
              <Card><CardHeader><CardTitle>Bill types</CardTitle></CardHeader><CardContent><Table><TableHeader><TableRow><TableHead>Type</TableHead><TableHead>Count</TableHead><TableHead>Amount</TableHead></TableRow></TableHeader><TableBody>{overview.billBreakdown.map((row) => <TableRow key={row.type}><TableCell>{row.type}</TableCell><TableCell>{row.count}</TableCell><TableCell>₦{row.billed.toLocaleString()}</TableCell></TableRow>)}</TableBody></Table>{overview.billBreakdown.length === 0 && <p className="py-4 text-center text-muted-foreground">No bills in range.</p>}</CardContent></Card>
              <Card><CardHeader><CardTitle>Operations</CardTitle></CardHeader><CardContent className="grid grid-cols-2 gap-3">{Object.entries(overview.operational).map(([label, value]) => <div key={label} className="rounded border p-3"><p className="text-xs capitalize text-muted-foreground">{label.replaceAll(/([A-Z])/g, " $1")}</p><p className="text-xl font-semibold">{value}</p></div>)}</CardContent></Card>
              <Card><CardHeader><CardTitle>HMO claims</CardTitle></CardHeader><CardContent><Table><TableHeader><TableRow><TableHead>Status</TableHead><TableHead>Count</TableHead><TableHead>Approved</TableHead></TableRow></TableHeader><TableBody>{overview.claimBreakdown.map((row) => <TableRow key={row.status}><TableCell>{row.status}</TableCell><TableCell>{row.count}</TableCell><TableCell>₦{row.approved.toLocaleString()}</TableCell></TableRow>)}</TableBody></Table>{overview.claimBreakdown.map((row) => { const submitted = row.submitted || 1; return <div key={`bar-${row.status}`} className="mt-3 space-y-1"><div className="flex justify-between text-xs"><span>{row.status}</span><span>₦{row.approved.toLocaleString()} / ₦{row.submitted.toLocaleString()}</span></div><div className="h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-violet-500" style={{ width: `${Math.min(100, (row.approved / submitted) * 100)}%` }} /></div></div>; })}{overview.claimBreakdown.length === 0 && <p className="py-4 text-center text-muted-foreground">No claims in range.</p>}</CardContent></Card>
            </div>
            <Card><CardHeader><CardTitle>HMO providers</CardTitle><CardDescription>Submitted and approved claim totals.</CardDescription></CardHeader><CardContent>
              <Table><TableHeader><TableRow><TableHead>Provider</TableHead><TableHead>Claims</TableHead><TableHead>Submitted</TableHead><TableHead>Approved</TableHead><TableHead /></TableRow></TableHeader><TableBody>{overview.providerBreakdown.map((row) => <TableRow key={row.provider}><TableCell>{row.provider}</TableCell><TableCell>{row.count}</TableCell><TableCell>₦{row.submitted.toLocaleString()}</TableCell><TableCell>₦{row.approved.toLocaleString()}</TableCell><TableCell><Button size="sm" variant="outline" asChild><Link href={`/reports/details/${encodeURIComponent(row.provider)}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`}>View details</Link></Button></TableCell></TableRow>)}</TableBody></Table>
              {overview.providerBreakdown.length === 0 && <p className="py-4 text-center text-muted-foreground">No provider claim activity in range.</p>}
            </CardContent></Card>
          </>
        )}
      </div>
    </MainLayout>
  );
}
