"use client";

import type React from "react";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
import { PageLoading } from "@/components/ui/page-loading";
import type { Patient } from "@/lib/client/types/domain";
import { usePatientStore } from "@/lib/client/stores/patient-store";
import {
  patientAccountTransactionLabel,
  patientAccountTransactionReference,
  useBillingStore,
  type PatientAccountTransaction,
} from "@/lib/client/stores/billing-store";
import { Search, CreditCard, ArrowLeft, Loader2 } from "lucide-react";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";

export default function DepositForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const preselectedPatientNumber = searchParams.get("patientNumber");
  const preselectedAdmissionNumber = searchParams.get("admissionNumber");
  const { toast } = useToast();
  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearchTerm = useDebouncedSearch(searchTerm);
  const [searchResults, setSearchResults] = useState<Patient[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [amount, setAmount] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<
    "cash" | "card" | "transfer"
  >("cash");
  const [reference, setReference] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [accountBalance, setAccountBalance] = useState<number | null>(null);
  const [accountTransactions, setAccountTransactions] = useState<
    PatientAccountTransaction[]
  >([]);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [initialLoading, setInitialLoading] = useState(Boolean(preselectedPatientNumber));
  const [initialError, setInitialError] = useState<string | null>(null);
  const searchPatients = usePatientStore((state) => state.searchPatients);
  const createDeposit = useBillingStore((state) => state.createDeposit);
  const loadAccount = useBillingStore((state) => state.loadAccount);
  const idempotencyKey = useRef<string | null>(null);
  const idempotencySignature = useRef<string | null>(null);

  useEffect(() => {
    if (!preselectedPatientNumber) return;
    let active = true;
    setInitialLoading(true);
    setInitialError(null);
    searchPatients(preselectedPatientNumber, "id")
      .then((results) => {
        if (!active) return;
        const patient = results.find(
          (item) => item.id === preselectedPatientNumber,
        );
        if (patient) {
          handleSelectPatient(patient);
        } else {
          setInitialError("The preselected patient could not be found.");
          setInitialLoading(false);
        }
      })
      .catch((error) => {
        if (!active) return;
        const message = error instanceof Error ? error.message : "Unable to load the preselected patient.";
        setInitialError(message);
        setInitialLoading(false);
        toast({ title: "Unable to load deposit details", description: message, variant: "destructive" });
      });
    return () => {
      active = false;
    };
  }, [preselectedPatientNumber, searchPatients]);

  useEffect(() => {
    let active = true;
    const term = debouncedSearchTerm;
    if (!term || term !== searchTerm.trim() || selectedPatient?.name === term) {
      setSearchResults([]);
      setSearchLoading(false);
      setSearchError(null);
      return;
    }
    setSearchLoading(true);
    searchPatients(term, term.startsWith("P-") ? "id" : "name")
      .then((results) => {
        if (active)
          setSearchResults(
            results
              .filter((patient) => patient.patientType === "cash")
              .slice(0, 5),
          );
      })
      .catch((error) => {
        if (active)
          setSearchError(
            error instanceof Error
              ? error.message
              : "Unable to search patients.",
          );
      })
      .finally(() => {
        if (active) setSearchLoading(false);
      });
    return () => {
      active = false;
    };
  }, [debouncedSearchTerm, searchTerm, selectedPatient?.name, searchPatients]);

  const handleSelectPatient = (patient: Patient) => {
    setSelectedPatient(patient);
    setSearchTerm(patient.name);
    setSearchResults([]);
    setAccountBalance(null);
    setAccountTransactions([]);
    setAccountError(null);
    setAccountLoading(true);
    loadAccount(patient.id, true)
      .then(() => {
        const account = useBillingStore.getState().account;
        if (account?.patientNumber === patient.id) {
          setAccountBalance(account.balance);
          setAccountTransactions(account.transactions);
        }
      })
      .catch((error) => {
        setAccountError(
          error instanceof Error
            ? error.message
            : "Unable to load patient account.",
        );
        if (preselectedPatientNumber) {
          setInitialError(
            error instanceof Error
              ? error.message
              : "Unable to load patient account.",
          );
        }
      })
      .finally(() => {
        setAccountLoading(false);
        if (preselectedPatientNumber) setInitialLoading(false);
      });
  };

  // Handle amount change
  const handleAmountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Only allow numbers
    const value = e.target.value.replace(/[^0-9]/g, "");
    setAmount(value);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient) {
      toast({
        title: "Error",
        description: "Please select a patient",
        variant: "destructive",
      });
      return;
    }
    if (!amount || Number.parseFloat(amount) <= 0) {
      toast({
        title: "Error",
        description: "Please enter a valid amount",
        variant: "destructive",
      });
      return;
    }
    if (
      (paymentMethod === "card" || paymentMethod === "transfer") &&
      !reference.trim()
    ) {
      toast({
        title: "Payment reference required",
        description: "Enter the reference from the external POS or transfer.",
        variant: "destructive",
      });
      return;
    }
    setIsProcessing(true);
    try {
      const depositAmount = Number.parseFloat(amount);
      const requestSignature = JSON.stringify([
        selectedPatient.id,
        preselectedAdmissionNumber ?? null,
        depositAmount,
        paymentMethod,
        reference.trim(),
      ]);
      let requestKey = idempotencyKey.current;
      if (!requestKey || idempotencySignature.current !== requestSignature) {
        requestKey = crypto.randomUUID();
        idempotencyKey.current = requestKey;
        idempotencySignature.current = requestSignature;
      }
      const depositBill = await createDeposit({
        patientNumber: selectedPatient.id,
        admissionNumber: preselectedAdmissionNumber ?? undefined,
        amount: depositAmount,
        method: paymentMethod,
        reference: reference.trim() || undefined,
        idempotencyKey: requestKey,
      });
      toast({
        title: "Deposit Successful",
        description: `NGN ${depositBill.total.toLocaleString()} has been added to ${selectedPatient.name}'s account.`,
      });
      try {
        await loadAccount(depositBill.patientId, true);
      } catch (error) {
        toast({
          title: "Deposit recorded, but balance could not refresh",
          description:
            error instanceof Error
              ? error.message
              : "Reload the patient's account before the next payment.",
          variant: "destructive",
        });
      }
      setSelectedPatient(null);
      setSearchTerm("");
      setAmount("");
      setPaymentMethod("cash");
      setReference("");
      setAccountBalance(null);
      setAccountTransactions([]);
      idempotencyKey.current = null;
      idempotencySignature.current = null;
      router.push(`/billing?billId=${depositBill.id}`);
    } catch (error) {
      toast({
        title: "Error",
        description:
          error instanceof Error
            ? error.message
            : "An error occurred while processing the deposit",
        variant: "destructive",
      });
    } finally {
      setIsProcessing(false);
    }
  };

  async function retryInitialLoad() {
    if (!preselectedPatientNumber) return;
    setInitialLoading(true);
    setInitialError(null);
    try {
      const results = await searchPatients(preselectedPatientNumber, "id");
      const patient = results.find((item) => item.id === preselectedPatientNumber);
      if (!patient) throw new Error("The preselected patient could not be found.");
      await loadAccount(patient.id, true);
      const account = useBillingStore.getState().account;
      if (account?.patientNumber === patient.id) {
        setAccountBalance(account.balance);
        setAccountTransactions(account.transactions);
      }
      handleSelectPatient(patient);
    } catch (retryError) {
      const message = retryError instanceof Error ? retryError.message : "Unable to load deposit details.";
      setInitialError(message);
      toast({ title: "Unable to load deposit details", description: message, variant: "destructive" });
    } finally {
      setInitialLoading(false);
    }
  }

  if (initialLoading && preselectedPatientNumber) {
    return <PageLoading label="Loading patient account and admission deposit details..." />;
  }

  if (initialError && preselectedPatientNumber && !selectedPatient) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Unable to load deposit details</CardTitle>
          <CardDescription>{initialError}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={() => void retryInitialLoad()}>
            <Loader2 className="mr-2 h-4 w-4" />Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-3xl font-bold tracking-tight">
          Patient Account Deposit
        </h2>
        <Button variant="outline" onClick={() => router.push("/billing")}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to Billing
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Make a Deposit</CardTitle>
          <CardDescription>
            Add funds to a patient's account balance (Cash patients only)
            {preselectedAdmissionNumber
              ? ` · Admission ${preselectedAdmissionNumber}`
              : ""}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="space-y-2">
              <Label htmlFor="patient-search">Patient</Label>
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  id="patient-search"
                  type="text"
                  placeholder="Search by patient name or ID..."
                  className="pl-8"
                  value={searchTerm}
                  disabled={isProcessing || accountLoading || searchLoading}
                  onChange={(e) => {
                    setSelectedPatient(null);
                    setSearchTerm(e.target.value);
                    setAccountBalance(null);
                    setAccountTransactions([]);
                  }}
                />

                {searchLoading && (
                  <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Searching patients...
                  </p>
                )}
                {searchError && (
                  <p className="mt-2 text-sm text-destructive">{searchError}</p>
                )}
                {searchResults.length > 0 && (
                  <div className="absolute z-10 w-full mt-1 bg-background text-popover-foreground border rounded-md shadow-lg max-h-60 overflow-auto">
                    {searchResults.map((patient) => (
                      <button
                        type="button"
                        key={patient.id}
                        disabled={accountLoading || isProcessing}
                        className="w-full px-4 py-2 text-left hover:bg-muted disabled:opacity-50"
                        onClick={() => handleSelectPatient(patient)}
                      >
                        <div className="font-medium">{patient.name}</div>
                        <div className="text-sm text-muted-foreground">
                          ID: {patient.id} •{" "}
                          {patient.patientType === "hmo"
                            ? `HMO: ${patient.hmoProvider}`
                            : "Cash Patient"}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {selectedPatient && (
              <div className="rounded-md border bg-muted/40 p-4 text-foreground">
                <div className="flex justify-between items-start">
                  <div>
                    <h3 className="font-medium">{selectedPatient.name}</h3>
                    <p className="text-sm text-muted-foreground">
                      ID: {selectedPatient.id}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm">Current Balance</p>
                    <p
                      className={
                        (accountBalance ?? 0) > 0
                          ? "font-medium text-green-600"
                          : "font-medium"
                      }
                    >
                      {accountLoading ? (
                        <span className="inline-flex items-center gap-2">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Loading account balance...
                        </span>
                      ) : accountBalance === null ? (
                        "Unavailable"
                      ) : (
                        `₦${accountBalance.toLocaleString()}`
                      )}
                    </p>
                    {accountError && (
                      <div className="mt-1">
                        <p className="text-sm text-destructive">
                          {accountError}
                        </p>
                        <Button
                          type="button"
                          variant="link"
                          className="h-auto p-0"
                          disabled={accountLoading || isProcessing}
                          onClick={() => handleSelectPatient(selectedPatient)}
                        >
                          {accountLoading && (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          )}
                          {accountLoading
                            ? "Loading account balance..."
                            : "Retry account balance"}
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {selectedPatient && accountTransactions.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Account Transaction Ledger</CardTitle>
                  <CardDescription>
                    Persisted deposits, redemptions, and credits for this
                    patient.
                  </CardDescription>
                </CardHeader>
                <CardContent>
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
                            {new Date(transaction.createdAt).toLocaleString()}
                          </TableCell>
                          <TableCell>
                            {patientAccountTransactionLabel(transaction.type)}
                          </TableCell>
                          <TableCell>
                            {transaction.type === "bill_debit" ? "-" : "+"}₦
                            {transaction.amount.toLocaleString()}
                          </TableCell>
                          <TableCell>
                            {patientAccountTransactionReference(transaction)}
                          </TableCell>
                          <TableCell>
                            ₦{transaction.balanceAfter.toLocaleString()}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )}

            <div className="space-y-2">
              <Label htmlFor="amount">Deposit Amount (₦)</Label>
              <Input
                id="amount"
                type="text"
                placeholder="Enter amount"
                disabled={isProcessing || accountLoading}
                value={amount}
                onChange={handleAmountChange}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="payment-method">Payment Method</Label>
              <Select
                disabled={isProcessing || accountLoading}
                value={paymentMethod}
                onValueChange={(value) =>
                  setPaymentMethod(value as "cash" | "card" | "transfer")
                }
              >
                <SelectTrigger id="payment-method">
                  <SelectValue placeholder="Select payment method" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="card">Card</SelectItem>
                  <SelectItem value="transfer">Bank Transfer</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {(paymentMethod === "card" || paymentMethod === "transfer") && (
              <div className="space-y-2">
                <Label htmlFor="deposit-reference">Payment Reference</Label>
                <Input
                  id="deposit-reference"
                  disabled={isProcessing || accountLoading}
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  placeholder="Enter POS or transfer reference"
                />
              </div>
            )}

            <div className="flex justify-end space-x-2">
              <Button
                variant="outline"
                type="button"
                disabled={isProcessing}
                onClick={() => router.push("/billing")}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  isProcessing || accountLoading || !selectedPatient || !amount
                }
              >
                {isProcessing ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <CreditCard className="mr-2 h-4 w-4" />
                )}
                {isProcessing ? "Processing..." : "Process Deposit"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
