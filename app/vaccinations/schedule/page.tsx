"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import {
  usePatientStore,
  type PatientSearchResult,
} from "@/lib/client/stores/patient-store";
import { usePharmacyStore } from "@/lib/client/stores/pharmacy-store";
import {
  useVaccinationStore,
  type VaccinationOrder,
} from "@/lib/client/stores/vaccination-store";
import { CalendarClock, Loader2 } from "lucide-react";

const doseLabels: Record<VaccinationOrder["doseType"], string> = {
  initial: "Initial dose",
  review: "Review dose",
  subsequent: "Subsequent dose",
  one_off: "One-off dose",
};

function localDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function localTime() {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Lagos",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date());
}

export default function ScheduleVaccinationPage() {
  const { toast } = useToast();
  const { searchPatients } = usePatientStore();
  const { products, loadProducts } = usePharmacyStore();
  const { orders, loadOrders, checkEligibility, schedule } =
    useVaccinationStore();
  const [patientQuery, setPatientQuery] = useState("");
  const debouncedPatientQuery = useDebouncedSearch(patientQuery);
  const [patients, setPatients] = useState<PatientSearchResult[]>([]);
  const [isSearchingPatients, setIsSearchingPatients] = useState(false);
  const [selectedPatient, setSelectedPatient] =
    useState<PatientSearchResult | null>(null);
  const [vaccineCode, setVaccineCode] = useState("");
  const [doseType, setDoseType] =
    useState<VaccinationOrder["doseType"]>("initial");
  const [date, setDate] = useState(localDate);
  const [time, setTime] = useState(localTime);
  const [notes, setNotes] = useState("");
  const [eligibility, setEligibility] = useState<{
    eligible: boolean;
    issue?: string;
  } | null>(null);
  const [eligibilityLoading, setEligibilityLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [appointmentsPage, setAppointmentsPage] = useState(1);
  const pageSize = 5;
  const vaccines = useMemo(
    () => products.filter((item) => item.type === "vaccine" && item.active),
    [products],
  );
  const visibleOrders = orders.slice(
    (appointmentsPage - 1) * pageSize,
    appointmentsPage * pageSize,
  );

  useEffect(() => {
    void loadProducts("vaccine").catch((error) =>
      toast({
        title: "Unable to load vaccines",
        description:
          error instanceof Error ? error.message : "Refresh and retry.",
        variant: "destructive",
      }),
    );
    void loadOrders().catch((error) =>
      toast({
        title: "Unable to load vaccination appointments",
        description:
          error instanceof Error ? error.message : "Refresh and retry.",
        variant: "destructive",
      }),
    );
  }, [loadProducts, loadOrders, toast]);

  useEffect(() => {
    let active = true;
    if (debouncedPatientQuery.trim().length < 3) {
      setPatients([]);
      setIsSearchingPatients(false);
      return () => {
        active = false;
      };
    }
    setIsSearchingPatients(true);
    void searchPatients(debouncedPatientQuery, "name")
      .then((results) => {
        if (active) setPatients(results);
      })
      .catch((error) => {
        if (active)
          toast({
            title: "Patient search failed",
            description:
              error instanceof Error ? error.message : "Please retry.",
            variant: "destructive",
          });
      })
      .finally(() => {
        if (active) setIsSearchingPatients(false);
      });
    return () => {
      active = false;
    };
  }, [debouncedPatientQuery, searchPatients, toast]);

  useEffect(() => {
    let active = true;
    if (!selectedPatient || !vaccineCode) {
      setEligibility(null);
      return () => {
        active = false;
      };
    }
    setEligibilityLoading(true);
    void checkEligibility({
      patientNumber: selectedPatient.id,
      vaccineCode,
      doseType,
    })
      .then((result) => {
        if (active) setEligibility(result);
      })
      .catch((error) => {
        if (active) {
          setEligibility(null);
          toast({
            title: "Eligibility could not be checked",
            description:
              error instanceof Error ? error.message : "Please retry.",
            variant: "destructive",
          });
        }
      })
      .finally(() => {
        if (active) setEligibilityLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedPatient, vaccineCode, doseType, checkEligibility, toast]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedPatient || !vaccineCode) return;
    setSubmitting(true);
    try {
      const order = await schedule({
        patientNumber: selectedPatient.id,
        vaccineCode,
        doseType,
        date,
        time,
        notes,
      });
      toast({
        title: "Vaccination scheduled",
        description: `${order.id} · ${order.status.replaceAll("_", " ")}`,
      });
      setSelectedPatient(null);
      setPatientQuery("");
      setVaccineCode("");
      setDoseType("initial");
      setNotes("");
      await loadOrders(undefined, true);
    } catch (error) {
      toast({
        title: "Unable to schedule vaccination",
        description:
          error instanceof Error
            ? error.message
            : "Review the appointment details.",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              Schedule Vaccination
            </h1>
            <p className="text-muted-foreground">
              Search is server-backed and begins after three typed characters.
              Clinical review, payment, and HMO authorization remain required
              gates.
            </p>
          </div>
          <Button variant="outline" asChild>
            <Link href="/vaccinations">Vaccination Center</Link>
          </Button>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>New vaccination appointment</CardTitle>
            <CardDescription>
              Eligibility warnings can be reviewed and overridden by authorized
              clinical staff with a recorded reason.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="space-y-5">
              <fieldset
                disabled={submitting}
                className="space-y-5 border-0 p-0"
              >
                <div className="space-y-2">
                  <Label htmlFor="patient-search">Patient</Label>
                  {selectedPatient ? (
                    <div className="flex items-center justify-between rounded-md border p-3">
                      <div>
                        <strong>{selectedPatient.name}</strong>
                        <p className="text-sm text-muted-foreground">
                          {selectedPatient.id} ·{" "}
                          {selectedPatient.patientType.toUpperCase()} ·{" "}
                          {selectedPatient.phone}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setSelectedPatient(null);
                          setPatientQuery("");
                        }}
                      >
                        Change
                      </Button>
                    </div>
                  ) : (
                    <>
                      <Input
                        id="patient-search"
                        placeholder="Type at least 3 letters of patient name or number"
                        value={patientQuery}
                        disabled={isSearchingPatients}
                        onChange={(event) =>
                          setPatientQuery(event.target.value)
                        }
                      />
                      {isSearchingPatients && (
                        <p
                          role="status"
                          className="flex items-center gap-2 text-sm text-muted-foreground"
                        >
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Searching patients...
                        </p>
                      )}
                      <div className="max-h-52 space-y-1 overflow-y-auto">
                        {patients.map((patient) => (
                          <button
                            key={patient.id}
                            type="button"
                            disabled={isSearchingPatients}
                            onClick={() => {
                              setSelectedPatient(patient);
                              setPatients([]);
                            }}
                            className="w-full rounded border p-2 text-left hover:bg-muted disabled:opacity-50"
                          >
                            <span className="font-medium">{patient.name}</span>
                            <span className="ml-2 text-sm text-muted-foreground">
                              {patient.id} · {patient.patientType.toUpperCase()}
                            </span>
                          </button>
                        ))}
                      </div>
                      {!isSearchingPatients &&
                        debouncedPatientQuery.trim().length >= 3 &&
                        patients.length === 0 && (
                          <p className="text-sm text-muted-foreground">
                            No matching patients.
                          </p>
                        )}
                    </>
                  )}
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <Label>
                    Vaccine
                    <Select
                      value={vaccineCode}
                      onValueChange={(value) => {
                        setVaccineCode(value);
                        setDoseType(
                          vaccines.find((vaccine) => vaccine.id === value)
                            ?.totalRequiredDoses === 1
                            ? "one_off"
                            : "initial",
                        );
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Choose vaccine" />
                      </SelectTrigger>
                      <SelectContent>
                        {vaccines.map((vaccine) => (
                          <SelectItem
                            key={vaccine.id}
                            value={vaccine.id}
                            disabled={vaccine.available < 1}
                          >
                            {vaccine.name} · available {vaccine.available}
                            {vaccine.governmentProvided
                              ? " · government provided"
                              : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Label>
                  <Label>
                    Dose type
                    <Select
                      value={doseType}
                      onValueChange={(value) =>
                        setDoseType(value as VaccinationOrder["doseType"])
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(doseLabels).map(([value, label]) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Label>
                  <Label>
                    Appointment date
                    <Input
                      required
                      type="date"
                      value={date}
                      onChange={(event) => setDate(event.target.value)}
                    />
                  </Label>
                  <Label>
                    Appointment time
                    <Input
                      required
                      value={time}
                      onChange={(event) => setTime(event.target.value)}
                      placeholder="09:00 AM"
                    />
                  </Label>
                </div>
                {eligibility && (
                  <div
                    role="status"
                    className={`rounded-md border p-3 text-sm ${eligibility.eligible ? "border-green-600/30 bg-green-50 text-green-900" : "border-amber-600/30 bg-amber-50 text-amber-900"}`}
                  >
                    {eligibilityLoading
                      ? "Checking eligibility..."
                      : eligibility.eligible
                        ? "Eligible based on current dose history."
                        : `Clinical review required: ${eligibility.issue}`}
                  </div>
                )}
                <Label>
                  Scheduling notes
                  <Textarea
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    rows={3}
                    className="mb-4"
                  />
                </Label>
                <Button
                  type="submit"
                  disabled={
                    !selectedPatient ||
                    !vaccineCode ||
                    submitting ||
                    eligibilityLoading
                  }
                >
                  {submitting ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <CalendarClock className="mr-2 h-4 w-4" />
                  )}
                  {submitting ? "Scheduling..." : "Schedule and reserve dose"}
                </Button>
              </fieldset>
            </form>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Appointments</CardTitle>
            <CardDescription>
              Current persistent vaccination queue.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {visibleOrders.map((order) => (
              <div
                key={order.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border p-3"
              >
                <div>
                  <strong>{order.patientName}</strong>
                  <p className="text-sm text-muted-foreground">
                    {order.patientId} · {order.vaccineName} ·{" "}
                    {doseLabels[order.doseType]} · {order.date}
                  </p>
                </div>
                <Badge variant="outline">
                  {order.status.replaceAll("_", " ")}
                </Badge>
              </div>
            ))}
            <PaginationControls
              page={appointmentsPage}
              pageSize={pageSize}
              totalItems={orders.length}
              onPageChange={setAppointmentsPage}
            />
            {!orders.length && (
              <p className="py-6 text-center text-muted-foreground">
                No vaccination appointments yet.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </MainLayout>
  );
}
