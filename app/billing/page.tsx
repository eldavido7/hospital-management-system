"use client";

import type React from "react";
import { useState, useEffect } from "react";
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
import { useBillingStore } from "@/lib/client/stores/billing-store";
import { PageLoading } from "@/components/ui/page-loading";
import { Toaster } from "@/components/ui/toaster";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";

export default function BillingPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedBill, setSelectedBill] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearchTerm = useDebouncedSearch(searchTerm);
  const [paymentMethod, setPaymentMethod] = useState<
    "cash" | "card" | "transfer" | "balance"
  >("cash");
  const [paymentReference, setPaymentReference] = useState("");
  const [searchSuggestions, setSearchSuggestions] = useState<string[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage] = useState(4);

  const bills = useBillingStore((state) => state.bills);
  const pendingBills = useBillingStore((state) => state.pendingBills);
  const todaysPaidBills = useBillingStore((state) => state.paidTodayBills);
  const cancelledBills = useBillingStore((state) => state.cancelledBills);
  const dashboardLoaded = useBillingStore((state) => state.dashboardLoaded);
  const billingError = useBillingStore((state) => state.error);
  const account = useBillingStore((state) => state.account);
  const accountLoadingPatient = useBillingStore((state) => state.accountLoadingPatient);
  const getBillById = useBillingStore((state) => state.getBillById);
  const loadDashboard = useBillingStore((state) => state.loadDashboard);
  const loadBill = useBillingStore((state) => state.loadBill);
  const loadAccount = useBillingStore((state) => state.loadAccount);
  const payBill = useBillingStore((state) => state.payBill);
  const cancelBill = useBillingStore((state) => state.cancelBill);

  useEffect(() => {
    if (!debouncedSearchTerm) {
      setSearchSuggestions([]);
      return;
    }
    const suggestions = bills
      .filter((bill) =>
        [bill.patientName, bill.patientId, bill.id]
          .some((value) => value.toLowerCase().includes(debouncedSearchTerm.toLowerCase()))
      )
      .map((bill) => bill.id)
      .slice(0, 5);
    setSearchSuggestions(suggestions);
  }, [bills, debouncedSearchTerm]);

  useEffect(() => {
    if (!dashboardLoaded) loadDashboard().catch(() => undefined);
  }, [dashboardLoaded, loadDashboard]);

  useEffect(() => {
    const billId = searchParams.get("billId");
    if (billId) {
      const cachedBill = getBillById(billId);
      if (cachedBill) {
        setSelectedBill(billId);
        setPaymentReference("");
      } else if (dashboardLoaded) {
        loadBill(billId).then(() => setSelectedBill(billId)).catch(() => undefined);
      }
    }
  }, [searchParams, bills, dashboardLoaded, getBillById, loadBill]);

  const selectedBillData = selectedBill ? getBillById(selectedBill) : undefined;
  useEffect(() => {
    if (selectedBillData?.patientType === "cash") {
      loadAccount(selectedBillData.patientId).catch(() => undefined);
    }
  }, [selectedBillData?.patientId, selectedBillData?.patientType, loadAccount]);
  useEffect(() => {
    if (selectedBillData?.patientType === "hmo" && paymentMethod === "balance") {
      setPaymentMethod("cash");
    }
  }, [paymentMethod, selectedBillData?.patientType]);
  const currentPatient = selectedBillData?.patientType === "cash"
    ? { patientType: "cash", balance: account?.patientNumber === selectedBillData.patientId ? account.balance : 0 }
    : null;
  const accountReady = !!selectedBillData && account?.patientNumber === selectedBillData.patientId;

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
  };

  const handleProcessPayment = async () => {
    if (!selectedBill) return;
    if (paymentMethod !== "cash" && paymentMethod !== "balance" && !paymentReference.trim()) {
      toast({ title: "Payment reference required", description: "Enter the reference from the external POS or transfer.", variant: "destructive" });
      return;
    }
    setIsSubmitting(true);
    try {
      const paid = await payBill(selectedBill, paymentMethod, paymentReference.trim() || undefined);
      setPaymentReference("");
      toast({ title: "Payment recorded", description: `Receipt ${paid.receiptNumber ?? paid.id} generated for ?${paid.total.toLocaleString()}.` });
    } catch (error) {
      toast({ title: "Payment processing failed", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelBill = async () => {
    if (!selectedBill) return;
    const reason = window.prompt("Enter a reason for cancelling this bill:")?.trim();
    if (!reason) return;
    setIsSubmitting(true);
    try {
      const cancelled = await cancelBill(selectedBill, reason);
      toast({ title: "Bill cancelled", description: `Bill #${cancelled.id} has been cancelled.` });
    } catch (error) {
      toast({ title: "Failed to cancel bill", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePrintReceipt = () => {
    // In a real app, this would trigger a print function
    toast({
      title: "Printing receipt",
      description: "The receipt is being sent to the printer.",
    });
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
        bill.patientName.toLowerCase().includes(debouncedSearchTerm.toLowerCase()) ||
        bill.patientId.toLowerCase().includes(debouncedSearchTerm.toLowerCase()) ||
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

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-1">
            <Tabs
              onValueChange={handleTabChange}
              defaultValue="pending"
              className="w-full"
            >
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="pending">Pending</TabsTrigger>
                <TabsTrigger value="paid">Today's Paid</TabsTrigger>
                <TabsTrigger value="cancelled">Cancelled</TabsTrigger>
              </TabsList>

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
                            </div>
                            <p className="text-sm mb-1">Date: {bill.date}</p>
                            <p className="text-sm mb-3">
                              Amount: ₦
                              {(() => {
                                return bill.total.toLocaleString();
                              })()}
                            </p>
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
                              Amount: ₦
                              {bill.total.toLocaleString()}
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
                              Amount: ₦
                              {bill.total.toLocaleString()}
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
            </Tabs>
          </div>

          <div className="lg:col-span-2">
            {selectedBill ? (
              <Card>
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
                            <p className="font-medium">Patient-pay conversion - consent recorded</p>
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
                                    <TableCell colSpan={3} className="text-right font-medium">Subtotal</TableCell>
                                    <TableCell className="text-right font-medium">NGN {bill.subtotal.toLocaleString()}</TableCell>
                                  </TableRow>
                                  <TableRow>
                                    <TableCell colSpan={3} className="text-right text-green-600">Staff Discount ({bill.discount}%)</TableCell>
                                    <TableCell className="text-right text-green-600">-NGN {bill.discountAmount.toLocaleString()}</TableCell>
                                  </TableRow>
                                </>
                              )}

                              <TableRow>
                                <TableCell
                                  colSpan={3}
                                  className="text-right font-semibold"
                                >
                                  Total
                                </TableCell>
                                <TableCell className="text-right font-semibold">
                                  ₦
                                  {bill.total.toLocaleString()}
                                </TableCell>
                              </TableRow>
                            </TableBody>
                          </Table>
                        </div>

                        {bill.status === "paid" && (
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
                                  Payment Date
                                </p>
                                <p>{bill.paymentDate}</p>
                              </div>
                              <div>
                                <p className="text-sm text-muted-foreground">
                                  Amount Paid
                                </p>
                                <p>
                                  ₦
                                  {bill.total.toLocaleString()}
                                </p>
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
                            <h3 className="text-lg font-semibold mb-2">
                              Payment Method
                            </h3>
                            <RadioGroup
                              value={paymentMethod}
                              onValueChange={(value) =>
                                setPaymentMethod(
                                  value as
                                    | "cash"
                                    | "card"
                                    | "transfer"
                                    | "balance"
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
                              {currentPatient &&
                                currentPatient.patientType === "cash" && (
                                  <div className="flex items-center space-x-2">
                                    <RadioGroupItem
                                      value="balance"
                                      id="balance"
                                      disabled={
                                        !accountReady || currentPatient.balance <
                                        (bill ? bill.total : 0)
                                      }
                                    />
                                    <Label
                                      htmlFor="balance"
                                      className="font-normal"
                                    >
                                      Account Balance (NGN {accountLoadingPatient === selectedBillData?.patientId ? "Loading..." : currentPatient.balance.toLocaleString()})
                                      {currentPatient.balance <
                                        (bill
                                          ? bill.total
                                          : 0) && (
                                        <span className="ml-2 text-xs text-red-500">
                                          Insufficient balance
                                        </span>
                                      )}
                                    </Label>
                                  </div>
                                )}
                            </RadioGroup>

                            {paymentMethod !== "cash" &&
                              paymentMethod !== "balance" && (
                                <div className="space-y-2 pt-2">
                                  <Label htmlFor="reference">
                                    Payment Reference
                                  </Label>
                                  <Input
                                    id="reference"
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
                              <p>
                                This payment will complete the patient's
                                consultation.
                              </p>
                            </div>
                          )}
                      </>
                    );
                  })()}
                </CardContent>
                <CardFooter className="flex justify-between">
                  <Button
                    variant="outline"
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
                        <X className="mr-2 h-4 w-4" />
                        Cancel Bill
                      </Button>
                      <Button
                        onClick={handleProcessPayment}
                        disabled={isSubmitting}
                      >
                        <CreditCard className="mr-2 h-4 w-4" />
                        {isSubmitting ? "Processing..." : "Process Payment"}
                      </Button>
                    </div>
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
      </div>
      <Toaster />
    </MainLayout>
  );
}
