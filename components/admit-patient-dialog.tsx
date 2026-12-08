"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AlertCircle, Loader2 } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useToast } from "@/components/ui/use-toast";
import { useInpatientStore } from "@/lib/client/stores/inpatient-store";

interface AdmitPatientDialogProps {
  patientId: string;
  patientName: string;
  visitNumber?: string;
}

export default function AdmitPatientDialog({ patientId, patientName, visitNumber }: AdmitPatientDialogProps) {
  const router = useRouter();
  const { toast } = useToast();
  const { beds, isLoaded, isLoading, error, load, admit } = useInpatientStore();
  const [open, setOpen] = useState(false);
  const [selectedBedId, setSelectedBedId] = useState("");
  const [doctorStaffCode, setDoctorStaffCode] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [admissionNotes, setAdmissionNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (open) void load(true).catch((loadError) => toast({
      title: "Unable to load beds",
      description: loadError instanceof Error ? loadError.message : "Please retry.",
      variant: "destructive",
    }));
  }, [open, load, toast]);

  const availableBeds = beds.filter((bed) => bed.status === "available");

  async function handleAdmit() {
    if (!selectedBedId || !doctorStaffCode.trim() || !diagnosis.trim()) return;
    setIsSubmitting(true);
    try {
      const admission = await admit({
        patientNumber: patientId,
        bedId: selectedBedId,
        doctorStaffCode: doctorStaffCode.trim(),
        visitNumber,
        diagnosis: diagnosis.trim(),
        notes: admissionNotes.trim() || undefined,
      });
      setOpen(false);
      toast({ title: "Patient admitted", description: admission.id });
      router.push(`/inpatient/room/${admission.id}`);
    } catch (admitError) {
      toast({ title: "Unable to admit patient", description: admitError instanceof Error ? admitError.message : "Please retry.", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      if (nextOpen || !isSubmitting) setOpen(nextOpen);
    }}>
      <DialogTrigger asChild><Button variant="secondary">Admit as Inpatient</Button></DialogTrigger>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader><DialogTitle>Admit Patient</DialogTitle><DialogDescription>Admit {patientName} and assign a persistent bed.</DialogDescription></DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {isLoading && !isLoaded ? <p className="text-sm text-muted-foreground">Loading beds...</p> : availableBeds.length === 0 ? (
          <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertTitle>No beds available</AlertTitle><AlertDescription>Refresh inpatient data or choose another ward/bed.</AlertDescription></Alert>
        ) : (
          <fieldset disabled={isSubmitting || isLoading} className="grid gap-4 border-0 p-0 py-4">
            <div className="space-y-2"><Label>Bed</Label><Select value={selectedBedId} onValueChange={setSelectedBedId}><SelectTrigger><SelectValue placeholder="Select a bed" /></SelectTrigger><SelectContent>{availableBeds.map((bed) => <SelectItem key={bed.id} value={bed.id}>{bed.wardName} · Bed {bed.number} · {bed.type} · ₦{bed.dailyRate.toLocaleString()}/day</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-2"><Label>Doctor staff code</Label><Input value={doctorStaffCode} onChange={(event) => setDoctorStaffCode(event.target.value)} placeholder="STAFF-003" /></div>
            <div className="space-y-2"><Label>Diagnosis</Label><Input value={diagnosis} onChange={(event) => setDiagnosis(event.target.value)} /></div>
            <div className="space-y-2"><Label>Admission notes</Label><Textarea value={admissionNotes} onChange={(event) => setAdmissionNotes(event.target.value)} /></div>
          </fieldset>
        )}
        <DialogFooter><Button variant="outline" disabled={isSubmitting} onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => void handleAdmit()} disabled={isSubmitting || isLoading || !selectedBedId || !doctorStaffCode.trim() || !diagnosis.trim() || availableBeds.length === 0}>{isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isSubmitting ? "Admitting..." : "Admit Patient"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
