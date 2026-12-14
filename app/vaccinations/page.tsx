"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { useVaccinationStore } from "@/lib/client/stores/vaccination-store";
import { useAuth } from "@/context/auth-context";
import { hasFeatureRole } from "@/lib/client/permissions";
import { CalendarDays, ChevronDown, Loader2, Plus, RefreshCw, Syringe } from "lucide-react";

function doseLabel(doseType: string) {
  return doseType.replaceAll("_", " ");
}

export default function VaccinationsPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { orders, history, isLoading, error, loadOrders, loadHistory, checkIn, cancel, reschedule } = useVaccinationStore();
  const [patientHistory, setPatientHistory] = useState<string | null>(null);
  const [activePage, setActivePage] = useState(1);
  const [completedPage, setCompletedPage] = useState(1);
  const [declinedPage, setDeclinedPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [pendingOrders, setPendingOrders] = useState<Record<string, boolean>>({});
  const [loadingHistoryFor, setLoadingHistoryFor] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancelOrderNumber, setCancelOrderNumber] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [rescheduleDialogOpen, setRescheduleDialogOpen] = useState(false);
  const [rescheduleOrderNumber, setRescheduleOrderNumber] = useState("");
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [rescheduleTime, setRescheduleTime] = useState("");
  const pageSize = 5;
  const canManageVaccines = hasFeatureRole(
    user?.role,
    "vaccineManagement",
  );
  const canScheduleVaccinations = hasFeatureRole(user?.role, "vaccinationScheduling");
  const registrationOnly = user?.role === "registration";

  useEffect(() => {
    void loadOrders().catch((error) => toast({ title: "Unable to load vaccinations", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" }));
  }, [loadOrders, toast]);

  async function showHistory(patientNumber: string) {
    setLoadingHistoryFor(patientNumber);
    try {
      await loadHistory(patientNumber);
      setPatientHistory(patientNumber);
      setHistoryPage(1);
    } catch (error) {
      toast({ title: "Unable to load vaccination history", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    } finally {
      setLoadingHistoryFor(null);
    }
  }

  async function refresh() {
    setIsRefreshing(true);
    try {
      await loadOrders(undefined, true);
    } catch (refreshError) {
      toast({ title: "Unable to refresh vaccinations", description: refreshError instanceof Error ? refreshError.message : "Please retry.", variant: "destructive" });
    } finally {
      setIsRefreshing(false);
    }
  }

  async function cancelOrder(orderNumber: string) {
    setCancelOrderNumber(orderNumber);
    setCancelReason("");
    setCancelDialogOpen(true);
  }

  async function submitCancelOrder() {
    if (!cancelOrderNumber || !cancelReason.trim()) return;
    const orderNumber = cancelOrderNumber;
    setPendingOrders((current) => ({ ...current, [orderNumber]: true }));
    try {
      await cancel(orderNumber, cancelReason.trim());
      await loadOrders(undefined, true);
      toast({ title: "Vaccination cancelled" });
      setCancelDialogOpen(false);
      setCancelReason("");
    } catch (error) {
      toast({ title: "Unable to cancel appointment", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    } finally {
      setPendingOrders((current) => ({ ...current, [orderNumber]: false }));
    }
  }

  async function checkInOrder(orderNumber: string) {
    setPendingOrders((current) => ({ ...current, [orderNumber]: true }));
    try {
      await checkIn(orderNumber);
      await loadOrders(undefined, true);
      toast({ title: "Vaccination checked in", description: `${orderNumber} is ready for clinical review.` });
    } catch (error) {
      toast({ title: "Unable to check in vaccination", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    } finally {
      setPendingOrders((current) => ({ ...current, [orderNumber]: false }));
    }
  }

  async function rescheduleOrder(orderNumber: string) {
    setRescheduleOrderNumber(orderNumber);
    setRescheduleDate("");
    setRescheduleTime("");
    setRescheduleDialogOpen(true);
  }

  async function submitRescheduleOrder() {
    if (!rescheduleOrderNumber || !rescheduleDate || !rescheduleTime.trim()) return;
    const orderNumber = rescheduleOrderNumber;
    setPendingOrders((current) => ({ ...current, [orderNumber]: true }));
    try {
      await reschedule(orderNumber, rescheduleDate, rescheduleTime);
      await loadOrders(undefined, true);
      toast({ title: "Deferred vaccination rescheduled" });
      setRescheduleDialogOpen(false);
    } catch (error) {
      toast({ title: "Unable to reschedule vaccination", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    } finally {
      setPendingOrders((current) => ({ ...current, [orderNumber]: false }));
    }
  }

  const pending = registrationOnly
    ? orders.filter((order) => order.status === "scheduled")
    : orders.filter((order) => !["completed", "cancelled", "denied"].includes(order.status));
  const completed = orders
    .filter((order) => order.status === "completed")
    .sort((a, b) => new Date(b.administeredAt ?? b.scheduledAt).getTime() - new Date(a.administeredAt ?? a.scheduledAt).getTime());
  const declined = orders
    .filter((order) => ["cancelled", "denied"].includes(order.status))
    .sort((a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime());
  const visiblePending = pending.slice((activePage - 1) * pageSize, activePage * pageSize);
  const visibleCompleted = completed.slice((completedPage - 1) * pageSize, completedPage * pageSize);
  const visibleDeclined = declined.slice((declinedPage - 1) * pageSize, declinedPage * pageSize);
  const visibleHistory = history.slice((historyPage - 1) * pageSize, historyPage * pageSize);

  return <MainLayout>
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-3xl font-bold tracking-tight">Vaccination Center</h1><p className="text-muted-foreground">Persistent appointment, review, payment, authorization, and administration history.</p></div><div className="flex gap-2"><Button variant="outline" disabled={isRefreshing} onClick={() => void refresh()}>{isRefreshing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{isRefreshing ? "Refreshing..." : "Refresh"}</Button>{canManageVaccines && <Button variant="outline" asChild><Link href="/vaccinations/manage"><Syringe className="mr-2 h-4 w-4" /> Manage vaccines</Link></Button>}{canScheduleVaccinations && <Button asChild><Link href="/vaccinations/schedule"><Plus className="mr-2 h-4 w-4" /> Schedule vaccination</Link></Button>}</div></div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!registrationOnly && <div className="grid gap-4 sm:grid-cols-3"><Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Total</CardTitle></CardHeader><CardContent className="text-2xl font-bold">{orders.length}</CardContent></Card><Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Active queue</CardTitle></CardHeader><CardContent className="text-2xl font-bold">{pending.length}</CardContent></Card><Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Completed</CardTitle></CardHeader><CardContent className="text-2xl font-bold">{completed.length}</CardContent></Card></div>}
      <Card><CardHeader><CardTitle>{registrationOnly ? "Scheduled appointments" : "Active appointments"}</CardTitle><CardDescription>{registrationOnly ? "View and book scheduled vaccination appointments." : "Each transition is persisted and audited on the server."}</CardDescription></CardHeader><CardContent className="space-y-3">
        {visiblePending.map((order) => <article key={order.id} className="rounded-lg border p-4">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-semibold">{order.patientName} <span className="font-normal text-muted-foreground">({order.patientId})</span></h2><p className="text-sm text-muted-foreground">{order.vaccineName} · {doseLabel(order.doseType)} · {order.date} · {order.patientType.toUpperCase()} · Bill {order.billNumber ?? "—"} ({order.billStatus ?? "—"})</p>{order.eligibilityIssue && <p className="mt-1 text-sm text-amber-700">Eligibility review: {order.eligibilityIssue}</p>}{order.eligibilityOverrideReason && <p className="mt-1 text-sm">Override reason: {order.eligibilityOverrideReason}</p>}</div><Badge variant="outline">{order.status.replaceAll("_", " ")}</Badge></div>
          {!registrationOnly && <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={loadingHistoryFor === order.patientId} onClick={() => void showHistory(order.patientId)}>{loadingHistoryFor === order.patientId ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CalendarDays className="mr-2 h-4 w-4" />}{loadingHistoryFor === order.patientId ? "Loading..." : "Patient history"}</Button>{order.status === "scheduled" && <Button size="sm" disabled={pendingOrders[order.id]} onClick={() => void checkInOrder(order.id)}>{pendingOrders[order.id] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingOrders[order.id] ? "Checking in..." : "Check in"}</Button>}{order.status === "deferred" && <Button size="sm" disabled={pendingOrders[order.id]} onClick={() => void rescheduleOrder(order.id)}>{pendingOrders[order.id] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingOrders[order.id] ? "Rescheduling..." : "Reschedule"}</Button>}{!["completed", "cancelled", "denied"].includes(order.status) && <Button size="sm" variant="outline" disabled={pendingOrders[order.id]} onClick={() => void cancelOrder(order.id)}>{pendingOrders[order.id] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingOrders[order.id] ? "Cancelling..." : "Cancel"}</Button>}</div>}
        </article>)}
        <PaginationControls page={activePage} pageSize={pageSize} totalItems={pending.length} onPageChange={setActivePage} />
        {!pending.length && <p className="py-6 text-center text-muted-foreground">{isLoading ? "Loading active appointments..." : "No active appointments."}</p>}
      </CardContent></Card>
      {!registrationOnly && <Card><CardHeader><CardTitle>Completed vaccinations</CardTitle><CardDescription>Administration records include dose, route, site, batch, staff member, and time.</CardDescription></CardHeader><CardContent className="space-y-3">
        {visibleCompleted.map((order) => <div key={order.id} className="flex flex-wrap items-start justify-between gap-2 rounded border p-3"><div><strong>{order.patientName}</strong><p className="text-sm text-muted-foreground">{order.vaccineName} · {doseLabel(order.doseType)} · {order.administeredAt ? new Date(order.administeredAt).toLocaleString() : order.date} · {order.administeredBy ?? "—"}</p><p className="text-xs text-muted-foreground">{order.dose} · {order.route} · {order.site} · next due {order.nextDueDate ?? "—"}</p></div><Button size="sm" variant="outline" disabled={loadingHistoryFor === order.patientId} onClick={() => void showHistory(order.patientId)}>{loadingHistoryFor === order.patientId ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CalendarDays className="mr-2 h-4 w-4" />}{loadingHistoryFor === order.patientId ? "Loading..." : "Patient history"}</Button></div>)}
        <PaginationControls page={completedPage} pageSize={pageSize} totalItems={completed.length} onPageChange={setCompletedPage} />
        {!completed.length && <p className="py-6 text-center text-muted-foreground">{isLoading ? "Loading completed vaccinations..." : "No completed vaccinations."}</p>}
      </CardContent></Card>}
      {!registrationOnly && declined.length > 0 && <Card><CardHeader><CardTitle>Cancelled or denied</CardTitle></CardHeader><CardContent className="space-y-2">{visibleDeclined.map((order) => <div key={order.id} className="flex justify-between gap-2 rounded border p-3"><div><strong>{order.patientName} · {order.vaccineName}</strong><p className="text-sm text-muted-foreground">{order.rejectionReason ?? order.reviewReason ?? "No reason recorded"}</p></div><Badge variant="outline">{order.status}</Badge></div>)}<PaginationControls page={declinedPage} pageSize={pageSize} totalItems={declined.length} onPageChange={setDeclinedPage} /></CardContent></Card>}
      {!registrationOnly && patientHistory && <Card><CardHeader><CardTitle className="flex items-center justify-between">Patient history: {patientHistory}<Button variant="ghost" size="sm" onClick={() => setPatientHistory(null)}><ChevronDown className="h-4 w-4" /></Button></CardTitle></CardHeader><CardContent className="space-y-2">{visibleHistory.map((item) => <div key={item.id} className="rounded border p-3"><strong>{item.vaccineName} · {doseLabel(item.doseType)}</strong><p className="text-sm text-muted-foreground">{item.date} · {item.status}{item.administeredAt ? ` · administered by ${item.administeredBy}` : ""}</p></div>)}{history.length === 0 && <p className="text-sm text-muted-foreground">No prior vaccination records.</p>}<PaginationControls page={historyPage} pageSize={pageSize} totalItems={history.length} onPageChange={setHistoryPage} /></CardContent></Card>}
    </div>
    <Dialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel Vaccination</DialogTitle>
          <DialogDescription>
            Record why vaccination {cancelOrderNumber} is being cancelled.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 py-2">
          <Label>Cancellation reason</Label>
          <Textarea
            value={cancelReason}
            onChange={(event) => setCancelReason(event.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={pendingOrders[cancelOrderNumber]} onClick={() => setCancelDialogOpen(false)}>Back</Button>
          <Button variant="destructive" disabled={!cancelReason.trim() || pendingOrders[cancelOrderNumber]} onClick={() => void submitCancelOrder()}>
            {pendingOrders[cancelOrderNumber] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Cancel Vaccination
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={rescheduleDialogOpen} onOpenChange={setRescheduleDialogOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reschedule Deferred Vaccination</DialogTitle>
          <DialogDescription>
            Choose a new date and time for {rescheduleOrderNumber}.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 py-2 sm:grid-cols-2">
          <div className="space-y-2"><Label>New date</Label><Input type="date" value={rescheduleDate} onChange={(event) => setRescheduleDate(event.target.value)} /></div>
          <div className="space-y-2"><Label>New time</Label><Input value={rescheduleTime} onChange={(event) => setRescheduleTime(event.target.value)} placeholder="09:00 AM" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={pendingOrders[rescheduleOrderNumber]} onClick={() => setRescheduleDialogOpen(false)}>Back</Button>
          <Button disabled={!rescheduleDate || !rescheduleTime.trim() || pendingOrders[rescheduleOrderNumber]} onClick={() => void submitRescheduleOrder()}>
            {pendingOrders[rescheduleOrderNumber] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Reschedule
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </MainLayout>;
}
