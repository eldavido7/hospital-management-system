"use client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CardContent, CardHeader } from "@/components/ui/card";
import { Loader2, Printer } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Toaster } from "./ui/toaster";
import { useEffect, useRef, useState } from "react";
import { useBillingStore } from "@/lib/client/stores/billing-store";
import { PageLoading } from "@/components/ui/page-loading";
import type { ReactNode } from "react";

interface ReceiptModalProps {
  billId: string | null;
  open: boolean;
  printOnOpen?: boolean;
  onClose: () => void;
}

function formatCurrency(value: number) {
  return `₦${value.toLocaleString()}`;
}

export function ReceiptModal({
  billId,
  open,
  printOnOpen = false,
  onClose,
}: ReceiptModalProps) {
  const bill = useBillingStore((state) =>
    billId ? state.getBillById(billId) : undefined,
  );
  const loadBill = useBillingStore((state) => state.loadBill);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const autoPrintStarted = useRef(false);

  async function fetchBill() {
    if (!billId) return;
    setLoadError(null);
    setIsLoading(true);
    try {
      await loadBill(billId);
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "Unable to load receipt.",
      );
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    if (open && billId && !bill) {
      void fetchBill();
    }
  }, [open, billId, bill, loadBill]);

  useEffect(() => {
    if (!open) {
      autoPrintStarted.current = false;
      return;
    }
    if (printOnOpen && bill && !autoPrintStarted.current) {
      autoPrintStarted.current = true;
      window.print();
    }
  }, [open, printOnOpen, bill]);

  if (!bill) {
    if (!open) return null;
    return (
      <Dialog open={open} onOpenChange={onClose}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Receipt</DialogTitle>
          </DialogHeader>
          {loadError ? (
            <div className="space-y-3">
              <p className="text-destructive">{loadError}</p>
              <Button onClick={() => void fetchBill()} disabled={isLoading}>
                {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {isLoading ? "Retrying..." : "Retry"}
              </Button>
            </div>
          ) : (
            <PageLoading label="Loading receipt..." />
          )}
        </DialogContent>
      </Dialog>
    );
  }

  const handlePrintReceipt = () => {
    window.print();
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="receipt-print-dialog printable-receipt max-w-3xl max-h-[90vh] overflow-y-auto gap-0 p-0">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <DialogTitle className="text-2xl font-semibold leading-none tracking-tight">
                {bill.status === "paid" ? "Receipt" : "Bill"} #{bill.id}
              </DialogTitle>
              <DialogDescription>
                Patient: {bill.patientName} (ID: {bill.patientId})
              </DialogDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-6">
          <div className="flex justify-between">
            <div>
              <p className="text-sm text-muted-foreground">Date</p>
              <p>
                {bill.paidAmount > 0
                  ? (bill.paymentDate ?? bill.date)
                  : bill.date}
              </p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Type</p>
              <p className="capitalize">{bill.type}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Status</p>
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
                {bill.status.charAt(0).toUpperCase() + bill.status.slice(1)}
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
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Unit Price (₦)</TableHead>
                  <TableHead className="text-right">Total (₦)</TableHead>
                </TableRow>
                {bill.paidAmount > 0 && (
                  <>
                    <TableRow>
                      <TableCell colSpan={3} className="text-right">
                        Paid to date
                      </TableCell>
                      <TableCell className="text-right">
                        {formatCurrency(bill.paidAmount)}
                      </TableCell>
                    </TableRow>
                    {bill.balanceDue > 0 && (
                      <TableRow>
                        <TableCell
                          colSpan={3}
                          className="text-right font-semibold"
                        >
                          Balance due
                        </TableCell>
                        <TableCell className="text-right font-semibold">
                          {formatCurrency(bill.balanceDue)}
                        </TableCell>
                      </TableRow>
                    )}
                  </>
                )}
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
                      <TableCell colSpan={3} className="text-right font-medium">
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
                        -NGN {bill.discountAmount.toLocaleString()}
                      </TableCell>
                    </TableRow>
                  </>
                )}
                <TableRow>
                  <TableCell colSpan={3} className="text-right font-semibold">
                    Total
                  </TableCell>
                  <TableCell className="text-right font-semibold">
                    {formatCurrency(bill.total)}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>

          {bill.paidAmount > 0 ? (
            <div className="rounded-md bg-white p-4">
              <h3 className="mb-2 text-lg font-semibold">
                Payment Information
              </h3>
              <div className="grid grid-cols-2 gap-4">
                <ReceiptField label="Payment Method">
                  <span className="capitalize">
                    {bill.paymentMethod ?? "Unavailable"}
                  </span>
                </ReceiptField>
                <ReceiptField label="Reference">
                  {bill.paymentReference ?? "Unavailable"}
                </ReceiptField>
                <ReceiptField label="Receipt Number">
                  {bill.receiptNumber ?? bill.id}
                </ReceiptField>
                <ReceiptField label="Payment Date">
                  {bill.paymentDate ?? bill.date}
                </ReceiptField>
                <ReceiptField label="Amount Paid">
                  {formatCurrency(bill.paidAmount)}
                </ReceiptField>
                {bill.processedBy && (
                  <ReceiptField label="Processed By">
                    {bill.processedBy}
                  </ReceiptField>
                )}
                {bill.lastPaymentAmount !== bill.paidAmount && (
                  <ReceiptField label="This Payment">
                    {formatCurrency(bill.lastPaymentAmount)}
                  </ReceiptField>
                )}
                {bill.balanceDue > 0 && (
                  <ReceiptField label="Balance Due">
                    {formatCurrency(bill.balanceDue)}
                  </ReceiptField>
                )}
              </div>
            </div>
          ) : null}
        </CardContent>

        <DialogFooter
          className="mb-2 pr-6 pl-6 md:pl-0 md:pr-6"
          data-print-hidden="true"
        >
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          {bill.paidAmount > 0 && (
            <Button onClick={handlePrintReceipt}>
              <Printer className="mr-2 h-4 w-4" />
              Print Receipt
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
      <Toaster />
    </Dialog>
  );
}

function ReceiptField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p>{children}</p>
    </div>
  );
}
