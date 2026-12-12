"use client";

import type React from "react";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { MainLayout } from "@/components/layout/main-layout";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Download, Loader2, Printer, Search } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DatePickerWithRange } from "@/components/date-range-picker";
import type { DateRange } from "react-day-picker";
import { format } from "date-fns";
import { useToast } from "@/components/ui/use-toast";
import { useBillingStore } from "@/lib/client/stores/billing-store";
import { PageLoading } from "@/components/ui/page-loading";
import { ReceiptModal } from "@/components/receipt-modal";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import { downloadCsv } from "@/lib/client/csv";
import { apiRequest } from "@/lib/client/api/request";

export default function PaymentHistoryPage() {
  const router = useRouter();
  const { toast } = useToast();
  const [searchTerm, setSearchTerm] = useState("");
  const [searchSuggestions, setSearchSuggestions] = useState<string[]>([]);
  const [selectedBillId, setSelectedBillId] = useState<string | null>(null);
  const [isReceiptModalOpen, setIsReceiptModalOpen] = useState(false);
  const [printReceiptOnOpen, setPrintReceiptOnOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [isRetrying, setIsRetrying] = useState(false);
  const [itemsPerPage] = useState(10);
  const [dateRange, setDateRange] = useState<DateRange | undefined>({
    from: new Date(new Date().setDate(new Date().getDate() - 30)), // Default to last 30 days
    to: new Date(),
  });

  const payments = useBillingStore((state) => state.paymentHistory);
  const loadedKey = useBillingStore((state) => state.paymentHistoryLoadedKey);
  const total = useBillingStore((state) => state.paymentHistoryTotal);
  const isLoading = useBillingStore((state) => state.isLoading);
  const error = useBillingStore((state) => state.error);
  const loadPaymentHistory = useBillingStore((state) => state.loadPaymentHistory);
  const getBillById = useBillingStore((state) => state.getBillById);
  const debouncedSearch = useDebouncedSearch(searchTerm);
  const filters = {
    q: debouncedSearch || undefined,
    from: dateRange?.from ? format(dateRange.from, "yyyy-MM-dd") : undefined,
    to: dateRange?.to ? format(dateRange.to, "yyyy-MM-dd") : undefined,
    page: currentPage,
    pageSize: itemsPerPage,
  };
  const filterKey = new URLSearchParams(Object.entries(filters).filter(([, value]) => Boolean(value)) as [string, string][]).toString();

  useEffect(() => {
    if (loadedKey !== filterKey) loadPaymentHistory(filters).catch(() => undefined);
  }, [filterKey, loadedKey, loadPaymentHistory]);
  useEffect(() => {
    if (!debouncedSearch) {
      setSearchSuggestions([]);
      return;
    }
    setSearchSuggestions(
      payments
        .filter((payment) =>
          [payment.patientName, payment.patientId, payment.id]
            .some((value) => value.toLowerCase().includes(debouncedSearch.toLowerCase()))
        )
        .map((payment) => payment.id)
        .slice(0, 5),
    );
  }, [debouncedSearch, payments]);
  const filteredPayments = payments;
  const currentPayments = payments;
  const totalPages = Math.ceil(total / itemsPerPage);

  // Calculate total for a bill
  const formatCurrency = (amount: number): string => {
    return `₦${amount.toLocaleString()}`;
  };

  // Handle search input change
  const handleSearchInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const term = e.target.value;
    setSearchTerm(term);
    setCurrentPage(1); // Reset to first page on new search
    setSearchSuggestions([]);
  };

  // Handle selecting a suggestion
  const handleSelectSuggestion = (billId: string) => {
    const bill = getBillById(billId);
    if (bill) {
      setSearchTerm(bill.patientName);
      setSearchSuggestions([]);
      handleViewReceipt(billId);
    }
  };

  // Handle date range change
  const handleDateRangeChange = (range: DateRange | undefined) => {
    setDateRange(range);
    setCurrentPage(1);
  };

  // Handle print receipt
  const handlePrintReceipt = (billId: string) => {
    const payment = getBillById(billId);
    if (!payment) return;
    setSelectedBillId(billId);
    setPrintReceiptOnOpen(true);
    setIsReceiptModalOpen(true);
  };

  // Handle view receipt
  const handleViewReceipt = (billId: string) => {
    setSelectedBillId(billId);
    setPrintReceiptOnOpen(false);
    setIsReceiptModalOpen(true);
  };

  // Handle export to CSV
  const handleExportToCSV = async () => {
    try {
      const params = new URLSearchParams();
      if (filters.q) params.set("q", filters.q);
      if (filters.from) params.set("from", filters.from);
      if (filters.to) params.set("to", filters.to);
      params.set("page", "1");
      params.set("pageSize", "100");
      const result = await apiRequest<{
        payments: typeof payments;
      }>(`/api/billing/payments?${params.toString()}`);
      downloadCsv(
        `payment-history-${format(new Date(), "yyyy-MM-dd")}.csv`,
        [
          ["Receipt #", "Date", "Patient", "Bill #", "Method", "Amount", "Cashier"],
          ...result.payments.map((payment) => [
            payment.receiptNumber ?? payment.id,
            payment.paymentDate ?? payment.date,
            `${payment.patientName} (${payment.patientId})`,
            payment.id,
            payment.paymentMethod ?? "",
            payment.total,
            payment.processedBy ?? "",
          ]),
        ],
      );
      toast({
        title: "CSV exported",
        description: `${result.payments.length} filtered payment rows were downloaded.`,
      });
    } catch (error) {
      toast({
        title: "Unable to export CSV",
        description:
          error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    }
  };

  const retryPaymentHistory = async () => {
    setIsRetrying(true);
    try {
      await loadPaymentHistory(filters, true);
    } catch (loadError) {
      toast({
        title: "Unable to load payment history",
        description: loadError instanceof Error ? loadError.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setIsRetrying(false);
    }
  };

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              Payment History
            </h1>
            <p className="text-muted-foreground">
              View and search all processed payments
            </p>
          </div>
          <div className="flex space-x-2">
            <Button variant="outline" onClick={() => router.push("/billing")}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to Billing
            </Button>
            <Button onClick={handleExportToCSV}>
              <Download className="mr-2 h-4 w-4" />
              Export to CSV
            </Button>
          </div>
        </div>

        <div className="flex flex-col md:flex-row gap-4 items-start">
          <div className="relative w-full md:w-1/3">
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
                  const payment = getBillById(billId);
                  if (!payment) return null;
                  return (
                    <div
                      key={billId}
                      className="px-4 py-2 hover:bg-gray-100 cursor-pointer"
                      onClick={() => handleSelectSuggestion(billId)}
                    >
                      <div className="font-medium">{payment.patientName}</div>
                      <div className="text-sm text-muted-foreground">
                        ID: {payment.patientId} • Receipt: {payment.id}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="w-full md:w-auto">
            <DatePickerWithRange
              dateRange={dateRange}
              onDateRangeChange={handleDateRangeChange}
              className="w-full md:w-auto"
            />
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Payment Records</CardTitle>
            <CardDescription>
              {total} payment
              {total !== 1 ? "s" : ""} found
              {dateRange?.from && dateRange?.to && (
                <>
                  {" "}
                  from {format(dateRange.from, "PPP")} to{" "}
                  {format(dateRange.to, "PPP")}
                </>
              )}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {error && loadedKey !== filterKey ? (
              <div className="space-y-3 py-8 text-center text-destructive">
                <p>Unable to load payment history: {error}</p>
                <Button disabled={isRetrying || isLoading} onClick={() => void retryPaymentHistory()}>{isRetrying && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isRetrying ? "Retrying..." : "Retry"}</Button>
              </div>
            ) : isLoading && loadedKey !== filterKey ? (
              <PageLoading label="Loading payment history..." />
            ) : filteredPayments.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                No payment records found matching your criteria
              </div>
            ) : (
              <>
                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Receipt ID</TableHead>
                        <TableHead>Patient</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                        <TableHead>Method</TableHead>
                        <TableHead>Processed By</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {currentPayments.map((payment) => (
                        <TableRow key={payment.id}>
                          <TableCell className="font-medium">
                            {payment.id}
                          </TableCell>
                          <TableCell>
                            <div>{payment.patientName}</div>
                            <div className="text-sm text-muted-foreground">
                              {payment.patientId}
                            </div>
                          </TableCell>
                          <TableCell>{payment.paymentDate}</TableCell>
                          <TableCell>
                            <Badge
                              variant="outline"
                              className={`capitalize ${
                                payment.type === "deposit"
                                  ? "bg-green-50 text-green-800"
                                  : ""
                              }`}
                            >
                              {payment.type === "deposit"
                                ? "Deposit"
                                : payment.type}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            {formatCurrency(payment.total)}
                          </TableCell>
                          <TableCell className="capitalize">
                            {payment.paymentMethod}
                          </TableCell>
                          <TableCell>{payment.processedBy}</TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handlePrintReceipt(payment.id)}
                            >
                              <Printer className="h-4 w-4" />
                              <span className="sr-only">Print</span>
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleViewReceipt(payment.id)}
                            >
                              View
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                {/* Pagination controls */}
                {totalPages > 1 && (
                  <div className="flex justify-center mt-4">
                    <div className="flex space-x-1">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setCurrentPage((prev) => Math.max(prev - 1, 1))
                        }
                        disabled={currentPage === 1}
                      >
                        Previous
                      </Button>

                      {Array.from({ length: totalPages }, (_, i) => i + 1).map(
                        (page) => (
                          <Button
                            key={page}
                            variant={
                              currentPage === page ? "default" : "outline"
                            }
                            size="sm"
                            onClick={() => setCurrentPage(page)}
                          >
                            {page}
                          </Button>
                        )
                      )}

                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setCurrentPage((prev) =>
                            Math.min(prev + 1, totalPages)
                          )
                        }
                        disabled={currentPage === totalPages}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Receipt Modal */}
      <ReceiptModal
        billId={selectedBillId}
        open={isReceiptModalOpen}
        printOnOpen={printReceiptOnOpen}
        onClose={() => {
          setIsReceiptModalOpen(false);
          setPrintReceiptOnOpen(false);
        }}
      />
    </MainLayout>
  );
}
