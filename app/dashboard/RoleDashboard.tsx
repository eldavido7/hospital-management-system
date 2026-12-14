"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageLoading } from "@/components/ui/page-loading";
import { DoctorDutyBanner } from "@/components/doctor-duty-banner";
import CashPointDashboard from "@/app/billing/CashPointDashboard";
import { useAuth } from "@/context/auth-context";
import {
  useDashboardStore,
  type DashboardItem,
  type DashboardMetric,
  type OperationalDashboard,
} from "@/lib/client/stores/dashboard-store";
import { useClinicalStore } from "@/lib/client/stores/clinical-store";
import { useHmoStore } from "@/lib/client/stores/hmo-store";
import { useInpatientStore } from "@/lib/client/stores/inpatient-store";
import { useLaboratoryStore } from "@/lib/client/stores/laboratory-store";
import { usePharmacyStore } from "@/lib/client/stores/pharmacy-store";
import { useVaccinationStore } from "@/lib/client/stores/vaccination-store";

const workflowTitles: Record<string, string> = {
  doctor: "My Consultation Queue",
  vitals: "Vitals & Triage Queue",
  lab: "Laboratory Worklist Queue",
  pharmacist: "Pharmacy Dispensing Queue",
  injection_room: "Injection & Nursing Queue",
  hmo_desk: "HMO Authorization Queue",
};

const workflowLinks: Record<string, { label: string; href: string }> = {
  doctor: { label: "Open Doctor Queue", href: "/doctor/queue" },
  vitals: { label: "Open Vitals", href: "/vitals" },
  lab: { label: "Open Laboratory", href: "/laboratory" },
  pharmacist: { label: "Open Pharmacy", href: "/pharmacy" },
  injection_room: { label: "Open Injection Room", href: "/injection-room" },
  hmo_desk: { label: "Open HMO Authorizations", href: "/hmo" },
};

export function RoleDashboard() {
  const router = useRouter();
  const { user } = useAuth();
  const role = user?.role ?? "";
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<DashboardMetric[]>([]);
  const [items, setItems] = useState<DashboardItem[]>([]);
  const [worklistTitle, setWorklistTitle] = useState("");
  const [actions, setActions] = useState<Array<{ label: string; href: string }>>([]);

  const load = useCallback(async (refresh = false) => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      if (["registration", "cash_point", "hmo_admin", "records_officer"].includes(role)) {
        const data = await useDashboardStore.getState().loadOperational(user.role, refresh);
        setMetrics(data.metrics);
        setItems(data.items);
        setWorklistTitle(data.worklistTitle);
        setActions(data.actions);
        return;
      }

      const queueItems: DashboardItem[] = [];
      let queueMetrics: DashboardMetric[] = [];

      if (role === "doctor") {
        const visits = await useClinicalStore.getState().loadQueue("doctor", refresh);
        const visibleVisits = visits.filter((visit) =>
          visit.workflowStatus === "in_progress" &&
          visit.doctorReviewRequired &&
          (visit.doctorId === user.id || (visit.type.toLowerCase() === "emergency" && !visit.doctorId)),
        );
        for (const visit of visibleVisits) {
          queueItems.push({
            id: visit.id,
            title: visit.patient.name,
            detail: `${visit.patient.id} · ${visit.type}${visit.doctorId ? "" : " · Emergency — unassigned"}`,
            status: visit.workflowStatus === "in_progress" ? "Waiting / In progress" : visit.workflowStatus,
            href: "/doctor/queue",
          });
        }
        queueMetrics = [{ label: "My Active Consultations", value: visibleVisits.length }];
      } else if (role === "vitals") {
        const [visits, vaccinations] = await Promise.all([
          useClinicalStore.getState().loadQueue("vitals", refresh),
          useVaccinationStore.getState().loadOrders("awaiting_review", refresh),
        ]);
        for (const visit of visits) {
          queueItems.push({
            id: visit.id,
            title: visit.patient.name,
            detail: `${visit.patient.id} · ${visit.type}`,
            status: "Awaiting vitals",
            href: "/vitals",
          });
        }
        for (const order of vaccinations) {
          if (order.status !== "awaiting_review" && order.status !== "scheduled") continue;
          queueItems.push({
            id: order.id,
            title: order.patientName,
            detail: `${order.patientId} · ${order.vaccineName} · ${order.doseType}`,
            status: "Vaccination review",
            href: "/vaccinations",
          });
        }
        queueMetrics = [
          { label: "Visits Awaiting Vitals", value: visits.length },
          { label: "Vaccinations Awaiting Review", value: vaccinations.length },
        ];
      } else if (role === "lab") {
        const requests = await useLaboratoryStore.getState().loadAllRequests(refresh);
        const ready = requests.filter((request) =>
          request.status === "authorized" || request.status === "in_progress",
        );
        for (const request of ready) {
          queueItems.push({
            id: request.id,
            title: request.patientName,
            detail: `${request.patientId} · ${request.tests.length} test${request.tests.length === 1 ? "" : "s"}${request.admissionNumber ? ` · Ward ${request.admissionWard ?? ""}` : ""}`,
            status: request.status === "authorized" ? "Awaiting sample collection" : "Result entry in progress",
            href: "/laboratory",
          });
        }
        queueMetrics = [{ label: "Requests Ready for Lab Work", value: ready.length }];
      } else if (role === "pharmacist") {
        const [orders, products] = await Promise.all([
          usePharmacyStore.getState().loadOrders(undefined, refresh),
          usePharmacyStore.getState().loadProducts(undefined, refresh),
        ]);
        const ready = orders.filter((order) =>
          ["authorized", "in_progress", "partially_fulfilled"].includes(order.status) &&
          order.items.some((item) =>
            item.fulfilledQuantity < item.quantity || item.dosesAdministered < item.dosesOrdered,
          ),
        );
        for (const order of ready) {
          queueItems.push({
            id: order.id,
            title: order.patient.name,
            detail: `${order.patient.id} · ${order.admissionNumber ? `Ward ${order.admissionWard ?? ""}` : `Visit ${order.visitNumber}`} · ${order.items.length} item${order.items.length === 1 ? "" : "s"}`,
            status: order.status,
            href: "/pharmacy",
          });
        }
        const lowStock = products.filter((product) =>
          product.active && product.minStockLevel !== undefined && product.available <= product.minStockLevel,
        ).length;
        queueMetrics = [
          { label: "Orders Awaiting Dispensing", value: ready.length },
          { label: "Low-Stock Alerts", value: lowStock },
        ];
      } else if (role === "injection_room") {
        const [orders, vaccinations, inpatient] = await Promise.all([
          usePharmacyStore.getState().loadOrders(undefined, refresh),
          useVaccinationStore.getState().loadOrders(undefined, refresh),
          useInpatientStore.getState().load(refresh),
        ]);
        for (const order of orders) {
          if (!["authorized", "in_progress", "partially_fulfilled"].includes(order.status)) continue;
          const doses = order.items.filter((item) =>
            item.form.toLowerCase() === "injection" &&
            item.dosesAdministered < item.dosesAuthorized + item.dosesPaid,
          );
          for (const dose of doses) {
            queueItems.push({
              id: `${order.id}:${dose.id}`,
              title: order.patient.name,
              detail: `${order.patient.id} · ${dose.name} · ${dose.dosesAdministered}/${dose.dosesOrdered} doses`,
              status: "Injection ready",
              href: "/injection-room",
            });
          }
        }
        for (const order of vaccinations) {
          if (!["authorized", "in_progress"].includes(order.status)) continue;
          queueItems.push({
            id: order.id,
            title: order.patientName,
            detail: `${order.patientId} · ${order.vaccineName} · ${order.doseType}`,
            status: "Vaccine administration ready",
            href: "/injection-room",
          });
        }
        for (const admission of inpatient.admissions) {
          if (!["admitted", "discharge_initiated"].includes(admission.status)) continue;
          for (const task of admission.treatmentOrders.filter((item) =>
            item.status === "ordered" && /post[\s_-]?op dressing/i.test(item.description),
          )) {
            queueItems.push({
              id: task.id,
              title: admission.patientName,
              detail: `${admission.patientId} · ${admission.id} · ${task.description}`,
              status: "Post-op dressing",
              href: "/inpatient",
            });
          }
        }
        queueMetrics = [
          { label: "Ready Injection Doses", value: queueItems.filter((item) => item.status === "Injection ready").length },
          { label: "Vaccinations Ready", value: vaccinations.filter((item) => ["authorized", "in_progress"].includes(item.status)).length },
          { label: "Post-op Dressing Tasks", value: queueItems.filter((item) => item.status === "Post-op dressing").length },
        ];
      } else if (role === "hmo_desk") {
        await useHmoStore.getState().loadAuthorizations(refresh);
        const state = useHmoStore.getState();
        for (const visit of state.visits.filter((item) => item.workflowStatus === "awaiting_hmo_authorization")) {
          queueItems.push({
            id: visit.id,
            title: visit.patient.name,
            detail: `${visit.patient.id} · ${visit.type}`,
            status: "Visit authorization",
            href: "/hmo",
          });
        }
        for (const request of state.labRequests.filter((item) => item.status === "awaiting_authorization")) {
          queueItems.push({
            id: request.id,
            title: request.patientName,
            detail: `${request.patientId} · ${request.tests.length} laboratory test${request.tests.length === 1 ? "" : "s"}`,
            status: "Laboratory authorization",
            href: "/hmo",
          });
        }
        for (const request of state.admissionRequests) {
          queueItems.push({
            id: request.id,
            title: request.patientName,
            detail: `${request.patientId} · ${request.recommendedWard || "Ward not specified"} · ${request.provisionalDiagnosis}`,
            status: "Admission authorization",
            href: "/hmo",
          });
        }
        for (const bill of state.pendingBills) {
          queueItems.push({
            id: bill.id,
            title: bill.patientName,
            detail: `${bill.patientId} · ${bill.type} · ₦${bill.balanceDue.toLocaleString("en-NG")}`,
            status: "HMO bill authorization",
            href: "/hmo",
          });
        }
        queueMetrics = [
          { label: "Visit Authorizations", value: state.visits.filter((item) => item.workflowStatus === "awaiting_hmo_authorization").length },
          { label: "Service Authorizations", value: state.labRequests.length },
          { label: "Admission Authorizations", value: state.admissionRequests.length },
          { label: "Pending HMO Bills", value: state.pendingBills.length },
        ];
      }

      setItems(queueItems.slice(0, 20));
      setMetrics(queueMetrics);
      setWorklistTitle(workflowTitles[role] ?? "Work Queue");
      setActions([workflowLinks[role]].filter((action): action is { label: string; href: string } => Boolean(action)));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Unable to load role dashboard.");
    } finally {
      setLoading(false);
    }
  }, [role, user]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <PageLoading label="Loading your dashboard..." />;
  if (error) {
    return (
      <div className="space-y-4">
        <p role="alert" className="text-sm text-destructive">{error}</p>
        <Button onClick={() => void load(true)}>Retry</Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {role === "doctor" && <DoctorDutyBanner />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold tracking-tight">
          {["registration", "cash_point", "hmo_admin", "records_officer"].includes(role)
            ? ({
                registration: "Registration Operations",
                cash_point: "Cash Point Operations",
                hmo_admin: "HMO Administration",
                records_officer: "Medical Records Operations",
              } as Record<string, string>)[role]
            : workflowTitles[role]}
        </h1>
      </div>

      {metrics.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {metrics.map((metric) => (
            <Card key={metric.label}>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                  {metric.label}
                  {metric.label === "Low-Stock Alerts" && Number(metric.value) > 0 && (
                    <Badge variant="destructive">{metric.value}</Badge>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-bold">
                {typeof metric.value === "number"
                  ? metric.label.includes("(₦)")
                    ? `₦${metric.value.toLocaleString("en-NG")}`
                    : metric.value.toLocaleString("en-NG")
                  : metric.value}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{worklistTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            {items.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">No items are waiting in your queue.</p>
            ) : (
              <div className="divide-y">
                {items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="flex w-full items-center justify-between gap-3 py-3 text-left hover:bg-muted/40"
                    onClick={() => router.push(item.href)}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{item.title}</span>
                      <span className="block truncate text-sm text-muted-foreground">{item.detail}</span>
                    </span>
                    <span className="shrink-0 rounded-full bg-muted px-2 py-1 text-xs">{item.status}</span>
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Quick Actions</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2">
            {actions.map((action) => (
              <Button key={action.href} variant="outline" onClick={() => router.push(action.href)}>
                {action.label}
              </Button>
            ))}
          </CardContent>
        </Card>
      </div>
      {role === "cash_point" && <CashPointDashboard />}
    </div>
  );
}
