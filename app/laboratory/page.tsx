"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ClipboardList,
  FlaskConical,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Search,
} from "lucide-react";
import { MainLayout } from "@/components/layout/main-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { useAuth } from "@/context/auth-context";
import { getLabResultOptions } from "@/lib/lab-result-options";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import { printLabReport } from "@/lib/client/print-lab-report";
import { useLaboratoryStore } from "@/lib/client/stores/laboratory-store";
import { usePatientStore } from "@/lib/client/stores/patient-store";
import type { LabRequestDto } from "@/lib/client/types/laboratory";
import type { PatientSearchResult } from "@/lib/client/stores/patient-store";

type ResultDraft = {
  value: string;
  notes: string;
  parameters: Record<string, string>;
};

type TodayStatusTab =
  | "all"
  | "paid_ready"
  | "in_progress"
  | "awaiting_payment"
  | "completed";

const todayStatusTabs = [
  { value: "all", label: "All Today", count: "all" },
  { value: "paid_ready", label: "Ready for Work", count: "paid_ready" },
  { value: "in_progress", label: "In Progress", count: "in_progress" },
  {
    value: "awaiting_payment",
    label: "Awaiting Payment / HMO",
    count: "awaiting_payment",
  },
  { value: "completed", label: "Completed Today", count: "completed" },
] as const;

function requestStatusLabel(status: LabRequestDto["status"]) {
  return status === "authorized"
    ? "Ready for work"
    : status.replaceAll("_", " ");
}

function requestStatusVariant(
  status: LabRequestDto["status"],
): "default" | "destructive" | "secondary" {
  if (status === "completed" || status === "in_progress") return "default";
  if (status === "authorization_denied" || status === "cancelled")
    return "destructive";
  return "secondary";
}

function isDirectLabRequest(request: LabRequestDto) {
  return !request.doctorId || request.routingTarget === "diagnostic_only";
}

export default function LaboratoryPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { toast } = useToast();
  const tests = useLaboratoryStore((state) => state.tests);
  const testsLoaded = useLaboratoryStore((state) => state.testsLoaded);
  const todayRequests = useLaboratoryStore((state) => state.todayRequests);
  const hasLoadedToday = useLaboratoryStore((state) => state.hasLoadedToday);
  const todayRequestsLoading = useLaboratoryStore(
    (state) => state.todayRequestsLoading,
  );
  const todayRequestsError = useLaboratoryStore(
    (state) => state.todayRequestsError,
  );
  const loadTests = useLaboratoryStore((state) => state.loadTests);
  const fetchTodayRequests = useLaboratoryStore(
    (state) => state.fetchTodayRequests,
  );
  const createRequest = useLaboratoryStore((state) => state.createRequest);
  const startWork = useLaboratoryStore((state) => state.startWork);
  const enterResults = useLaboratoryStore((state) => state.enterResults);
  const amendResult = useLaboratoryStore((state) => state.amendResult);
  const searchPatientsPage = usePatientStore(
    (state) => state.searchPatientsPage,
  );
  const [statusFilter, setStatusFilter] = useState<TodayStatusTab>("all");
  const [payerFilter, setPayerFilter] = useState<"all" | "cash" | "hmo">("all");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedSearch(search);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedRequest, setSelectedRequest] = useState<LabRequestDto | null>(
    null,
  );
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [printReportOpen, setPrintReportOpen] = useState(false);
  const [patientSearch, setPatientSearch] = useState("");
  const debouncedPatientSearch = useDebouncedSearch(patientSearch);
  const [patientResults, setPatientResults] = useState<PatientSearchResult[]>(
    [],
  );
  const [patientSearchLoading, setPatientSearchLoading] = useState(false);
  const [selectedPatient, setSelectedPatient] =
    useState<PatientSearchResult | null>(null);
  const [selectedTestIds, setSelectedTestIds] = useState<string[]>([]);
  const [orderNotes, setOrderNotes] = useState("");
  const [resultDrafts, setResultDrafts] = useState<Record<string, ResultDraft>>(
    {},
  );
  const [resultNotes, setResultNotes] = useState("");
  const [amendmentItem, setAmendmentItem] = useState<string | null>(null);
  const [amendmentParameter, setAmendmentParameter] = useState("");
  const [correctedValue, setCorrectedValue] = useState("");
  const [amendmentReason, setAmendmentReason] = useState("");
  const [submittingAction, setSubmittingAction] = useState<string | null>(null);
  const isSubmitting = submittingAction !== null;
  const isManager = user?.role === "manager" || user?.role === "super_admin";
  const canCreateOrder = user?.role === "lab" || isManager;
  const canPerformLabWork = user?.role === "lab" || isManager;

  useEffect(() => {
    let active = true;
    void loadTests().catch((loadError) => {
      if (active)
        toast({
          title: "Unable to load laboratory catalog",
          description:
            loadError instanceof Error
              ? loadError.message
              : "Refresh and retry.",
          variant: "destructive",
        });
    });
    return () => {
      active = false;
    };
  }, [loadTests, toast]);

  useEffect(() => {
    if (hasLoadedToday) return;
    let active = true;
    void fetchTodayRequests().catch((loadError) => {
      if (active) {
        toast({
          title: "Unable to load laboratory requests",
          description:
            loadError instanceof Error
              ? loadError.message
              : "Refresh and retry.",
          variant: "destructive",
        });
      }
    });
    return () => {
      active = false;
    };
  }, [fetchTodayRequests, hasLoadedToday, toast]);

  useEffect(() => {
    setCurrentPage(1);
    setSelectedRequest(null);
  }, [debouncedSearch, statusFilter, payerFilter]);

  useEffect(() => {
    if (debouncedPatientSearch.trim().length < 3 || selectedPatient) {
      setPatientResults([]);
      return;
    }
    let active = true;
    setPatientSearchLoading(true);
    void searchPatientsPage(debouncedPatientSearch, "name", 1, 10)
      .then((result) => {
        if (active) setPatientResults(result.patients);
      })
      .catch(() => {
        if (active) setPatientResults([]);
      })
      .finally(() => {
        if (active) setPatientSearchLoading(false);
      });
    return () => {
      active = false;
    };
  }, [debouncedPatientSearch, searchPatientsPage, selectedPatient]);

  const activeTests = useMemo(
    () => tests.filter((test) => test.active),
    [tests],
  );
  const todayCounts = useMemo(
    () => ({
      all: todayRequests.length,
      paid_ready: todayRequests.filter(
        (request) => request.status === "authorized",
      ).length,
      in_progress: todayRequests.filter(
        (request) => request.status === "in_progress",
      ).length,
      awaiting_payment: todayRequests.filter(
        (request) =>
          request.status === "awaiting_payment" ||
          request.status === "awaiting_authorization",
      ).length,
      completed: todayRequests.filter(
        (request) => request.status === "completed",
      ).length,
    }),
    [todayRequests],
  );
  const filteredRequests = useMemo(() => {
    const query =
      debouncedSearch.trim().length >= 3
        ? debouncedSearch.trim().toLocaleLowerCase()
        : "";
    return todayRequests.filter((request) => {
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "paid_ready" && request.status === "authorized") ||
        (statusFilter === "in_progress" && request.status === "in_progress") ||
        (statusFilter === "awaiting_payment" &&
          (request.status === "awaiting_payment" ||
            request.status === "awaiting_authorization")) ||
        (statusFilter === "completed" && request.status === "completed");
      const matchesPayer =
        payerFilter === "all" || request.patientType === payerFilter;
      const searchableText = [
        request.patientName,
        request.patientId,
        request.id,
        ...request.tests.map((test) => test.name),
      ]
        .join(" ")
        .toLocaleLowerCase();
      return (
        matchesStatus &&
        matchesPayer &&
        (!query || searchableText.includes(query))
      );
    });
  }, [debouncedSearch, payerFilter, statusFilter, todayRequests]);
  const totalRequests = filteredRequests.length;
  const visibleRequests = useMemo(
    () => filteredRequests.slice((currentPage - 1) * 5, currentPage * 5),
    [currentPage, filteredRequests],
  );
  const hasLoadedRequests = hasLoadedToday;
  const requestsLoading =
    todayRequestsLoading || (!hasLoadedToday && !todayRequestsError);
  const requestError = todayRequestsError;
  const pageCount = Math.max(1, Math.ceil(totalRequests / 5));
  const approvedItems =
    selectedRequest?.tests.filter(
      (test) =>
        test.authorizationStatus === "approved" ||
        test.authorizationStatus === "not_required",
    ) ?? [];

  useEffect(() => {
    if (currentPage > pageCount) setCurrentPage(pageCount);
  }, [currentPage, pageCount]);

  async function refreshRequests() {
    try {
      await fetchTodayRequests(true);
    } catch (refreshError) {
      const message =
        refreshError instanceof Error
          ? refreshError.message
          : "Today's laboratory queue could not be refreshed.";
      toast({
        title: "Unable to refresh laboratory requests",
        description: message,
        variant: "destructive",
      });
    }
  }

  function chooseRequest(request: LabRequestDto) {
    setSelectedRequest(request);
    setResultDrafts(
      Object.fromEntries(
        request.tests.map((test) => [
          test.id,
          {
            value: test.result ?? "",
            notes: test.resultNotes ?? "",
            parameters: Object.fromEntries(
              test.ranges.map((range) => [
                range.name,
                test.parameterResults.find(
                  (result) => result.name === range.name,
                )?.result ?? "",
              ]),
            ),
          },
        ]),
      ),
    );
    setResultNotes(request.results);
    setAmendmentItem(null);
    setAmendmentParameter("");
    setCorrectedValue("");
    setAmendmentReason("");
  }

  async function submitNewRequest() {
    if (!selectedPatient || selectedTestIds.length === 0) {
      toast({
        title: "Select a patient and tests",
        description: "At least one test is required.",
        variant: "destructive",
      });
      return;
    }
    setSubmittingAction("create-request");
    const wasLoadedToday = useLaboratoryStore.getState().hasLoadedToday;
    try {
      const request = await createRequest({
        patientId: selectedPatient.id,
        testIds: selectedTestIds,
        notes: orderNotes,
      });
      setCreateDialogOpen(false);
      setSelectedRequest(request);
      setPatientSearch("");
      setPatientResults([]);
      setSelectedPatient(null);
      setSelectedTestIds([]);
      setOrderNotes("");
      setCurrentPage(1);
      if (!wasLoadedToday) void refreshRequests();
      toast({
        title:
          request.patientType === "hmo"
            ? "Authorization requested"
            : "Laboratory bill created",
        description:
          request.patientType === "hmo"
            ? "The tests are held until the HMO desk authorizes them."
            : `Send bill ${request.billId ?? ""} to the cash point. Work remains blocked until paid.`,
      });
    } catch (createError) {
      toast({
        title: "Unable to create laboratory request",
        description:
          createError instanceof Error
            ? createError.message
            : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  async function beginWork() {
    if (!selectedRequest) return;
    setSubmittingAction("start-work");
    try {
      const updated = await startWork(selectedRequest.id);
      chooseRequest(updated);
      toast({ title: "Laboratory work started" });
    } catch (startError) {
      toast({
        title: "Unable to start laboratory work",
        description:
          startError instanceof Error
            ? startError.message
            : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  async function finalizeResults() {
    if (!selectedRequest) return;
    setSubmittingAction("finalize-results");
    try {
      const results = approvedItems.map((test) => ({
        itemId: test.id,
        value: resultDrafts[test.id]?.value ?? "",
        notes: resultDrafts[test.id]?.notes ?? "",
        parameters: test.ranges.map((range) => ({
          name: range.name,
          value: resultDrafts[test.id]?.parameters[range.name] ?? "",
        })),
      }));
      const updated = await enterResults(
        selectedRequest.id,
        results,
        resultNotes,
      );
      chooseRequest(updated);
      toast({
        title: "Results finalized",
        description: !isDirectLabRequest(selectedRequest)
          ? "Finalized results are append-only and have been returned to the ordering doctor."
          : "Finalized results are append-only and ready for patient collection.",
      });
    } catch (resultError) {
      toast({
        title: "Unable to finalize results",
        description:
          resultError instanceof Error
            ? resultError.message
            : "Please review all required values.",
        variant: "destructive",
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  async function submitAmendment(itemId: string) {
    if (
      !selectedRequest ||
      amendmentItem !== itemId ||
      !correctedValue.trim() ||
      amendmentReason.trim().length < 5
    )
      return;
    const test = selectedRequest.tests.find((item) => item.id === itemId);
    if (!test) return;
    const target =
      amendmentParameter ||
      (test.result?.trim() ? "overall" : test.parameterResults[0]?.id);
    if (!target) return;
    setSubmittingAction(`amend:${itemId}`);
    try {
      const updated = await amendResult({
        requestNumber: selectedRequest.id,
        itemId,
        parameterId: target === "overall" ? undefined : target,
        correctedValue,
        reason: amendmentReason,
      });
      chooseRequest(updated);
      toast({
        title: "Result amendment recorded",
        description:
          "The original finalized value remains in the audit history.",
      });
    } catch (amendError) {
      toast({
        title: "Unable to amend result",
        description:
          amendError instanceof Error
            ? amendError.message
            : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSubmittingAction(null);
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              Today&apos;s Active Bench
            </h1>
            <p className="text-muted-foreground">
              Review today&apos;s requests, process authorized samples, and
              finalize results.
            </p>
          </div>
          <div className="flex gap-2">
            {isManager ? (
              <Button
                variant="outline"
                onClick={() => router.push("/laboratory/tests")}
              >
                Manage Test Catalog
              </Button>
            ) : null}
            <Button
              variant="outline"
              onClick={() => void refreshRequests()}
              disabled={requestsLoading}
            >
              {requestsLoading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-2 h-4 w-4" />
              )}
              Refresh
            </Button>
            <Button
              variant="outline"
              onClick={() => router.push("/laboratory/history")}
            >
              Lab History
            </Button>
            {canCreateOrder ? (
              <Button onClick={() => setCreateDialogOpen(true)}>
                <Plus className="mr-2 h-4 w-4" />
                New Request
              </Button>
            ) : null}
          </div>
        </div>

        <div
          className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
          role="group"
          aria-label="Today's laboratory request status"
        >
          {todayStatusTabs.map((tab) => (
            <Button
              key={tab.value}
              type="button"
              aria-pressed={statusFilter === tab.value}
              variant={statusFilter === tab.value ? "default" : "outline"}
              className="shrink-0"
              onClick={() => {
                setStatusFilter(tab.value);
                setCurrentPage(1);
              }}
            >
              {tab.label}
              <span className="ml-2 rounded-full bg-background/20 px-2 py-0.5 text-xs">
                {todayCounts[tab.count]}
              </span>
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap gap-3">
          <div className="relative min-w-64 flex-1">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-8"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search patient, request, or test (3+ characters)"
            />
          </div>
          <div className="flex items-center gap-1" aria-label="Payer filter">
            {(["all", "cash", "hmo"] as const).map((payer) => (
              <Button
                key={payer}
                type="button"
                size="sm"
                variant={payerFilter === payer ? "secondary" : "ghost"}
                aria-pressed={payerFilter === payer}
                onClick={() => {
                  setPayerFilter(payer);
                  setCurrentPage(1);
                }}
              >
                {payer === "all" ? "All" : payer.toUpperCase()}
              </Button>
            ))}
          </div>
        </div>

        <div className="grid gap-6 xl:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>Laboratory Requests</CardTitle>
              <CardDescription>
                {totalRequests} matching requests
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {requestsLoading ? (
                <p className="text-sm text-muted-foreground">
                  {hasLoadedRequests
                    ? "Refreshing requests…"
                    : "Loading requests…"}
                </p>
              ) : null}
              {requestError ? (
                <div className="space-y-2 text-sm text-destructive">
                  <p>{requestError}</p>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={requestsLoading}
                    onClick={() => void refreshRequests()}
                  >
                    {requestsLoading && (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    )}
                    {requestsLoading ? "Retrying..." : "Retry"}
                  </Button>
                </div>
              ) : null}
              {hasLoadedRequests && totalRequests === 0 && !requestError ? (
                <div className="py-8 text-center text-muted-foreground">
                  <ClipboardList className="mx-auto mb-2 h-12 w-12 opacity-30" />
                  <p>No laboratory requests match this view.</p>
                </div>
              ) : null}
              {!hasLoadedRequests && requestsLoading ? (
                <div className="space-y-3 py-2" aria-label="Loading requests">
                  {[0, 1, 2, 3, 4].map((item) => (
                    <div
                      key={item}
                      className="h-24 animate-pulse rounded-md bg-muted"
                    />
                  ))}
                </div>
              ) : null}
              {visibleRequests.map((request) => (
                <button
                  type="button"
                  key={request.id}
                  onClick={() => chooseRequest(request)}
                  className={`w-full rounded-md border p-4 text-left ${selectedRequest?.id === request.id ? "border-primary bg-primary/5" : "hover:bg-muted"}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold">{request.patientName}</span>
                    <Badge variant={requestStatusVariant(request.status)}>
                      {requestStatusLabel(request.status)}
                    </Badge>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {request.patientId} · {request.id} ·{" "}
                    {request.patientType.toUpperCase()}
                  </p>
                  {request.admissionNumber ? (
                    <Badge variant="outline">
                      INPATIENT · {request.admissionWard} / Bed{" "}
                      {request.admissionBed}
                    </Badge>
                  ) : null}
                  <p className="mt-1 text-sm">
                    {request.tests.map((test) => test.name).join(", ")}
                  </p>
                  {request.billId ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Bill {request.billId} · {request.billStatus}
                    </p>
                  ) : null}
                </button>
              ))}
              <div className="space-y-2 pt-2">
                <p className="text-xs text-muted-foreground">
                  Showing {totalRequests === 0 ? 0 : (currentPage - 1) * 5 + 1}–
                  {Math.min(currentPage * 5, totalRequests)} of {totalRequests}
                </p>
                <div className="flex items-center justify-between gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={currentPage === 1 || requestsLoading}
                    onClick={() => setCurrentPage((page) => page - 1)}
                  >
                    Previous
                  </Button>
                  <span className="text-xs">
                    Page {currentPage} of {pageCount}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={currentPage === pageCount || requestsLoading}
                    onClick={() => setCurrentPage((page) => page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="xl:col-span-2">
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {selectedRequest
                    ? `Request ${selectedRequest.id}`
                    : "Request Details"}
                </span>
                {selectedRequest ? (
                  <Badge variant={requestStatusVariant(selectedRequest.status)}>
                    {requestStatusLabel(selectedRequest.status)}
                  </Badge>
                ) : null}
              </CardTitle>
              <CardDescription>
                {selectedRequest
                  ? `${selectedRequest.patientName} · ${isDirectLabRequest(selectedRequest) ? "Walk-In / Direct Lab" : selectedRequest.doctorName} · ${selectedRequest.date}`
                  : "Select a laboratory request to review."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {!selectedRequest ? (
                <div className="py-12 text-center text-muted-foreground">
                  <FlaskConical className="mx-auto mb-2 h-12 w-12 opacity-30" />
                  <p>Request details and result entry will appear here.</p>
                </div>
              ) : (
                <>
                  {selectedRequest.patientPayConsent ? (
                    <div className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
                      <strong>Patient-pay conversion — consent recorded</strong>
                      <p>Reason: {selectedRequest.patientPayConsent.reason}</p>
                    </div>
                  ) : null}
                  {selectedRequest.notes ? (
                    <p className="text-sm">
                      <strong>Order notes:</strong> {selectedRequest.notes}
                    </p>
                  ) : null}
                  <div className="space-y-3">
                    {selectedRequest.tests.map((test) => {
                      const draft = resultDrafts[test.id] ?? {
                        value: "",
                        notes: "",
                        parameters: {},
                      };
                      const resultIsFinal = Boolean(test.resultFinalizedAt);
                      const hasOverallResult = Boolean(test.result?.trim());
                      const defaultAmendmentTarget = hasOverallResult
                        ? "overall"
                        : (test.parameterResults[0]?.id ?? "");
                      const selectedAmendmentTarget =
                        amendmentItem === test.id && amendmentParameter
                          ? amendmentParameter
                          : defaultAmendmentTarget;
                      const overallResultOptions =
                        test.ranges.length === 0
                          ? getLabResultOptions(test.name)
                          : undefined;
                      const selectedParameter = test.parameterResults.find(
                        (parameter) => parameter.id === selectedAmendmentTarget,
                      );
                      const amendmentResultOptions =
                        selectedAmendmentTarget === "overall"
                          ? overallResultOptions
                          : selectedParameter
                            ? getLabResultOptions(
                                test.name,
                                selectedParameter.name,
                                selectedParameter.normalRange,
                              )
                            : undefined;
                      const canEnter =
                        canPerformLabWork &&
                        selectedRequest.status === "in_progress" &&
                        (test.authorizationStatus === "approved" ||
                          test.authorizationStatus === "not_required");
                      return (
                        <div
                          key={test.id}
                          className="space-y-3 rounded-md border p-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <h3 className="font-semibold">{test.name}</h3>
                              <p className="text-sm text-muted-foreground">
                                {test.category} · ₦{test.price.toLocaleString()}
                              </p>
                            </div>
                            {selectedRequest.patientType === "hmo" ? (
                              <Badge
                                variant={
                                  test.authorizationStatus === "rejected"
                                    ? "destructive"
                                    : "outline"
                                }
                              >
                                Authorization{" "}
                                {test.authorizationStatus.replaceAll("_", " ")}
                              </Badge>
                            ) : null}
                          </div>
                          {test.patientPayConsent ? (
                            <div className="rounded border border-amber-500/50 bg-amber-500/10 p-2 text-sm">
                              <strong>
                                Patient-pay conversion — consent recorded
                              </strong>
                              <p>Reason: {test.patientPayConsent.reason}</p>
                            </div>
                          ) : null}
                          {test.authorizationStatus === "rejected" ? (
                            <p className="text-sm text-destructive">
                              {test.authorizationReason ||
                                "This test was not authorized."}{" "}
                              {test.rejectionResolution !== "unresolved"
                                ? `Resolution: ${test.rejectionResolution.replaceAll("_", " ")}.`
                                : ""}
                            </p>
                          ) : null}
                          {resultIsFinal ? (
                            <div className="space-y-2">
                              <p className="text-sm">
                                <strong>Finalized result:</strong>{" "}
                                {test.result || "—"}
                              </p>
                              {test.parameterResults.map((parameter) => (
                                <div
                                  key={parameter.id}
                                  className="rounded bg-muted/50 p-2 text-sm"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span>
                                      <strong>{parameter.name}:</strong>{" "}
                                      {parameter.result} {parameter.unit}{" "}
                                      <span className="text-muted-foreground">
                                        (reference: {parameter.normalRange})
                                      </span>
                                    </span>
                                    {parameter.isAbnormal ? (
                                      <Badge variant="destructive">
                                        Outside reference range
                                      </Badge>
                                    ) : null}
                                  </div>
                                  {parameter.amendments.length ? (
                                    <ul className="mt-1 list-inside list-disc text-xs text-muted-foreground">
                                      {parameter.amendments.map((amendment) => (
                                        <li key={amendment.id}>
                                          {amendment.previousValue} →{" "}
                                          {amendment.correctedValue};{" "}
                                          {amendment.reason} (
                                          {amendment.amendedBy})
                                        </li>
                                      ))}
                                    </ul>
                                  ) : null}
                                </div>
                              ))}
                              {test.amendments.map((amendment) => (
                                <p
                                  key={amendment.id}
                                  className="text-xs text-muted-foreground"
                                >
                                  Amended {amendment.previousValue} →{" "}
                                  {amendment.correctedValue}: {amendment.reason}{" "}
                                  ({amendment.amendedBy})
                                </p>
                              ))}
                              {user?.role === "lab" || isManager ? (
                                <div className="grid gap-2 rounded border border-dashed p-3 sm:grid-cols-2">
                                  <Label className="sm:col-span-2">
                                    Append correction
                                  </Label>
                                  <Select
                                    value={selectedAmendmentTarget}
                                    onValueChange={(value) => {
                                      setAmendmentItem(test.id);
                                      setAmendmentParameter(value);
                                      setCorrectedValue("");
                                      setAmendmentReason("");
                                    }}
                                    disabled={isSubmitting}
                                  >
                                    <SelectTrigger>
                                      <SelectValue placeholder="Select result field" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {hasOverallResult ? (
                                        <SelectItem value="overall">
                                          Overall result
                                        </SelectItem>
                                      ) : null}
                                      {test.parameterResults.map(
                                        (parameter) => (
                                          <SelectItem
                                            key={parameter.id}
                                            value={parameter.id}
                                          >
                                            {parameter.name}
                                          </SelectItem>
                                        ),
                                      )}
                                    </SelectContent>
                                  </Select>
                                  {amendmentResultOptions ? (
                                    <Select
                                      value={
                                        amendmentItem === test.id
                                          ? correctedValue
                                          : ""
                                      }
                                      onValueChange={(value) => {
                                        const changingTest =
                                          amendmentItem !== test.id;
                                        setAmendmentItem(test.id);
                                        if (changingTest) {
                                          setAmendmentParameter(
                                            defaultAmendmentTarget,
                                          );
                                          setAmendmentReason("");
                                        }
                                        setCorrectedValue(value);
                                      }}
                                      disabled={isSubmitting}
                                    >
                                      <SelectTrigger>
                                        <SelectValue placeholder="Choose corrected result" />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {amendmentResultOptions.map(
                                          (option) => (
                                            <SelectItem
                                              key={option}
                                              value={option}
                                            >
                                              {option}
                                            </SelectItem>
                                          ),
                                        )}
                                      </SelectContent>
                                    </Select>
                                  ) : (
                                    <Input
                                      disabled={isSubmitting}
                                      placeholder="Corrected value"
                                      value={
                                        amendmentItem === test.id
                                          ? correctedValue
                                          : ""
                                      }
                                      onChange={(event) => {
                                        const changingTest =
                                          amendmentItem !== test.id;
                                        setAmendmentItem(test.id);
                                        if (changingTest) {
                                          setAmendmentParameter(
                                            defaultAmendmentTarget,
                                          );
                                          setAmendmentReason("");
                                        }
                                        setCorrectedValue(event.target.value);
                                      }}
                                    />
                                  )}
                                  <Textarea
                                    disabled={isSubmitting}
                                    className="sm:col-span-2"
                                    placeholder="Reason for correction (required)"
                                    value={
                                      amendmentItem === test.id
                                        ? amendmentReason
                                        : ""
                                    }
                                    onChange={(event) => {
                                      const changingTest =
                                        amendmentItem !== test.id;
                                      setAmendmentItem(test.id);
                                      if (changingTest) {
                                        setAmendmentParameter(
                                          defaultAmendmentTarget,
                                        );
                                        setCorrectedValue("");
                                      }
                                      setAmendmentReason(event.target.value);
                                    }}
                                  />
                                  <Button
                                    className="sm:col-span-2"
                                    type="button"
                                    disabled={
                                      isSubmitting ||
                                      amendmentItem !== test.id ||
                                      amendmentReason.trim().length < 5 ||
                                      !correctedValue.trim()
                                    }
                                    onClick={() =>
                                      void submitAmendment(test.id)
                                    }
                                  >
                                    {submittingAction === `amend:${test.id}` ? (
                                      <Loader2
                                        className="mr-2 h-4 w-4 animate-spin"
                                        aria-hidden="true"
                                      />
                                    ) : null}
                                    {submittingAction === `amend:${test.id}`
                                      ? "Saving correction…"
                                      : "Add audited amendment"}
                                  </Button>
                                </div>
                              ) : null}
                            </div>
                          ) : canEnter ? (
                            <div className="space-y-3">
                              {test.ranges.length
                                ? test.ranges.map((range) => {
                                    const resultOptions = getLabResultOptions(
                                      test.name,
                                      range.name,
                                      range.normalRange,
                                    );
                                    const onValueChange = (value: string) =>
                                      setResultDrafts((current) => ({
                                        ...current,
                                        [test.id]: {
                                          ...draft,
                                          parameters: {
                                            ...draft.parameters,
                                            [range.name]: value,
                                          },
                                        },
                                      }));
                                    return (
                                      <div
                                        key={range.name}
                                        className="grid gap-2 sm:grid-cols-[1fr_2fr] sm:items-center"
                                      >
                                        <Label
                                          htmlFor={`${test.id}-${range.name}`}
                                        >
                                          {range.name}{" "}
                                          <span className="text-muted-foreground">
                                            ({range.normalRange}
                                            {range.unit ? ` ${range.unit}` : ""}
                                            )
                                          </span>
                                        </Label>
                                        {resultOptions ? (
                                          <Select
                                            value={
                                              draft.parameters[range.name] ?? ""
                                            }
                                            onValueChange={onValueChange}
                                            disabled={isSubmitting}
                                          >
                                            <SelectTrigger
                                              id={`${test.id}-${range.name}`}
                                            >
                                              <SelectValue placeholder="Select result" />
                                            </SelectTrigger>
                                            <SelectContent>
                                              {resultOptions.map((option) => (
                                                <SelectItem
                                                  key={option}
                                                  value={option}
                                                >
                                                  {option}
                                                </SelectItem>
                                              ))}
                                            </SelectContent>
                                          </Select>
                                        ) : (
                                          <Input
                                            id={`${test.id}-${range.name}`}
                                            disabled={isSubmitting}
                                            value={
                                              draft.parameters[range.name] ?? ""
                                            }
                                            onChange={(event) =>
                                              onValueChange(event.target.value)
                                            }
                                          />
                                        )}
                                      </div>
                                    );
                                  })
                                : null}
                              <div className="space-y-2">
                                <Label htmlFor={`result-${test.id}`}>
                                  Overall result{" "}
                                  {test.ranges.length
                                    ? "(optional summary)"
                                    : "*"}
                                </Label>
                                {overallResultOptions ? (
                                  <Select
                                    value={draft.value}
                                    onValueChange={(value) =>
                                      setResultDrafts((current) => ({
                                        ...current,
                                        [test.id]: { ...draft, value },
                                      }))
                                    }
                                    disabled={isSubmitting}
                                  >
                                    <SelectTrigger id={`result-${test.id}`}>
                                      <SelectValue placeholder="Select result" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {overallResultOptions.map((option) => (
                                        <SelectItem key={option} value={option}>
                                          {option}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                ) : (
                                  <Input
                                    id={`result-${test.id}`}
                                    disabled={isSubmitting}
                                    required={!test.ranges.length}
                                    value={draft.value}
                                    onChange={(event) =>
                                      setResultDrafts((current) => ({
                                        ...current,
                                        [test.id]: {
                                          ...draft,
                                          value: event.target.value,
                                        },
                                      }))
                                    }
                                  />
                                )}
                              </div>
                              <Textarea
                                disabled={isSubmitting}
                                placeholder={
                                  /\bmalaria\b/i.test(test.name)
                                    ? "Test-specific notes (e.g., species/density, if identified)"
                                    : "Test-specific notes"
                                }
                                value={draft.notes}
                                onChange={(event) =>
                                  setResultDrafts((current) => ({
                                    ...current,
                                    [test.id]: {
                                      ...draft,
                                      notes: event.target.value,
                                    },
                                  }))
                                }
                              />
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>

                  {canPerformLabWork &&
                  selectedRequest.status === "authorized" ? (
                    <Button
                      disabled={isSubmitting}
                      onClick={() => void beginWork()}
                    >
                      {submittingAction === "start-work" ? (
                        <Loader2
                          className="mr-2 h-4 w-4 animate-spin"
                          aria-hidden="true"
                        />
                      ) : null}
                      {submittingAction === "start-work"
                        ? "Starting work…"
                        : "Start laboratory work"}
                    </Button>
                  ) : null}
                  {canPerformLabWork &&
                  selectedRequest.status === "in_progress" ? (
                    <div className="space-y-3 border-t pt-4">
                      <div className="space-y-2">
                        <Label htmlFor="resultsNotes">
                          Request result notes
                        </Label>
                        <Textarea
                          id="resultsNotes"
                          disabled={isSubmitting}
                          value={resultNotes}
                          onChange={(event) =>
                            setResultNotes(event.target.value)
                          }
                        />
                      </div>
                      <Button
                        disabled={isSubmitting || approvedItems.length === 0}
                        onClick={() => void finalizeResults()}
                      >
                        {submittingAction === "finalize-results" ? (
                          <Loader2
                            className="mr-2 h-4 w-4 animate-spin"
                            aria-hidden="true"
                          />
                        ) : null}
                        {submittingAction === "finalize-results"
                          ? "Finalizing results…"
                          : isDirectLabRequest(selectedRequest)
                            ? "Finalize results"
                            : "Finalize results and return to doctor"}
                      </Button>
                    </div>
                  ) : null}
                  {selectedRequest.status === "awaiting_payment" ||
                  selectedRequest.status === "awaiting_authorization" ? (
                    <div
                      role="status"
                      className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm"
                    >
                      <strong>Sample processing is blocked.</strong>{" "}
                      {selectedRequest.status === "awaiting_payment"
                        ? `Cash Point payment is required${selectedRequest.billId ? ` for bill ${selectedRequest.billId}` : ""} before laboratory work can begin.`
                        : "HMO authorization is required before laboratory work can begin."}
                    </div>
                  ) : null}
                  {selectedRequest.status === "completed" ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-muted p-3 text-sm">
                      <div>
                        {isDirectLabRequest(selectedRequest) ? (
                          <>
                            <strong>
                              Finalized results are append-only and ready for
                              patient collection.
                            </strong>
                            <p>
                              Results finalized{" "}
                              {selectedRequest.completedAt
                                ? new Date(
                                    selectedRequest.completedAt,
                                  ).toLocaleString()
                                : ""}{" "}
                              by{" "}
                              {selectedRequest.completedBy ||
                                "laboratory staff"}
                              .
                            </p>
                          </>
                        ) : (
                          <p>
                            Results finalized{" "}
                            {selectedRequest.completedAt
                              ? new Date(
                                  selectedRequest.completedAt,
                                ).toLocaleString()
                              : ""}{" "}
                            by{" "}
                            {selectedRequest.completedBy || "laboratory staff"};
                            returned to the ordering doctor.
                          </p>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          try {
                            printLabReport(selectedRequest);
                          } catch (printError) {
                            toast({
                              title: "Unable to print report",
                              description:
                                printError instanceof Error
                                  ? printError.message
                                  : "Please allow pop-ups and try again.",
                              variant: "destructive",
                            });
                          }
                        }}
                      >
                        <Printer className="mr-2 h-4 w-4" />
                        Print Report
                      </Button>
                    </div>
                  ) : null}
                </>
              )}
            </CardContent>
          </Card>
        </div>

        <Dialog
          open={createDialogOpen}
          onOpenChange={(nextOpen) => {
            if (nextOpen || !isSubmitting) setCreateDialogOpen(nextOpen);
          }}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>New Laboratory Request</DialogTitle>
              <DialogDescription>
                Cash patient requests create a bill; HMO requests wait for
                pre-authorization.
              </DialogDescription>
            </DialogHeader>
            <fieldset
              disabled={isSubmitting}
              className="space-y-4 border-0 p-0"
            >
              <div className="space-y-2">
                <Label htmlFor="patientSearch">Find patient</Label>
                <Input
                  id="patientSearch"
                  value={
                    selectedPatient
                      ? `${selectedPatient.name} (${selectedPatient.id})`
                      : patientSearch
                  }
                  onChange={(event) => {
                    setSelectedPatient(null);
                    setPatientSearch(event.target.value);
                  }}
                  placeholder="Search by name, patient ID, or phone (3+ characters)"
                />
                {patientSearchLoading ? (
                  <p className="text-xs text-muted-foreground">
                    Searching patients…
                  </p>
                ) : null}
                {patientResults.length ? (
                  <div className="max-h-48 overflow-y-auto rounded-md border">
                    {patientResults.map((patient) => (
                      <button
                        key={patient.id}
                        type="button"
                        className="flex w-full items-center justify-between border-b p-3 text-left text-sm last:border-0 hover:bg-muted"
                        onClick={() => {
                          setSelectedPatient(patient);
                          setPatientSearch("");
                          setPatientResults([]);
                        }}
                      >
                        <span>
                          {patient.name} · {patient.id}
                        </span>
                        <Badge variant="outline">
                          {patient.patientType.toUpperCase()}
                        </Badge>
                      </button>
                    ))}
                  </div>
                ) : null}
                {debouncedPatientSearch.length >= 3 &&
                !patientSearchLoading &&
                patientResults.length === 0 &&
                !selectedPatient ? (
                  <p className="text-xs text-muted-foreground">
                    No matching patients found.
                  </p>
                ) : null}
                {selectedPatient ? (
                  <p className="text-sm">
                    Selected: <strong>{selectedPatient.name}</strong> ·{" "}
                    {selectedPatient.patientType.toUpperCase()}
                  </p>
                ) : null}
              </div>

              <section className="space-y-2">
                <Label>Tests</Label>
                {!testsLoaded ? (
                  <p className="text-sm text-muted-foreground">
                    Loading test catalog…
                  </p>
                ) : null}
                {activeTests.map((test) => (
                  <label
                    key={test.id}
                    className="flex items-center justify-between gap-3 rounded border p-3 text-sm"
                  >
                    <span className="flex items-center gap-2">
                      <Checkbox
                        checked={selectedTestIds.includes(test.id)}
                        onCheckedChange={(checked) =>
                          setSelectedTestIds((current) =>
                            checked === true
                              ? [...current, test.id]
                              : current.filter((id) => id !== test.id),
                          )
                        }
                      />
                      {test.name} · {test.category}
                    </span>
                    <span>₦{test.price.toLocaleString()}</span>
                  </label>
                ))}
              </section>
              <div className="space-y-2">
                <Label htmlFor="orderNotes">Clinical notes</Label>
                <Textarea
                  id="orderNotes"
                  value={orderNotes}
                  onChange={(event) => setOrderNotes(event.target.value)}
                />
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setCreateDialogOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  disabled={
                    isSubmitting ||
                    !selectedPatient ||
                    selectedTestIds.length === 0
                  }
                  onClick={() => void submitNewRequest()}
                >
                  {submittingAction === "create-request" ? (
                    <Loader2
                      className="mr-2 h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  ) : null}
                  {submittingAction === "create-request"
                    ? "Creating request…"
                    : "Create request"}
                </Button>
              </DialogFooter>
            </fieldset>
          </DialogContent>
        </Dialog>

        <Dialog open={printReportOpen} onOpenChange={setPrintReportOpen}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
            <DialogHeader data-print-hidden="true">
              <DialogTitle>Laboratory Result Report</DialogTitle>
              <DialogDescription>
                Print a clean result sheet for this finalized request.
              </DialogDescription>
            </DialogHeader>
            {selectedRequest && (
              <div className="space-y-6">
                <header className="border-b pb-4 text-center">
                  <h1 className="text-2xl font-bold">Hospital</h1>
                  <p className="text-sm text-muted-foreground">
                    Laboratory Result Report
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Request {selectedRequest.id}
                  </p>
                </header>

                <section className="grid gap-3 text-sm md:grid-cols-2">
                  <div>
                    <p>
                      <strong>Patient:</strong> {selectedRequest.patientName}
                    </p>
                    <p>
                      <strong>Patient ID:</strong> {selectedRequest.patientId}
                    </p>
                    <p>
                      <strong>DOB:</strong> {selectedRequest.patientDob}
                    </p>
                    <p>
                      <strong>Gender:</strong> {selectedRequest.patientGender}
                    </p>
                    <p>
                      <strong>Phone:</strong> {selectedRequest.patientPhone}
                    </p>
                  </div>
                  <div>
                    <p>
                      <strong>Requesting doctor:</strong>{" "}
                      {isDirectLabRequest(selectedRequest)
                        ? "None (Walk-In / Direct Lab)"
                        : selectedRequest.doctorName}
                    </p>
                    <p>
                      <strong>Requested by:</strong>{" "}
                      {selectedRequest.requestedBy}
                    </p>
                    <p>
                      <strong>Patient type:</strong>{" "}
                      {selectedRequest.patientType.toUpperCase()}
                    </p>
                    {selectedRequest.hmoProvider && (
                      <p>
                        <strong>HMO:</strong> {selectedRequest.hmoProvider}
                      </p>
                    )}
                    {selectedRequest.admissionNumber && (
                      <p>
                        <strong>Admission:</strong>{" "}
                        {selectedRequest.admissionNumber} ·{" "}
                        {selectedRequest.admissionWard} / Bed{" "}
                        {selectedRequest.admissionBed}
                      </p>
                    )}
                  </div>
                </section>

                <section className="grid gap-3 rounded border p-3 text-sm md:grid-cols-3">
                  <p>
                    <strong>Requested:</strong>
                    <br />
                    {new Date(selectedRequest.createdAt).toLocaleString()}
                  </p>
                  <p>
                    <strong>Sample collection / work started:</strong>
                    <br />
                    {selectedRequest.startedAt
                      ? new Date(selectedRequest.startedAt).toLocaleString()
                      : "—"}
                  </p>
                  <p>
                    <strong>Finalized:</strong>
                    <br />
                    {selectedRequest.completedAt
                      ? new Date(selectedRequest.completedAt).toLocaleString()
                      : "—"}
                  </p>
                </section>

                {selectedRequest.notes ? (
                  <p className="text-sm">
                    <strong>Request notes:</strong> {selectedRequest.notes}
                  </p>
                ) : null}
                <section className="space-y-5">
                  {selectedRequest.tests.map((test) => (
                    <div key={test.id} className="space-y-2">
                      <h2 className="font-semibold">{test.name}</h2>
                      {test.parameterResults.length > 0 ? (
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Parameter</TableHead>
                              <TableHead>Result</TableHead>
                              <TableHead>Reference</TableHead>
                              <TableHead>Flag</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {test.parameterResults.map((parameter) => (
                              <TableRow key={parameter.id}>
                                <TableCell>{parameter.name}</TableCell>
                                <TableCell>
                                  {parameter.result}
                                  {parameter.unit ? ` ${parameter.unit}` : ""}
                                </TableCell>
                                <TableCell>
                                  {parameter.normalRange}
                                  {parameter.unit ? ` ${parameter.unit}` : ""}
                                </TableCell>
                                <TableCell>
                                  {parameter.isAbnormal ? "Abnormal" : "Normal"}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      ) : (
                        <p className="rounded border p-3 text-sm">
                          <strong>Overall result:</strong> {test.result ?? "—"}
                        </p>
                      )}
                      {test.resultNotes && (
                        <p className="text-sm">
                          <strong>Notes:</strong> {test.resultNotes}
                        </p>
                      )}
                    </div>
                  ))}
                </section>
                {selectedRequest.results ? (
                  <p className="text-sm">
                    <strong>Final report notes:</strong>{" "}
                    {selectedRequest.results}
                  </p>
                ) : null}

                <section className="grid gap-4 border-t pt-4 text-sm md:grid-cols-2">
                  <div>
                    <p>
                      <strong>Technician / pathologist sign-off</strong>
                    </p>
                    <p>{selectedRequest.completedBy ?? "Laboratory staff"}</p>
                  </div>
                  <div>
                    <p>
                      <strong>Result entered by</strong>
                    </p>
                    <p>
                      {Array.from(
                        new Set(
                          selectedRequest.tests
                            .map((test) => test.resultEnteredBy)
                            .filter((name): name is string => Boolean(name)),
                        ),
                      ).join(", ") || "—"}
                    </p>
                  </div>
                </section>
              </div>
            )}
            <DialogFooter data-print-hidden="true">
              <Button
                variant="outline"
                onClick={() => setPrintReportOpen(false)}
              >
                Close
              </Button>
              <Button
                onClick={() => {
                  if (!selectedRequest) return;
                  try {
                    printLabReport(selectedRequest);
                  } catch (printError) {
                    toast({
                      title: "Unable to print report",
                      description:
                        printError instanceof Error
                          ? printError.message
                          : "Please allow pop-ups and try again.",
                      variant: "destructive",
                    });
                  }
                }}
              >
                <Printer className="mr-2 h-4 w-4" />
                Print Report
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </MainLayout>
  );
}
