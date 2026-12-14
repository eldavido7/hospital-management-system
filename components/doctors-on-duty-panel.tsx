"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/client/api/request";
import { useAppointmentStore } from "@/lib/client/stores/appointment-store";
import { useAuth } from "@/context/auth-context";
import { useToast } from "@/components/ui/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ShiftDefinition } from "@/lib/client/types/domain";

type DutyRow = { doctorCode: string; doctorName: string; duty: { status: string; shiftName?: string } | null };
export function DoctorsOnDutyPanel() {
  const { user } = useAuth();
  const { toast } = useToast();
  const options = useAppointmentStore(state => state.options);
  const loadOptions = useAppointmentStore(state => state.loadOptions);
  const [rows, setRows] = useState<DutyRow[]>([]);
  const [shifts, setShifts] = useState<ShiftDefinition[]>([]);
  const [open, setOpen] = useState(false);
  const [doctorCode, setDoctorCode] = useState("");
  const [shiftCode, setShiftCode] = useState("day");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const reload = async () => {
    const data = await apiRequest<{ shifts: DutyRow[]; shiftDefinitions: ShiftDefinition[] }>("/api/staff/duty-status");
    setRows(data.shifts); setShifts(data.shiftDefinitions);
  };
  useEffect(() => { void loadOptions().catch(() => undefined); void reload().catch(() => undefined); }, [loadOptions]);
  if (!user || !["registration", "manager", "super_admin"].includes(user.role)) return null;
  const onDuty = rows.filter(row => row.duty && row.duty.status !== "off_duty");
  const standby = onDuty.filter(row => row.duty?.status === "on_call_standby");
  const active = onDuty.filter(row => row.duty?.status !== "on_call_standby");
  const canManage = ["manager", "super_admin"].includes(user.role);
  const save = async (action: "check_in" | "end_shift") => {
    if (!doctorCode || !reason.trim()) return;
    setBusy(true);
    try {
      await apiRequest("/api/staff/duty-status", { method: "POST", body: JSON.stringify({ action, doctorCode, shiftCode, reason: reason.trim() }) });
      await Promise.all([reload(), loadOptions(true)]);
      setOpen(false); setReason(""); toast({ title: "Doctor shift updated" });
    } catch (error) { toast({ title: "Unable to update shift", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
    <p><strong>On Duty:</strong> {active.length ? active.map(row => `${row.doctorName} (${row.duty?.shiftName ?? "Shift"}${options?.doctors.find(d => d.id === row.doctorCode)?.waitingQueueCount ? ` · ${options.doctors.find(d => d.id === row.doctorCode)?.waitingQueueCount} waiting` : ""})`).join(" · ") : "No doctors"}{standby.length > 0 && <> <span className="mx-1">·</span><strong>Standby:</strong> {standby.map(row => row.doctorName).join(", ")}</>}</p>
    {canManage && <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Manage Shift Override</Button>}
    <Dialog open={open} onOpenChange={setOpen}><DialogContent><DialogHeader><DialogTitle>Manage Doctor Shift</DialogTitle><DialogDescription>Check a doctor in or end their current shift. Record the reason for this override.</DialogDescription></DialogHeader>
      <Select value={doctorCode} onValueChange={setDoctorCode}><SelectTrigger><SelectValue placeholder="Select doctor" /></SelectTrigger><SelectContent>{(options?.doctors ?? []).map(doctor => <SelectItem key={doctor.id} value={doctor.id}>{doctor.name}</SelectItem>)}</SelectContent></Select>
      <Select value={shiftCode} onValueChange={setShiftCode}><SelectTrigger><SelectValue placeholder="Shift" /></SelectTrigger><SelectContent>{shifts.filter(item => item.active).map(item => <SelectItem key={item.code} value={item.code}>{item.name}</SelectItem>)}</SelectContent></Select>
      <Input placeholder="Required reason" value={reason} onChange={event => setReason(event.target.value)} />
      <DialogFooter><Button variant="outline" onClick={() => void save("end_shift")} disabled={busy || !doctorCode || !reason.trim()}>End Shift</Button><Button onClick={() => void save("check_in")} disabled={busy || !doctorCode || !reason.trim()}>Check In on Behalf</Button></DialogFooter>
    </DialogContent></Dialog>
  </div>;
}
