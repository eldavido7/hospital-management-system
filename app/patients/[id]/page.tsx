"use client";

import { useEffect, useState } from "react";
import { useRouter, useParams } from "next/navigation";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { PageLoading } from "@/components/ui/page-loading";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { PatientCareStatusBadge } from "@/components/patient-care-status-badge";
import {
  ArrowLeft,
  Calendar,
  FileText,
  CreditCard,
  History,
  Edit,
  Trash2,
} from "lucide-react";
import { PatientEditModal } from "@/components/patient-edit-modal";
import { DeleteConfirmationDialog } from "@/components/delete-confirmation-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/components/ui/use-toast";
import { Toaster } from "@/components/ui/toaster";
import { useAuth } from "@/context/auth-context";
import type { Patient } from "@/lib/client/types/domain";
import { usePatientStore } from "@/lib/client/stores/patient-store";
import { useAppointmentStore } from "@/lib/client/stores/appointment-store";
import {
  patientAccountTransactionLabel,
  patientAccountTransactionReference,
  useBillingStore,
} from "@/lib/client/stores/billing-store";
import { hasFeatureRole } from "@/lib/client/permissions";

export default function PatientDetailsPage() {
  const router = useRouter();
  const params = useParams();
  const patientId = params.id as string;
  const { toast } = useToast();

  const [resolvedPatient, setResolvedPatient] = useState<Patient | null>(null);
  const cachedPatient = usePatientStore((state) =>
    state.patients.find((item) => item.id === patientId),
  );
  const patient = cachedPatient ?? resolvedPatient;
  const loadPatient = usePatientStore((state) => state.loadPatient);
  const canonicalPatientId = patient?.id;
  const cachedPatientAppointments = useAppointmentStore(
    (state) => state.patientAppointments[canonicalPatientId ?? patientId],
  );
  const formatCurrency = (amount: number) =>
    `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;
  const allAppointments = useAppointmentStore((state) => state.appointments);
  const appointments =
    cachedPatientAppointments ??
    allAppointments.filter((item) => item.patientId === (canonicalPatientId ?? patientId));
  const loadAppointments = useAppointmentStore(
    (state) => state.loadPatientAppointments,
  );
  const checkInAppointment = useAppointmentStore(
    (state) => state.checkInAppointment,
  );
  const cancelAppointment = useAppointmentStore(
    (state) => state.cancelAppointment,
  );
  const billingHistory = useBillingStore((state) => state.patientHistory);
  const billingLoading = useBillingStore((state) => state.isLoading);
  const billingError = useBillingStore((state) => state.error);
  const loadPatientBillingHistory = useBillingStore(
    (state) => state.loadPatientHistory,
  );
  const account = useBillingStore((state) => state.account);
  const loadAccount = useBillingStore((state) => state.loadAccount);

  const [activeTab, setActiveTab] = useState("overview");
  const [visitPage, setVisitPage] = useState(1);
  const [upcomingAppointmentPage, setUpcomingAppointmentPage] = useState(1);
  const [pastAppointmentPage, setPastAppointmentPage] = useState(1);
  const [billingPage, setBillingPage] = useState(1);
  const [selectedVisit, setSelectedVisit] = useState<
    NonNullable<Patient["visits"]>[number] | null
  >(null);
  const historyPageSize = 5;
  const [showEditModal, setShowEditModal] = useState(false);
  const [showArchiveDialog, setShowArchiveDialog] = useState(false);
  const [loadedPatientId, setLoadedPatientId] = useState<string | null>(null);
  const initialLoadFinished = loadedPatientId === patientId;
  const [initialLoadError, setInitialLoadError] = useState<string | null>(null);
  const { user } = useAuth();
  const canScheduleAppointment = hasFeatureRole(
    user?.role,
    "appointments",
  );
  const canCreateInvoice = hasFeatureRole(user?.role, "billing");
  const canViewMedicalRecords = hasFeatureRole(user?.role, "patientMedicalRecords");
  const canViewPayments = hasFeatureRole(user?.role, "patientBillingHistory");

  const updatePatient = usePatientStore((state) => state.updatePatient);
  const archivePatient = usePatientStore((state) => state.archivePatient);

  useEffect(() => {
    let active = true;
    setLoadedPatientId(null);
    setResolvedPatient(null);
    setInitialLoadError(null);
    setSelectedVisit(null);
    setVisitPage(1);
    setUpcomingAppointmentPage(1);
    setPastAppointmentPage(1);
    setBillingPage(1);
    void loadPatient(patientId)
      .then(async (loaded) => {
        if (active) setResolvedPatient(loaded);
        await loadAppointments(loaded.id);
        if (active) {
          const currentPatient = usePatientStore
            .getState()
            .patients.some((item) => item.id === loaded.id);
          const currentAppointments = Object.prototype.hasOwnProperty.call(
            useAppointmentStore.getState().patientAppointments,
            loaded.id,
          );
          setInitialLoadError(
            !currentPatient || !currentAppointments
              ? "Patient records did not finish loading. Please retry."
              : null,
          );
          setLoadedPatientId(patientId);
        }
      })
      .catch((error) => {
        if (active) {
          setInitialLoadError(
            error instanceof Error ? error.message : "Unable to load patient records.",
          );
          setLoadedPatientId(patientId);
        }
      });
    return () => {
      active = false;
    };
  }, [patientId, loadPatient, loadAppointments]);

  useEffect(() => {
    if (activeTab === "payments" && patient) {
      void Promise.all([
        loadPatientBillingHistory(patient.id),
        loadAccount(patient.id),
      ]).catch(() => undefined);
    }
  }, [activeTab, patient, loadPatientBillingHistory, loadAccount]);

  const handleUpdatePatient = async (updatedPatient: Patient) => {
    try {
      await updatePatient(updatedPatient);
      toast({
        title: "Patient updated",
        description: "Patient information has been successfully updated.",
      });
    } catch (error) {
      toast({
        title: "Update failed",
        description:
          error instanceof Error
            ? error.message
            : "There was an error updating the patient information.",
        variant: "destructive",
      });
      throw error;
    }
  };

  const handleArchivePatient = async () => {
    try {
      await archivePatient(patientId);
      toast({
        title: "Patient archived",
        description:
          "Patient was removed from active records. Its history has been retained.",
      });
      router.push("/patients/search");
    } catch (error) {
      toast({
        title: "Archive failed",
        description:
          error instanceof Error
            ? error.message
            : "There was an error deleting the patient.",
        variant: "destructive",
      });
    }
  };

  if (!initialLoadFinished) {
    return (
      <MainLayout>
        <PageLoading label="Loading patient record..." />
      </MainLayout>
    );
  }

  if (initialLoadError) {
    return (
      <MainLayout>
        <div className="space-y-4">
          <p role="alert" className="text-sm text-destructive">
            {initialLoadError}
          </p>
          <Button
            onClick={() => {
              setLoadedPatientId(null);
              setInitialLoadError(null);
              void loadPatient(patientId, true)
                .then(async (loaded) => {
                  setResolvedPatient(loaded);
                  await loadAppointments(loaded.id, true);
                  if (
                    !usePatientStore.getState().patients.some(
                      (item) => item.id === loaded.id,
                    ) ||
                    !Object.prototype.hasOwnProperty.call(
                      useAppointmentStore.getState().patientAppointments,
                      loaded.id,
                    )
                  ) {
                    setInitialLoadError(
                      "Patient records did not finish loading. Please retry.",
                    );
                  }
                })
                .catch((error) =>
                  setInitialLoadError(
                    error instanceof Error
                      ? error.message
                      : "Unable to load patient records.",
                  ),
                )
                .finally(() => setLoadedPatientId(patientId));
            }}
          >
            Retry
          </Button>
        </div>
      </MainLayout>
    );
  }

  if (!patient) {
    return (
      <MainLayout>
        <div className="flex-1 space-y-4 p-8 pt-6">
          <div className="flex items-center justify-between">
            <h2 className="text-3xl font-bold tracking-tight">
              Patient Not Found
            </h2>
            <Button
              variant="outline"
              onClick={() => router.push("/patients/search")}
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to Search
            </Button>
          </div>
          <Card>
            <CardContent className="pt-6 text-center">
              <p className="text-muted-foreground">
                {`The patient with ID ${patientId} could not be found.`}
              </p>
              <Button
                className="mt-4"
                onClick={() => router.push("/patients/search")}
              >
                Return to Patient Search
              </Button>
            </CardContent>
          </Card>
        </div>
      </MainLayout>
    );
  }

  // Sort visits by date (newest first)
  const sortedVisits = [...(patient.visits || [])].sort((a, b) => {
    return new Date(b.date).getTime() - new Date(a.date).getTime();
  });

  const upcomingAppointments = [...appointments]
    .filter((appointment) => appointment.status === "scheduled")
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  const pastAppointments = [...appointments]
    .filter((appointment) => appointment.status !== "scheduled")
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  const visibleVisits = sortedVisits.slice(
    (visitPage - 1) * historyPageSize,
    visitPage * historyPageSize,
  );
  const visibleUpcomingAppointments = upcomingAppointments.slice(
    (upcomingAppointmentPage - 1) * historyPageSize,
    upcomingAppointmentPage * historyPageSize,
  );
  const visiblePastAppointments = pastAppointments.slice(
    (pastAppointmentPage - 1) * historyPageSize,
    pastAppointmentPage * historyPageSize,
  );
  const visibleBills =
    billingHistory?.bills.slice(
      (billingPage - 1) * historyPageSize,
      billingPage * historyPageSize,
    ) ?? [];
  const accountTransactions =
    account?.patientNumber === patient?.id ? account.transactions : [];

  // Helper function to determine patient status from diagnosis
  const getPatientStatus = (visit: (typeof sortedVisits)[number]) => {
    const labStatuses = visit.labRequestStatuses ?? [];
    const pharmacyStatuses = visit.pharmacyOrderStatuses ?? [];
    if (visit.workflowStatus === "ongoing_treatment") {
      return {
        label: "Ongoing Treatment",
        className: "bg-purple-50 text-purple-800",
      };
    }
    if (labStatuses.includes("awaiting_payment")) {
      return {
        label: "With Cash Point",
        className: "bg-yellow-50 text-yellow-800",
      };
    }
    if (labStatuses.includes("awaiting_authorization")) {
      return { label: "With HMO Desk", className: "bg-blue-50 text-blue-800" };
    }
    if (labStatuses.includes("authorization_denied")) {
      return {
        label: "HMO Authorization Denied",
        className: "bg-red-50 text-red-800",
      };
    }
    if (
      labStatuses.some(
        (status) => status === "authorized" || status === "in_progress",
      )
    ) {
      return {
        label: "With Laboratory",
        className: "bg-purple-50 text-purple-800",
      };
    }
    if (pharmacyStatuses.includes("awaiting_payment")) {
      return {
        label: "With Cash Point",
        className: "bg-yellow-50 text-yellow-800",
      };
    }
    if (pharmacyStatuses.includes("awaiting_authorization")) {
      return { label: "With HMO Desk", className: "bg-blue-50 text-blue-800" };
    }
    if (pharmacyStatuses.includes("authorization_denied")) {
      return {
        label: "HMO Authorization Denied",
        className: "bg-red-50 text-red-800",
      };
    }
    if (visit.prescriptionWaitingForPharmacy && !visit.doctorReviewRequired) {
      return {
        label: "With Pharmacy",
        className: "bg-purple-50 text-purple-800",
      };
    }
    if (visit.workflowStatus === "completed") {
      return { label: "Completed", className: "bg-green-50 text-green-800" };
    }
    if (
      pharmacyStatuses.some((status) =>
        ["authorized", "in_progress", "partially_fulfilled"].includes(status),
      )
    ) {
      return {
        label: "With Pharmacy",
        className: "bg-purple-50 text-purple-800",
      };
    }
    const statuses = {
      awaiting_payment: {
        label: "With Cash Point",
        className: "bg-yellow-50 text-yellow-800",
      },
      awaiting_hmo_authorization: {
        label: "With HMO Desk",
        className: "bg-blue-50 text-blue-800",
      },
      authorization_denied: {
        label: "HMO Authorization Denied",
        className: "bg-red-50 text-red-800",
      },
      awaiting_vitals: {
        label: "With Vitals",
        className: "bg-teal-50 text-teal-800",
      },
      in_progress: {
        label: "With Doctor",
        className: "bg-blue-50 text-blue-800",
      },
      completed: {
        label: "Completed",
        className: "bg-green-50 text-green-800",
      },
      admission_pending: { label: "Admission Pending", className: "bg-amber-50 text-amber-900" },
      admitted: { label: "Admitted", className: "bg-emerald-50 text-emerald-900" },
      cancelled: { label: "Cancelled", className: "bg-gray-50 text-gray-700" },
    };
    return visit.workflowStatus
      ? statuses[visit.workflowStatus]
      : { label: "Status unavailable", className: "bg-gray-50 text-gray-700" };
  };

  // Format name with salutation if available
  const formattedName = patient.salutation
    ? `${patient.salutation} ${patient.name}`
    : patient.name;

  return (
    <MainLayout>
      <div className="flex-1 space-y-4 p-4 md:p-8 pt-6">
        <div className="flex items-center justify-between">
          <h2 className="text-3xl font-bold tracking-tight">Patient Details</h2>
          <Button
            variant="outline"
            onClick={() => router.push("/patients/search")}
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Search
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card className="md:col-span-2">
            <CardHeader>
              <div className="flex justify-between items-start">
                <div>
                  <CardTitle className="text-2xl">{formattedName}</CardTitle>
                  <PatientCareStatusBadge status={patient.careStatus} />
                  <CardDescription>
                    {patient.age} years, {patient.gender} • ID: {patient.id}
                  </CardDescription>
                </div>
                <div className="flex flex-col gap-2 items-end">
                  <Badge
                    variant={
                      patient.patientType === "hmo" ? "outline" : "secondary"
                    }
                  >
                    {patient.patientType === "hmo"
                      ? `HMO: ${patient.hmoProvider}`
                      : "Cash Patient"}
                  </Badge>
                  {patient.isStaff && (
                    <Badge
                      variant="outline"
                      className="bg-purple-50 text-purple-800"
                    >
                      Staff Member
                    </Badge>
                  )}
                </div>
              </div>
              {(user?.role === "super_admin" ||
                user?.role === "manager" ||
                user?.role === "records_officer") && (
                <div className="flex gap-2 mt-4">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowEditModal(true)}
                    className="flex items-center"
                  >
                    <Edit className="h-4 w-4 mr-1" />
                    Edit
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => setShowArchiveDialog(true)}
                    className="flex items-center"
                  >
                    <Trash2 className="h-4 w-4 mr-1" />
                    Archive
                  </Button>
                </div>
              )}
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <h3 className="text-sm font-medium text-muted-foreground mb-1">
                    Personal Information
                  </h3>
                  {patient.firstName && patient.lastName && (
                    <p className="text-sm mb-1">
                      <span className="font-medium">Name:</span>{" "}
                      {patient.firstName} {patient.lastName}
                    </p>
                  )}
                  <p className="text-sm mb-1">
                    <span className="font-medium">Phone:</span> {patient.phone}
                  </p>
                  <p className="text-sm mb-1">
                    <span className="font-medium">Email:</span>{" "}
                    {patient.email || "Not provided"}
                  </p>
                  <p className="text-sm mb-1">
                    <span className="font-medium">Address:</span>{" "}
                    {patient.address || "Not provided"}
                  </p>
                  {patient.maritalStatus && (
                    <p className="text-sm mb-1">
                      <span className="font-medium">Marital Status:</span>{" "}
                      {patient.maritalStatus}
                    </p>
                  )}
                  {patient.religion && (
                    <p className="text-sm mb-1">
                      <span className="font-medium">Religion:</span>{" "}
                      {patient.religion}
                    </p>
                  )}
                  {patient.nationality && (
                    <p className="text-sm mb-1">
                      <span className="font-medium">Nationality:</span>{" "}
                      {patient.nationality}
                    </p>
                  )}
                  {patient.stateOfOrigin && (
                    <p className="text-sm mb-1">
                      <span className="font-medium">State of Origin:</span>{" "}
                      {patient.stateOfOrigin}
                    </p>
                  )}
                  {patient.occupation && (
                    <p className="text-sm mb-1">
                      <span className="font-medium">Occupation:</span>{" "}
                      {patient.occupation}
                    </p>
                  )}
                  {patient.isMinor && patient.guardian && (
                    <div className="mt-3">
                      <h3 className="text-sm font-medium text-muted-foreground mb-1">
                        Guardian Information
                      </h3>
                      <p className="text-sm mb-1">
                        <span className="font-medium">Name:</span>{" "}
                        {patient.guardian.name}
                      </p>
                      <p className="text-sm mb-1">
                        <span className="font-medium">Relationship:</span>{" "}
                        {patient.guardian.relationship}
                      </p>
                      <p className="text-sm mb-1">
                        <span className="font-medium">Phone:</span>{" "}
                        {patient.guardian.phone}
                      </p>
                      {patient.guardian.email && (
                        <p className="text-sm mb-1">
                          <span className="font-medium">Email:</span>{" "}
                          {patient.guardian.email}
                        </p>
                      )}
                      {patient.guardian.address && (
                        <p className="text-sm">
                          <span className="font-medium">Address:</span>{" "}
                          {patient.guardian.address}
                        </p>
                      )}
                    </div>
                  )}
                </div>
                <div>
                  <h3 className="text-sm font-medium text-muted-foreground mb-1">
                    Medical Information
                  </h3>
                  <p className="text-sm mb-1">
                    <span className="font-medium">Last Visit:</span>{" "}
                    {patient.lastVisit}
                  </p>
                  {canViewMedicalRecords && (
                    <>
                      {patient.bloodGroup && (
                        <p className="text-sm mb-1">
                          <span className="font-medium">Blood Group:</span>{" "}
                          {patient.bloodGroup}
                        </p>
                      )}
                      <div className="text-sm mb-1">
                        <span className="font-medium">Allergies:</span>{" "}
                        {patient.allergies && patient.allergies.length > 0
                          ? patient.allergies.join(", ")
                          : "None recorded"}
                      </div>
                      <div className="text-sm">
                        <span className="font-medium">Medical History:</span>
                        {patient.medicalHistory &&
                        patient.medicalHistory.length > 0 ? (
                          <ul className="list-disc list-inside mt-1 ml-1">
                            {patient.medicalHistory.map((item, index) => (
                              <li key={index}>{item}</li>
                            ))}
                          </ul>
                        ) : (
                          " None recorded"
                        )}
                      </div>
                    </>
                  )}

                  {/* Next of Kin Information */}
                  {patient.nextOfKin && (
                    <div className="mt-3">
                      <h3 className="text-sm font-medium text-muted-foreground mb-1">
                        Next of Kin
                      </h3>
                      <p className="text-sm mb-1">
                        <span className="font-medium">Name:</span>{" "}
                        {patient.nextOfKin.fullName}
                      </p>
                      <p className="text-sm mb-1">
                        <span className="font-medium">Relationship:</span>{" "}
                        {patient.nextOfKin.relationship}
                      </p>
                      <p className="text-sm mb-1">
                        <span className="font-medium">Phone:</span>{" "}
                        {patient.nextOfKin.phone}
                      </p>
                      {patient.nextOfKin.address && (
                        <p className="text-sm">
                          <span className="font-medium">Address:</span>{" "}
                          {patient.nextOfKin.address}
                        </p>
                      )}
                    </div>
                  )}
                </div>
                {patient.patientType === "cash" && canViewPayments && (
                  <div>
                    <h3 className="text-sm font-medium text-muted-foreground mb-1">
                      Account Information
                    </h3>
                    <p className="text-sm mb-1">
                      <span className="font-medium">Balance:</span>{" "}
                      {formatCurrency(patient.accountBalance ?? patient.balance ?? 0)}
                    </p>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Quick Actions</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {canScheduleAppointment && (
                <Button
                  variant="outline"
                  className="w-full justify-start"
                  onClick={() =>
                    router.push(`/appointments?patientId=${patient.id}`)
                  }
                >
                  <Calendar className="mr-2 h-4 w-4" />
                  Schedule Appointment
                </Button>
              )}
              {canCreateInvoice && (
                <Button
                  variant="outline"
                  className="w-full justify-start"
                  onClick={() => router.push(`/billing?patientId=${patient.id}`)}
                >
                  <CreditCard className="mr-2 h-4 w-4" />
                  Create Invoice
                </Button>
              )}
              {canViewMedicalRecords && (
                <Button
                  variant="outline"
                  className="w-full justify-start"
                  onClick={() => setActiveTab("visits")}
                >
                  <FileText className="mr-2 h-4 w-4" />
                  View Medical Records
                </Button>
              )}
              {canViewPayments && (
                <Button
                  variant="outline"
                  className="w-full justify-start"
                  onClick={() => setActiveTab("payments")}
                >
                  <History className="mr-2 h-4 w-4" />
                  Payment History
                </Button>
              )}
            </CardContent>
          </Card>
        </div>

        <Tabs
          value={activeTab}
          onValueChange={setActiveTab}
          className="space-y-4"
        >
          <TabsList>
            <TabsTrigger value="overview">Overview</TabsTrigger>
            {canViewMedicalRecords && (
              <TabsTrigger value="visits">Medical Records</TabsTrigger>
            )}
            <TabsTrigger value="appointments">Appointments</TabsTrigger>
            {canViewPayments && <TabsTrigger value="payments">Payments</TabsTrigger>}
          </TabsList>

          <TabsContent value="overview" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Recent Activity</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-8">
                  {/* Recent Visits */}
                  <div>
                    <h3 className="text-lg font-medium mb-2">Recent Visits</h3>
                    {sortedVisits.length > 0 ? (
                      <div className="space-y-3">
                        {sortedVisits.slice(0, 3).map((visit) => (
                          <div key={visit.id} className="border rounded-lg p-3">
                            <div className="flex justify-between items-start">
                              <div>
                                <p className="font-medium">{visit.type}</p>
                                <p className="text-sm text-muted-foreground">
                                  {visit.date} •{" "}
                                  {visit.doctor || "Doctor not assigned"}
                                </p>
                              </div>
                              <Badge variant="outline">
                                {getPatientStatus(visit).label}
                              </Badge>
                            </div>
                            {visit.diagnosis && (
                              <p className="text-sm mt-2">
                                <span className="font-medium">Diagnosis:</span>{" "}
                                {visit.diagnosis}
                              </p>
                            )}
                          </div>
                        ))}
                        {sortedVisits.length > 3 && (
                          <Button
                            variant="link"
                            className="px-0"
                            onClick={() => setActiveTab("visits")}
                          >
                            View all {sortedVisits.length} visits
                          </Button>
                        )}
                      </div>
                    ) : (
                      <p className="text-muted-foreground">
                        No visits recorded
                      </p>
                    )}
                  </div>

                  {/* Recent Appointments */}
                  <div>
                    <h3 className="text-lg font-medium mb-2">
                      Upcoming Appointments
                    </h3>
                    {upcomingAppointments.length > 0 ? (
                      <div className="space-y-3">
                        {upcomingAppointments.slice(0, 3).map((appointment) => (
                          <div
                            key={appointment.id}
                            className="border rounded-lg p-3"
                          >
                            <div className="flex justify-between items-start">
                              <div>
                                <p className="font-medium">
                                  {appointment.type}
                                </p>
                                <p className="text-sm text-muted-foreground">
                                  {appointment.date} at {appointment.time} •{" "}
                                  {appointment.doctor || "Doctor not assigned"}
                                </p>
                              </div>
                              <Badge
                                variant="outline"
                                className="bg-blue-50 text-blue-800"
                              >
                                Scheduled
                              </Badge>
                            </div>
                            {appointment.notes && (
                              <p className="text-sm mt-2">
                                <span className="font-medium">Notes:</span>{" "}
                                {appointment.notes}
                              </p>
                            )}
                          </div>
                        ))}
                        <Button
                          variant="link"
                          className="px-0"
                          onClick={() => setActiveTab("appointments")}
                        >
                          View all appointments
                        </Button>
                      </div>
                    ) : (
                      <p className="text-muted-foreground">
                        No upcoming appointments
                      </p>
                    )}
                  </div>

                  {canViewPayments && (
                    <div>
                      <h3 className="text-lg font-medium mb-2">
                        Recent Payments
                      </h3>
                      <Button
                        variant="link"
                        className="h-auto p-0"
                        onClick={() => setActiveTab("payments")}
                      >
                        View billing history
                      </Button>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {canViewMedicalRecords && <TabsContent value="visits" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Medical Records</CardTitle>
                <CardDescription>
                  Visit summaries are ordered newest first. Select a visit to
                  review its available clinical details.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {sortedVisits.length > 0 ? (
                  <div className="space-y-6">
                    {visibleVisits.map((visit) => (
                      <div key={visit.id} className="space-y-3">
                        <button
                          type="button"
                          onClick={() => setSelectedVisit(visit)}
                          className="w-full rounded-lg border p-4 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          aria-label={`View full medical record for ${visit.type} on ${visit.date}`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <h3 className="font-medium">{visit.type}</h3>
                              <p className="text-sm text-muted-foreground">
                                {visit.date} ·{" "}
                                {visit.doctor || "Doctor not assigned"}
                              </p>
                            </div>
                            <Badge
                              variant="outline"
                              className={getPatientStatus(visit).className}
                            >
                              {getPatientStatus(visit).label}
                            </Badge>
                          </div>
                          <div className="mt-3 space-y-2 text-sm">
                            <p>
                              <span className="font-medium">
                                Presenting complaints:
                              </span>{" "}
                              {visit.presentingComplaints?.trim() ||
                                "No presenting complaints recorded."}
                            </p>
                            <p>
                              <span className="font-medium">Notes:</span>{" "}
                              {visit.notes?.trim() || "No notes recorded."}
                            </p>
                          </div>
                          <p className="mt-3 text-xs font-medium text-primary">
                            Open full record
                          </p>
                        </button>
                        <Dialog
                          open={selectedVisit?.id === visit.id}
                          onOpenChange={(open) => {
                            if (!open) setSelectedVisit(null);
                          }}
                        >
                          <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
                            <DialogHeader>
                              <DialogTitle>{visit.type}</DialogTitle>
                              <DialogDescription>
                                {visit.date} ·{" "}
                                {visit.doctor || "Doctor not assigned"} ·{" "}
                                {getPatientStatus(visit).label}
                              </DialogDescription>
                            </DialogHeader>
                            <div className="border rounded-lg p-4 flow-root">
                              {/* <div className="flex justify-between items-start mb-4">
                                <div>
                                  <h3 className="text-lg font-medium">
                                    {visit.type}
                                  </h3>
                                  <p className="text-sm text-muted-foreground">
                                    {visit.date} •{" "}
                                    {visit.doctor || "Doctor not assigned"}
                                  </p>
                                </div>
                              </div> */}
                              <Badge
                                variant="outline"
                                className={`float-right ml-3 mb-1 ${getPatientStatus(visit).className}`}
                              >
                                {getPatientStatus(visit).label}
                              </Badge>

                              {(visit.presentingComplaints ||
                                visit.historyOfComplaints) && (
                                <div className="mb-4">
                                  {visit.presentingComplaints && (
                                    <>
                                      <h4 className="text-sm font-medium mb-1">
                                        Presenting Complaints
                                      </h4>
                                      <p className="text-sm">
                                        {visit.presentingComplaints}
                                      </p>
                                    </>
                                  )}
                                  {visit.historyOfComplaints && (
                                    <div className="mt-2">
                                      <h4 className="text-sm font-medium mb-1">
                                        History of Complaints
                                      </h4>
                                      <p className="text-sm">
                                        {visit.historyOfComplaints}
                                      </p>
                                    </div>
                                  )}
                                </div>
                              )}

                              {visit.diagnosis && (
                                <div className="mb-4">
                                  <h4 className="text-sm font-medium mb-1">
                                    Diagnosis
                                  </h4>
                                  <p className="text-sm">{visit.diagnosis}</p>
                                </div>
                              )}

                              {Object.values(visit.vitals ?? {}).some(
                                (value) =>
                                  value !== "" &&
                                  value !== undefined &&
                                  value !== null,
                              ) && (
                                <div className="mb-4">
                                  <h4 className="text-sm font-medium mb-1">
                                    Vital Signs
                                  </h4>
                                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                                    <div className="text-sm">
                                      <span className="font-medium">BP:</span>{" "}
                                      {visit.vitals.bloodPressure}
                                    </div>
                                    <div className="text-sm">
                                      <span className="font-medium">Temp:</span>{" "}
                                      {visit.vitals.temperature}
                                    </div>
                                    <div className="text-sm">
                                      <span className="font-medium">HR:</span>{" "}
                                      {visit.vitals.heartRate}
                                    </div>
                                    <div className="text-sm">
                                      <span className="font-medium">RR:</span>{" "}
                                      {visit.vitals.respiratoryRate}
                                    </div>
                                    <div className="text-sm">
                                      <span className="font-medium">SpO2:</span>{" "}
                                      {visit.vitals.oxygenSaturation}
                                    </div>
                                    <div className="text-sm">
                                      <span className="font-medium">
                                        Weight:
                                      </span>{" "}
                                      {visit.vitals.weight}
                                    </div>
                                    <div className="text-sm">
                                      <span className="font-medium">
                                        Height:
                                      </span>{" "}
                                      {visit.vitals.height}
                                    </div>
                                    {visit.vitals.bmi && (
                                      <div className="text-sm">
                                        <span className="font-medium">
                                          BMI:
                                        </span>{" "}
                                        {visit.vitals.bmi} (
                                        {visit.vitals.bmiInterpretation})
                                      </div>
                                    )}
                                  </div>
                                </div>
                              )}

                              {visit.physicalExamination && (
                                <div className="mb-4">
                                  <h4 className="text-sm font-medium mb-1">
                                    Physical Examination
                                  </h4>
                                  <p className="text-sm">
                                    {visit.physicalExamination}
                                  </p>
                                </div>
                              )}

                              {visit.treatmentPlan && (
                                <div className="mb-4">
                                  <h4 className="text-sm font-medium mb-1">
                                    Treatment Plan
                                  </h4>
                                  <p className="text-sm">
                                    {visit.treatmentPlan}
                                  </p>
                                </div>
                              )}

                              {visit.prescriptions &&
                                visit.prescriptions.length > 0 && (
                                  <div className="mb-4">
                                    <h4 className="text-sm font-medium mb-1">
                                      Prescriptions
                                    </h4>
                                    <ul className="list-disc list-inside text-sm">
                                      {visit.prescriptions.map(
                                        (prescription, index) => (
                                          <li key={index}>
                                            {typeof prescription === "string"
                                              ? prescription
                                              : `${prescription.medication}${prescription.instructions ? ` - ${prescription.instructions}` : ""}`}
                                          </li>
                                        ),
                                      )}
                                    </ul>
                                  </div>
                                )}

                              {/* {visit.labTests && visit.labTests.length > 0 && (
                          <div className="mb-4">
                            <h4 className="text-sm font-medium mb-1">
                              Laboratory Tests
                            </h4>
                            <div className="space-y-2">
                              {visit.labTests.map((test, index) => (
                                <div key={index} className="text-sm">
                                  <p className="font-medium">{test.name}</p>
                                  <p>Result: {test.result}</p>
                                  <p className="text-xs text-muted-foreground">
                                    Date: {test.date}
                                  </p>
                                </div>
                              ))}
                            </div>
                          </div>
                        )} */}

                              {visit.labRequests &&
                                visit.labRequests.length > 0 && (
                                  <div className="mb-4">
                                    <h4 className="text-sm font-medium mb-1">
                                      Laboratory Requests
                                    </h4>
                                    <div className="space-y-3">
                                      {visit.labRequests.map((request) => (
                                        <div
                                          key={request.id}
                                          className="rounded-md border p-3"
                                        >
                                          <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span className="font-medium">
                                              {request.id}
                                            </span>
                                            <Badge variant="outline">
                                              {request.status.replaceAll(
                                                "_",
                                                " ",
                                              )}
                                            </Badge>
                                          </div>
                                          {request.tests.length > 0 ? (
                                            <ul className="mt-2 space-y-2 text-sm">
                                              {request.tests.map((test) => (
                                                <li key={test.id}>
                                                  <span className="font-medium">
                                                    {test.name}
                                                  </span>
                                                  {patient?.patientType ===
                                                    "hmo" && (
                                                    <span className="text-muted-foreground">
                                                      {" "}
                                                      ·{" "}
                                                      {test.authorizationStatus.replaceAll(
                                                        "_",
                                                        " ",
                                                      )}
                                                    </span>
                                                  )}
                                                  {test.result && (
                                                    <p>Result: {test.result}</p>
                                                  )}
                                                  {patient?.patientType ===
                                                    "hmo" &&
                                                    test.authorizationStatus ===
                                                      "rejected" &&
                                                    test.rejectionResolution && (
                                                    <p className="text-muted-foreground">
                                                      Resolution:{" "}
                                                      {test.rejectionResolution.replaceAll(
                                                        "_",
                                                        " ",
                                                      )}
                                                    </p>
                                                  )}
                                                </li>
                                              ))}
                                            </ul>
                                          ) : (
                                            <p className="mt-2 text-sm text-muted-foreground">
                                              No tests recorded for this
                                              request.
                                            </p>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}

                              {visit.notes && (
                                <div>
                                  <h4 className="text-sm font-medium mb-1">
                                    Notes
                                  </h4>
                                  <p className="text-sm">{visit.notes}</p>
                                </div>
                              )}
                              {visit.clinicalNotes &&
                                visit.clinicalNotes.length > 0 && (
                                  <div className="mb-4">
                                    <h4 className="text-sm font-medium mb-1">
                                      Clinical Note History
                                    </h4>
                                    <div className="space-y-3">
                                      {visit.clinicalNotes.map((note) => (
                                        <div
                                          key={note.id}
                                          className="rounded-md border p-3 text-sm"
                                        >
                                          <p className="text-xs text-muted-foreground">
                                            {new Date(
                                              note.createdAt,
                                            ).toLocaleString()}{" "}
                                            · {note.authoredBy}
                                          </p>
                                          {note.diagnosis && (
                                            <p className="mt-2">
                                              <span className="font-medium">
                                                Diagnosis:
                                              </span>{" "}
                                              {note.diagnosis}
                                            </p>
                                          )}
                                          {note.physicalExamination && (
                                            <p className="mt-2">
                                              <span className="font-medium">
                                                Physical examination:
                                              </span>{" "}
                                              {note.physicalExamination}
                                            </p>
                                          )}
                                          {note.treatmentPlan && (
                                            <p className="mt-2">
                                              <span className="font-medium">
                                                Treatment plan:
                                              </span>{" "}
                                              {note.treatmentPlan}
                                            </p>
                                          )}
                                          {note.notes && (
                                            <p className="mt-2">
                                              <span className="font-medium">
                                                Notes:
                                              </span>{" "}
                                              {note.notes}
                                            </p>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              {!visit.historyOfComplaints &&
                                !visit.presentingComplaints &&
                                !visit.diagnosis &&
                                !visit.physicalExamination &&
                                !visit.treatmentPlan &&
                                !Object.values(visit.vitals ?? {}).some(
                                  (value) => Boolean(value),
                                ) &&
                                !visit.prescriptions?.length &&
                                !visit.labTests?.length &&
                                !visit.labRequests?.length &&
                                !visit.notes &&
                                !visit.clinicalNotes?.length && (
                                  <p className="text-sm text-muted-foreground">
                                    No additional clinical details were recorded
                                    for this visit.
                                  </p>
                                )}
                              {visit.doctorChanges &&
                                visit.doctorChanges.length > 0 && (
                                  <div className="mb-4">
                                    <h4 className="text-sm font-medium mb-1">
                                      Doctor Changes
                                    </h4>
                                    <div className="space-y-2">
                                      {visit.doctorChanges.map(
                                        (change, index) => (
                                          <div
                                            key={index}
                                            className="text-sm border-l-2 border-blue-200 pl-3"
                                          >
                                            <p>
                                              <span className="font-medium">
                                                Date:
                                              </span>{" "}
                                              {change.date}
                                            </p>
                                            <p>
                                              <span className="font-medium">
                                                From:
                                              </span>{" "}
                                              {change.fromDoctor}{" "}
                                              {change.fromDepartment &&
                                                `(${change.fromDepartment})`}
                                            </p>
                                            <p>
                                              <span className="font-medium">
                                                To:
                                              </span>{" "}
                                              {change.toDoctor}{" "}
                                              {change.toDepartment &&
                                                `(${change.toDepartment})`}
                                            </p>
                                            {change.priceDifference !==
                                              undefined &&
                                              change.priceDifference !== 0 && (
                                                <p>
                                                  <span className="font-medium">
                                                    Price Difference:
                                                  </span>{" "}
                                                  <span
                                                    className={
                                                      change.priceDifference > 0
                                                        ? "text-red-600"
                                                        : "text-green-600"
                                                    }
                                                  >
                                                    {formatCurrency(
                                                      Math.abs(
                                                        change.priceDifference,
                                                      ),
                                                    )}
                                                    {change.priceDifference > 0
                                                      ? " (Upgrade)"
                                                      : " (Downgrade)"}
                                                  </span>
                                                </p>
                                              )}
                                            {change.notes && (
                                              <p>
                                                <span className="font-medium">
                                                  Notes:
                                                </span>{" "}
                                                {change.notes}
                                              </p>
                                            )}
                                          </div>
                                        ),
                                      )}
                                    </div>
                                  </div>
                                )}
                            </div>
                          </DialogContent>
                        </Dialog>
                      </div>
                    ))}
                    <PaginationControls
                      page={visitPage}
                      pageSize={historyPageSize}
                      totalItems={sortedVisits.length}
                      onPageChange={setVisitPage}
                    />
                  </div>
                ) : (
                  <div className="text-center py-6">
                    <p className="text-muted-foreground">
                      No medical records found for this patient
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>}

          <TabsContent value="appointments" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Appointments</CardTitle>
                <CardDescription>
                  All scheduled and past appointments
                </CardDescription>
              </CardHeader>
              <CardContent>
                {appointments.length > 0 ? (
                  <div className="space-y-6">
                    {/* Upcoming Appointments */}
                    <div>
                      <h3 className="text-lg font-medium mb-3">
                        Upcoming Appointments
                      </h3>
                      {upcomingAppointments.length > 0 ? (
                        <div className="space-y-3">
                          {visibleUpcomingAppointments.map((appointment) => (
                            <div
                              key={appointment.id}
                              className="border rounded-lg p-3"
                            >
                              <div className="flex justify-between items-start">
                                <div>
                                  <p className="font-medium">
                                    {appointment.type}
                                  </p>
                                  <p className="text-sm text-muted-foreground">
                                    {appointment.date} at {appointment.time} •{" "}
                                    {appointment.doctor ||
                                      "Doctor not assigned"}
                                  </p>
                                </div>
                                <Badge
                                  variant="outline"
                                  className="bg-blue-50 text-blue-800"
                                >
                                  Scheduled
                                </Badge>
                              </div>
                              {(appointment.status === "no_show" ||
                                appointment.status === "scheduled") && (
                                <div className="mt-3 flex flex-wrap gap-2">
                                  {appointment.status === "no_show" && (
                                    <Button
                                      size="sm"
                                      onClick={() =>
                                        void checkInAppointment(appointment.id)
                                      }
                                    >
                                      Late Check-In
                                    </Button>
                                  )}
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      router.push(
                                        `/appointments?patientId=${appointment.patientId}&reschedule=${appointment.id}`,
                                      )
                                    }
                                  >
                                    Reschedule
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      void cancelAppointment(
                                        appointment.id,
                                        "Cancelled from patient record",
                                      )
                                    }
                                  >
                                    Cancel
                                  </Button>
                                </div>
                              )}
                              {appointment.presentingComplaints && (
                                <div className="mt-2">
                                  <p className="text-sm">
                                    <span className="font-medium">
                                      Presenting Complaints:
                                    </span>{" "}
                                    {appointment.presentingComplaints}
                                  </p>
                                  {appointment.historyOfComplaints && (
                                    <p className="text-sm mt-1">
                                      <span className="font-medium">
                                        History:
                                      </span>{" "}
                                      {appointment.historyOfComplaints}
                                    </p>
                                  )}
                                </div>
                              )}
                              {appointment.notes && (
                                <p className="text-sm mt-2">
                                  <span className="font-medium">Notes:</span>{" "}
                                  {appointment.notes}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-muted-foreground">
                          No upcoming appointments
                        </p>
                      )}
                      <PaginationControls
                        page={upcomingAppointmentPage}
                        pageSize={historyPageSize}
                        totalItems={upcomingAppointments.length}
                        onPageChange={setUpcomingAppointmentPage}
                      />
                    </div>

                    {/* Past Appointments */}
                    <div>
                      <h3 className="text-lg font-medium mb-3">
                        Past Appointments
                      </h3>
                      {pastAppointments.length > 0 ? (
                        <div className="space-y-3">
                          {visiblePastAppointments.map((appointment) => (
                            <div
                              key={appointment.id}
                              className="border rounded-lg p-3"
                            >
                              <div className="flex justify-between items-start">
                                <div>
                                  <p className="font-medium">
                                    {appointment.type}
                                  </p>
                                  <p className="text-sm text-muted-foreground">
                                    {appointment.date} at {appointment.time} •{" "}
                                    {appointment.doctor ||
                                      "Doctor not assigned"}
                                  </p>
                                </div>
                                <Badge
                                  variant="outline"
                                  className={
                                    appointment.status === "completed"
                                      ? "bg-green-50 text-green-800"
                                      : "bg-red-50 text-red-800"
                                  }
                                >
                                  {appointment.status === "no_show"
                                    ? "No-Show"
                                    : appointment.autoClosedReason
                                      ? `Auto-Closed${appointment.autoClosedCreditedAmount ? ` (Credited ₦${appointment.autoClosedCreditedAmount.toLocaleString()})` : ""}`
                                      : appointment.status.charAt(0).toUpperCase() +
                                        appointment.status.slice(1)}
                                </Badge>
                              </div>
                              {appointment.presentingComplaints && (
                                <div className="mt-2">
                                  <p className="text-sm">
                                    <span className="font-medium">
                                      Presenting Complaints:
                                    </span>{" "}
                                    {appointment.presentingComplaints}
                                  </p>
                                  {appointment.historyOfComplaints && (
                                    <p className="text-sm mt-1">
                                      <span className="font-medium">
                                        History:
                                      </span>{" "}
                                      {appointment.historyOfComplaints}
                                    </p>
                                  )}
                                </div>
                              )}
                              {appointment.notes && (
                                <p className="text-sm mt-2">
                                  <span className="font-medium">Notes:</span>{" "}
                                  {appointment.notes}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-muted-foreground">
                          No past appointments
                        </p>
                      )}
                      <PaginationControls
                        page={pastAppointmentPage}
                        pageSize={historyPageSize}
                        totalItems={pastAppointments.length}
                        onPageChange={setPastAppointmentPage}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-6">
                    <p className="text-muted-foreground">
                      No appointments found for this patient
                    </p>
                    {canScheduleAppointment && (
                      <Button
                        className="mt-4"
                        onClick={() =>
                          router.push(`/appointments?patientId=${patient.id}`)
                        }
                      >
                        <Calendar className="mr-2 h-4 w-4" />
                        Schedule Appointment
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {canViewPayments && <TabsContent value="payments" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Payment History</CardTitle>
                <CardDescription>
                  Persisted bill and account balance records.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {billingError && billingHistory?.patientNumber !== patient.id ? (
                  <div className="space-y-3 text-center">
                    <p className="text-destructive">
                      Unable to load billing history: {billingError}
                    </p>
                    <Button
                      onClick={() =>
                        Promise.all([
                          loadPatientBillingHistory(patient.id, true),
                          loadAccount(patient.id, true),
                        ]).catch(
                          () => undefined,
                        )
                      }
                    >
                      Retry
                    </Button>
                  </div>
                ) : billingHistory?.patientNumber !== patient.id &&
                  billingLoading ? (
                  <PageLoading label="Loading patient billing history..." />
                ) : billingHistory?.patientNumber !== patient.id ? (
                  <div className="space-y-3 text-center text-muted-foreground">
                    <p>Billing history has not loaded.</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <p className="font-medium">
                      Account balance: {formatCurrency(billingHistory.balance)}
                    </p>
                    {accountTransactions.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="font-medium">
                          Account Transaction Ledger
                        </h3>
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Date</TableHead>
                              <TableHead>Type</TableHead>
                              <TableHead>Amount</TableHead>
                              <TableHead>Reference</TableHead>
                              <TableHead>Running Balance</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {accountTransactions.map((transaction) => (
                              <TableRow key={transaction.id}>
                                <TableCell>
                                  {new Date(
                                    transaction.createdAt,
                                  ).toLocaleString()}
                                </TableCell>
                                <TableCell>
                                  {patientAccountTransactionLabel(
                                    transaction.type,
                                  )}
                                </TableCell>
                                <TableCell>
                                  {transaction.type === "bill_debit"
                                    ? "-"
                                    : "+"}
                                  {formatCurrency(transaction.amount)}
                                </TableCell>
                                <TableCell>
                                  {patientAccountTransactionReference(
                                    transaction,
                                  )}
                                </TableCell>
                                <TableCell>
                                  {formatCurrency(transaction.balanceAfter)}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                    {billingHistory.bills.length === 0 ? (
                      <p className="text-muted-foreground">
                        No bills or payments recorded.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {visibleBills.map((bill) => (
                          <div
                            key={bill.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
                          >
                            <div>
                              <p className="font-medium">
                                {bill.id} · {bill.type}
                              </p>
                              <p className="text-sm text-muted-foreground">
                                {bill.date}
                                {bill.receiptNumber
                                  ? ` · Receipt ${bill.receiptNumber}`
                                  : ""}
                              </p>
                              {bill.cancellationReason && (
                                <p className="text-sm text-muted-foreground">
                                  Cancellation: {bill.cancellationReason}
                                </p>
                              )}
                              {bill.hmoCoverageMode && (
                                <div className="mt-1 text-sm text-muted-foreground">
                                  <p>HMO covered: {formatCurrency(bill.hmoCoveredAmount)}{bill.hmoAuthorizationCode ? ` · Auth #${bill.hmoAuthorizationCode}` : ""}</p>
                                  <p>Patient share: {formatCurrency(bill.patientShareAmount)} · Paid: {formatCurrency(bill.paidAmount)} · Balance due: {formatCurrency(bill.balanceDue)}</p>
                                </div>
                              )}
                            </div>
                            <div className="text-right">
                              <Badge variant="outline" className="capitalize">
                                {bill.status}
                              </Badge>
                              <p className="mt-1 font-medium">
                                {formatCurrency(bill.total)}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <PaginationControls
                      page={billingPage}
                      pageSize={historyPageSize}
                      totalItems={billingHistory.bills.length}
                      onPageChange={setBillingPage}
                    />
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>}
        </Tabs>
      </div>
      {/* Patient Edit Modal */}
      <PatientEditModal
        patient={patient}
        open={showEditModal}
        onClose={() => setShowEditModal(false)}
        onSave={handleUpdatePatient}
      />

      {/* Archive Confirmation Dialog */}
      <DeleteConfirmationDialog
        open={showArchiveDialog}
        onClose={() => setShowArchiveDialog(false)}
        onConfirm={handleArchivePatient}
        title="Archive Patient Record"
        description={`Archive ${patient.name}'s record from active patient searches? The patient's medical history and appointments will be retained.`}
      />
      <Toaster />
    </MainLayout>
  );
}
