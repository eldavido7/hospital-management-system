"use client";

import type React from "react";
import { useState, useEffect, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { MainLayout } from "@/components/layout/main-layout";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/use-toast";
import {
  ArrowLeft,
  CreditCard,
  Loader2,
  Printer,
  Receipt,
  Search,
  X,
} from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useBillingStore } from "@/lib/client/stores/billing-store";
import { PageLoading } from "@/components/ui/page-loading";
import { Toaster } from "@/components/ui/toaster";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

export default function BillingPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittingAction, setSubmittingAction] = useState<"payment" | "cancel" | "exit" | null>(null);
  const [selectedBill, setSelectedBill] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearchTerm = useDebouncedSearch(searchTerm);
  const [paymentMethod, setPaymentMethod] = useState<
    "cash" | "card" | "transfer" | "balance"
  >("cash");
  const [dosePaymentMode, setDosePaymentMode] = useState<"all" | "doses">("all");
  const [dosePayments, setDosePayments] = useState<Record<string, string>>({});
  const [paymentReference, setPaymentReference] = useState("");
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [patientLeftDialogOpen, setPatientLeftDialogOpen] = useState(false);
  const [patientLeftReason, setPatientLeftReason] = useState(
    "Patient left before completion - unused paid items credited to balance",
  );
  const [searchSuggestions, setSearchSuggestions] = useState<string[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage] = useState(5);

  const bills = useBillingStore((state) => state.bills);
  const pendingBills = useBillingStore((state) => state.pendingBills);
  const todaysPaidBills = useBillingStore((state) => state.paidTodayBills);
  const cancelledBills = useBillingStore((state) => state.cancelledBills);
  const dashboardLoaded = useBillingStore((state) => state.dashboardLoaded);
  const billingLoading = useBillingStore((state) => state.isLoading);
  const billingError = useBillingStore((state) => state.error);
  const account = useBillingStore((state) => state.account);
  const accountLoadingPatient = useBillingStore(
    (state) => state.accountLoadingPatient,
  );
  const getBillById = useBillingStore((state) => state.getBillById);
  const loadDashboard = useBillingStore((state) => state.loadDashboard);
  const loadBill = useBillingStore((state) => state.loadBill);
  const loadAccount = useBillingStore((state) => state.loadAccount);
  const payBill = useBillingStore((state) => state.payBill);
  const cancelBill = useBillingStore((state) => state.cancelBill);
  const closeVisitForPatientExit = useBillingStore((state) => state.closeVisitForPatientExit);
  const inpatientAdmissions = useBillingStore((state) => state.inpatientAdmissions);
  const inpatientAdmissionsLoaded = useBillingStore((state) => state.inpatientAdmissionsLoaded);
  const loadInpatientAdmissions = useBillingStore((state) => state.loadInpatientAdmissions);
  const recordInpatientPayment = useBillingStore((state) => state.recordInpatientPayment);
  const [admissionAmounts, setAdmissionAmounts] = useState<Record<string, string>>({});
  const [admissionActions, setAdmissionActions] = useState<Record<string, "deposit" | "interim">>({});
  const [admissionSearch, setAdmissionSearch] = useState("");
  const filteredInpatientAdmissions = useMemo(() => {
    const query = admissionSearch.trim().toLowerCase();
    if (!query) return inpatientAdmissions;
    return inpatientAdmissions.filter((admission) =>
      [admission.patientName, admission.patientId, admission.admissionNumber, admission.status]
        .some((value) => value.toLowerCase().includes(query)),
    );
  }, [admissionSearch, inpatientAdmissions]);

  useEffect(() => {
    if (!debouncedSearchTerm) {
      setSearchSuggestions([]);
      return;
    }
    const suggestions = bills
      .filter((bill) =>
        [bill.patientName, bill.patientId, bill.id].some((value) =>
          value.toLowerCase().includes(debouncedSearchTerm.toLowerCase()),
        ),
      )
      .map((bill) => bill.id)
      .slice(0, 5);
    setSearchSuggestions(suggestions);
  }, [bills, debouncedSearchTerm]);

  useEffect(() => {
    if (dashboardLoaded) return;
    let active = true;
    void loadDashboard().catch((error) => { if (active) toast({ title: "Unable to load billing dashboard", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" }); });
    return () => { active = false; };
  }, [dashboardLoaded, loadDashboard, toast]);

  useEffect(() => {
    if (inpatientAdmissionsLoaded) return;
    void loadInpatientAdmissions().catch((error) =>
      toast({ title: "Unable to load inpatient admissions", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" }),
    );
  }, [inpatientAdmissionsLoaded, loadInpatientAdmissions, toast]);

  useEffect(() => {
    const billId = searchParams.get("billId");
    if (billId) {
      const cachedBill = getBillById(billId);
      if (cachedBill) {
        setSelectedBill(billId);
        setPaymentReference("");
        setDosePayments({});
        setDosePaymentMode("all");
      } else if (dashboardLoaded) {
        loadBill(billId)
          .then(() => setSelectedBill(billId))
          .catch((error) => toast({ title: "Unable to load bill", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" }));
      }
    }
  }, [searchParams, bills, dashboardLoaded, getBillById, loadBill, toast]);

  const selectedBillData = selectedBill ? getBillById(selectedBill) : undefined;
  useEffect(() => {
    if (selectedBillData?.canUseAccountBalance) {
      loadAccount(selectedBillData.patientId).catch((error) => toast({ title: "Unable to load patient account", description: error instanceof Error ? error.message : "Reload the patient's account and retry.", variant: "destructive" }));
    }
  }, [selectedBillData?.patientId, selectedBillData?.canUseAccountBalance, loadAccount, toast]);
  useEffect(() => {
    if (!selectedBillData?.canUseAccountBalance && paymentMethod === "balance") {
      setPaymentMethod("cash");
    }
  }, [paymentMethod, selectedBillData?.canUseAccountBalance]);
  const currentPatient =
    selectedBillData?.canUseAccountBalance
      ? {
          patientType: selectedBillData.patientType,
          balance:
            account?.patientNumber === selectedBillData.patientId
              ? account.balance
              : 0,
        }
      : null;
  const partialPaymentAmount = selectedBillData?.doseItems.reduce((sum, item) => {
    const doses = Number(dosePayments[item.id] ?? 0);
    const itemAmount = Number.isInteger(doses) && doses > 0
      ? item.additionalDoseAmount * doses + (item.dosesPaid === 0 ? item.firstDoseAmount - item.additionalDoseAmount : 0)
      : 0;
    return sum + Math.round((itemAmount + Number.EPSILON) * 100) / 100;
  }, 0) ?? 0;
  const invalidDoseAllocation = dosePaymentMode === "doses" && !!selectedBillData?.doseItems.some((item) => {
    const rawDoses = dosePayments[item.id] ?? "0";
    const doses = Number(rawDoses);
    return !Number.isInteger(doses) || doses < 0 || doses > item.dosesOrdered - item.dosesPaid;
  });
  const selectedPaymentAmount = dosePaymentMode === "doses"
    ? partialPaymentAmount
    : paymentMethod === "balance"
      ? Math.min(selectedBillData?.balanceDue ?? 0, currentPatient?.balance ?? 0)
      : (selectedBillData?.balanceDue ?? 0);
  const accountReady =
    !!selectedBillData && account?.patientNumber === selectedBillData.patientId;

  // Pagination functions
  const paginateBills = (billList: string[]) => {
    const filtered = filteredBills(billList);
    const indexOfLastItem = currentPage * itemsPerPage;
    const indexOfFirstItem = indexOfLastItem - itemsPerPage;
    return filtered.slice(indexOfFirstItem, indexOfLastItem);
  };

  const getTotalPages = (billList: string[]) => {
    return Math.ceil(filteredBills(billList).length / itemsPerPage);
  };

  // Pagination component
  const PaginationControls = ({ bills }: { bills: string[] }) => {
    const totalPages = getTotalPages(bills);

    if (totalPages <= 1) return null;

    return (
      <div className="flex justify-center mt-4">
        <div className="flex space-x-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
            disabled={currentPage === 1}
          >
            Previous
          </Button>

          {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => (
            <Button
              key={page}
              variant={currentPage === page ? "default" : "outline"}
              size="sm"
              onClick={() => setCurrentPage(page)}
            >
              {page}
            </Button>
          ))}

          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setCurrentPage((prev) => Math.min(prev + 1, totalPages))
            }
            disabled={currentPage === totalPages}
          >
            Next
          </Button>
        </div>
      </div>
    );
  };

  const handleViewBill = (billId: string) => {
    setSelectedBill(billId);
    setPaymentReference("");
    setDosePayments({});
    setDosePaymentMode("all");
  };

  const handleProcessPayment = async () => {
    if (!selectedBill) return;
    if (
      paymentMethod !== "cash" &&
      paymentMethod !== "balance" &&
      !paymentReference.trim()
    ) {
      toast({
        title: "Payment reference required",
        description: "Enter the reference from the external POS or transfer.",
        variant: "destructive",
      });
      return;
    }
    setIsSubmitting(true);
    setSubmittingAction("payment");
    try {
      const selectedDoseAllocations = dosePaymentMode === "doses"
        ? Object.entries(dosePayments).map(([itemId, value]) => ({ itemId, doses: Number(value) })).filter((item) => Number.isInteger(item.doses) && item.doses > 0)
        : undefined;
      if (dosePaymentMode === "doses" && !selectedDoseAllocations?.length) {
        toast({ title: "Select doses to pay for", description: "Choose at least one unpaid dose before processing this payment.", variant: "destructive" });
        setIsSubmitting(false);
        return;
      }
      if (invalidDoseAllocation || (paymentMethod === "balance" && (!accountReady || selectedPaymentAmount <= 0 || (currentPatient?.balance ?? 0) < selectedPaymentAmount))) {
        toast({ title: "Payment amount is not available", description: "Review the selected doses and the available patient account balance.", variant: "destructive" });
        setIsSubmitting(false);
        return;
      }
      const paid = await payBill(
        selectedBill,
        paymentMethod,
        paymentReference.trim() || undefined,
        selectedDoseAllocations,
      );
      setPaymentReference("");
      toast({
        title: paid.status === "paid"
          ? "Bill fully paid"
          : paymentMethod === "balance"
            ? "Account balance applied"
            : "Dose payment recorded",
        description: paid.status === "paid"
          ? `Receipt ${paid.receiptNumber ?? paid.id} generated.`
          : `₦${paid.lastPaymentAmount.toLocaleString()} recorded; ₦${paid.balanceDue.toLocaleString()} remains on ${paid.id}.`,
      });
      if (paid.canUseAccountBalance) {
        try {
          await loadAccount(paid.patientId, true);
        } catch (error) {
          toast({
            title: "Payment recorded, but balance could not refresh",
            description: error instanceof Error ? error.message : "Reload the patient's account before the next payment.",
            variant: "destructive",
          });
        }
      }
      setDosePayments({});
      setDosePaymentMode("all");
    } catch (error) {
      toast({
        title: "Payment processing failed",
        description:
          error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
      setSubmittingAction(null);
    }
  };

  const handleCancelBill = async () => {
    if (!selectedBill) return;
    setCancelDialogOpen(true);
  };

  const submitCancelBill = async () => {
    if (!selectedBill || !cancelReason.trim()) return;
    setIsSubmitting(true);
    setSubmittingAction("cancel");
    try {
      const cancelled = await cancelBill(selectedBill, cancelReason.trim());
      toast({
        title: "Bill cancelled",
        description: `Bill #${cancelled.id} has been cancelled.`,
      });
      setCancelDialogOpen(false);
      setCancelReason("");
    } catch (error) {
      toast({
        title: "Failed to cancel bill",
        description:
          error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
      setSubmittingAction(null);
    }
  };

  const handlePatientLeft = async () => {
    if (!selectedBillData?.visitNumber) return;
    setPatientLeftDialogOpen(true);
  };

  const submitPatientLeft = async () => {
    if (!selectedBillData?.visitNumber || !patientLeftReason.trim()) return;
    setIsSubmitting(true);
    setSubmittingAction("exit");
    try {
      const result = await closeVisitForPatientExit(
        selectedBillData.visitNumber,
        patientLeftReason.trim(),
      );
      setSelectedBill(null);
      setPatientLeftDialogOpen(false);
      toast({
        title: result.status === "completed" ? "Visit closed" : "Visit cancelled",
        description: result.creditedAmount > 0
          ? `₦${result.creditedAmount.toLocaleString()} was credited to ${result.patientNumber}'s balance.`
          : `No unused paid items were eligible for balance credit.`,
      });
      try {
        await loadDashboard(true);
      } catch (error) {
        toast({
          title: "Visit closed, but billing could not refresh",
          description: error instanceof Error ? error.message : "Refresh the page to see the updated bill status.",
          variant: "destructive",
        });
      }
    } catch (error) {
      toast({
        title: "Unable to close visit",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
      setSubmittingAction(null);
    }
  };

  const handlePrintReceipt = () => {
    window.print();
  };

  // Get bill IDs for each category
  const pendingBillIds = pendingBills.map((bill) => bill.id);
  const todaysPaidBillIds = todaysPaidBills.map((bill) => bill.id);
  const cancelledBillIds = cancelledBills.map((bill) => bill.id);

  const filteredBills = (billIds: string[]) => {
    if (!debouncedSearchTerm) return billIds;

    return billIds.filter((id) => {
      const bill = getBillById(id);
      if (!bill) return false;

      return (
        bill.patientName
          .toLowerCase()
          .includes(debouncedSearchTerm.toLowerCase()) ||
        bill.patientId
          .toLowerCase()
          .includes(debouncedSearchTerm.toLowerCase()) ||
        bill.id.toLowerCase().includes(debouncedSearchTerm.toLowerCase())
      );
    });
  };

  // Reset pagination when tab changes
  const handleTabChange = (value: string) => {
    setCurrentPage(1);
  };

  // Updated search input handler
  const handleSearchInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchTerm(e.target.value);
    setSearchSuggestions([]);
    setCurrentPage(1);
  };

  // Handle selecting a suggestion
  const handleSelectSuggestion = (billId: string) => {
    const bill = getBillById(billId);
    if (bill) {
      setSearchTerm(bill.patientName);
      setSearchSuggestions([]);
      // Focus on the selected bill
      setSelectedBill(billId);
    }
  };

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              Billing & Payments
            </h1>
            <p className="text-muted-foreground">
              Process payments and manage billing
            </p>
          </div>
          <div className="flex space-x-2">
            <Button variant="outline" onClick={() => router.push("/dashboard")}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to Dashboard
            </Button>
            <Button onClick={() => router.push("/billing/payment-history")}>
              Payment History
            </Button>
            <Button onClick={() => router.push("/billing/deposit")}>
              <CreditCard className="h-5 w-5" />
              <span>Make Deposit</span>
            </Button>
          </div>
        </div>

        <div className="flex w-full mb-4">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Search by patient name or ID..."
              className="pl-8"
              value={searchTerm}
              onChange={handleSearchInputChange}
            />

            {searchSuggestions.length > 0 && (
              <div className="absolute z-10 w-full mt-1 bg-white border rounded-md shadow-lg max-h-60 overflow-auto">
                {searchSuggestions.map((billId) => {
                  const bill = getBillById(billId);
                  if (!bill) return null;
                  return (
                    <div
                      key={billId}
                      className="px-4 py-2 hover:bg-gray-100 cursor-pointer"
                      onClick={() => handleSelectSuggestion(billId)}
                    >
                      <div className="font-medium">{bill.patientName}</div>
                      <div className="text-sm text-muted-foreground">
                        ID: {bill.patientId} • Bill: {bill.id}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

      {!dashboardLoaded ? (
        billingLoading ? <PageLoading label="Loading bills and payments..." /> : <div className="space-y-3 rounded-lg border p-6"><p role="alert" className="text-destructive">{billingError || "Billing data did not finish loading."}</p><Button variant="outline" onClick={() => void loadDashboard(true).catch((error) => toast({ title: "Unable to load billing dashboard", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" }))} disabled={billingLoading}>{billingLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Retry</Button></div>
      ) : <Tabs
              onValueChange={handleTabChange}
              defaultValue="pending"
              className="w-full"
            >
              <div className="mb-4 w-full">
              <TabsList className="flex h-auto w-fit max-w-full flex-wrap items-center justify-start gap-1 rounded-md p-1">
                <TabsTrigger value="pending" className="shrink-0 whitespace-nowrap px-3 py-1.5">Pending</TabsTrigger>
                <TabsTrigger value="paid" className="shrink-0 whitespace-nowrap px-3 py-1.5">Today's Paid</TabsTrigger>
                <TabsTrigger value="cancelled" className="shrink-0 whitespace-nowrap px-3 py-1.5">Cancelled</TabsTrigger>
                <TabsTrigger value="admissions" className="shrink-0 whitespace-nowrap px-3 py-1.5">Pending Admission Deposits</TabsTrigger>
              </TabsList>
              </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="lg:col-span-1">
              <TabsContent value="pending" className="space-y-4 mt-4">
                {filteredBills(pendingBillIds).length === 0 ? (
                  <Card>
                    <CardContent className="pt-6 text-center text-muted-foreground">
                      No pending bills
                    </CardContent>
                  </Card>
                ) : (
                  <>
                    {paginateBills(pendingBillIds).map((billId) => {
                      const bill = getBillById(billId);
                      if (!bill) return null;
                      return (
                        <Card key={billId}>
                          <CardContent className="pt-6">
                            <div className="flex justify-between items-start mb-2">
                              <div>
                                <h3 className="font-semibold text-lg">
                                  {bill.patientName}
                                </h3>
                                <p className="text-sm text-muted-foreground">
                                  ID: {bill.patientId} • Bill: {bill.id}
                                </p>
                              </div>
                              <Badge
                                variant="outline"
                                className="capitalize bg-blue-50 text-blue-800"
                              >
                                {bill.type}
                              </Badge>
                              {bill.patientType === "hmo" && bill.hmoCoverageMode && bill.balanceDue > 0 && <Badge variant="outline" className="bg-amber-50 text-amber-800">{bill.hmoCoveredAmount > 0 ? "HMO Co-Pay" : "Uncovered Balance"}</Badge>}
                            </div>
                            <p className="text-sm mb-1">Date: {bill.date}</p>
                            {bill.patientType === "hmo" && bill.hmoCoverageMode && <div className="mb-2 rounded bg-blue-50 p-2 text-sm text-blue-950">
                              <p>Gross bill: ₦{bill.total.toLocaleString()}</p>
                              <p>HMO covered: ₦{bill.hmoCoveredAmount.toLocaleString()}{bill.hmoAuthorizationCode ? ` · Auth #${bill.hmoAuthorizationCode}` : ""}</p>
                              <p>Patient payable: ₦{bill.patientShareAmount.toLocaleString()}</p>
                              {bill.paidAmount > 0 && <p>Already paid: ₦{bill.paidAmount.toLocaleString()}</p>}
                            </div>}
                            <p className="text-sm mb-1">Balance due: ₦{bill.balanceDue.toLocaleString()}</p>
                            {bill.paidAmount > 0 && <p className="text-sm mb-3">Paid so far: ₦{bill.paidAmount.toLocaleString()}</p>}
                            <Button
                              className="w-full"
                              onClick={() => handleViewBill(billId)}
                            >
                              Process Payment
                            </Button>
                          </CardContent>
                        </Card>
                      );
                    })}
                    <PaginationControls bills={pendingBillIds} />
                  </>
                )}
              </TabsContent>

              <TabsContent value="paid" className="space-y-4 mt-4">
                {filteredBills(todaysPaidBillIds).length === 0 ? (
                  <Card>
                    <CardContent className="pt-6 text-center text-muted-foreground">
                      No paid bills today
                    </CardContent>
                  </Card>
                ) : (
                  <>
                    {paginateBills(todaysPaidBillIds).map((billId) => {
                      const bill = getBillById(billId);
                      if (!bill) return null;
                      return (
                        <Card key={billId}>
                          <CardContent className="pt-6">
                            <div className="flex justify-between items-start mb-2">
                              <div>
                                <h3 className="font-semibold text-lg">
                                  {bill.patientName}
                                </h3>
                                <p className="text-sm text-muted-foreground">
                                  ID: {bill.patientId} • Receipt: {bill.id}
                                </p>
                              </div>
                              <Badge
                                variant="outline"
                                className="bg-green-50 text-green-800"
                              >
                                Paid
                              </Badge>
                            </div>
                            <p className="text-sm mb-1">
                              Date: {bill.paymentDate}
                            </p>
                            <p className="text-sm mb-1">
                              Amount: ₦{bill.total.toLocaleString()}
                            </p>
                            <p className="text-sm mb-1 capitalize">
                              Method: {bill.paymentMethod}
                            </p>
                            <p className="text-sm mb-3">
                              Processed by: {bill.processedBy}
                            </p>
                            <Button
                              className="w-full"
                              variant="outline"
                              onClick={() => handleViewBill(billId)}
                            >
                              View Receipt
                            </Button>
                          </CardContent>
                        </Card>
                      );
                    })}
                    <PaginationControls bills={todaysPaidBillIds} />
                  </>
                )}
              </TabsContent>

              <TabsContent value="cancelled" className="space-y-4 mt-4">
                {filteredBills(cancelledBillIds).length === 0 ? (
                  <Card>
                    <CardContent className="pt-6 text-center text-muted-foreground">
                      No cancelled bills
                    </CardContent>
                  </Card>
                ) : (
                  <>
                    {paginateBills(cancelledBillIds).map((billId) => {
                      const bill = getBillById(billId);
                      if (!bill) return null;
                      return (
                        <Card key={billId}>
                          <CardContent className="pt-6">
                            <div className="flex justify-between items-start mb-2">
                              <div>
                                <h3 className="font-semibold text-lg">
                                  {bill.patientName}
                                </h3>
                                <p className="text-sm text-muted-foreground">
                                  ID: {bill.patientId} • Bill: {bill.id}
                                </p>
                              </div>
                              <Badge
                                variant="outline"
                                className="bg-red-50 text-red-800"
                              >
                                Cancelled
                              </Badge>
                            </div>
                            <p className="text-sm mb-1">Date: {bill.date}</p>
                            <p className="text-sm mb-3">
                              Amount: ₦{bill.total.toLocaleString()}
                            </p>
                            <Button
                              className="w-full"
                              variant="outline"
                              onClick={() => handleViewBill(billId)}
                            >
                              View Details
                            </Button>
                          </CardContent>
                        </Card>
                      );
                    })}
                    <PaginationControls bills={cancelledBillIds} />
                  </>
                )}
              </TabsContent>
              <TabsContent value="admissions" className="space-y-4 mt-4">
                <div className="relative">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input className="pl-8" value={admissionSearch} onChange={(event) => setAdmissionSearch(event.target.value)} placeholder="Search inpatient deposit by patient, ID, admission, or status" />
                </div>
                {filteredInpatientAdmissions.length === 0 ? (
                  <Card><CardContent className="pt-6 text-center text-muted-foreground">No active cash admission deposits or interim payments are pending.</CardContent></Card>
                ) : filteredInpatientAdmissions.map((admission) => (
                  <Card key={admission.admissionNumber}>
                    <CardContent className="space-y-3 pt-6">
                      <div className="flex justify-between gap-2">
                        <div>
                          <h3 className="font-semibold">{admission.patientName}</h3>
                          <p className="text-sm text-muted-foreground">{admission.patientId} · {admission.wardName} / Bed {admission.bedNumber}</p>
                        </div>
                        <Badge variant="outline">{admission.status === "discharge_initiated" ? "Discharge pending" : "Admitted"}</Badge>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-sm">
                        <div><span className="text-muted-foreground">Accrued So Far</span><strong className="block">₦{admission.accruedSoFar.toLocaleString()}</strong></div>
                        <div><span className="text-muted-foreground">Bill Payments</span><strong className="block">₦{(admission.billPayments ?? admission.totalPayments - admission.deposits).toLocaleString()}</strong></div>
                        <div><span className="text-muted-foreground">Admission Deposit</span><strong className="block">₦{(admission.admissionDeposits ?? admission.deposits).toLocaleString()}</strong></div>
                        <div><span className="text-muted-foreground">Patient Wallet Balance</span><strong className="block">₦{(admission.walletBalance ?? 0).toLocaleString()}</strong></div>
                        <div><span className="text-muted-foreground">Total Deposits / Payments</span><strong className="block">₦{admission.totalPayments.toLocaleString()}</strong></div>
                        <div className="col-span-2"><span className="text-muted-foreground">Estimated Balance Due</span><strong className="block">₦{admission.estimatedBalanceDue.toLocaleString()}</strong></div>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-[minmax(180px,1.4fr)_minmax(120px,.7fr)_auto] sm:items-center">
                        <Select value={admissionActions[admission.admissionNumber] ?? "deposit"} onValueChange={(value) => setAdmissionActions((current) => ({ ...current, [admission.admissionNumber]: value as "deposit" | "interim" }))}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="deposit">Deposit</SelectItem>
                            <SelectItem value="interim">Interim Pay</SelectItem>
                          </SelectContent>
                        </Select>
                        <Input type="number" min="1" step="0.01" placeholder="Amount" value={admissionAmounts[admission.admissionNumber] ?? ""} onChange={(event) => setAdmissionAmounts((current) => ({ ...current, [admission.admissionNumber]: event.target.value }))} />
                        <Button disabled={isSubmitting || !(Number(admissionAmounts[admission.admissionNumber] ?? 0) > 0)} onClick={async () => {
                          setIsSubmitting(true);
                          try {
                            await recordInpatientPayment({
                              admissionNumber: admission.admissionNumber,
                              action: admissionActions[admission.admissionNumber] ?? "deposit",
                              amount: Number(admissionAmounts[admission.admissionNumber]),
                              method: "cash",
                            });
                            setAdmissionAmounts((current) => ({ ...current, [admission.admissionNumber]: "" }));
                            toast({ title: "Admission payment recorded" });
                          } catch (error) {
                            toast({ title: "Unable to record admission payment", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
                          } finally { setIsSubmitting(false); }
                        }}>Record</Button>
                        <Button variant="outline" onClick={() => router.push(`/billing/deposit?patientNumber=${encodeURIComponent(admission.patientId)}&admissionNumber=${encodeURIComponent(admission.admissionNumber)}`)}>Open Deposit</Button>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </TabsContent>
          </div>

          <div className="lg:col-span-2">
            {selectedBill ? (
              <Card className="printable-receipt">
                <CardHeader>
                  <div className="flex justify-between items-center">
                    <div>
                      <CardTitle>
                        {getBillById(selectedBill)?.status === "paid"
                          ? "Receipt"
                          : "Bill"}{" "}
                        #{selectedBill}
                      </CardTitle>
                      <CardDescription>
                        Patient: {getBillById(selectedBill)?.patientName} (ID:{" "}
                        {getBillById(selectedBill)?.patientId})
                      </CardDescription>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Button
                        data-print-hidden="true"
                        variant="outline"
                        size="sm"
                        onClick={() => setSelectedBill(null)}
                      >
                        Back to List
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-6">
                  {(() => {
                    const bill = getBillById(selectedBill);
                    if (!bill) return null;

                    return (
                      <>
                        <div className="flex justify-between">
                          <div>
                            <p className="text-sm text-muted-foreground">
                              Date
                            </p>
                            <p>
                              {bill.status === "paid"
                                ? bill.paymentDate
                                : bill.date}
                            </p>
                          </div>
                          <div>
                            <p className="text-sm text-muted-foreground">
                              Type
                            </p>
                            <p className="capitalize">{bill.type}</p>
                          </div>
                          <div>
                            <p className="text-sm text-muted-foreground">
                              Status
                            </p>
                            <Badge
                              variant="outline"
                              className={
                                bill.status === "paid"
                                  ? "bg-green-50 text-green-800"
                                  : bill.status === "cancelled"
                                    ? "bg-red-50 text-red-800"
                                    : "bg-blue-50 text-blue-800"
                              }
                            >
                              {bill.status.charAt(0).toUpperCase() +
                                bill.status.slice(1)}
                            </Badge>
                          </div>
                        </div>

                        {bill.patientPayConsentReason ? (
                          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                            <p className="font-medium">
                              Patient-pay conversion - consent recorded
                            </p>
                            <p>Reason: {bill.patientPayConsentReason}</p>
                          </div>
                        ) : null}

                        <div>
                          <h3 className="text-lg font-semibold mb-3">Items</h3>
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Description</TableHead>
                                <TableHead className="text-right">
                                  Qty
                                </TableHead>
                                <TableHead className="text-right">
                                  Unit Price (₦)
                                </TableHead>
                                <TableHead className="text-right">
                                  Total (₦)
                                </TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {bill.items.map((item) => (
                                <TableRow key={item.id}>
                                  <TableCell className="font-medium">
                                    {item.description}
                                    {bill.patientType === "hmo" && bill.hmoCoverageMode && <span className="ml-2 text-xs text-muted-foreground">HMO {item.hmoDecision ?? "pending"}</span>}
                                  </TableCell>
                                  <TableCell className="text-right">
                                    {item.quantity}
                                  </TableCell>
                                  <TableCell className="text-right">
                                    {item.unitPrice.toLocaleString()}
                                  </TableCell>
                                  <TableCell className="text-right">
                                    {item.lineTotal.toLocaleString()}
                                  </TableCell>
                                </TableRow>
                              ))}

                              {bill.discountAmount > 0 && (
                                <>
                                  <TableRow>
                                    <TableCell
                                      colSpan={3}
                                      className="text-right font-medium"
                                    >
                                      Subtotal
                                    </TableCell>
                                    <TableCell className="text-right font-medium">
                                      NGN {bill.subtotal.toLocaleString()}
                                    </TableCell>
                                  </TableRow>
                                  <TableRow>
                                    <TableCell
                                      colSpan={3}
                                      className="text-right text-green-600"
                                    >
                                      Staff Discount ({bill.discount}%)
                                    </TableCell>
                                    <TableCell className="text-right text-green-600">
                                      -NGN{" "}
                                      {bill.discountAmount.toLocaleString()}
                                    </TableCell>
                                  </TableRow>
                                </>
                              )}

                              <TableRow>
                                <TableCell
                                  colSpan={3}
                                  className="text-right font-semibold"
                                >
                                  {bill.patientType === "hmo" && bill.hmoCoverageMode ? "Gross Total" : "Total"}
                                </TableCell>
                                <TableCell className="text-right font-semibold">
                                  ₦{bill.total.toLocaleString()}
                                </TableCell>
                              </TableRow>
                              {bill.patientType === "hmo" && bill.hmoCoverageMode && <>
                                <TableRow>
                                  <TableCell colSpan={3} className="text-right">HMO Covered{bill.hmoProviderName ? ` · ${bill.hmoProviderName}` : ""}{bill.hmoAuthorizationCode ? ` · Auth #${bill.hmoAuthorizationCode}` : ""}</TableCell>
                                  <TableCell className="text-right">₦{bill.hmoCoveredAmount.toLocaleString()}</TableCell>
                                </TableRow>
                                <TableRow><TableCell colSpan={3} className="text-right">Patient Share</TableCell><TableCell className="text-right">₦{bill.patientShareAmount.toLocaleString()}</TableCell></TableRow>
                                <TableRow><TableCell colSpan={3} className="text-right">Amount Paid</TableCell><TableCell className="text-right">₦{bill.paidAmount.toLocaleString()}</TableCell></TableRow>
                                <TableRow><TableCell colSpan={3} className="text-right font-semibold">Balance Due</TableCell><TableCell className="text-right font-semibold">₦{bill.balanceDue.toLocaleString()}</TableCell></TableRow>
                              </>}
                            </TableBody>
                          </Table>
                        </div>

                        {bill.paidAmount > 0 && (
                          <div className="p-4 bg-white rounded-md">
                            <h3 className="text-lg font-semibold mb-2">
                              Payment Information
                            </h3>
                            <div className="grid grid-cols-2 gap-4">
                              <div>
                                <p className="text-sm text-muted-foreground">
                                  Payment Method
                                </p>
                                <p className="capitalize">
                                  {bill.paymentMethod}
                                </p>
                              </div>
                              <div>
                                <p className="text-sm text-muted-foreground">
                                  Reference
                                </p>
                                <p>{bill.paymentReference}</p>
                              </div>
                              <div>
                                <p className="text-sm text-muted-foreground">
                                  Receipt Number
                                </p>
                                <p>{bill.receiptNumber ?? bill.id}</p>
                              </div>
                              <div>
                                <p className="text-sm text-muted-foreground">
                                  Payment Date
                                </p>
                                <p>{bill.paymentDate}</p>
                              </div>
                              <div>
                                <p className="text-sm text-muted-foreground">
                                  Amount Paid
                                </p>
                                <p>₦{bill.paidAmount.toLocaleString()}</p>
                              </div>
                              {bill.processedBy && (
                                <div>
                                  <p className="text-sm text-muted-foreground">
                                    Processed By
                                  </p>
                                  <p>{bill.processedBy}</p>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {bill.status === "pending" && (
                          <div className="space-y-4 p-4 bg-gray-800 text-gray-100 rounded-md">
                            {bill.canUseAccountBalance && bill.doseItems.length > 0 && (
                              <div className="space-y-3 rounded-md border border-gray-600 p-3">
                                <h3 className="font-semibold">Pharmacy payment choice</h3>
                                <RadioGroup disabled={isSubmitting} value={dosePaymentMode} onValueChange={(value) => setDosePaymentMode(value as "all" | "doses")} className="flex flex-col gap-2">
                                  <label className="flex items-center gap-2"><RadioGroupItem value="all" id="pay-all-doses" /><span>Pay full remaining balance (all items and doses)</span></label>
                                  <label className="flex items-center gap-2"><RadioGroupItem value="doses" id="pay-selected-doses" /><span>Pay for selected injection doses only</span></label>
                                </RadioGroup>
                                {dosePaymentMode === "doses" && <div className="space-y-2">
                                  {bill.doseItems.map((item) => {
                                    const unpaid = item.dosesOrdered - item.dosesPaid;
                                    return <label key={item.id} className="grid grid-cols-[1fr_100px] items-center gap-3 text-sm">
                                      <span>{item.name} · {item.dosesPaid}/{item.dosesOrdered} paid · First dose ₦{item.firstDoseAmount.toLocaleString()} / additional ₦{item.additionalDoseAmount.toLocaleString()}</span>
                                      <Input aria-label={`Doses to pay for ${item.name}`} type="number" min="0" max={unpaid} step="1" value={dosePayments[item.id] ?? "0"} disabled={isSubmitting || unpaid <= 0} onChange={(event) => setDosePayments((current) => ({ ...current, [item.id]: event.target.value }))} />
                                    </label>;
                                  })}
                                  <p className="text-sm font-semibold">This payment: ₦{partialPaymentAmount.toLocaleString()} · Remaining balance: ₦{Math.max(0, bill.balanceDue - partialPaymentAmount).toLocaleString()}</p>
                                </div>}
                              </div>
                            )}
                            <h3 className="text-lg font-semibold mb-2">
                              Payment Method
                            </h3>
                            <RadioGroup
                              disabled={isSubmitting}
                              value={paymentMethod}
                              onValueChange={(value) =>
                                setPaymentMethod(
                                  value as
                                    | "cash"
                                    | "card"
                                    | "transfer"
                                    | "balance",
                                )
                              }
                              className="flex flex-col space-y-3"
                            >
                              <div className="flex items-center space-x-2">
                                <RadioGroupItem value="cash" id="cash" />
                                <Label htmlFor="cash" className="font-normal">
                                  Cash
                                </Label>
                              </div>
                              <div className="flex items-center space-x-2">
                                <RadioGroupItem value="card" id="card" />
                                <Label htmlFor="card" className="font-normal">
                                  Card
                                </Label>
                              </div>
                              <div className="flex items-center space-x-2">
                                <RadioGroupItem
                                  value="transfer"
                                  id="transfer"
                                />
                                <Label
                                  htmlFor="transfer"
                                  className="font-normal"
                                >
                                  Bank Transfer
                                </Label>
                              </div>
                              {currentPatient && (
                                  <div className="flex items-center space-x-2">
                                    <RadioGroupItem
                                      value="balance"
                                      id="balance"
                                      disabled={
                                        !accountReady ||
                                        currentPatient.balance <= 0 ||
                                        (dosePaymentMode === "doses" && currentPatient.balance < partialPaymentAmount)
                                      }
                                    />
                                    <Label
                                      htmlFor="balance"
                                      className="font-normal"
                                    >
                                      Account Balance (NGN{" "}
                                      {accountLoadingPatient ===
                                      selectedBillData?.patientId
                                        ? "Loading..."
                                        : currentPatient.balance.toLocaleString()}
                                      )
                              {(currentPatient.balance <= 0 ||
                                (dosePaymentMode === "doses" && currentPatient.balance < partialPaymentAmount)) && (
                                        <span className="ml-2 text-xs text-red-500">
                                          Insufficient balance
                                        </span>
                              )}
                                    </Label>
                                  </div>
                                )}
                            </RadioGroup>
                            {paymentMethod === "balance" && dosePaymentMode === "all" && currentPatient && (
                              <p className="text-sm text-muted-foreground">
                                ₦{selectedPaymentAmount.toLocaleString()} will be applied from the account; the remaining bill balance can be paid separately.
                              </p>
                            )}

                            {paymentMethod !== "cash" &&
                              paymentMethod !== "balance" && (
                                <div className="space-y-2 pt-2">
                                  <Label htmlFor="reference">
                                    Payment Reference
                                  </Label>
                                  <Input
                                    id="reference"
                                    disabled={isSubmitting}
                                    value={paymentReference}
                                    onChange={(e) =>
                                      setPaymentReference(e.target.value)
                                    }
                                    placeholder="Enter transaction reference"
                                  />
                                </div>
                              )}
                          </div>
                        )}

                        {bill?.type === "pharmacy" &&
                          bill.status === "pending" && (
                            <div className="space-y-4 p-4 mt-4 bg-white rounded-md">
                              <h3 className="text-lg font-semibold mb-2">
                                Pharmacy Payment
                              </h3>
                              <p>{dosePaymentMode === "doses" ? "Only the selected injection doses and their linked consumables will be released. The balance remains due at Cash Point." : `Collect the remaining ₦${bill.balanceDue.toLocaleString()} to release all pharmacy items.`}</p>
                            </div>
                          )}
                      </>
                    );
                  })()}
                </CardContent>
                <CardFooter className="flex justify-between" data-print-hidden="true">
                  <Button
                    variant="outline"
                    disabled={isSubmitting}
                    onClick={() => setSelectedBill(null)}
                  >
                    Back
                  </Button>

                  {getBillById(selectedBill)?.status === "pending" && (
                    <div className="space-x-2">
                      <Button
                        variant="outline"
                        onClick={handleCancelBill}
                        disabled={isSubmitting}
                      >
                        {submittingAction === "cancel" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <X className="mr-2 h-4 w-4" />}
                        {submittingAction === "cancel" ? "Cancelling..." : "Cancel Bill"}
                      </Button>
                      <Button
                        onClick={handleProcessPayment}
                        disabled={isSubmitting || invalidDoseAllocation || (dosePaymentMode === "doses" && partialPaymentAmount <= 0) || (paymentMethod === "balance" && (!accountReady || selectedPaymentAmount <= 0 || (currentPatient?.balance ?? 0) < selectedPaymentAmount))}
                      >
                        {submittingAction === "payment" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CreditCard className="mr-2 h-4 w-4" />}
                        {isSubmitting ? "Processing..." : "Process Payment"}
                      </Button>
                    </div>
                  )}

                  {selectedBillData?.visitNumber &&
                    selectedBillData.visitStatus &&
                    !["completed", "cancelled"].includes(selectedBillData.visitStatus) && (
                      <Button
                        variant="outline"
                        disabled={isSubmitting}
                        onClick={handlePatientLeft}
                      >
                        {submittingAction === "exit" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        {submittingAction === "exit" ? "Closing visit..." : "Patient Left / Settle Visit"}
                      </Button>
                    )}

                  {getBillById(selectedBill)?.status === "paid" && (
                    <Button onClick={handlePrintReceipt}>
                      <Printer className="mr-2 h-4 w-4" />
                      Print Receipt
                    </Button>
                  )}
                </CardFooter>
              </Card>
            ) : (
              <Card>
                <CardHeader>
                  <CardTitle>Bill Details</CardTitle>
                  <CardDescription>
                    Select a bill from the list to view details or process
                    payment
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col items-center justify-center py-12">
                  <Receipt className="h-16 w-16 text-muted-foreground mb-4" />
                  <p className="text-muted-foreground text-center">
                    No bill selected. Click on a bill from the list to view
                    details or process payment.
                  </p>
                </CardContent>
              </Card>
            )}
          </div>
          </div>
        </Tabs>}
      </div>
      <Dialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel Bill</DialogTitle>
            <DialogDescription>
              Record a reason for cancelling this bill.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label>Cancellation reason</Label>
            <Textarea
              value={cancelReason}
              onChange={(event) => setCancelReason(event.target.value)}
              placeholder="Enter the cancellation reason"
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={isSubmitting}
              onClick={() => setCancelDialogOpen(false)}
            >
              Back
            </Button>
            <Button
              variant="destructive"
              disabled={isSubmitting || !cancelReason.trim()}
              onClick={() => void submitCancelBill()}
            >
              {isSubmitting && submittingAction === "cancel" && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Cancel Bill
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={patientLeftDialogOpen}
        onOpenChange={setPatientLeftDialogOpen}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Close Visit After Patient Left</DialogTitle>
            <DialogDescription>
              Record the exit reason and settle unused paid items safely.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label>Exit reason</Label>
            <Textarea
              value={patientLeftReason}
              onChange={(event) => setPatientLeftReason(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={isSubmitting}
              onClick={() => setPatientLeftDialogOpen(false)}
            >
              Back
            </Button>
            <Button
              disabled={isSubmitting || !patientLeftReason.trim()}
              onClick={() => void submitPatientLeft()}
            >
              {isSubmitting && submittingAction === "exit" && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Close Visit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Toaster />
    </MainLayout>
  );
}
