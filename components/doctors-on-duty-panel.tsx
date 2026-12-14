"use client";

import { useEffect, useState } from "react";
import { Clock3, Loader2 } from "lucide-react";
import { useAppointmentStore } from "@/lib/client/stores/appointment-store";
import { apiRequest } from "@/lib/client/api/request";
import { useAuth } from "@/context/auth-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/use-toast";
import type { ShiftDefinition } from "@/lib/client/types/domain";

export function DoctorsOnDutyPanel() {
  const { user } = useAuth();
  const { toast } = useToast();
  const options = useAppointmentStore(state => state.options);
  const loadOptions = useAppointmentStore(state => state.loadOptions);
  const [shift, setShift] = useState("day");
  const [doctorCode, setDoctorCode] = useState("");
  const [mode, setMode] = useState<"on_duty" | "on_call_standby">("on_duty");
  const [shifts, setShifts] = useState<ShiftDefinition[]>([]);
  const [busy, setBusy] = useState("");
  useEffect(() => {
    if (options) return;
    let active = true;
    void loadOptions().catch((error) => { if (active) toast({ title: "Unable to load doctor options", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" }); });
    return () => { active = false; };
  }, [options, loadOptions, toast]);
  useEffect(() => {
    let active = true;
    void apiRequest<{ shiftDefinitions: ShiftDefinition[] }>("/api/staff/duty-status").then(result => { if (active) setShifts(result.shiftDefinitions); }).catch((error) => { if (active) toast({ title: "Unable to load doctor shifts", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" }); });
    return () => { active = false; };
  }, [toast]);
  if (!user || !["registration", "manager", "super_admin"].includes(user.role)) return null;
  const doctors = options?.doctors ?? [];
  const update = async (action: "check_in" | "end_shift", code: string) => {
    const key = `${action}:${code}`; setBusy(key);
    try {
      await apiRequest("/api/staff/duty-status", { method: "POST", body: JSON.stringify({ action, doctorCode: code, shiftCode: shift, onCallMode: mode }) });
      await loadOptions(true);
      toast({ title: action === "check_in" ? "Doctor checked in" : "Doctor shift ended", description: "Duty status was updated and audited." });
    } catch (error) {
      toast({ title: "Unable to update doctor duty", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
    } finally { setBusy(""); }
  };
  const selected = doctors.find(doctor => doctor.id === doctorCode);
  const selectedHasDuty = !!selected?.dutyStatus && selected.dutyStatus !== "off_duty";
  const active = doctors.filter(doctor => doctor.dutyStatus && doctor.dutyStatus !== "off_duty");
  return <Card className="mb-4">
    <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><Clock3 className="h-4 w-4" />Doctors on Duty</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <p className="text-sm text-muted-foreground">{active.length ? active.map(doctor => `${doctor.name} · ${doctor.shiftName ?? "On Call"}${doctor.dutyStatus === "on_call_standby" ? " (Standby)" : ""}${doctor.waitingQueueCount ? ` · ${doctor.waitingQueueCount} waiting` : ""}`).join("  |  ") : "No doctors are currently checked in."}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={doctorCode} onValueChange={setDoctorCode}><SelectTrigger className="w-56"><SelectValue placeholder="Select doctor" /></SelectTrigger><SelectContent>{doctors.map(doctor => <SelectItem key={doctor.id} value={doctor.id}>{doctor.name} · {doctor.departmentName || "No department"}</SelectItem>)}</SelectContent></Select>
        {!selectedHasDuty && <>
          <Select value={shift} onValueChange={setShift}><SelectTrigger className="w-52"><SelectValue /></SelectTrigger><SelectContent>{shifts.filter(item => item.active).map(item => <SelectItem key={item.code} value={item.code}>{item.name}</SelectItem>)}</SelectContent></Select>
          {shift === "on_call" && <Select value={mode} onValueChange={(value: "on_duty" | "on_call_standby") => setMode(value)}><SelectTrigger className="w-44"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="on_duty">On-Ground / Active</SelectItem><SelectItem value="on_call_standby">Standby</SelectItem></SelectContent></Select>}
          <Button disabled={!selected || !!busy} onClick={() => selected && void update("check_in", selected.id)}>{busy === `check_in:${doctorCode}` && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Check In on Behalf</Button>
        </>}
        {selectedHasDuty && <Button variant="outline" disabled={!!busy} onClick={() => selected && void update("end_shift", selected.id)}>{busy === `end_shift:${doctorCode}` && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}End Shift</Button>}
      </div>
    </CardContent>
  </Card>;
}

