"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Loader2, Search } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { useAppointmentStore } from "@/lib/client/stores/appointment-store";
import { useInpatientStore } from "@/lib/client/stores/inpatient-store";
import {
  usePatientStore,
  type PatientSearchResult,
} from "@/lib/client/stores/patient-store";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import { useAuth } from "@/context/auth-context";
import { apiRequest } from "@/lib/client/api/request";

interface AdmitPatientDialogProps {
  patientId?: string;
  patientName?: string;
  visitNumber?: string;
  requestNumber?: string;
  patientType?: "cash" | "hmo";
  initialBedId?: string;
  triggerLabel?: string;
  triggerVariant?:
    | "default"
    | "destructive"
    | "outline"
    | "secondary"
    | "ghost"
    | "link";
}

function formatAmount(value: number | undefined) {
  return (value ?? 0).toLocaleString();
}

export default function AdmitPatientDialog({
  patientId,
  patientName,
  visitNumber,
  requestNumber,
  patientType: patientTypeProp,
  initialBedId,
  triggerLabel = "Admit Patient",
  triggerVariant = "default",
}: AdmitPatientDialogProps) {
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useAuth();
  const {
    beds,
    admissionRequests,
    isLoaded,
    isLoading,
    error,
    load,
    admit,
    createAdmissionRequest,
  } = useInpatientStore();
  const searchPatients = usePatientStore((state) => state.searchPatients);
  const options = useAppointmentStore((state) => state.options);
  const loadOptions = useAppointmentStore((state) => state.loadOptions);
  const [open, setOpen] = useState(false);
  const [patientQuery, setPatientQuery] = useState(patientName ?? "");
  const debouncedPatientQuery = useDebouncedSearch(patientQuery);
  const [patientResults, setPatientResults] = useState<PatientSearchResult[]>(
    [],
  );
  const [selectedPatient, setSelectedPatient] =
    useState<PatientSearchResult | null>(null);
  const [doctorQuery, setDoctorQuery] = useState("");
  const debouncedDoctorQuery = useDebouncedSearch(doctorQuery);
  const [doctorStaffCode, setDoctorStaffCode] = useState("");
  const [selectedBedId, setSelectedBedId] = useState(initialBedId ?? "");
  const [diagnosis, setDiagnosis] = useState("");
  const [admissionNotes, setAdmissionNotes] = useState("");
  const [depositAmount, setDepositAmount] = useState("");
  const [emergencyBypassReason, setEmergencyBypassReason] = useState("");
  const [hmoPreAuthCode, setHmoPreAuthCode] = useState("");
  const [hmoApprovedTier, setHmoApprovedTier] = useState("");
  const [hmoApprovedDays, setHmoApprovedDays] = useState("");
  const [hmoAuthorizationReason, setHmoAuthorizationReason] = useState("");
  const [patientPayConsent, setPatientPayConsent] = useState(false);
  const [patientPayConsentReason, setPatientPayConsentReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  const [walletLoading, setWalletLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    void load(true).catch(() => undefined);
    void loadOptions().catch(() => undefined);
  }, [open, load, loadOptions]);

  useEffect(() => {
    let active = true;
    if (selectedPatient || debouncedPatientQuery.trim().length < 3) {
      setPatientResults([]);
      return () => {
        active = false;
      };
    }
    void searchPatients(debouncedPatientQuery, "name")
      .then((results) => {
        if (active) setPatientResults(results.slice(0, 5));
      })
      .catch(() => {
        if (active) setPatientResults([]);
      });
    return () => {
      active = false;
    };
  }, [debouncedPatientQuery, searchPatients, selectedPatient]);

  const filteredDoctors = useMemo(() => {
    const query = debouncedDoctorQuery.trim().toLowerCase();
    return (options?.doctors ?? [])
      .filter(
        (doctor) =>
          !query ||
          doctor.name.toLowerCase().includes(query) ||
          doctor.id.toLowerCase().includes(query),
      )
      .slice(0, 5);
  }, [debouncedDoctorQuery, options]);
  const availableBeds = beds.filter((bed) => bed.status === "available");
  const effectivePatientId = selectedPatient?.id ?? patientId;
  const effectivePatientName = selectedPatient?.name ?? patientName;
  useEffect(() => {
    if (!open || !effectivePatientId) {
      setWalletBalance(null);
      return;
    }
    let active = true;
    setWalletLoading(true);
    void apiRequest<{ balance: number }>(
      `/api/billing/accounts/${encodeURIComponent(effectivePatientId)}`,
    )
      .then((account) => {
        if (active) setWalletBalance(account.balance);
      })
      .catch(() => {
        if (active) setWalletBalance(0);
      })
      .finally(() => {
        if (active) setWalletLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, effectivePatientId]);
  const patientType = selectedPatient?.patientType ?? patientTypeProp;
  const linkedRequest = requestNumber
    ? admissionRequests.find((request) => request.id === requestNumber)
    : undefined;
  const canCollectDeposit =
    user?.role === "cash_point" ||
    user?.role === "manager" ||
    user?.role === "super_admin";
  const verifiedHmoRequest =
    Boolean(linkedRequest?.hmoPreAuthCode) &&
    Boolean(linkedRequest?.hmoApprovedTier) &&
    Number(linkedRequest?.hmoApprovedDays) > 0 &&
    linkedRequest?.status === "pending_admission";

  async function handleSendHmoRequest() {
    if (!effectivePatientId || !diagnosis.trim()) return;
    setIsSubmitting(true);
    try {
      await createAdmissionRequest({
        patientNumber: effectivePatientId,
        visitNumber,
        recommendedWardType: beds.find((bed) => bed.id === selectedBedId)
          ?.wardTier,
        provisionalDiagnosis: diagnosis.trim(),
        clinicalNotes: admissionNotes.trim() || undefined,
        urgency: emergencyBypassReason.trim() ? "emergency" : "routine",
      });
      setOpen(false);
      toast({
        title: "HMO pre-authorisation requested",
        description: "Send the patient to HMO Desk for authorization.",
      });
    } catch (requestError) {
      toast({
        title: "Unable to request HMO pre-authorisation",
        description:
          requestError instanceof Error
            ? requestError.message
            : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleAdmit() {
    if (
      !effectivePatientId ||
      !selectedBedId ||
      !doctorStaffCode.trim() ||
      !diagnosis.trim()
    )
      return;
    setIsSubmitting(true);
    try {
      const admission = await admit({
        patientNumber: effectivePatientId,
        bedId: selectedBedId,
        doctorStaffCode: doctorStaffCode.trim(),
        visitNumber,
        diagnosis: diagnosis.trim(),
        notes: admissionNotes.trim() || undefined,
        depositAmount:
          canCollectDeposit && depositAmount
            ? Number(depositAmount)
            : undefined,
        emergencyBypassReason: emergencyBypassReason.trim() || undefined,
        patientPayConsent,
        patientPayConsentReason: patientPayConsentReason.trim() || undefined,
        requestNumber,
      });
      setOpen(false);
      toast({ title: "Patient admitted", description: admission.id });
      router.push(`/inpatient/room/${admission.id}`);
    } catch (admitError) {
      toast({
        title: "Unable to admit patient",
        description:
          admitError instanceof Error ? admitError.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen || !isSubmitting) setOpen(nextOpen);
      }}
    >
      <DialogTrigger asChild>
        <Button variant={triggerVariant}>{triggerLabel}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-155">
        <DialogHeader>
          <DialogTitle>Direct / Emergency Admission</DialogTitle>
          <DialogDescription>
            Search for a patient and doctor, assign a bed, and record financial
            clearance.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {isLoading && !isLoaded ? (
          <p className="text-sm text-muted-foreground">
            Loading admission data...
          </p>
        ) : availableBeds.length === 0 ? (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>No beds available</AlertTitle>
            <AlertDescription>
              Refresh inpatient data or choose another ward/bed.
            </AlertDescription>
          </Alert>
        ) : (
          <fieldset
            disabled={isSubmitting || isLoading}
            className="grid gap-4 border-0 p-0 py-4"
          >
            {!patientId && (
              <div className="space-y-2">
                <Label>Patient (3+ characters)</Label>
                <div className="relative">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4" />
                  <Input
                    className="pl-8"
                    value={patientQuery}
                    onChange={(event) => {
                      setPatientQuery(event.target.value);
                      setSelectedPatient(null);
                    }}
                  />
                </div>
                {patientResults.map((patient) => (
                  <button
                    key={patient.id}
                    type="button"
                    onClick={() => {
                      setSelectedPatient(patient);
                      setPatientQuery(patient.name);
                      setPatientResults([]);
                    }}
                    className="w-full rounded border p-2 text-left hover:bg-muted"
                  >
                    {patient.name} · {patient.id} ·{" "}
                    {patient.patientType.toUpperCase()}
                  </button>
                ))}
              </div>
            )}
            {effectivePatientName && (
              <p className="rounded border p-3 text-sm">
                <strong>{effectivePatientName}</strong>
                {effectivePatientId ? ` · ${effectivePatientId}` : ""}
              </p>
            )}
            <div className="space-y-2">
              <Label>Doctor (3+ characters)</Label>
              <Input
                value={doctorQuery}
                onChange={(event) => setDoctorQuery(event.target.value)}
                placeholder="Name or staff code"
              />
              {filteredDoctors.map((doctor) => (
                <button
                  key={doctor.id}
                  type="button"
                  onClick={() => {
                    setDoctorStaffCode(doctor.id);
                    setDoctorQuery(doctor.name);
                  }}
                  className="w-full rounded border p-2 text-left hover:bg-muted"
                >
                  {doctor.name} · {doctor.id}
                </button>
              ))}
            </div>
            <div className="space-y-2">
              <Label>Bed</Label>
              <Select value={selectedBedId} onValueChange={setSelectedBedId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select a bed" />
                </SelectTrigger>
                <SelectContent>
                  {availableBeds.map((bed) => (
                    <SelectItem key={bed.id} value={bed.id}>
                      {bed.wardName} · Bed {bed.number} · {bed.type} · ₦
                      {formatAmount(bed.dailyRate)}/day · deposit ₦
                      {formatAmount(bed.depositAmount)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Diagnosis</Label>
              <Input
                value={diagnosis}
                onChange={(event) => setDiagnosis(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Admission notes</Label>
              <Textarea
                value={admissionNotes}
                onChange={(event) => setAdmissionNotes(event.target.value)}
              />
            </div>
            {effectivePatientId && (
              <div className="grid gap-3 rounded border p-3 text-sm md:grid-cols-2">
                <div>
                  <strong>PatientAccount balance</strong>
                  <p>
                    {walletLoading
                      ? "Loading..."
                      : `₦${formatAmount(walletBalance ?? 0)}`}
                  </p>
                </div>
                <div>
                  <strong>Recommended admission deposit</strong>
                  <p>
                    ₦
                    {formatAmount(
                      beds.find((bed) => bed.id === selectedBedId)
                        ?.depositAmount,
                    )}
                  </p>
                </div>
              </div>
            )}
            {patientType === "hmo" ? (
              <div className="grid gap-3 md:grid-cols-2">
                {linkedRequest?.hmoPreAuthCode ? (
                  <>
                    <Label>
                      HMO pre-authorisation code
                      <Input value={linkedRequest.hmoPreAuthCode} readOnly />
                    </Label>
                    <Label>
                      Approved ward tier
                      <Input
                        value={linkedRequest.hmoApprovedTier ?? ""}
                        readOnly
                      />
                    </Label>
                    <Label>
                      Approved days
                      <Input
                        value={String(linkedRequest.hmoApprovedDays ?? "")}
                        readOnly
                      />
                    </Label>
                  </>
                ) : (
                  <div className="md:col-span-2 rounded border p-3 text-sm text-muted-foreground">
                    No HMO Desk pre-authorisation is stored.
                    {user?.role === "registration"
                      ? " Request a doctor admission order or use consented Cash/Self-Pay."
                      : " Request HMO pre-authorisation or use consented Cash/Self-Pay."}
                  </div>
                )}
                {!linkedRequest && (
                  <>
                    <label className="flex items-center gap-2 text-sm md:col-span-2">
                      <input
                        type="checkbox"
                        checked={patientPayConsent}
                        onChange={(event) =>
                          setPatientPayConsent(event.target.checked)
                        }
                      />
                      Admit as patient-pay / Cash (requires consent)
                    </label>
                    {patientPayConsent && (
                      <Label className="md:col-span-2">
                        Patient consent reason
                        <Textarea
                          value={patientPayConsentReason}
                          onChange={(event) =>
                            setPatientPayConsentReason(event.target.value)
                          }
                        />
                      </Label>
                    )}
                  </>
                )}
                {(user?.role === "manager" || user?.role === "super_admin") && (
                  <Label className="md:col-span-2">
                    Emergency bypass reason (manager/super-admin only)
                    <Textarea
                      value={emergencyBypassReason}
                      onChange={(event) =>
                        setEmergencyBypassReason(event.target.value)
                      }
                    />
                  </Label>
                )}
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {canCollectDeposit ? (
                  <Label>
                    Admission deposit (₦)
                    <Input
                      type="number"
                      min="0"
                      value={depositAmount}
                      onChange={(event) => setDepositAmount(event.target.value)}
                    />
                  </Label>
                ) : (
                  <div className="rounded border p-3 text-sm text-muted-foreground md:col-span-2">
                    Admission deposits are collected only at Cash Point.
                  </div>
                )}
                {(user?.role === "manager" || user?.role === "super_admin") && (
                  <Label>
                    Emergency bypass reason
                    <Textarea
                      value={emergencyBypassReason}
                      onChange={(event) =>
                        setEmergencyBypassReason(event.target.value)
                      }
                    />
                  </Label>
                )}
              </div>
            )}
          </fieldset>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={isSubmitting}
            onClick={() => setOpen(false)}
          >
            Cancel
          </Button>
          {patientType === "hmo" &&
            !linkedRequest &&
            ["doctor", "manager", "super_admin"].includes(user?.role ?? "") && (
              <Button
                variant="outline"
                disabled={
                  isSubmitting || !effectivePatientId || !diagnosis.trim()
                }
                onClick={() => void handleSendHmoRequest()}
              >
                {isSubmitting && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                Send HMO Pre-authorisation Request
              </Button>
            )}
          <Button
            onClick={() => void handleAdmit()}
            disabled={
              isSubmitting ||
              isLoading ||
              !effectivePatientId ||
              !selectedBedId ||
              !doctorStaffCode.trim() ||
              !diagnosis.trim() ||
              availableBeds.length === 0 ||
              (patientType === "hmo" &&
                ((user?.role === "registration" &&
                  !verifiedHmoRequest &&
                  !patientPayConsent) ||
                  (!["registration", "manager", "super_admin"].includes(
                    user?.role ?? "",
                  ) &&
                    !verifiedHmoRequest &&
                    !patientPayConsent) ||
                  (["manager", "super_admin"].includes(user?.role ?? "") &&
                    !verifiedHmoRequest &&
                    !patientPayConsent &&
                    !emergencyBypassReason.trim())))
            }
          >
            {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {isSubmitting ? "Admitting..." : "Admit Patient"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
