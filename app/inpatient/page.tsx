"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BedDouble,
  ChevronDown,
  Loader2,
  RefreshCw,
  Users,
} from "lucide-react";
import { MainLayout } from "@/components/layout/main-layout";
import { PageLoading } from "@/components/ui/page-loading";
import AdmitPatientDialog from "@/components/admit-patient-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/components/ui/use-toast";
import { useAuth } from "@/context/auth-context";
import { hasFeatureRole } from "@/lib/client/permissions";
import {
  useInpatientStore,
  type AdmissionRequest,
} from "@/lib/client/stores/inpatient-store";

type RequestAction = "authorize" | "convert" | "cancel";

const bedStatusStyles = {
  available: {
    pill: "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/70",
    accent: "border-l-emerald-500",
    box: "border-emerald-200/70 bg-emerald-50/50 dark:border-emerald-900/50 dark:bg-emerald-950/20",
  },
  cleaning: {
    pill: "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-950/70",
    accent: "border-l-amber-500",
    box: "border-amber-200/70 bg-amber-50/50 dark:border-amber-900/50 dark:bg-amber-950/20",
  },
  maintenance: {
    pill: "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/70",
    accent: "border-l-rose-500",
    box: "border-rose-200/70 bg-rose-50/50 dark:border-rose-900/50 dark:bg-rose-950/20",
  },
  occupied: {
    pill: "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300",
    accent: "border-l-blue-500",
    box: "border-blue-200/70 bg-blue-50/50 dark:border-blue-900/50 dark:bg-blue-950/20",
  },
} as const;

function AdmissionRequestActionDialog({
  request,
  action,
}: {
  request: AdmissionRequest;
  action: RequestAction;
}) {
  const { toast } = useToast();
  const { authorizeAdmissionRequest, resolveAdmissionRequest } =
    useInpatientStore();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [preAuthCode, setPreAuthCode] = useState("");
  const [approvedTier, setApprovedTier] = useState("");
  const [approvedDays, setApprovedDays] = useState("");
  const [reason, setReason] = useState("");
  const [consent, setConsent] = useState(false);

  const title =
    action === "authorize"
      ? "Record HMO authorization"
      : action === "convert"
        ? "Convert request to cash"
        : "Cancel admission request";
  const triggerLabel =
    action === "authorize"
      ? "Record HMO Authorization"
      : action === "convert"
        ? "Convert to Cash"
        : "Cancel Request";

  async function submit() {
    setPending(true);
    try {
      if (action === "authorize") {
        await authorizeAdmissionRequest(request.id, {
          preAuthCode: preAuthCode.trim(),
          approvedTier: approvedTier.trim(),
          approvedDays: Number(approvedDays),
          reason: reason.trim() || undefined,
        });
      } else {
        await resolveAdmissionRequest(request.id, {
          resolution: action === "convert" ? "patient_pay" : "cancel",
          reason: reason.trim(),
          patientConsent: action === "convert" ? consent : undefined,
        });
      }
      toast({
        title:
          action === "authorize"
            ? "HMO authorization recorded"
            : action === "convert"
              ? "Request converted to cash"
              : "Admission request cancelled",
      });
      setOpen(false);
    } catch (error) {
      toast({
        title: "Unable to update admission request",
        description:
          error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPending(false);
    }
  }

  const canSubmit =
    action === "authorize"
      ? Boolean(
          preAuthCode.trim() &&
            approvedTier.trim() &&
            Number(approvedDays) > 0,
        )
      : Boolean(reason.trim()) &&
        (action === "cancel" || consent);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          size="sm"
          variant={action === "cancel" ? "destructive" : "outline"}
        >
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {request.patientName} · {request.patientId}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          {action === "authorize" ? (
            <>
              <div className="space-y-2">
                <Label>HMO pre-authorisation code</Label>
                <Input
                  value={preAuthCode}
                  onChange={(event) => setPreAuthCode(event.target.value)}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>Approved ward tier</Label>
                  <Input
                    value={approvedTier}
                    onChange={(event) => setApprovedTier(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Approved days</Label>
                  <Input
                    type="number"
                    min="1"
                    value={approvedDays}
                    onChange={(event) => setApprovedDays(event.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>Authorization reason</Label>
                <Textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </div>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <Label>Reason</Label>
                <Textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </div>
              {action === "convert" && (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(event) => setConsent(event.target.checked)}
                    className="mt-1"
                  />
                  Confirm patient or representative consent to private cash
                  payment.
                </label>
              )}
            </>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => setOpen(false)}
          >
            Cancel
          </Button>
          <Button
            variant={action === "cancel" ? "destructive" : "default"}
            disabled={pending || !canSubmit}
            onClick={() => void submit()}
          >
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {pending ? "Saving..." : triggerLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function InpatientDashboard() {
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useAuth();
  const {
    admissions,
    admissionRequests,
    wards,
    stats,
    isLoaded,
    isLoading,
    error,
    load,
    updateBed,
  } = useInpatientStore();
  const [pendingBedId, setPendingBedId] = useState<string | null>(null);
  const [statusChange, setStatusChange] = useState<{
    bedId: string;
    status: "available" | "cleaning" | "maintenance";
  } | null>(null);
  const [maintenanceReason, setMaintenanceReason] = useState("");
  const canManageWards = hasFeatureRole(
    user?.role,
    "inpatientStructure",
  );
  const canAdmit = hasFeatureRole(
    user?.role,
    "inpatientAdministration",
  );
  const canHmoRequestAction =
    user?.role === "manager" || user?.role === "super_admin";
  const canChangeBedStatus = hasFeatureRole(
    user?.role,
    "inpatientBedOperations",
  );

  useEffect(() => {
    void load().catch((loadError) =>
      toast({
        title: "Unable to load inpatient dashboard",
        description:
          loadError instanceof Error ? loadError.message : "Please retry.",
        variant: "destructive",
      }),
    );
  }, [load, toast]);

  const activeAdmissions = useMemo(
    () =>
      admissions.filter(
        (admission) =>
          admission.status === "admitted" ||
          admission.status === "discharge_initiated",
      ),
    [admissions],
  );
  async function changeBedStatus(
    change: NonNullable<typeof statusChange>,
  ) {
    if (change.status === "maintenance" && maintenanceReason.trim().length < 3) {
      toast({
        title: "Reason required",
        description: "Enter a short reason before placing this bed in maintenance.",
        variant: "destructive",
      });
      return;
    }
    setPendingBedId(change.bedId);
    try {
      await updateBed(change.bedId, {
        status: change.status,
        ...(change.status === "maintenance"
          ? { reason: maintenanceReason.trim() }
          : {}),
      });
      toast({ title: "Bed status updated" });
      setStatusChange(null);
      setMaintenanceReason("");
    } catch (statusError) {
      toast({
        title: "Unable to update bed status",
        description: statusError instanceof Error ? statusError.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingBedId(null);
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              Inpatient Dashboard
            </h1>
            <p className="text-muted-foreground">
              Admission requests, live ward occupancy, and bed assignment.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canManageWards && (
              <Button variant="outline" onClick={() => router.push("/inpatient/wards")}>
                Manage Wards &amp; Beds
              </Button>
            )}
            <Button variant="outline" onClick={() => router.push("/inpatient/patients")}>
              Admitted Patients <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
            {canAdmit && <AdmitPatientDialog />}
          </div>
        </div>

        {error && (
          <div role="alert" className="space-y-2 text-sm text-destructive">
            <p>{error}</p>
            <Button
              variant="outline"
              disabled={isLoading}
              onClick={() => void load(true)}
            >
              {isLoading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-2 h-4 w-4" />
              )}
              {isLoading ? "Retrying..." : "Retry"}
            </Button>
          </div>
        )}

        {!isLoaded && !error && <PageLoading label="Loading inpatient dashboard..." />}

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-muted-foreground">
                Total Beds
              </CardTitle>
            </CardHeader>
            <CardContent className="flex items-center justify-between text-2xl font-bold">
              <span>{isLoaded ? stats.totalBeds : "—"}</span>
              <BedDouble className="h-6 w-6 text-muted-foreground" />
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-muted-foreground">
                Occupied Beds
              </CardTitle>
            </CardHeader>
            <CardContent className="flex items-center justify-between text-2xl font-bold">
              <span>{isLoaded ? stats.occupiedBeds : "—"}</span>
              <Users className="h-6 w-6 text-muted-foreground" />
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-muted-foreground">
                Available Beds
              </CardTitle>
            </CardHeader>
            <CardContent className="text-2xl font-bold">
              {isLoaded ? stats.availableBeds : "—"}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-muted-foreground">
                Pending Admission Requests
              </CardTitle>
            </CardHeader>
            <CardContent className="text-2xl font-bold">
              {isLoaded ? admissionRequests.length : "—"}
            </CardContent>
          </Card>
        </div>

        <Tabs defaultValue="requests">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="requests">Admission Requests</TabsTrigger>
            <TabsTrigger value="board">Live Ward &amp; Bed Board</TabsTrigger>
          </TabsList>
          <TabsContent value="requests" className="pt-4">
            <Card>
              <CardHeader>
                <CardTitle>Pending Admission Requests</CardTitle>
                <CardDescription>
                  HMO and cash admissions waiting for authorization or bed
                  assignment.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Patient</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Urgency</TableHead>
                      <TableHead>Diagnosis</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {admissionRequests.map((request) => (
                      <TableRow key={request.id}>
                        <TableCell>
                          <strong>{request.patientName}</strong>
                          <p className="text-xs text-muted-foreground">
                            {request.patientId}
                          </p>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">
                            {request.patientType.toUpperCase()}
                          </Badge>
                        </TableCell>
                        <TableCell className="capitalize">
                          {request.urgency}
                        </TableCell>
                        <TableCell>
                          <p>{request.provisionalDiagnosis}</p>
                          {request.clinicalNotes && (
                            <p className="text-xs text-muted-foreground">
                              {request.clinicalNotes}
                            </p>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-2">
                            {request.status === "hmo_pending" && canHmoRequestAction && (
                              <>
                                <AdmissionRequestActionDialog
                                  request={request}
                                  action="authorize"
                                />
                                <AdmissionRequestActionDialog
                                  request={request}
                                  action="convert"
                                />
                                <AdmissionRequestActionDialog
                                  request={request}
                                  action="cancel"
                                />
                              </>
                            )}
                            {request.status === "pending_admission" && canAdmit && (
                              <AdmitPatientDialog
                                patientId={request.patientId}
                                patientName={request.patientName}
                                patientType={request.patientType}
                                visitNumber={request.visitNumber}
                                requestNumber={request.id}
                                triggerLabel="Admit Patient"
                              />
                            )}
                            {request.status === "pending_admission" && canHmoRequestAction && (
                              <AdmissionRequestActionDialog request={request} action="cancel" />
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                    {isLoaded && admissionRequests.length === 0 && (
                      <TableRow>
                        <TableCell
                          colSpan={5}
                          className="py-8 text-center text-muted-foreground"
                        >
                          No pending admission requests.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="board" className="space-y-4 pt-4">
            {wards.map((ward) => (
              <Card key={ward.id}>
                <CardHeader className="pb-3">
                  <CardTitle>
                    {ward.name} · {ward.code}
                  </CardTitle>
                  <CardDescription>
                    {ward.tier} · deposit ₦
                    {ward.depositAmount.toLocaleString()}
                  </CardDescription>
                </CardHeader>
                <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {ward.beds.map((bed) => {
                    const occupant = activeAdmissions.find(
                      (admission) => admission.bed.id === bed.id,
                    );
                    return (
                      <div
                        key={bed.id}
                        className={`rounded-lg border border-l-4 p-3 ${bedStatusStyles[bed.status].accent}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <strong>Bed {bed.number}</strong>
                            <p className="whitespace-nowrap text-xs text-muted-foreground">
                              {bed.type} · ₦
                              {bed.dailyRate.toLocaleString()} / day
                            </p>
                          </div>
                          {canChangeBedStatus && bed.status !== "occupied" && (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button
                                  type="button"
                                  disabled={pendingBedId === bed.id}
                                  aria-label={`Bed ${bed.number} status: ${bed.status}. Change status`}
                                  className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium capitalize transition-colors disabled:pointer-events-none disabled:opacity-50 ${bedStatusStyles[bed.status].pill}`}
                                >
                                  {bed.status}
                                  <ChevronDown className="h-3 w-3" />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {(
                                  ["available", "cleaning", "maintenance"] as const
                                ).map((status) => (
                                  <DropdownMenuItem
                                    key={status}
                                    onSelect={() => {
                                      if (status === bed.status) return;
                                      if (status === "maintenance") {
                                        setMaintenanceReason("");
                                        setStatusChange({ bedId: bed.id, status });
                                      } else {
                                        void changeBedStatus({
                                          bedId: bed.id,
                                          status,
                                        });
                                      }
                                    }}
                                  >
                                    <span
                                      className={`h-2 w-2 rounded-full ${
                                        status === "available"
                                          ? "bg-emerald-500"
                                          : status === "cleaning"
                                            ? "bg-amber-500"
                                            : "bg-rose-500"
                                      }`}
                                    />
                                    <span className="capitalize">{status}</span>
                                  </DropdownMenuItem>
                                ))}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                          {(bed.status === "occupied" || !canChangeBedStatus) && (
                            <Badge
                              variant="outline"
                              className={`shrink-0 capitalize ${bedStatusStyles[bed.status].pill}`}
                            >
                              {bed.status}
                            </Badge>
                          )}
                        </div>
                        {bed.status === "occupied" && occupant && (
                          <Link
                            href={`/inpatient/room/${occupant.id}`}
                            className={`mt-3 flex min-h-[58px] flex-col justify-center rounded border p-2 text-sm hover:bg-muted/80 ${bedStatusStyles.occupied.box}`}
                          >
                            <strong>{occupant.patientName}</strong>
                            <p className="text-xs text-muted-foreground">
                              Open chart →
                            </p>
                          </Link>
                        )}
                        {bed.status === "available" && (
                          <div
                            className={`mt-3 flex min-h-[58px] flex-col justify-center rounded border p-2 text-sm ${bedStatusStyles.available.box}`}
                          >
                            <strong>No patient assigned</strong>
                            <p className="text-xs text-muted-foreground">
                              Ready for admission
                            </p>
                          </div>
                        )}
                        {bed.status === "cleaning" && (
                          <div
                            className={`mt-3 flex min-h-[58px] flex-col justify-center rounded border p-2 text-sm ${bedStatusStyles.cleaning.box}`}
                          >
                            <strong>Turnover in progress</strong>
                            <p className="text-xs text-muted-foreground">
                              Mark available when sanitized
                            </p>
                          </div>
                        )}
                        {bed.status === "maintenance" && (
                          <div
                            className={`mt-3 flex min-h-[58px] flex-col justify-center overflow-hidden rounded border p-2 text-sm ${bedStatusStyles.maintenance.box}`}
                          >
                            <strong>Out of service</strong>
                            <p
                              className="truncate text-xs text-muted-foreground"
                              title={bed.maintenanceReason || undefined}
                            >
                              {bed.maintenanceReason ||
                                "No maintenance reason recorded"}
                            </p>
                          </div>
                        )}
                        {bed.status === "available" && canAdmit && (
                          <div className="mt-3">
                            <AdmitPatientDialog
                              initialBedId={bed.id}
                              triggerLabel="Admit here"
                              triggerVariant="outline"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            ))}
            {isLoaded && wards.length === 0 && (
              <p className="py-8 text-center text-muted-foreground">
                No wards or beds have been configured.
              </p>
            )}
          </TabsContent>
        </Tabs>
        <Dialog
          open={statusChange?.status === "maintenance"}
          onOpenChange={(open) => {
            if (!open) setStatusChange(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Set bed to maintenance</DialogTitle>
              <DialogDescription>
                Record a short reason for taking this bed out of service.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="bedMaintenanceReason">Reason</Label>
              <Input
                id="bedMaintenanceReason"
                maxLength={300}
                value={maintenanceReason}
                onChange={(event) => setMaintenanceReason(event.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                disabled={pendingBedId !== null}
                onClick={() => setStatusChange(null)}
              >
                Cancel
              </Button>
              <Button
                disabled={pendingBedId !== null || maintenanceReason.trim().length < 3}
                onClick={() => {
                  if (statusChange) void changeBedStatus(statusChange);
                }}
              >
                {pendingBedId !== null && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Confirm maintenance
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </MainLayout>
  );
}
