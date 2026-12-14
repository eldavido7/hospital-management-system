"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, BedDouble, Loader2, RefreshCw, Users } from "lucide-react";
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
import { useToast } from "@/components/ui/use-toast";
import { useAuth } from "@/context/auth-context";
import { hasFeatureRole } from "@/lib/client/permissions";
import {
  useInpatientStore,
  type AdmissionRequest,
} from "@/lib/client/stores/inpatient-store";

type RequestAction = "authorize" | "convert" | "cancel";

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
    markBedReady,
  } = useInpatientStore();
  const [pendingBedId, setPendingBedId] = useState<string | null>(null);
  const canManageWards = hasFeatureRole(
    user?.role,
    "inpatientAdministration",
  );
  const canAdmit = hasFeatureRole(
    user?.role,
    "inpatientAdministration",
  );
  const canHmoRequestAction = hasFeatureRole(user?.role, "hmoDesk");
  const canMarkBedReady = hasFeatureRole(
    user?.role,
    "inpatientNursing",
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
  async function markAvailable(bedId: string) {
    setPendingBedId(bedId);
    try {
      await markBedReady(bedId);
      toast({ title: "Bed marked available" });
    } catch (markError) {
      toast({
        title: "Unable to mark bed available",
        description:
          markError instanceof Error ? markError.message : "Please retry.",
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
                        className="rounded-lg border p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <strong>Bed {bed.number}</strong>
                            <p className="text-xs text-muted-foreground">
                              {bed.type} · ₦
                              {bed.dailyRate.toLocaleString()} / day
                            </p>
                          </div>
                          <Badge
                            variant={
                              bed.status === "available"
                                ? "secondary"
                                : bed.status === "occupied"
                                  ? "default"
                                  : "outline"
                            }
                          >
                            {bed.status}
                          </Badge>
                        </div>
                        {bed.status === "occupied" && occupant && (
                          <Link
                            href={`/inpatient/room/${occupant.id}`}
                            className="mt-3 block rounded bg-muted p-2 text-sm hover:bg-muted/80"
                          >
                            <strong>{occupant.patientName}</strong>
                            <p className="text-xs text-muted-foreground">
                              Open chart →
                            </p>
                          </Link>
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
                        {bed.status === "cleaning" && canMarkBedReady && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="mt-3"
                            disabled={pendingBedId === bed.id}
                            onClick={() => void markAvailable(bed.id)}
                          >
                            {pendingBedId === bed.id && (
                              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            )}
                            Mark Available
                          </Button>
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
      </div>
    </MainLayout>
  );
}
