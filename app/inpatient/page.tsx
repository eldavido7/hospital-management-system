"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";
import { useInpatientStore } from "@/lib/client/stores/inpatient-store";
import { ArrowRight, BedDouble, Loader2, RefreshCw, Users } from "lucide-react";

export default function InpatientDashboard() {
  const router = useRouter();
  const { toast } = useToast();
  const { admissions, beds, stats, isLoaded, isLoading, error, load } = useInpatientStore();
  const [bedPage, setBedPage] = useState(1);
  const pageSize = 5;
  const visibleBeds = beds.slice((bedPage - 1) * pageSize, bedPage * pageSize);

  useEffect(() => {
    void load().catch((loadError) => toast({
      title: "Unable to load inpatient dashboard",
      description: loadError instanceof Error ? loadError.message : "Please retry.",
      variant: "destructive",
    }));
  }, [load, toast]);

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div><h1 className="text-3xl font-bold tracking-tight">Inpatient Dashboard</h1><p className="text-muted-foreground">Persisted admissions, bed occupancy, observations and treatment records.</p></div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void load(true)} disabled={isLoading}>{isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isLoading ? "Refreshing..." : "Refresh"}</Button>
            <Button onClick={() => router.push("/inpatient/patients")}>Admitted Patients <ArrowRight className="ml-2 h-4 w-4" /></Button>
          </div>
        </div>
        {error && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{error}</p><Button variant="outline" disabled={isLoading} onClick={() => void load(true)}>{isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isLoading ? "Retrying..." : "Retry"}</Button></div>}
        {isLoading && !isLoaded && <p className="text-sm text-muted-foreground">Loading inpatient data...</p>}
        <div className="grid gap-4 md:grid-cols-3">
          <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Total beds</CardTitle></CardHeader><CardContent className="flex items-center justify-between text-2xl font-bold"><span>{stats.totalBeds}</span><BedDouble className="h-6 w-6 text-muted-foreground" /></CardContent></Card>
          <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Occupied beds</CardTitle></CardHeader><CardContent className="flex items-center justify-between text-2xl font-bold"><span>{stats.occupiedBeds}</span><Users className="h-6 w-6 text-muted-foreground" /></CardContent></Card>
          <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Occupancy</CardTitle></CardHeader><CardContent className="text-2xl font-bold">{stats.occupancyRate.toFixed(1)}%</CardContent></Card>
        </div>
        <Card>
          <CardHeader><CardTitle>Recent admissions</CardTitle><CardDescription>Active admissions with persistent bed assignments.</CardDescription></CardHeader>
          <CardContent className="space-y-2">
            {isLoaded && admissions.length === 0 && !error && <p className="py-6 text-center text-muted-foreground">No active admissions.</p>}
            {admissions.slice(0, 5).map((admission) => (
              <button key={admission.id} type="button" onClick={() => router.push(`/inpatient/room/${admission.id}`)} className="flex w-full items-center justify-between rounded border p-3 text-left hover:bg-muted/50">
                <div><strong>{admission.patientName}</strong><p className="text-sm text-muted-foreground">{admission.id} · {admission.bed.wardName} {admission.bed.number} · {admission.diagnosis || "No diagnosis"}</p></div>
                <span className="text-sm text-muted-foreground">{new Date(admission.admittedAt).toLocaleDateString()}</span>
              </button>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Bed availability</CardTitle></CardHeader>
          <CardContent className="grid gap-2 md:grid-cols-3">
            {visibleBeds.map((bed) => <div key={bed.id} className="rounded border p-3"><div className="flex justify-between"><strong>{bed.wardName} · {bed.number}</strong><span className="text-sm capitalize">{bed.status}</span></div><p className="text-sm text-muted-foreground">{bed.type} · ₦{bed.dailyRate.toLocaleString()} / day</p></div>)}
            {isLoaded && beds.length === 0 && !error && <p className="text-sm text-muted-foreground">No wards or beds have been seeded.</p>}
            <PaginationControls page={bedPage} pageSize={pageSize} totalItems={beds.length} onPageChange={setBedPage} />
          </CardContent>
        </Card>
      </div>
    </MainLayout>
  );
}
