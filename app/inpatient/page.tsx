"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/use-toast";
import { useInpatientStore } from "@/lib/client/stores/inpatient-store";
import { useAuth } from "@/context/auth-context";
import AdmitPatientDialog from "@/components/admit-patient-dialog";
import { ArrowRight, BedDouble, Loader2, RefreshCw, Users } from "lucide-react";

export default function InpatientDashboard() {
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useAuth();
  const {
    admissions,
    admissionRequests,
    wards,
    beds,
    stats,
    isLoaded,
    isLoading,
    error,
    load,
    authorizeAdmissionRequest,
    resolveAdmissionRequest,
    createWard,
    updateWard,
    createBed,
    updateBed,
  } = useInpatientStore();
  const [wardForm, setWardForm] = useState({ name: "", code: "", location: "", tier: "general", depositAmount: "0" });
  const [bedForm, setBedForm] = useState({ wardId: "", bedNumber: "", type: "Standard", dailyRate: "5000", status: "available" as "available" | "maintenance" | "cleaning" });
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
            <AdmitPatientDialog />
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
          <CardHeader><CardTitle>Admission Requests ({admissionRequests.length})</CardTitle><CardDescription>Doctor-initiated routine and emergency admissions waiting for ward assignment and financial clearance.</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            {admissionRequests.map((request) => (
              <article key={request.id} className="rounded border p-4">
                <div className="flex flex-wrap justify-between gap-2">
                  <div><strong>{request.patientName} · {request.patientId}</strong><p className="text-sm text-muted-foreground">{request.urgency} · {request.patientType.toUpperCase()} · {request.provisionalDiagnosis}</p>{request.clinicalNotes && <p className="text-sm">{request.clinicalNotes}</p>}</div>
                  <span className="rounded bg-muted px-2 py-1 text-xs">{request.status.replaceAll("_", " ")}</span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {request.status === "hmo_pending" && <>
                    <Button size="sm" onClick={() => {
                      const preAuthCode = window.prompt("HMO pre-authorisation code");
                      const approvedTier = window.prompt("Approved ward tier");
                      const approvedDays = Number(window.prompt("Approved days"));
                      if (preAuthCode?.trim() && approvedTier?.trim() && approvedDays > 0) void authorizeAdmissionRequest(request.id, { preAuthCode, approvedTier, approvedDays });
                    }}>Record HMO authorization</Button>
                    <Button size="sm" variant="outline" onClick={() => {
                      const reason = window.prompt("Patient-pay conversion reason");
                      if (reason?.trim() && window.confirm("Confirm patient/representative consent to private cash payment?")) void resolveAdmissionRequest(request.id, { resolution: "patient_pay", reason, patientConsent: true });
                    }}>Convert to cash</Button>
                    <Button size="sm" variant="destructive" onClick={() => {
                      const reason = window.prompt("Cancellation reason");
                      if (reason?.trim()) void resolveAdmissionRequest(request.id, { resolution: "cancel", reason });
                    }}>Cancel request</Button>
                  </>}
                  {request.status === "pending_admission" && <AdmitPatientDialog patientId={request.patientId} patientName={request.patientName} patientType={request.patientType} visitNumber={request.visitNumber} requestNumber={request.id} />}
                </div>
              </article>
            ))}
            {admissionRequests.length === 0 && <p className="py-6 text-center text-muted-foreground">No pending admission requests.</p>}
          </CardContent>
        </Card>
        {["super_admin", "manager"].includes(user?.role ?? "") && <Card><CardHeader><CardTitle>Ward & Bed Administration</CardTitle><CardDescription>Create wards and beds, edit rates/deposit defaults, and manage unoccupied bed status.</CardDescription></CardHeader><CardContent className="space-y-5">
          <div className="grid gap-3 md:grid-cols-5">
            <Label>Ward name<Input value={wardForm.name} onChange={(event) => setWardForm((current) => ({ ...current, name: event.target.value }))} /></Label>
            <Label>Code<Input value={wardForm.code} onChange={(event) => setWardForm((current) => ({ ...current, code: event.target.value }))} /></Label>
            <Label>Tier<Input value={wardForm.tier} onChange={(event) => setWardForm((current) => ({ ...current, tier: event.target.value }))} /></Label>
            <Label>Deposit (₦)<Input type="number" min="0" value={wardForm.depositAmount} onChange={(event) => setWardForm((current) => ({ ...current, depositAmount: event.target.value }))} /></Label>
            <Button onClick={() => void createWard({ ...wardForm, depositAmount: Number(wardForm.depositAmount) })}>Create ward</Button>
          </div>
          <div className="grid gap-3 md:grid-cols-5">
            <Label>Ward<Select value={bedForm.wardId} onValueChange={(value) => setBedForm((current) => ({ ...current, wardId: value }))}><SelectTrigger><SelectValue placeholder="Select ward" /></SelectTrigger><SelectContent>{wards.map((ward) => <SelectItem key={ward.id} value={ward.id}>{ward.name}</SelectItem>)}</SelectContent></Select></Label>
            <Label>Bed number<Input value={bedForm.bedNumber} onChange={(event) => setBedForm((current) => ({ ...current, bedNumber: event.target.value }))} /></Label>
            <Label>Type<Input value={bedForm.type} onChange={(event) => setBedForm((current) => ({ ...current, type: event.target.value }))} /></Label>
            <Label>Daily rate (₦)<Input type="number" min="0" value={bedForm.dailyRate} onChange={(event) => setBedForm((current) => ({ ...current, dailyRate: event.target.value }))} /></Label>
            <Button disabled={!bedForm.wardId || !bedForm.bedNumber.trim()} onClick={() => void createBed({ ...bedForm, dailyRate: Number(bedForm.dailyRate) })}>Add bed</Button>
          </div>
          <div className="space-y-3">{wards.map((ward) => <article key={ward.id} className="rounded border p-3"><div className="flex flex-wrap justify-between gap-2"><div><strong>{ward.name} · {ward.code}</strong><p className="text-sm text-muted-foreground">{ward.tier} · deposit ₦{ward.depositAmount.toLocaleString()}</p></div><Button size="sm" variant="outline" onClick={() => {
            const deposit = window.prompt("Default admission deposit", String(ward.depositAmount));
            if (deposit !== null) void updateWard(ward.id, { depositAmount: Number(deposit) });
          }}>Edit deposit</Button></div><div className="mt-3 grid gap-2 md:grid-cols-2">{ward.beds.map((bed) => <div key={bed.id} className="flex items-center justify-between rounded border p-2"><div><strong>{bed.number}</strong><p className="text-xs text-muted-foreground">{bed.type} · ₦{bed.dailyRate.toLocaleString()} · {bed.status}</p></div><div className="flex gap-1"><Button size="sm" variant="outline" onClick={() => {
            const rate = window.prompt("Daily rate", String(bed.dailyRate));
            if (rate !== null) void updateBed(bed.id, { dailyRate: Number(rate) });
          }}>Rate</Button><Select value={bed.status} onValueChange={(status) => void updateBed(bed.id, { status: status as "available" | "maintenance" | "cleaning" })}><SelectTrigger className="h-8 w-[130px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="available">Available</SelectItem><SelectItem value="maintenance">Maintenance</SelectItem><SelectItem value="cleaning">Cleaning</SelectItem></SelectContent></Select></div></div>)}</div></article>)}</div>
        </CardContent></Card>}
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
