"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { useInpatientStore } from "@/lib/client/stores/inpatient-store";

export default function OrderAdmissionDialog({
  patientId,
  patientName,
  visitNumber,
  encounterDocumentation,
  disabled = false,
}: {
  patientId: string;
  patientName: string;
  visitNumber: string;
  encounterDocumentation?: { diagnosis: string; physicalExamination: string; notes: string; treatmentPlan: string };
  disabled?: boolean;
}) {
  const { toast } = useToast();
  const { wards, load, createAdmissionRequest } = useInpatientStore();
  const [open, setOpen] = useState(false);
  const [recommendedWardId, setRecommendedWardId] = useState("");
  const [recommendedWardType, setRecommendedWardType] = useState("");
  const [provisionalDiagnosis, setProvisionalDiagnosis] = useState("");
  const [clinicalNotes, setClinicalNotes] = useState("");
  const [urgency, setUrgency] = useState<"routine" | "emergency">("routine");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    void load(true).catch(() => undefined);
    setProvisionalDiagnosis(encounterDocumentation?.diagnosis ?? "");
  }, [open, load, encounterDocumentation?.diagnosis]);

  async function submit() {
    if (!provisionalDiagnosis.trim()) return;
    setSubmitting(true);
    try {
      await createAdmissionRequest({
        patientNumber: patientId,
        visitNumber,
        recommendedWardId: recommendedWardId || undefined,
        recommendedWardType: recommendedWardType.trim() || undefined,
        provisionalDiagnosis,
        clinicalNotes,
        encounterDocumentation,
        urgency,
      });
      toast({ title: "Admission request ordered", description: `${patientName} is waiting in the Admission Requests queue.` });
      setOpen(false);
    } catch (error) {
      toast({ title: "Unable to order admission", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button type="button" variant="secondary" disabled={disabled}>Order Admission</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Order inpatient admission</DialogTitle><DialogDescription>Send {patientName} to the ward admissions queue.</DialogDescription></DialogHeader>
        <fieldset disabled={submitting} className="grid gap-4 border-0 p-0">
          <Label>Provisional diagnosis<Input value={provisionalDiagnosis} onChange={(event) => setProvisionalDiagnosis(event.target.value)} /></Label>
          <Label>Clinical notes<Textarea value={clinicalNotes} onChange={(event) => setClinicalNotes(event.target.value)} /></Label>
          <Label>Urgency<Select value={urgency} onValueChange={(value) => setUrgency(value as typeof urgency)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="routine">Routine</SelectItem><SelectItem value="emergency">Emergency</SelectItem></SelectContent></Select></Label>
          <Label>Recommended ward<Select value={recommendedWardId} onValueChange={setRecommendedWardId}><SelectTrigger><SelectValue placeholder="Select ward" /></SelectTrigger><SelectContent>{wards.map((ward) => <SelectItem key={ward.id} value={ward.id}>{ward.name} · {ward.tier}</SelectItem>)}</SelectContent></Select></Label>
          <Label>Or ward type<Input value={recommendedWardType} onChange={(event) => setRecommendedWardType(event.target.value)} placeholder="General, Private, ICU..." /></Label>
        </fieldset>
        <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button disabled={submitting || !provisionalDiagnosis.trim()} onClick={() => void submit()}>{submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{submitting ? "Ordering..." : "Order Admission"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
