"use client";
import { useEffect, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Activity,
  Users,
  Calendar,
  DollarSign,
  TrendingUp,
  Clipboard,
  FileText,
  FlaskRoundIcon as Flask,
  Pill,
  Syringe,
  CreditCard,
  History,
  Loader2,
  BedDouble as Bed,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/auth-context";
import { MainLayout } from "@/components/layout/main-layout";
import { PageLoading } from "@/components/ui/page-loading";
import { Toaster } from "@/components/ui/toaster";
import { useAppointmentStore } from "@/lib/client/stores/appointment-store";
import { useReportStore } from "@/lib/client/stores/report-store";
import { useToast } from "@/components/ui/use-toast";
import { useDashboardStore } from "@/lib/client/stores/dashboard-store";
import { RoleDashboard } from "./RoleDashboard";

export default function DashboardPage() {
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useAuth();
  const appointments = useAppointmentStore((state) => state.dashboardQueue);
  const loadAppointments = useAppointmentStore(
    (state) => state.loadDashboardQueue,
  );
  const dashboardQueueLoaded = useAppointmentStore(
    (state) => state.dashboardQueueLoaded,
  );
  const [queueLoadFinished, setQueueLoadFinished] = useState(
    () => dashboardQueueLoaded,
  );
  const [queueLoadError, setQueueLoadError] = useState<string | null>(null);
  const [isRetryingQueue, setIsRetryingQueue] = useState(false);
  const [executiveMetrics, setExecutiveMetrics] = useState<
    Array<{ label: string; value: string | number }>
  >([]);
  const [executiveMetricsLoading, setExecutiveMetricsLoading] = useState(false);
  const overview = useReportStore((state) => state.overview);
  const loadOverview = useReportStore((state) => state.loadOverview);

  useEffect(() => {
    if (!user || !["super_admin", "manager"].includes(user.role)) return;
    let active = true;
    setExecutiveMetricsLoading(true);
    const now = new Date();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      .toISOString()
      .slice(0, 10);
    const to = now.toISOString().slice(0, 10);
    void Promise.all([
      loadOverview({ from, to }),
      useDashboardStore.getState().loadOperational(user.role),
    ])
      .then(([, data]) => {
        if (active) setExecutiveMetrics(data.metrics);
      })
      .catch((error) => {
        if (active) toast({ title: "Unable to load dashboard data", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" });
      })
      .finally(() => {
        if (active) setExecutiveMetricsLoading(false);
      });
    return () => { active = false; };
  }, [loadOverview, toast, user?.role]);

  useEffect(() => {
    if (user?.role !== "manager" && user?.role !== "super_admin") return;
    let active = true;
    void loadAppointments()
      .then(() => {
        if (active)
          setQueueLoadError(
            useAppointmentStore.getState().dashboardQueueLoaded
              ? null
              : "Today's queue did not finish loading. Please retry.",
          );
      })
      .catch((error) => {
        if (active) {
          setQueueLoadError(
            error instanceof Error
              ? error.message
              : "Unable to load today's queue.",
          );
          toast({ title: "Unable to load today's queue", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" });
        }
      })
      .finally(() => {
        if (active) setQueueLoadFinished(true);
      });
    return () => {
      active = false;
    };
  }, [loadAppointments, toast, user?.role]);

  const statIcons = [
    <DollarSign key="revenue" className="h-4 w-4 text-muted-foreground" />,
    <Users key="patients" className="h-4 w-4 text-muted-foreground" />,
    <Bed key="beds" className="h-4 w-4 text-muted-foreground" />,
    <Activity key="duty" className="h-4 w-4 text-muted-foreground" />,
    <FileText key="hmo" className="h-4 w-4 text-muted-foreground" />,
  ];
  const metricLabels = [
    "Today's Revenue",
    "Active Patients on Floor",
    "Bed Occupancy",
    "Doctors On Duty",
    "Pending HMO Claims",
  ];
  const stats = (executiveMetrics.length
    ? executiveMetrics
    : metricLabels.map((label) => ({ label, value: "—" }))
  ).map((metric, index) => ({
    title: metric.label,
    value: typeof metric.value === "number" && metric.label.includes("Revenue")
      ? `₦${metric.value.toLocaleString("en-NG")}`
      : metric.value,
    icon: statIcons[index],
    color: ["bg-green-500", "bg-blue-500", "bg-purple-500", "bg-orange-500", "bg-red-500"][index],
  }));

  const triageWaiting = appointments.filter((appointment) =>
    appointment.visitStatus === "awaiting_vitals",
  ).length;
  const labWaiting = appointments.filter((appointment) =>
    appointment.visitLabRequestStatuses?.some((status) =>
      ["authorized", "in_progress", "awaiting_payment", "awaiting_authorization"].includes(status),
    ),
  ).length;
  const pharmacyWaiting = appointments.filter((appointment) =>
    appointment.visitPharmacyOrderStatuses?.some((status) =>
      ["awaiting_payment", "awaiting_authorization", "authorized", "in_progress", "partially_fulfilled"].includes(status),
    ),
  ).length;
  const hmoWaiting = appointments.filter((appointment) =>
    appointment.visitStatus === "awaiting_hmo_authorization" ||
    appointment.visitLabRequestStatuses?.includes("awaiting_authorization"),
  ).length;

  const recentPatients = appointments
    .slice()
    .sort((left, right) =>
      `${left.date} ${left.time}`.localeCompare(`${right.date} ${right.time}`),
    )
    .slice(0, 5)
    .map((appointment) => {
      const labStatuses = appointment.visitLabRequestStatuses ?? [];
      const pharmacyStatuses = appointment.visitPharmacyOrderStatuses ?? [];
      return {
        id: appointment.patientId,
        name: appointment.patientName,
        time: appointment.time,
        status: labStatuses.includes("awaiting_payment")
          ? "With Cash Point"
          : labStatuses.includes("awaiting_authorization")
            ? "With HMO Desk"
            : labStatuses.some(
                  (status) =>
                    status === "authorized" || status === "in_progress",
                )
              ? "Lab Tests"
              : pharmacyStatuses.includes("awaiting_payment")
                ? "With Cash Point"
                : pharmacyStatuses.includes("awaiting_authorization")
                  ? "With HMO Desk"
                  : pharmacyStatuses.includes("authorization_denied")
                    ? "HMO Authorization Denied"
                    : appointment.visitPrescriptionWaitingForPharmacy &&
                        appointment.visitStatus === "in_progress"
                      ? "With Pharmacy"
                      : appointment.visitStatus === "completed" ||
                          appointment.status === "completed"
                        ? "Completed"
                        : pharmacyStatuses.some((status) =>
                              [
                                "authorized",
                                "in_progress",
                                "partially_fulfilled",
                              ].includes(status),
                            )
                          ? "With Pharmacy"
                          : appointment.visitStatus === "in_progress"
                            ? "With Doctor"
                            : "Waiting",
        doctor: appointment.doctor || "Unassigned",
      };
    });

  const roleSummary = (() => {
    switch (user?.role) {
      case "registration":
        return [
          ["Today's Appointments", appointments.length],
          ["Checked In", appointments.filter((item) => item.status === "In Progress").length],
        ];
      case "vitals":
        return [
          ["Triage Waiting", triageWaiting],
          ["Appointments Today", appointments.length],
        ];
      case "doctor":
        return [
          ["Doctor Queue", appointments.filter((item) => item.visitStatus === "in_progress").length],
          ["HMO Denied", appointments.filter((item) => item.visitStatus === "authorization_denied").length],
        ];
      case "lab":
        return [
          ["Lab/Results Queue", labWaiting],
          ["Appointments Today", appointments.length],
        ];
      case "pharmacist":
        return [
          ["Pharmacy Queue", pharmacyWaiting],
          ["Appointments Today", appointments.length],
        ];
      case "injection_room":
        return [
          ["Active Pharmacy/Injections", pharmacyWaiting],
          ["Today's Vaccinations", appointments.filter((item) => item.type === "Vaccination").length],
        ];
      case "hmo_desk":
        return [
          ["Pre-auth Waiting", hmoWaiting],
          ["Appointments Today", appointments.length],
        ];
      case "hmo_admin":
        return [
          ["Claims in Range", overview?.claimBreakdown.reduce((sum, row) => sum + row.count, 0) ?? "—"],
          ["HMO Providers", overview?.providerBreakdown.length ?? "—"],
        ];
      case "records_officer":
        return [
          ["Patients", overview?.operational.patients ?? "—"],
          ["Appointments", overview?.operational.appointments ?? "—"],
        ];
      case "cash_point":
        return [
          ["Payment Work", recentPatients.length],
          ["Appointments Today", appointments.length],
        ];
      default:
        return null;
    }
  })();

  // Quick actions based on user role
  const getQuickActions = () => {
    switch (user?.role) {
      case "super_admin":
        return [
          {
            title: "Staff Management",
            icon: <Users className="h-5 w-5" />,
            action: () => router.push("/settings"),
          },
          {
            title: "Reports",
            icon: <TrendingUp className="h-5 w-5" />,
            action: () => router.push("/reports"),
          },
        ];
      case "manager":
        return [
          {
            title: "Staff Management",
            icon: <Users className="h-5 w-5" />,
            action: () => router.push("/settings"),
          },
          {
            title: "Reports",
            icon: <TrendingUp className="h-5 w-5" />,
            action: () => router.push("/reports"),
          },
        ];
      case "doctor":
        return [
          {
            title: "View Queue",
            icon: <Users className="h-5 w-5" />,
            action: () => router.push("/doctor/queue"),
          },
          {
            title: "Patient Records",
            icon: <FileText className="h-5 w-5" />,
            action: () => router.push("/patients/search"),
          },
          {
            title: "Vaccination Review",
            icon: <Syringe className="h-5 w-5" />,
            action: () => router.push("/vaccinations"),
          },
        ];
      case "vitals":
        return [
          {
            title: "Record Vitals",
            icon: <Activity className="h-5 w-5" />,
            action: () => router.push("/vitals"),
          },
          {
            title: "Patient Records",
            icon: <FileText className="h-5 w-5" />,
            action: () => router.push("/patients/search"),
          },
          {
            title: "Inpatient",
            icon: <Users className="h-5 w-5" />,
            action: () => router.push("/inpatient"),
          },
        ];
      case "registration":
        return [
          {
            title: "Register Patient",
            icon: <Users className="h-5 w-5" />,
            action: () => router.push("/patients/register"),
          },
          {
            title: "Appointments",
            icon: <Calendar className="h-5 w-5" />,
            action: () => router.push("/appointments"),
          },
          {
            title: "Vaccinations",
            icon: <Syringe className="h-5 w-5" />,
            action: () => router.push("/vaccinations/schedule"),
          },
          {
            title: "Inpatient",
            icon: <Users className="h-5 w-5" />,
            action: () => router.push("/inpatient/patients"),
          },
        ];
      case "lab":
        return [
          {
            title: "Lab Tests",
            icon: <Flask className="h-5 w-5" />,
            action: () => router.push("/laboratory"),
          },
          {
            title: "Patient Records",
            icon: <FileText className="h-5 w-5" />,
            action: () => router.push("/patients/search"),
          },
          {
            title: "Lab Catalog",
            icon: <Clipboard className="h-5 w-5" />,
            action: () => router.push("/laboratory/tests"),
          },
        ];
      case "pharmacist":
        return [
          {
            title: "Pharmacy Queue",
            icon: <Pill className="h-5 w-5" />,
            action: () => router.push("/pharmacy"),
          },
          {
            title: "Inventory",
            icon: <Clipboard className="h-5 w-5" />,
            action: () => router.push("/pharmacy/medicines"),
          },
          {
            title: "Consumables",
            icon: <Clipboard className="h-5 w-5" />,
            action: () => router.push("/pharmacy/consumables"),
          },
        ];
      case "injection_room":
        return [
          {
            title: "Injections",
            icon: <Syringe className="h-5 w-5" />,
            action: () => router.push("/injection-room"),
          },
          {
            title: "Patient Records",
            icon: <FileText className="h-5 w-5" />,
            action: () => router.push("/patients/search"),
          },
          {
            title: "Vaccinations",
            icon: <Syringe className="h-5 w-5" />,
            action: () => router.push("/vaccinations"),
          },
          {
            title: "Inpatient",
            icon: <Users className="h-5 w-5" />,
            action: () => router.push("/inpatient"),
          },
        ];
      case "cash_point":
        return [
          {
            title: "Billing",
            icon: <CreditCard className="h-5 w-5" />,
            action: () => router.push("/billing"),
          },
          {
            title: "Payment History",
            icon: <History className="h-5 w-5" />,
            action: () => router.push("/billing/payment-history"),
          },
          {
            title: "Inpatient Checkout",
            icon: <Users className="h-5 w-5" />,
            action: () => router.push("/inpatient/patients"),
          },
        ];
      case "hmo_desk":
        return [
          {
            title: "View Patients",
            icon: <Users className="h-5 w-5" />,
            action: () => router.push("/patients/search"),
          },
          {
            title: "Appointments",
            icon: <Calendar className="h-5 w-5" />,
            action: () => router.push("/appointments"),
          },
          {
            title: "Pre-service Authorizations",
            icon: <FileText className="h-5 w-5" />,
            action: () => router.push("/hmo"),
          },
          {
            title: "HMO Claims",
            icon: <TrendingUp className="h-5 w-5" />,
            action: () => router.push("/hmo-desk"),
          },
        ];
      case "hmo_admin":
        return [
          {
            title: "HMO Reports",
            icon: <TrendingUp className="h-5 w-5" />,
            action: () => router.push("/reports"),
          },
          {
            title: "HMO Claims",
            icon: <FileText className="h-5 w-5" />,
            action: () => router.push("/hmo-desk"),
          },
        ];
      case "records_officer":
        return [
          {
            title: "Patient Records",
            icon: <FileText className="h-5 w-5" />,
            action: () => router.push("/patients/search"),
          },
          {
            title: "Reports",
            icon: <TrendingUp className="h-5 w-5" />,
            action: () => router.push("/reports"),
          },
        ];
      default:
        return [
          {
            title: "Patient Records",
            icon: <FileText className="h-5 w-5" />,
            action: () => router.push("/patients/search"),
          },
          {
            title: "Settings",
            icon: <FileText className="h-5 w-5" />,
            action: () => router.push("/settings"),
          },
        ];
    }
  };

  if (user?.role !== "manager" && user?.role !== "super_admin") {
    return (
      <MainLayout>
        <RoleDashboard />
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <div className="flex-1 space-y-4 p-4 md:p-8 pt-6">
        <div className="flex items-center justify-between">
          <h2 className="text-3xl font-bold tracking-tight">Dashboard</h2>
          <div className="flex items-center space-x-2">
            {(user?.role === "super_admin" ||
              user?.role === "manager") && (
              <Button onClick={() => router.push("/patients/register")}>
                Register New Patient
              </Button>
            )}
          </div>
        </div>

        <Tabs defaultValue="overview" className="space-y-4">
          {(user?.role === "super_admin" || user?.role === "manager") && (
            <TabsList>
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="analytics">Analytics</TabsTrigger>
              <TabsTrigger value="reports">Reports</TabsTrigger>
            </TabsList>
          )}

          <TabsContent value="overview" className="space-y-4">
            {(user?.role === "super_admin" ||
              user?.role === "manager" ||
              user?.role === "records_officer") && (
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                {stats.map((stat, i) => (
                  <Card key={i}>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                      <CardTitle className="text-sm font-medium">
                        {stat.title}
                      </CardTitle>
                      <div className={`${stat.color} p-2 rounded-full`}>
                        {stat.icon}
                      </div>
                    </CardHeader>
                    <CardContent>
                      {executiveMetricsLoading ? (
                        <div className="h-8 w-28 animate-pulse rounded bg-muted" />
                      ) : (
                        <div className="text-2xl font-bold">{stat.value}</div>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
            {roleSummary && (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {roleSummary.map(([label, value]) => (
                  <Card key={label}>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm text-muted-foreground">
                        {label}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="text-2xl font-bold">
                      {value}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-7">
              <Card className="col-span-4">
                <CardHeader>
                  <CardTitle>Hospital-Wide Live Queue</CardTitle>
                  <CardDescription>
                    Patients currently in the system
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    {!queueLoadFinished ? (
                      <PageLoading label="Loading today's queue..." />
                    ) : queueLoadError ? (
                      <div className="space-y-3 py-4">
                        <p role="alert" className="text-sm text-destructive">
                          {queueLoadError}
                        </p>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isRetryingQueue}
                          onClick={() => {
                            setIsRetryingQueue(true);
                            void loadAppointments(true)
                              .then(() => {
                                if (
                                  !useAppointmentStore.getState()
                                    .dashboardQueueLoaded
                                )
                                  setQueueLoadError(
                                    "Today's queue did not finish loading. Please retry.",
                                  );
                                else {
                                  setQueueLoadError(null);
                                  setQueueLoadFinished(true);
                                }
                              })
                              .catch((error) =>
                                setQueueLoadError(
                                  error instanceof Error
                                    ? error.message
                                    : "Unable to load today's queue.",
                                ),
                              )
                              .finally(() => setIsRetryingQueue(false));
                          }}
                        >
                          {isRetryingQueue && (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          )}
                          {isRetryingQueue ? "Retrying..." : "Retry"}
                        </Button>
                      </div>
                    ) : recentPatients.length === 0 ? (
                      <p className="py-4 text-sm text-muted-foreground">
                        No appointments scheduled for today.
                      </p>
                    ) : (
                      recentPatients.map((patient, i) => (
                        <div
                          key={i}
                          className="flex items-center justify-between border-b py-2"
                        >
                          <div>
                            <p className="font-medium">{patient.name}</p>
                            <p className="text-sm text-muted-foreground">
                              {patient.id} • {patient.time}
                            </p>
                          </div>
                          <div className="flex items-center">
                            <span
                              className={`px-2 py-1 rounded text-xs font-medium ${
                                patient.status === "Waiting" ||
                                patient.status === "With Cash Point"
                                  ? "bg-yellow-100 text-yellow-800"
                                  : patient.status === "With HMO Desk"
                                    ? "bg-blue-100 text-blue-800"
                                    : patient.status === "With Doctor"
                                      ? "bg-blue-100 text-blue-800"
                                      : patient.status === "Lab Tests"
                                        ? "bg-purple-100 text-purple-800"
                                        : patient.status === "With Pharmacy"
                                          ? "bg-purple-100 text-purple-800"
                                          : "bg-green-100 text-green-800"
                              }`}
                            >
                              {patient.status}
                            </span>
                            <span className="ml-4 text-sm text-muted-foreground">
                              {patient.doctor}
                            </span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card className="col-span-3">
                <CardHeader>
                  <CardTitle>Quick Actions</CardTitle>
                  <CardDescription>Common tasks for your role</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 gap-4">
                    {getQuickActions().map((action, i) => (
                      <Button
                        key={i}
                        variant="outline"
                        className="h-20 flex flex-col items-center justify-center space-y-2"
                        onClick={action.action}
                      >
                        {action.icon}
                        <span>{action.title}</span>
                      </Button>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="analytics" className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>Billing Breakdown</CardTitle>
                  <CardDescription>
                    Current month billed amounts by service
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {overview?.billBreakdown.map((row) => (
                    <div
                      key={row.type}
                      className="flex justify-between border-b py-2 text-sm"
                    >
                      <span>
                        {row.type} ({row.count})
                      </span>
                      <strong>₦{row.billed.toLocaleString()}</strong>
                    </div>
                  )) ?? (
                    <p className="text-sm text-muted-foreground">
                      Loading billing breakdown...
                    </p>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Operational Claims</CardTitle>
                  <CardDescription>
                    Current month HMO claim states
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {overview?.claimBreakdown.map((row) => (
                    <div
                      key={row.status}
                      className="flex justify-between border-b py-2 text-sm"
                    >
                      <span>
                        {row.status} ({row.count})
                      </span>
                      <strong>₦{row.approved.toLocaleString()}</strong>
                    </div>
                  )) ?? (
                    <p className="text-sm text-muted-foreground">
                      Loading claim breakdown...
                    </p>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="reports" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Reports</CardTitle>
                <CardDescription>
                  Access and generate hospital reports
                </CardDescription>
              </CardHeader>
              <CardContent className="h-100 flex items-center justify-center">
                <div className="text-center">
                  <TrendingUp className="h-16 w-16 mx-auto mb-4 text-muted-foreground" />
                  <p className="text-muted-foreground">
                    Detailed reports are available in the Reports section
                  </p>
                  <Button
                    className="mt-4"
                    onClick={() => router.push("/reports")}
                  >
                    Go to Reports
                  </Button>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
      <Toaster />
    </MainLayout>
  );
}
