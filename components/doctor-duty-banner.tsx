"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Loader2, Clock3 } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { apiRequest } from "@/lib/client/api/request";
import { useDoctorDutyStore, type DoctorDuty } from "@/lib/client/stores/doctor-duty-store";
import type { ShiftDefinition } from "@/lib/client/types/domain";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/use-toast";

const EMPTY_SHIFTS: ShiftDefinition[] = [];
const EMPTY_DOCTORS: Array<{
  id: string;
  name: string;
  departmentId?: string;
  departmentName?: string;
  isOnDuty: boolean;
  acceptingNewPatients: boolean;
  waitingQueueCount: number;
}> = [];

export function DoctorDutyBanner() {
  const { user } = useAuth();
  const { toast } = useToast();
  const duty = useDoctorDutyStore(state => user?.id ? state.byUserId[user.id]?.duty ?? null : null);
  const shifts = useDoctorDutyStore(state => user?.id ? state.byUserId[user.id]?.shiftDefinitions ?? EMPTY_SHIFTS : EMPTY_SHIFTS);
  const doctors = useDoctorDutyStore(state => user?.id ? state.byUserId[user.id]?.doctors ?? EMPTY_DOCTORS : EMPTY_DOCTORS);
  const timezone = useDoctorDutyStore(state => user?.id ? state.byUserId[user.id]?.timezone ?? "Africa/Lagos" : "Africa/Lagos");
  const dutyLoaded = useDoctorDutyStore(state => user?.id ? !!state.byUserId[user.id] : false);
  const dutyLoading = useDoctorDutyStore(state => user?.id ? state.loadingUserIds.includes(user.id) : false);
  const loadDutyStatus = useDoctorDutyStore(state => state.loadDutyStatus);
  const [shiftCode, setShiftCode] = useState("day");
  const [onCallMode, setOnCallMode] = useState<"on_duty" | "on_call_standby">("on_duty");
  const [handoverToDoctorCode, setHandoverToDoctorCode] = useState("");
  const [finishQueueOnly, setFinishQueueOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());

  const refresh = async () => {
    if (!user?.id) return;
    await loadDutyStatus(user.id, true);
  };
  useEffect(() => {
    if (user?.role !== "doctor") return;
    let active = true;
    void loadDutyStatus(user.id).catch(err => { if (!active) return; const message = err instanceof Error ? err.message : "Unable to load duty status."; setError(message); toast({ title: "Unable to load duty status", description: message, variant: "destructive" }); });
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [user?.id, user?.role, loadDutyStatus, toast]);

  const onDutyDoctors = useMemo(() => doctors.filter(doctor => doctor.departmentId === user?.departmentId && doctor.id !== user?.staffCode && doctor.isOnDuty && doctor.acceptingNewPatients), [doctors, user?.departmentId, user?.staffCode]);
  if (user?.role !== "doctor") return null;
  const pastEnd = !!duty?.expectedEndAt && now > new Date(duty.expectedEndAt).getTime();
  const doAction = async (action: string, extra: Record<string, unknown> = {}) => {
    setBusy(true); setError("");
    try {
      await apiRequest<{ duty: DoctorDuty }>("/api/staff/duty-status", { method: "POST", body: JSON.stringify({ action, shiftCode, onCallMode, handoverToDoctorCode: handoverToDoctorCode || undefined, finishQueueOnly, ...extra }) });
      await refresh();
      toast({ title: "Duty status updated", description: "Your shift and patient acceptance status have been updated." });
    } catch (err) { const message = err instanceof Error ? err.message : "Unable to update duty status."; setError(message); toast({ title: "Unable to update duty status", description: message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const endLabel = duty?.expectedEndAt ? new Intl.DateTimeFormat(undefined, { timeZone: timezone, hour: "2-digit", minute: "2-digit" }).format(new Date(duty.expectedEndAt)) : null;

  return <Card className="mb-4 border-primary/30">
    <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><Clock3 className="h-4 w-4" />Doctor Shift & Duty</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      {!dutyLoaded || dutyLoading ? <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading duty status…</div> : !duty ? <>
        <p className="text-sm font-medium">Off Duty — Select Shift & Check In to Receive Patients</p>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={shiftCode} onValueChange={setShiftCode}><SelectTrigger className="w-56"><SelectValue /></SelectTrigger><SelectContent>{shifts.filter(item => item.active).map(item => <SelectItem key={item.code} value={item.code}>{item.name}{!item.isOpenEnded ? ` (${item.startTime}–${item.endTime})` : ""}</SelectItem>)}</SelectContent></Select>
          {shiftCode === "on_call" && <Select value={onCallMode} onValueChange={(value: "on_duty" | "on_call_standby") => setOnCallMode(value)}><SelectTrigger className="w-44"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="on_duty">On-Ground / Active</SelectItem><SelectItem value="on_call_standby">Standby / Escalation</SelectItem></SelectContent></Select>}
          <Button disabled={busy} onClick={() => void doAction("check_in")}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Check In</Button>
        </div>
      </> : <>
        <p className="font-medium">{duty.status === "on_break" ? "On Break" : duty.status === "on_call_standby" ? "On-Call · Standby" : `On Duty · ${duty.shiftName}`}{endLabel ? ` (until ${endLabel})` : duty.shiftCode === "on_call" ? ` (Open-Ended · ${duty.status === "on_call_standby" ? "Standby" : "On-Ground"})` : ""}</p>
        {pastEnd && <p className="flex items-center gap-2 rounded-md bg-amber-100 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"><AlertTriangle className="h-4 w-4" />Your scheduled shift end has passed. Please extend or hand over.</p>}
        <div className="flex flex-wrap gap-2">
          {duty.status === "on_break" ? <Button variant="outline" disabled={busy} onClick={() => void doAction("resume")}>Resume</Button> : <Button variant="outline" disabled={busy} onClick={() => void doAction("break")}>Take Break</Button>}
          {duty.acceptingNewPatients ? <Button variant="outline" disabled={busy} onClick={() => void doAction("stop_accepting")}>Stop New Walk-Ins</Button> : <Button variant="outline" disabled={busy} onClick={() => void doAction("start_accepting")}>Accept New Patients</Button>}
          {duty.expectedEndAt && <Button variant="outline" disabled={busy} onClick={() => void doAction("extend", { minutes: 60 })}>Extend 1 Hour</Button>}
          <Select value={shiftCode} onValueChange={setShiftCode}><SelectTrigger className="w-48"><SelectValue placeholder="Switch shift" /></SelectTrigger><SelectContent>{shifts.filter(item => item.active).map(item => <SelectItem key={item.code} value={item.code}>{item.name}</SelectItem>)}</SelectContent></Select>
          <Button variant="outline" disabled={busy || shiftCode === duty.shiftCode} onClick={() => void doAction("switch")}>Switch Shift</Button>
          <Button variant="destructive" disabled={busy} onClick={() => void doAction("end_shift")}>End Shift / Handover</Button>
        </div>
        {(doctors.find(doctor => doctor.id === user.staffCode)?.waitingQueueCount ?? 0) > 0 && <div className="space-y-3 rounded-md border p-3">
          <div>
            <p className="text-sm font-medium">Close shift with patients waiting</p>
            <p className="text-sm text-muted-foreground">Choose what to do with your assigned patients, then press End Shift / Handover.</p>
          </div>
          <Label className="flex items-start gap-2">
            <Checkbox className="mt-0.5" checked={finishQueueOnly} onCheckedChange={value => setFinishQueueOnly(value === true)} />
            <span>Stop accepting new patients and finish my current queue</span>
          </Label>
          {finishQueueOnly ? (
            <p className="text-sm text-muted-foreground">Your shift stays active and patients remain assigned to you. After finishing them, press End Shift / Handover again to clock out.</p>
          ) : onDutyDoctors.length ? (
            <div className="space-y-1">
              <Select value={handoverToDoctorCode} onValueChange={setHandoverToDoctorCode}>
                <SelectTrigger className="w-full max-w-md"><SelectValue placeholder="Hand over waiting patients to" /></SelectTrigger>
                <SelectContent>{onDutyDoctors.map(doctor => <SelectItem key={doctor.id} value={doctor.id}>{doctor.name} · {doctor.departmentName}</SelectItem>)}</SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Transfers your waiting patients to a same-department doctor who is on duty and accepting patients. Your shift ends after handover.</p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No other doctor in your department is currently on duty and accepting patients. Choose the queue option above to finish your current patients before clocking out.</p>
          )}
        </div>}
      </>}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </CardContent>
  </Card>;
}

