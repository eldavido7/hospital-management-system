"use client";

import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download, Loader2, RefreshCw } from "lucide-react";
import { MainLayout } from "@/components/layout/main-layout";
import { PageLoading } from "@/components/ui/page-loading";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/components/ui/use-toast";
import { useReportStore } from "@/lib/client/stores/report-store";
import { downloadCsv } from "@/lib/client/csv";

type ReportRange = { from?: string; to?: string };
type Preset = "today" | "week" | "month" | "year" | "all" | "custom";

function localIsoDate(date: Date) {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 10);
}

function formatMoney(value: number) {
  return `₦${value.toLocaleString()}`;
}

export default function ReportsPage() {
  const { toast } = useToast();
  const { overview, overviewRange, overviewHasLoaded, isLoading, error, loadOverview } = useReportStore();
  const [preset, setPreset] = useState<Preset>("month");
  const [from, setFrom] = useState(() => {
    const date = new Date();
    date.setDate(1);
    return localIsoDate(date);
  });
  const [to, setTo] = useState(() => localIsoDate(new Date()));
  const [activeTab, setActiveTab] = useState("overview");

  const selectedRange = useMemo<ReportRange>(
    () => preset === "all" ? {} : { from, to },
    [preset, from, to],
  );

  useEffect(() => {
    const key = selectedRange.from || selectedRange.to
      ? `${selectedRange.from ?? ""}:${selectedRange.to ?? ""}`
      : "all";
    if (!error && !(overviewHasLoaded && overviewRange === key)) {
      void loadOverview(selectedRange).catch((loadError) =>
        toast({
          title: "Unable to load reports",
          description: loadError instanceof Error ? loadError.message : "Please retry.",
          variant: "destructive",
        }),
      );
    }
  }, [loadOverview, overviewHasLoaded, overviewRange, error, toast]);

  function applyRange(range: ReportRange, nextPreset: Preset) {
    setPreset(nextPreset);
    setFrom(range.from ?? "");
    setTo(range.to ?? "");
    void loadOverview(range).catch((loadError) =>
      toast({
        title: "Unable to load reports",
        description: loadError instanceof Error ? loadError.message : "Please retry.",
        variant: "destructive",
      }),
    );
  }

  function applyPreset(nextPreset: Exclude<Preset, "custom">) {
    const today = new Date();
    const todayString = localIsoDate(today);
    let range: ReportRange = {};
    if (nextPreset === "today") range = { from: todayString, to: todayString };
    if (nextPreset === "week") {
      const monday = new Date(today);
      const day = monday.getDay();
      monday.setDate(monday.getDate() - (day === 0 ? 6 : day - 1));
      range = { from: localIsoDate(monday), to: todayString };
    }
    if (nextPreset === "month") {
      const start = new Date(today.getFullYear(), today.getMonth(), 1);
      range = { from: localIsoDate(start), to: todayString };
    }
    if (nextPreset === "year") {
      const start = new Date(today.getFullYear(), 0, 1);
      range = { from: localIsoDate(start), to: todayString };
    }
    applyRange(range, nextPreset);
  }

  async function refresh() {
    await loadOverview(selectedRange, true).catch((loadError) =>
      toast({
        title: "Unable to refresh reports",
        description: loadError instanceof Error ? loadError.message : "Please retry.",
        variant: "destructive",
      }),
    );
  }

  function exportCsv() {
    if (!overview) return;
    const suffix = preset === "all" ? "all-time" : `${from || "start"}-${to || "today"}`;
    try {
    if (activeTab === "overview") {
      downloadCsv(`reports-overview-${suffix}.csv`, [
        ["Metric", "Value"],
        ["Paid Revenue", overview.executive.paidRevenue],
        ["Total Billed", overview.executive.totalBilled],
        ["Outstanding", overview.executive.outstanding],
        ["New Patients", overview.executive.newPatients],
        ["Active Patients", overview.executive.activePatients],
        ["Total Visits", overview.executive.totalVisits],
        ["Live Bed Occupancy %", overview.executive.liveBedOccupancy],
      ]);
    } else if (activeTab === "financial") {
      downloadCsv(`reports-financial-${suffix}.csv`, [
        ["Payment Method", "Transactions", "Amount", "Share %"],
        ...overview.financial.paymentMethods.map((row) => [row.method, row.count, row.amount, row.share]),
        [],
        ["Service", "Count", "Billed", "Collected", "Collection Rate %"],
        ...overview.financial.serviceCategoryRevenue.map((row) => [row.category, row.count, row.billed, row.collected, row.collectionRate]),
      ]);
    } else if (activeTab === "hmo") {
      downloadCsv(`reports-hmo-${suffix}.csv`, [
        ["Provider", "Enrollee Visits", "Claims", "Submitted", "Approved", "Rejected", "Approval Rate %"],
        ...overview.hmo.providerPerformance.map((row) => [row.provider, row.enrolleeVisits, row.claimsCount, row.submitted, row.approved, row.rejected, row.approvalRate]),
      ]);
    } else if (activeTab === "demographics") {
      downloadCsv(`reports-demographics-${suffix}.csv`, [
        ["Age Group", "Patient Count", "Percentage", "Encounters"],
        ...overview.demographics.ageDistribution.map((row) => [row.label, row.count, row.percentage, row.encounterCount]),
      ]);
    } else if (activeTab === "clinical") {
      downloadCsv(`reports-clinical-${suffix}.csv`, [
        ["Lab Test", "Order Count", "Billed"],
        ...overview.clinical.topLabTests.map((row) => [row.test, row.count, row.billed]),
        [],
        ["Vaccine", "Doses"],
        ...overview.clinical.vaccineDoses.map((row) => [row.vaccine, row.count]),
      ]);
    } else {
      downloadCsv(`reports-inpatient-pharmacy-${suffix}.csv`, [
        ["Ward", "Total Beds", "Occupied", "Occupancy %", "Admissions", "Revenue"],
        ...overview.inpatientPharmacy.wardPerformance.map((row) => [row.ward, row.totalBeds, row.occupied, row.occupancy, row.admissions, row.revenue]),
        [],
        ["Medication", "Quantity", "Revenue"],
        ...overview.inpatientPharmacy.topDispensedMedications.map((row) => [row.name, row.quantity, row.revenue]),
      ]);
    }
      toast({ title: "Report exported", description: "The current report was downloaded as a CSV file." });
    } catch (exportError) {
      toast({ title: "Unable to export report", description: exportError instanceof Error ? exportError.message : "Please retry the export.", variant: "destructive" });
    }
  }

  const presets: Array<{ id: Exclude<Preset, "custom">; label: string }> = [
    { id: "today", label: "Today" },
    { id: "week", label: "This Week" },
    { id: "month", label: "This Month" },
    { id: "year", label: "This Year" },
    { id: "all", label: "All Time" },
  ];

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h1 className="text-3xl font-bold tracking-tight">Hospital Analytics</h1><p className="text-muted-foreground">Real database aggregates across clinical, financial, HMO, patient, inpatient, and inventory operations.</p></div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={exportCsv} disabled={!overview}><Download className="mr-2 h-4 w-4" />Export CSV</Button>
            <Button variant="outline" onClick={() => void refresh()} disabled={isLoading}><RefreshCw className={`mr-2 h-4 w-4 ${isLoading ? "animate-spin" : ""}`} />Refresh</Button>
          </div>
        </div>

        <Card>
          <CardHeader className="pb-3"><CardTitle>Report Range</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {presets.map((item) => (
                <Button key={item.id} size="sm" variant={preset === item.id ? "default" : "outline"} onClick={() => applyPreset(item.id)}>{item.label}</Button>
              ))}
            </div>
            <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
              {preset === "all" ? (
                <div className="md:col-span-2 rounded-md border p-3 text-sm text-muted-foreground">All historical records, without date boundaries.</div>
              ) : (
                <>
                  <div className="space-y-2"><Label>From</Label><Input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPreset("custom"); }} /></div>
                  <div className="space-y-2"><Label>To</Label><Input type="date" value={to} onChange={(event) => { setTo(event.target.value); setPreset("custom"); }} /></div>
                </>
              )}
              {preset !== "all" && <Button disabled={isLoading || !from || !to} onClick={() => applyRange({ from, to }, "custom")}>{isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Apply Range</Button>}
            </div>
          </CardContent>
        </Card>

        {error && <div role="alert" className="rounded border border-destructive/40 p-3 text-sm text-destructive">{error}</div>}
        {isLoading && !overviewHasLoaded && <PageLoading label="Loading hospital analytics..." />}
        {isLoading && overview && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Refreshing selected range...</p>}
        {overview && (
          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList className="grid w-full grid-cols-2 lg:grid-cols-6">
              <TabsTrigger value="overview">Executive Overview</TabsTrigger>
              <TabsTrigger value="financial">Cash &amp; Financial</TabsTrigger>
              <TabsTrigger value="hmo">HMO &amp; Claims</TabsTrigger>
              <TabsTrigger value="demographics">Demographics &amp; Ages</TabsTrigger>
              <TabsTrigger value="clinical">Clinical &amp; Diagnostics</TabsTrigger>
              <TabsTrigger value="inpatient">Inpatient &amp; Pharmacy</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="space-y-4 pt-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <MetricCard title="Paid Revenue Collected" value={formatMoney(overview.executive.paidRevenue)} />
                <MetricCard title="Total Billed" value={formatMoney(overview.executive.totalBilled)} />
                <MetricCard title="Outstanding Balance" value={formatMoney(overview.executive.outstanding)} />
                <MetricCard title="New / Active Patients" value={`${overview.executive.newPatients} / ${overview.executive.activePatients}`} />
                <MetricCard title="Total Visits" value={overview.executive.totalVisits.toLocaleString()} />
                <MetricCard title="Live Bed Occupancy" value={`${overview.executive.liveBedOccupancy.toFixed(1)}%`} />
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <BarCard title="Cash vs HMO Revenue" rows={[["Cash/POS/Transfer", overview.executive.cashRevenue, "bg-blue-500"], ["HMO Approved", overview.executive.hmoRevenue, "bg-violet-500"]]} />
                <BarCard title="Revenue Mix" rows={[["Paid", overview.executive.paidRevenue, "bg-emerald-500"], ["Outstanding", overview.executive.outstanding, "bg-amber-500"], ["Wallet Credits", overview.executive.walletCredits, "bg-cyan-500"]]} />
              </div>
              <Card><CardHeader><CardTitle>Department &amp; Service Summary</CardTitle></CardHeader><CardContent><SimpleTable headers={["Department", "Consultations/Visits", "Billed"]} rows={overview.executive.departmentSummary.map((row) => [row.department, row.count, formatMoney(row.billed)])} /></CardContent></Card>
            </TabsContent>

            <TabsContent value="financial" className="space-y-4 pt-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <MetricCard title="Gross Billed" value={formatMoney(overview.financial.grossBilled)} />
                <MetricCard title="Cash/POS/Transfer Collected" value={formatMoney(overview.financial.cashCollected)} />
                <MetricCard title="Wallet Deposits" value={formatMoney(overview.financial.walletDeposits)} />
                <MetricCard title="Wallet Redemptions" value={formatMoney(overview.financial.walletRedemptions)} />
                <MetricCard title="Unused-Service Credits" value={formatMoney(overview.financial.unusedServiceCredits)} />
                <MetricCard title="Net Receivables" value={formatMoney(overview.financial.netReceivables)} />
              </div>
              <Card><CardHeader><CardTitle>Payment Method Breakdown</CardTitle></CardHeader><CardContent className="space-y-3">{overview.financial.paymentMethods.map((row) => <div key={row.method} className="space-y-1"><div className="flex justify-between text-sm"><span className="capitalize">{row.method}</span><strong>{row.count} · {formatMoney(row.amount)} · {row.share}%</strong></div><div className="h-2 rounded bg-muted"><div className="h-2 rounded bg-blue-500" style={{ width: `${row.share}%` }} /></div></div>)}</CardContent></Card>
              <Card><CardHeader><CardTitle>Service Category Revenue</CardTitle></CardHeader><CardContent><SimpleTable headers={["Service", "Count", "Billed", "Collected", "Collection Rate"]} rows={overview.financial.serviceCategoryRevenue.map((row) => [row.category, row.count, formatMoney(row.billed), formatMoney(row.collected), `${row.collectionRate}%`])} /></CardContent></Card>
            </TabsContent>

            <TabsContent value="hmo" className="space-y-4 pt-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <MetricCard title="Claims Submitted" value={overview.hmo.claimsSubmitted.toLocaleString()} />
                <MetricCard title="Approved Amount" value={formatMoney(overview.hmo.approvedAmount)} />
                <MetricCard title="Rejected Amount" value={formatMoney(overview.hmo.rejectedAmount)} />
                <MetricCard title="Pending Claims" value={overview.hmo.pendingClaims.toLocaleString()} />
                <MetricCard title="Patient-Pay Conversions" value={`${overview.hmo.patientPayConversions} / ${formatMoney(overview.hmo.patientPayConversionAmount)}`} />
              </div>
              <Card><CardHeader><CardTitle>HMO Provider Performance</CardTitle></CardHeader><CardContent><SimpleTable headers={["Provider", "Enrollee Visits", "Claims", "Submitted", "Approved", "Rejected", "Approval Rate"]} rows={overview.hmo.providerPerformance.map((row) => {
                const query = selectedRange.from && selectedRange.to
                  ? `?from=${encodeURIComponent(selectedRange.from)}&to=${encodeURIComponent(selectedRange.to)}`
                  : "";
                return [<Link key={row.provider} className="text-primary underline" href={`/reports/details/${encodeURIComponent(row.provider)}${query}`}>{row.provider}</Link>, row.enrolleeVisits, row.claimsCount, formatMoney(row.submitted), formatMoney(row.approved), formatMoney(row.rejected), `${row.approvalRate}%`];
              })} /></CardContent></Card>
            </TabsContent>

            <TabsContent value="demographics" className="space-y-4 pt-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <MetricCard title="Total Registered" value={overview.demographics.totalRegistered.toLocaleString()} />
                <MetricCard title="New Registrations" value={overview.demographics.newRegistrations.toLocaleString()} />
                <MetricCard title="Cash / HMO Split" value={`${overview.demographics.cashPatients} / ${overview.demographics.hmoPatients}`} />
                <MetricCard title="Gender M / F / Other" value={overview.demographics.gender.map((row) => row.count).join(" / ")} />
              </div>
              <Card><CardHeader><CardTitle>Age Group Distribution</CardTitle></CardHeader><CardContent className="space-y-3">{overview.demographics.ageDistribution.map((row) => <div key={row.label} className="space-y-1"><div className="flex justify-between text-sm"><span>{row.label}</span><strong>{row.count} · {row.percentage}% · {row.encounterCount} encounters</strong></div><div className="h-2 rounded bg-muted"><div className="h-2 rounded bg-indigo-500" style={{ width: `${row.percentage}%` }} /></div></div>)}</CardContent></Card>
            </TabsContent>

            <TabsContent value="clinical" className="space-y-4 pt-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <MetricCard title="Total Visits" value={overview.clinical.totalVisits.toLocaleString()} />
                <MetricCard title="Completed Visits" value={overview.clinical.completedVisits.toLocaleString()} />
                <MetricCard title="Cancelled/Abandoned" value={overview.clinical.cancelledVisits.toLocaleString()} />
              </div>
              <Card><CardHeader><CardTitle>Doctor &amp; Department Workload</CardTitle></CardHeader><CardContent><SimpleTable headers={["Doctor", "Department", "Completed", "Labs Ordered", "Prescriptions"]} rows={overview.clinical.doctorWorkload.map((row) => [row.doctor, row.department, row.completed, row.labOrders, row.prescriptions])} /></CardContent></Card>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card><CardHeader><CardTitle>Top 10 Lab Tests</CardTitle></CardHeader><CardContent><SimpleTable headers={["Test", "Count", "Billed"]} rows={overview.clinical.topLabTests.map((row) => [row.test, row.count, formatMoney(row.billed)])} /></CardContent></Card>
                <Card><CardHeader><CardTitle>Vaccines &amp; Injection Courses</CardTitle></CardHeader><CardContent className="space-y-4"><SimpleTable headers={["Vaccine", "Doses"]} rows={overview.clinical.vaccineDoses.map((row) => [row.vaccine, row.count])} /><div className="grid grid-cols-2 gap-3"><MetricCard title="Ongoing Injections" value={overview.clinical.ongoingInjectionCourses.toLocaleString()} /><MetricCard title="Completed Courses" value={overview.clinical.completedInjectionCourses.toLocaleString()} /></div></CardContent></Card>
              </div>
            </TabsContent>

            <TabsContent value="inpatient" className="space-y-4 pt-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <MetricCard title="Total Admissions" value={overview.inpatientPharmacy.totalAdmissions.toLocaleString()} />
                <MetricCard title="Discharges" value={overview.inpatientPharmacy.discharges.toLocaleString()} />
                <MetricCard title="Average Length of Stay" value={`${overview.inpatientPharmacy.averageLengthOfStay} days`} />
              </div>
              <Card><CardHeader><CardTitle>Ward Performance</CardTitle></CardHeader><CardContent><SimpleTable headers={["Ward", "Total Beds", "Occupied", "Occupancy", "Admissions", "Revenue"]} rows={overview.inpatientPharmacy.wardPerformance.map((row) => [row.ward, row.totalBeds, row.occupied, `${row.occupancy}%`, row.admissions, formatMoney(row.revenue)])} /></CardContent></Card>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card><CardHeader><CardTitle>Top 10 Dispensed Medications</CardTitle></CardHeader><CardContent><SimpleTable headers={["Medication", "Quantity", "Revenue"]} rows={overview.inpatientPharmacy.topDispensedMedications.map((row) => [row.name, row.quantity, formatMoney(row.revenue)])} /></CardContent></Card>
                <Card><CardHeader><CardTitle>Inventory Snapshot</CardTitle></CardHeader><CardContent className="grid gap-3 sm:grid-cols-3"><MetricCard title="Active Stock Value" value={formatMoney(overview.inpatientPharmacy.activeStockValuation)} /><MetricCard title="Low-Stock Products" value={overview.inpatientPharmacy.lowStockProducts.toLocaleString()} /><MetricCard title="Batches Expiring in 60 Days" value={overview.inpatientPharmacy.expiringBatches60Days.toLocaleString()} /></CardContent></Card>
              </div>
            </TabsContent>
          </Tabs>
        )}
      </div>
    </MainLayout>
  );
}

function MetricCard({ title, value }: { title: string; value: string }) {
  return <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">{title}</CardTitle></CardHeader><CardContent className="text-2xl font-bold">{value}</CardContent></Card>;
}

function BarCard({ title, rows }: { title: string; rows: Array<[string, number, string]> }) {
  const max = Math.max(...rows.map((row) => row[1]), 1);
  return <Card><CardHeader><CardTitle>{title}</CardTitle></CardHeader><CardContent className="space-y-3">{rows.map(([label, value, color]) => <div key={label} className="space-y-1"><div className="flex justify-between text-sm"><span>{label}</span><strong>{formatMoney(value)}</strong></div><div className="h-2 rounded bg-muted"><div className={`h-2 rounded ${color}`} style={{ width: `${Math.min(100, (value / max) * 100)}%` }} /></div></div>)}</CardContent></Card>;
}

function SimpleTable({ headers, rows }: { headers: string[]; rows: Array<Array<ReactNode>> }) {
  return <Table><TableHeader><TableRow>{headers.map((header) => <TableHead key={header}>{header}</TableHead>)}</TableRow></TableHeader><TableBody>{rows.map((row, index) => <TableRow key={index}>{row.map((cell, cellIndex) => <TableCell key={cellIndex}>{cell}</TableCell>)}</TableRow>)}</TableBody></Table>;
}
