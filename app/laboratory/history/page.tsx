"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Printer, Search } from "lucide-react";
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
import { useToast } from "@/components/ui/use-toast";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import { printLabReport } from "@/lib/client/print-lab-report";
import { useLaboratoryStore } from "@/lib/client/stores/laboratory-store";
import type {
  LabRequestDto,
  LabRequestFilters,
  LabRequestPage,
} from "@/lib/client/types/laboratory";

const pageSize = 5;

const statusOptions = [
  { value: "all", label: "All Statuses" },
  { value: "completed", label: "Completed" },
  { value: "paid_ready", label: "Ready for Work" },
  { value: "in_progress", label: "In Progress" },
  { value: "awaiting_payment", label: "Awaiting Payment / HMO" },
  { value: "cancelled", label: "Cancelled" },
] as const;

function localDateString(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function lastDaysRange(days: number) {
  const today = new Date();
  const from = new Date(today);
  from.setDate(from.getDate() - days + 1);
  return { from: localDateString(from), to: localDateString(today) };
}

function statusLabel(status: LabRequestDto["status"]) {
  if (status === "authorized") return "Ready for Work";
  if (status === "awaiting_authorization") return "Awaiting HMO";
  return status.replaceAll("_", " ");
}

function statusVariant(
  status: LabRequestDto["status"],
): "default" | "destructive" | "secondary" {
  if (status === "completed" || status === "in_progress") return "default";
  if (status === "authorization_denied" || status === "cancelled") {
    return "destructive";
  }
  return "secondary";
}

function isDirectLabRequest(request: LabRequestDto) {
  return !request.doctorId || request.routingTarget === "diagnostic_only";
}

export default function LaboratoryHistoryPage() {
  const router = useRouter();
  const { toast } = useToast();
  const loadRequests = useLaboratoryStore((state) => state.loadRequests);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedSearch(search);
  const [datePreset, setDatePreset] = useState<
    "last7" | "last30" | "all" | "custom"
  >("last30");
  const [dateFrom, setDateFrom] = useState(() => lastDaysRange(30).from);
  const [dateTo, setDateTo] = useState(() => lastDaysRange(30).to);
  const [status, setStatus] = useState<LabRequestFilters["status"]>("all");
  const [payer, setPayer] = useState<"all" | "cash" | "hmo">("all");
  const [page, setPage] = useState(1);
  const [pageData, setPageData] = useState<LabRequestPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedRequest, setSelectedRequest] = useState<LabRequestDto | null>(
    null,
  );

  const filters = useMemo<LabRequestFilters>(
    () => ({
      scope: "history",
      status,
      payer: payer === "all" ? undefined : payer,
      search:
        debouncedSearch.trim().length >= 3 ? debouncedSearch.trim() : undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      page,
      pageSize,
    }),
    [dateFrom, dateTo, debouncedSearch, page, payer, status],
  );
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void loadRequests(filters)
      .then((result) => {
        if (active) setPageData(result);
      })
      .catch((loadError) => {
        if (active) {
          const message =
            loadError instanceof Error
              ? loadError.message
              : "Unable to load laboratory history.";
          setError(message);
          toast({
            title: "Unable to load laboratory history",
            description: message,
            variant: "destructive",
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters, loadRequests, toast]);

  const requests = pageData?.requests ?? [];
  const total = pageData?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  function applyDatePreset(preset: "last7" | "last30" | "all") {
    setDatePreset(preset);
    setPage(1);
    if (preset === "all") {
      setDateFrom("");
      setDateTo("");
      return;
    }
    const range = lastDaysRange(preset === "last7" ? 7 : 30);
    setDateFrom(range.from);
    setDateTo(range.to);
  }

  async function retry() {
    setLoading(true);
    setError(null);
    try {
      setPageData(await loadRequests(filters, true));
    } catch (loadError) {
      const message =
        loadError instanceof Error
          ? loadError.message
          : "Unable to load laboratory history.";
      setError(message);
      toast({
        title: "Unable to load laboratory history",
        description: message,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Button
              type="button"
              variant="ghost"
              className="-ml-3 mb-2"
              onClick={() => router.push("/laboratory")}
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to Lab Workbench
            </Button>
            <h1 className="text-3xl font-bold tracking-tight">
              Laboratory History
            </h1>
            <p className="text-muted-foreground">
              Search and review archived laboratory requests and results.
            </p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Filter Archive</CardTitle>
            <CardDescription>
              Search by patient, request number, or ordered test. Search begins
              after three characters.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 lg:grid-cols-[minmax(16rem,1fr)_auto]">
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  className="pl-8"
                  value={search}
                  placeholder="Patient name, P-xxxx, LAB-REQ-xxx, or test"
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(1);
                  }}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={datePreset === "last7" ? "secondary" : "outline"}
                  onClick={() => applyDatePreset("last7")}
                >
                  Last 7 Days
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={datePreset === "last30" ? "secondary" : "outline"}
                  onClick={() => applyDatePreset("last30")}
                >
                  Last 30 Days
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={datePreset === "all" ? "secondary" : "outline"}
                  onClick={() => applyDatePreset("all")}
                >
                  All Time
                </Button>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="dateFrom">From Date</Label>
                <Input
                  id="dateFrom"
                  type="date"
                  value={dateFrom}
                  onChange={(event) => {
                    setDatePreset("custom");
                    setDateFrom(event.target.value);
                    setPage(1);
                  }}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="dateTo">To Date</Label>
                <Input
                  id="dateTo"
                  type="date"
                  value={dateTo}
                  onChange={(event) => {
                    setDatePreset("custom");
                    setDateTo(event.target.value);
                    setPage(1);
                  }}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="historyStatus">Status</Label>
                <Select
                  value={status}
                  onValueChange={(value) => {
                    setStatus(value as LabRequestFilters["status"]);
                    setPage(1);
                  }}
                >
                  <SelectTrigger id="historyStatus">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {statusOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">Payer:</span>
              {(["all", "cash", "hmo"] as const).map((value) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant={payer === value ? "secondary" : "ghost"}
                  aria-pressed={payer === value}
                  onClick={() => {
                    setPayer(value);
                    setPage(1);
                  }}
                >
                  {value === "all" ? "All" : value.toUpperCase()}
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Archived Requests</CardTitle>
            <CardDescription>
              {total} matching laboratory request{total === 1 ? "" : "s"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading && requests.length > 0 ? (
              <p className="mb-3 text-sm text-muted-foreground">
                Updating archive results…
              </p>
            ) : null}
            {loading && requests.length === 0 ? (
              <div
                className="space-y-3 py-2"
                aria-label="Loading laboratory history"
              >
                {[0, 1, 2, 3, 4].map((item) => (
                  <div
                    key={item}
                    className="h-12 animate-pulse rounded bg-muted"
                  />
                ))}
              </div>
            ) : error ? (
              <div className="space-y-3 py-4">
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void retry()}
                >
                  Retry
                </Button>
              </div>
            ) : total === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No laboratory requests match these filters.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date &amp; Time</TableHead>
                      <TableHead>Request #</TableHead>
                      <TableHead>Patient</TableHead>
                      <TableHead>Ordered Tests</TableHead>
                      <TableHead>Ordered By</TableHead>
                      <TableHead>Payer &amp; Bill</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {requests.map((request) => (
                      <TableRow key={request.id}>
                        <TableCell className="whitespace-nowrap">
                          {new Date(request.createdAt).toLocaleString()}
                        </TableCell>
                        <TableCell className="font-medium">
                          {request.id}
                        </TableCell>
                        <TableCell>
                          <span className="block font-medium">
                            {request.patientName}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {request.patientId}
                          </span>
                        </TableCell>
                        <TableCell className="min-w-48">
                          {request.tests.map((test) => test.name).join(", ")}
                        </TableCell>
                        <TableCell>
                          <span className="block">{request.requestedBy}</span>
                          <span className="text-xs text-muted-foreground">
                            {isDirectLabRequest(request)
                              ? "Walk-In / Direct Lab"
                              : request.doctorName}
                          </span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <span className="block">
                            {request.patientType.toUpperCase()}
                            {request.hmoProvider
                              ? ` · ${request.hmoProvider}`
                              : ""}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {request.billId
                              ? `${request.billId} · ${request.billStatus ?? "—"}`
                              : "No bill"}
                          </span>
                        </TableCell>
                        <TableCell>
                          <Badge variant={statusVariant(request.status)}>
                            {statusLabel(request.status)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedRequest(request)}
                          >
                            View / Print
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            <div className="mt-4 space-y-2">
              <p className="text-xs text-muted-foreground">
                Showing {total === 0 ? 0 : (page - 1) * pageSize + 1}–
                {Math.min(page * pageSize, total)} of {total}
              </p>
              <div className="flex items-center justify-between gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page === 1 || loading}
                  onClick={() => setPage((value) => value - 1)}
                >
                  Previous
                </Button>
                <span className="text-xs">
                  Page {page} of {pageCount}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page === pageCount || loading}
                  onClick={() => setPage((value) => value + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <Dialog
          open={selectedRequest !== null}
          onOpenChange={(open) => {
            if (!open) setSelectedRequest(null);
          }}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
            <DialogHeader data-print-hidden="true">
              <DialogTitle>Laboratory Result Detail</DialogTitle>
              <DialogDescription>
                Review request metadata and finalized laboratory results.
              </DialogDescription>
            </DialogHeader>
            {selectedRequest ? (
              <div className="space-y-6">
                <header className="border-b pb-4 text-center">
                  <h2 className="text-2xl font-bold">
                    Hospital Management System
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    Laboratory Result Report
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Request {selectedRequest.id}
                  </p>
                </header>

                <section className="grid gap-3 text-sm md:grid-cols-2">
                  <div className="space-y-1">
                    <p>
                      <strong>Patient:</strong> {selectedRequest.patientName}
                    </p>
                    <p>
                      <strong>Patient ID:</strong> {selectedRequest.patientId}
                    </p>
                    <p>
                      <strong>Date of birth:</strong>{" "}
                      {selectedRequest.patientDob}
                    </p>
                    <p>
                      <strong>Gender:</strong> {selectedRequest.patientGender}
                    </p>
                    <p>
                      <strong>Phone:</strong> {selectedRequest.patientPhone}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <p>
                      <strong>Request status:</strong>{" "}
                      {statusLabel(selectedRequest.status)}
                    </p>
                    <p>
                      <strong>Requested by:</strong>{" "}
                      {selectedRequest.requestedBy}
                    </p>
                    <p>
                      <strong>Requesting doctor:</strong>{" "}
                      {isDirectLabRequest(selectedRequest)
                        ? "None (Walk-In / Direct Lab)"
                        : selectedRequest.doctorName}
                    </p>
                    <p>
                      <strong>Payer:</strong>{" "}
                      {selectedRequest.patientType.toUpperCase()}
                      {selectedRequest.hmoProvider
                        ? ` · ${selectedRequest.hmoProvider}`
                        : ""}
                    </p>
                    <p>
                      <strong>Bill:</strong> {selectedRequest.billId ?? "—"}
                      {selectedRequest.billStatus
                        ? ` · ${selectedRequest.billStatus}`
                        : ""}
                    </p>
                    {selectedRequest.admissionNumber ? (
                      <p>
                        <strong>Admission:</strong>{" "}
                        {selectedRequest.admissionNumber} ·{" "}
                        {selectedRequest.admissionWard ?? "Ward not set"} / Bed{" "}
                        {selectedRequest.admissionBed ?? "—"}
                      </p>
                    ) : null}
                  </div>
                </section>

                <section className="grid gap-3 rounded border p-3 text-sm md:grid-cols-3">
                  <p>
                    <strong>Requested:</strong>
                    <br />
                    {new Date(selectedRequest.createdAt).toLocaleString()}
                  </p>
                  <p>
                    <strong>Work started:</strong>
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
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="font-semibold">{test.name}</h3>
                          <p className="text-sm text-muted-foreground">
                            {test.category}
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
                            {test.authorizationStatus.replaceAll("_", " ")}
                          </Badge>
                        ) : null}
                      </div>
                      {test.parameterResults.length > 0 ? (
                        <div className="overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Result</TableHead>
                                <TableHead>Value</TableHead>
                                <TableHead>Unit</TableHead>
                                <TableHead>Reference Range</TableHead>
                                <TableHead>Flag</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {test.parameterResults.map((parameter) => (
                                <TableRow key={parameter.id}>
                                  <TableCell>{parameter.name}</TableCell>
                                  <TableCell>
                                    {parameter.result || "—"}
                                  </TableCell>
                                  <TableCell>{parameter.unit ?? "—"}</TableCell>
                                  <TableCell>
                                    {parameter.normalRange || "—"}
                                  </TableCell>
                                  <TableCell>
                                    {parameter.isAbnormal ? (
                                      <Badge variant="destructive">
                                        Abnormal
                                      </Badge>
                                    ) : (
                                      <Badge variant="secondary">Normal</Badge>
                                    )}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      ) : (
                        <p className="rounded border p-3 text-sm">
                          <strong>Overall result:</strong> {test.result ?? "—"}
                        </p>
                      )}
                      {test.resultNotes ? (
                        <p className="text-sm">
                          <strong>Test notes:</strong> {test.resultNotes}
                        </p>
                      ) : null}
                      <p className="text-xs text-muted-foreground">
                        Result entered by {test.resultEnteredBy ?? "—"}
                        {test.resultFinalizedAt
                          ? ` · ${new Date(test.resultFinalizedAt).toLocaleString()}`
                          : ""}
                      </p>
                      {test.amendments.map((amendment) => (
                        <p
                          key={amendment.id}
                          className="text-xs text-muted-foreground"
                        >
                          Amendment: {amendment.previousValue} →{" "}
                          {amendment.correctedValue}; {amendment.reason} (
                          {amendment.amendedBy})
                        </p>
                      ))}
                      {test.parameterResults.flatMap((parameter) =>
                        parameter.amendments.map((amendment) => (
                          <p
                            key={amendment.id}
                            className="text-xs text-muted-foreground"
                          >
                            {parameter.name} amendment:{" "}
                            {amendment.previousValue} →{" "}
                            {amendment.correctedValue}; {amendment.reason} (
                            {amendment.amendedBy})
                          </p>
                        )),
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
                <section className="border-t pt-4 text-sm">
                  <p>
                    <strong>Finalizing staff:</strong>{" "}
                    {selectedRequest.completedBy ?? "—"}
                  </p>
                </section>
              </div>
            ) : null}
            <DialogFooter data-print-hidden="true">
              <Button
                type="button"
                variant="outline"
                onClick={() => setSelectedRequest(null)}
              >
                Close
              </Button>
              <Button
                type="button"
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
