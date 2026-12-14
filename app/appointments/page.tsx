"use client";

import type React from "react";

import { useState, useCallback, useEffect, memo } from "react";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { PageLoading } from "@/components/ui/page-loading";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { PatientCareStatusBadge } from "@/components/patient-care-status-badge";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/components/ui/use-toast";
import { format } from "date-fns";
// Update the imports to include the necessary icons
import {
  Search,
  X,
  Edit,
  ArrowUpDown,
  CheckSquare,
  Stethoscope,
  CalendarIcon,
  Clock,
  Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { Appointment, Patient } from "@/lib/client/types/domain";
import { usePatientStore } from "@/lib/client/stores/patient-store";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import { useAppointmentStore } from "@/lib/client/stores/appointment-store";
import { useBillingStore } from "@/lib/client/stores/billing-store";
import { useAuth } from "@/context/auth-context";
import { useRouter } from "next/navigation";
// Add this import for the dialog components
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Toaster } from "@/components/ui/toaster";
import { DoctorsOnDutyPanel } from "@/components/doctors-on-duty-panel";
import { apiRequest } from "@/lib/client/api/request";

type LabCatalogItem = { id: string; testCode: string; name: string; price: number };
function LabTestPicker({ selected, onChange }: { selected: string[]; onChange: (ids: string[]) => void }) {
  const [query, setQuery] = useState("");
  const [tests, setTests] = useState<LabCatalogItem[]>([]);
  const [matches, setMatches] = useState<LabCatalogItem[]>([]);
  useEffect(() => { let live = true; void apiRequest<{ tests: LabCatalogItem[] }>("/api/appointments/lab-tests").then(result => { if (live) setTests(result.tests); }).catch(() => undefined); return () => { live = false; }; }, []);
  useEffect(() => { const timer = setTimeout(() => setMatches(query.trim().length >= 3 ? tests.filter(test => `${test.name} ${test.testCode}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 8) : []), 250); return () => clearTimeout(timer); }, [query, tests]);
  const chosen = tests.filter(test => selected.includes(test.testCode));
  return <div className="space-y-2 rounded-md border p-3"><Label>Search laboratory tests (3 characters minimum)</Label><Input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search test name or code" />{matches.length > 0 && <div className="max-h-40 overflow-auto rounded border">{matches.map(test => <button type="button" key={test.id} className="flex w-full justify-between px-3 py-2 text-left hover:bg-muted" onClick={() => { if (!selected.includes(test.testCode)) onChange([...selected, test.testCode]); setQuery(""); }}><span>{test.name} ({test.testCode})</span><span>₦{Number(test.price).toLocaleString()}</span></button>)}</div>}{chosen.map(test => <div key={test.testCode} className="flex justify-between text-sm"><span>{test.name} · ₦{Number(test.price).toLocaleString()}</span><Button type="button" variant="ghost" size="sm" onClick={() => onChange(selected.filter(code => code !== test.testCode))}>Remove</Button></div>)}<p className="text-sm font-medium">Total Lab Fee: ₦{chosen.reduce((sum, test) => sum + Number(test.price), 0).toLocaleString()}</p></div>;
}

// Patient selection component - extracted and memoized to prevent unnecessary re-renders
interface PatientSelectionCardProps {
  searchTerm: string;
  searchBy: string;
  setSearchBy: (value: string) => void;
  handleSearchInputChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  handleSearch: () => void;
  searchSuggestions: Array<Patient>;
  isLoadingPatientSuggestions: boolean;
  isSearchingPatients: boolean;
  disabled?: boolean;
  handleSuggestionSelect: (patient: Patient) => void;
  selectedPatient: string | null;
  getPatientById: (id: string) =>
    | {
        id: string;
        name: string;
        gender: string;
        age: number;
        patientType: string;
        hmoProvider?: string;
        phone?: string;
      }
    | null
    | undefined;
  setSelectedPatient: (id: string | null) => void;
  setSearchTerm: (term: string) => void;
  setSearchSuggestions: React.Dispatch<React.SetStateAction<Patient[]>>;
}

const PatientSelectionCard = memo(
  ({
    searchTerm,
    searchBy,
    setSearchBy,
    handleSearchInputChange,
    handleSearch,
    searchSuggestions,
    isLoadingPatientSuggestions,
    isSearchingPatients,
    disabled,
    handleSuggestionSelect,
    selectedPatient,
    getPatientById,
    setSelectedPatient,
    setSearchTerm,
    setSearchSuggestions,
  }: PatientSelectionCardProps) => (
    <Card>
      <CardHeader>
        <CardTitle>Patient Information</CardTitle>
        <CardDescription>Search for a patient</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex space-x-2">
          <Select defaultValue={searchBy} onValueChange={setSearchBy} disabled={disabled}>
            <SelectTrigger className="w-30">
              <SelectValue placeholder="Search by" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="name">Name</SelectItem>
              <SelectItem value="id">ID</SelectItem>
              <SelectItem value="phone">Phone</SelectItem>
            </SelectContent>
          </Select>
          <div className="flex-1 relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder={`Search by ${searchBy}...`}
              className="pl-8"
              value={searchTerm}
              onChange={handleSearchInputChange}
              onKeyDown={(e) => e.key === "Enter" && handleSearch()}
              disabled={disabled}
            />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="absolute right-0 top-0 h-full"
              onClick={handleSearch}
              disabled={disabled || isSearchingPatients || isLoadingPatientSuggestions}
            >
              {isSearchingPatients || isLoadingPatientSuggestions ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            </Button>

            {/* Search suggestions dropdown */}
            {isLoadingPatientSuggestions && (
              <div className="absolute z-10 mt-1 w-full rounded-md border bg-background px-4 py-3 text-sm text-muted-foreground" role="status">
                Searching patients...
              </div>
            )}
            {!isLoadingPatientSuggestions && searchSuggestions.length > 0 && (
              <div className="absolute z-10 w-full mt-1 bg-white border rounded-md shadow-lg max-h-60 overflow-auto">
                {searchSuggestions.map((patient) => (
                  <div
                    key={patient.id}
                    className={`px-4 py-2 hover:bg-gray-100 ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
                    onClick={() => { if (!disabled) handleSuggestionSelect(patient); }}
                  >
                    <div className="font-medium">{patient.name}</div>
                    <div className="text-sm text-muted-foreground">
                      ID: {patient.id} • {patient.gender}, {patient.age} years
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <Label>Selected Patient</Label>
          {selectedPatient ? (
            <div className="p-3 border rounded-md flex justify-between items-center">
              <div>
                <p className="font-medium">
                  {getPatientById(selectedPatient)?.name}
                </p>
                <p className="text-sm text-muted-foreground">
                  ID: {selectedPatient} •{" "}
                  {getPatientById(selectedPatient)?.gender},{" "}
                  {getPatientById(selectedPatient)?.age} years
                </p>
                <p className="text-sm text-muted-foreground">
                  Patient Type:{" "}
                  {getPatientById(selectedPatient)?.patientType.toUpperCase()}
                  {getPatientById(selectedPatient)?.hmoProvider &&
                    ` • HMO: ${getPatientById(selectedPatient)?.hmoProvider}`}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => {
                  setSelectedPatient(null);
                  setSearchTerm("");
                  setSearchSuggestions([]);
                }}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ) : (
            <div className="p-3 border rounded-md text-center text-muted-foreground">
              No patient selected
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
);

PatientSelectionCard.displayName = "PatientSelectionCard";

export default function AppointmentsPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const router = useRouter();
  const [date, setDate] = useState<Date | undefined>(new Date());
  const [todayPage, setTodayPage] = useState(1);
  const [selectedDatePage, setSelectedDatePage] = useState(1);
  const appointmentPageSize = 5;
  const [selectedTime, setSelectedTime] = useState<string>("");
  const [appointmentType, setAppointmentType] =
    useState<string>("initial");
  const [consultationType, setConsultationType] = useState<string>("initial");
  const [selectedDoctor, setSelectedDoctor] = useState<string>("");
  const [selectedDepartmentId, setSelectedDepartmentId] = useState("");
  const [preferredShiftCode, setPreferredShiftCode] = useState("");
  const [includeStandbyOverride, setIncludeStandbyOverride] = useState(false);
  const [notes, setNotes] = useState<string>("");
  const [immediateLabTestIds, setImmediateLabTestIds] = useState<string[]>([]);
  const [scheduledLabTestIds, setScheduledLabTestIds] = useState<string[]>([]);
  const [searchTerm, setSearchTerm] = useState<string>("");
  const debouncedSearchTerm = useDebouncedSearch(searchTerm);
  const [searchBy, setSearchBy] = useState<string>("name");
  const [selectedPatient, setSelectedPatient] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>("immediate");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  // Add presentingComplaints and historyOfComplaints to the state
  const [presentingComplaints, setPresentingComplaints] = useState<string>("");
  const [historyOfComplaints, setHistoryOfComplaints] = useState<string>("");
  const [editingAppointment, setEditingAppointment] = useState<string | null>(
    null
  );
  // Add state for search suggestions after the other state declarations
  const [searchSuggestions, setSearchSuggestions] = useState<
    Patient[]
  >([]);
  const [isLoadingPatientSuggestions, setIsLoadingPatientSuggestions] = useState(false);
  const [isSearchingPatients, setIsSearchingPatients] = useState(false);
  const [pendingAppointmentActions, setPendingAppointmentActions] = useState<Record<string, boolean>>({});
  const [patientExitDialogOpen, setPatientExitDialogOpen] = useState(false);
  const [patientExitAppointment, setPatientExitAppointment] = useState<Appointment | null>(null);
  const [patientExitReason, setPatientExitReason] = useState(
    "Patient left before completion - unused paid items credited to balance",
  );
  // const [searchInputValue, setSearchInputValue] = useState<string>("");
  // Add these state variables after the other state declarations (around line 40)
  const [showCancelDialog, setShowCancelDialog] = useState<boolean>(false);
  const [cancellingAppointmentId, setCancellingAppointmentId] = useState<
    string | null
  >(null);
  const [cancellingAppointmentInfo, setCancellingAppointmentInfo] = useState<{
    patientName: string;
    isPaid: boolean;
    patientType: string;
  } | null>(null);

  const patientRecords = usePatientStore((state) => state.patients);
  const searchPatients = usePatientStore((state) => state.searchPatients);
  const loadPatient = usePatientStore((state) => state.loadPatient);
  const appointmentOptions = useAppointmentStore((state) => state.options);
  const loadAppointmentOptions = useAppointmentStore((state) => state.loadOptions);
  const loadAppointments = useAppointmentStore((state) => state.loadAppointments);
  const appointments = useAppointmentStore((state) => state.appointments);
  const appointmentsLoaded = useAppointmentStore((state) => state.isLoaded);
  const appointmentLoadError = useAppointmentStore((state) => state.error);
  const createAppointment = useAppointmentStore((state) => state.createAppointment);
  const saveAppointment = useAppointmentStore((state) => state.updateAppointment);
  const checkInAppointment = useAppointmentStore((state) => state.checkInAppointment);
  const cancelAppointment = useAppointmentStore((state) => state.cancelAppointment);
  const closeVisitForPatientExit = useBillingStore((state) => state.closeVisitForPatientExit);
  const canClosePatientExit = ["super_admin", "manager", "cash_point", "registration"].includes(user?.role ?? "");
  const [initialLoadFinished, setInitialLoadFinished] = useState(
    () => appointmentsLoaded && !!appointmentOptions
  );
  const [initialLoadError, setInitialLoadError] = useState<string | null>(null);
  const [isRetryingInitialLoad, setIsRetryingInitialLoad] = useState(false);

  const hospitalSettings = appointmentOptions?.settings;
  const allDoctors = appointmentOptions?.doctors ?? [];
  const activeDoctors = allDoctors.filter((doctor) => doctor.status === "active");
  const departments = appointmentOptions?.departments ?? [];
  const getPatientById = (id: string) => patientRecords.find((patient) => patient.id === id);
  const getAppointmentById = (id: string) => appointments.find((appointment) => appointment.id === id);
  const getStaffById = (id: string) => allDoctors.find((doctor) => doctor.id === id);

  useEffect(() => {
    let active = true;
    void Promise.allSettled([loadAppointments(), loadAppointmentOptions()])
      .then((results) => {
        const failed = results.find((result) => result.status === "rejected");
        const current = useAppointmentStore.getState();
        const missingData = !current.isLoaded || !current.options;
        if (active) setInitialLoadError(failed?.status === "rejected"
          ? (failed.reason instanceof Error ? failed.reason.message : "Unable to load appointments.")
          : missingData ? "Appointment data did not finish loading. Please retry." : null);
      })
      .finally(() => { if (active) setInitialLoadFinished(true); });
    return () => { active = false; };
  }, [loadAppointments, loadAppointmentOptions]);

  // Get time slots from hospital settings or use defaults
  const timeSlots = hospitalSettings?.appointmentTimeSlots ?? [];

  // Get consultation types from hospital settings or use defaults
  const consultationTypes = (hospitalSettings?.appointmentTypes ?? []).filter((type) => type.active);

  const configuredAppointmentTypes = hospitalSettings?.appointmentTypes ?? [];
  const appointmentTypes = configuredAppointmentTypes.filter((type) => type.active && type.value !== "vaccination");
  const immediateTypeConfig = appointmentTypes.find((type) => type.value === consultationType);
  const scheduledTypeConfig = appointmentTypes.find((type) => type.value === appointmentType);
  const departmentCode = (name: string) => name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const defaultDepartmentId = (code?: string) => departments.find((department) => departmentCode(department.name) === code)?.id ?? "";
  const immediateDepartmentDoctors = activeDoctors.filter((doctor) => !selectedDepartmentId || doctor.departmentId === selectedDepartmentId);
  const immediateDoctors = immediateDepartmentDoctors.filter((doctor) => includeStandbyOverride || (doctor.isOnDuty && doctor.acceptingNewPatients) || (["emergency", "specialist"].includes(consultationType) && doctor.isStandbyOnCall));
  const scheduledDoctors = activeDoctors.filter((doctor) => !selectedDepartmentId || doctor.departmentId === selectedDepartmentId);

  useEffect(() => {
    if (!selectedDepartmentId && immediateTypeConfig?.defaultDepartmentCode) setSelectedDepartmentId(defaultDepartmentId(immediateTypeConfig.defaultDepartmentCode));
  }, [consultationType, immediateTypeConfig?.defaultDepartmentCode]);
  useEffect(() => {
    if (!selectedDepartmentId && scheduledTypeConfig?.defaultDepartmentCode) setSelectedDepartmentId(defaultDepartmentId(scheduledTypeConfig.defaultDepartmentCode));
  }, [appointmentType, scheduledTypeConfig?.defaultDepartmentCode]);
  useEffect(() => {
    const doctorAssignmentRequired =
      activeTab === "immediate"
        ? immediateTypeConfig?.routingTarget === "doctor" || consultationType === "emergency"
        : scheduledTypeConfig?.routingTarget === "doctor" || appointmentType === "emergency";
    if (!doctorAssignmentRequired) {
      setSelectedDoctor("");
      return;
    }
    const choices = activeTab === "immediate" ? immediateDoctors : scheduledDoctors;
    const eligible = choices.length === 1 ? choices[0] : undefined;
    if (eligible) setSelectedDoctor(eligible.id);
  }, [
    selectedDepartmentId,
    activeTab,
    consultationType,
    appointmentType,
    includeStandbyOverride,
    immediateTypeConfig?.routingTarget,
    scheduledTypeConfig?.routingTarget,
  ]);

  const lastCompletedVisitDate = (patientId: string | null) => {
    const patient = patientId ? getPatientById(patientId) : undefined;
    return patient?.visits?.filter((visit) => visit.workflowStatus === "completed").sort((left, right) => right.date.localeCompare(left.date))[0]?.date;
  };

  // Filter appointments for today
  const todaysAppointments = appointments.filter(
    (appointment) => appointment.date === format(new Date(), "yyyy-MM-dd")
  );

  // Filter appointments for selected date
  const selectedDateAppointments = date
    ? appointments.filter(
        (appointment) => appointment.date === format(date, "yyyy-MM-dd")
      )
    : [];
  const visibleTodayAppointments = todaysAppointments.slice(
    (todayPage - 1) * appointmentPageSize,
    todayPage * appointmentPageSize,
  );
  const visibleSelectedDateAppointments = selectedDateAppointments.slice(
    (selectedDatePage - 1) * appointmentPageSize,
    selectedDatePage * appointmentPageSize,
  );

  useEffect(() => {
    let active = true;
    if (!debouncedSearchTerm || debouncedSearchTerm !== searchTerm.trim() || selectedPatient) {
      setSearchSuggestions([]);
      setIsLoadingPatientSuggestions(false);
      return;
    }
    setIsLoadingPatientSuggestions(true);
    void searchPatients(debouncedSearchTerm, searchBy)
      .then((results) => { if (active) setSearchSuggestions(results.slice(0, 5)); })
      .catch(() => { if (active) setSearchSuggestions([]); })
      .finally(() => { if (active) setIsLoadingPatientSuggestions(false); });
    return () => { active = false; };
  }, [debouncedSearchTerm, searchTerm, searchBy, searchPatients, selectedPatient]);

  // Billing and doctor-change rules are managed by the Phase 3 billing backend.
  const isAppointmentBillPending = (_appointmentId: string) => false;
  const isAppointmentBillPaid = (_appointmentId: string) => false;
  const canChangeDoctorForAppointment = (_appointmentId: string) => false;

  // Fix for search input - update both the input value and search term
  const handleSearchInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const term = e.target.value;
      setSearchTerm(term);
      setSelectedPatient(null);
      setSearchSuggestions([]);
    },
    []
  );

  // Function to select a patient from suggestions
  const handleSuggestionSelect = useCallback(
    (patient: Patient) => {
      setSearchSuggestions([]);
      setSearchTerm(
        searchBy === "name"
          ? patient.name
          : searchBy === "id"
          ? patient.id
          : patient.phone
      );
      setSelectedPatient(patient.id);
    },
    [searchBy]
  );

  // Handle search button click
  const handleSearch = useCallback(async () => {
    if (searchTerm.trim().length < 3) {
      toast({
        title: "Search term too short",
        description: "Enter at least 3 characters to find patients.",
        variant: "destructive",
      });
      return;
    }
    if (!debouncedSearchTerm || debouncedSearchTerm !== searchTerm.trim()) return;

    setIsSearchingPatients(true);
    try {
      const results = await searchPatients(debouncedSearchTerm, searchBy);
      if (results.length === 0) {
        toast({ title: "No patients found", description: "No patients match your search criteria.", variant: "destructive" });
      } else if (results.length === 1) {
        setSelectedPatient(results[0].id);
        setSearchTerm(searchBy === "name" ? results[0].name : searchBy === "id" ? results[0].id : results[0].phone);
        setSearchSuggestions([]);
      } else {
        setSearchSuggestions(results);
      }
    } catch (error) {
      toast({ title: "Search failed", description: error instanceof Error ? error.message : "Unable to search patients.", variant: "destructive" });
    } finally {
      setIsSearchingPatients(false);
    }
  }, [searchTerm, debouncedSearchTerm, searchBy, searchPatients, toast]);

  // Handle immediate consultation creation
  const handleCreateConsultation = async () => {
    if (!selectedPatient) {
      toast({
        title: "Patient required",
        description: "Please select a patient for this consultation.",
        variant: "destructive",
      });
      return;
    }

    if (!consultationType) {
      toast({
        title: "Consultation type required",
        description: "Please select a consultation type.",
        variant: "destructive",
      });
      return;
    }

    if (immediateTypeConfig?.routingTarget === "doctor" && !selectedDoctor) {
      toast({
        title: "Doctor required",
        description: "Please select a doctor for this consultation.",
        variant: "destructive",
      });
      return;
    }
    if (immediateTypeConfig?.routingTarget === "diagnostic_only" && !immediateLabTestIds.length) { toast({ title: "Laboratory test required", description: "Select at least one lab test.", variant: "destructive" }); return; }

    if (!presentingComplaints && (immediateTypeConfig?.routingTarget === "doctor" || consultationType === "emergency")) {
      toast({
        title: "Presenting complaints required",
        description: "Please enter the presenting complaints.",
        variant: "destructive",
      });
      return;
    }

    setIsSubmitting(true);

    try {
      const patient = getPatientById(selectedPatient);
      const doctor = selectedDoctor ? getStaffById(selectedDoctor) : null;
      if (!patient) throw new Error("Patient not found");
      if (immediateTypeConfig?.routingTarget === "doctor" && !doctor) throw new Error("Doctor not found");
      const consultationLabel = immediateTypeConfig?.label || "Consultation";
      const appointment = await createAppointment({
        patientId: patient.id,
        date: format(new Date(), "yyyy-MM-dd"),
        time: format(new Date(), "hh:mm a"),
        type: "consultation",
        consultationType: consultationType as NonNullable<Appointment["consultationType"]>,
        doctorId: doctor?.id,
        departmentId: selectedDepartmentId || undefined,
        includeStandbyOverride,
        notes: notes || `Walk-in ${consultationLabel}`,
        presentingComplaints,
        historyOfComplaints: historyOfComplaints || "",
        walkIn: true,
        labTestIds: immediateLabTestIds,
      });
      toast({
        title: "Consultation created successfully",
        description: `${consultationLabel} for ${patient.name}${doctor ? ` with ${doctor.name}` : ""} has been entered. Visit status: ${appointment.visitStatus?.replaceAll("_", " ") || "awaiting payment authorization"}.`,
      });

      // Reset form
      setSelectedPatient(null);
      setConsultationType("initial");
      setSelectedDoctor("");
      setSelectedDepartmentId("");
      setIncludeStandbyOverride(false);
      setNotes("");
      setSearchTerm("");
      setSearchSuggestions([]);
      setPresentingComplaints("");
      setHistoryOfComplaints("");
      setImmediateLabTestIds([]);
    } catch (error) {
      toast({
        title: "Failed to create consultation",
        description: error instanceof Error ? error.message : "There was an error creating the consultation. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle appointment scheduling
  const handleScheduleAppointment = async () => {
    if (!selectedPatient) {
      toast({
        title: "Patient required",
        description: "Please select a patient for this appointment.",
        variant: "destructive",
      });
      return;
    }

    if (!date) {
      toast({
        title: "Date required",
        description: "Please select a date for this appointment.",
        variant: "destructive",
      });
      return;
    }

    if (!selectedTime) {
      toast({
        title: "Time required",
        description: "Please select a time for this appointment.",
        variant: "destructive",
      });
      return;
    }

    if (!appointmentType) {
      toast({
        title: "Appointment type required",
        description: "Please select an appointment type.",
        variant: "destructive",
      });
      return;
    }

    if (!scheduledTypeConfig) {
      toast({
        title: "Consultation type required",
        description: "Please select a consultation type.",
        variant: "destructive",
      });
      return;
    }

    if (scheduledTypeConfig?.routingTarget === "doctor" && !selectedDoctor) {
      toast({
        title: "Doctor required",
        description: "Please select a doctor for this consultation.",
        variant: "destructive",
      });
      return;
    }
    if (scheduledTypeConfig?.routingTarget === "diagnostic_only" && !scheduledLabTestIds.length) { toast({ title: "Laboratory test required", description: "Select at least one lab test.", variant: "destructive" }); return; }

    if ((scheduledTypeConfig?.routingTarget === "doctor" || appointmentType === "emergency") && !presentingComplaints) {
      toast({
        title: "Presenting complaints required",
        description:
          "Please enter the presenting complaints for this consultation.",
        variant: "destructive",
      });
      return;
    }

    setIsSubmitting(true);

    try {
      const patient = getPatientById(selectedPatient);
      if (!patient) throw new Error("Patient not found");
      const doctor = selectedDoctor ? getStaffById(selectedDoctor) : null;
      const appointment = await createAppointment({
        patientId: patient.id,
        date: format(date, "yyyy-MM-dd"),
        time: selectedTime,
        type: "consultation",
        departmentId: selectedDepartmentId || undefined,
        doctorId: doctor?.id,
        consultationType: appointmentType as NonNullable<Appointment["consultationType"]>,
        labTestIds: scheduledLabTestIds,
        preferredShiftCode: preferredShiftCode || undefined,
        notes: notes || undefined,
        presentingComplaints: scheduledTypeConfig?.routingTarget !== "diagnostic_only" ? presentingComplaints : undefined,
        historyOfComplaints: scheduledTypeConfig?.routingTarget !== "diagnostic_only" ? historyOfComplaints || "" : undefined,
      });
      toast({
        title: "Appointment scheduled successfully",
        description: `${appointmentType.charAt(0).toUpperCase() + appointmentType.slice(1)} for ${patient.name} has been scheduled for ${format(date, "PPP")} at ${selectedTime}${doctor ? ` with ${doctor.name}` : ""}.`,
      });

      // Reset form
      setSelectedPatient(null);
      setDate(new Date());
      setSelectedTime("");
      setAppointmentType("initial");
      setPreferredShiftCode("");
      setConsultationType("initial");
      setSelectedDoctor("");
      setNotes("");
      setSearchTerm("");
      setSearchSuggestions([]);
      setPresentingComplaints("");
      setHistoryOfComplaints("");
      setScheduledLabTestIds([]);
    } catch (error) {
      toast({
        title: "Failed to schedule appointment",
        description: error instanceof Error ? error.message : "There was an error scheduling the appointment. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Add this function to handle opening the cancel dialog (after the other handler functions)
  const handleOpenCancelDialog = async (appointmentId: string) => {
    const appointment = getAppointmentById(appointmentId);
    if (!appointment) return;
    const key = `cancel-dialog:${appointmentId}`;
    setPendingAppointmentActions((current) => ({ ...current, [key]: true }));
    try {
      let patient = getPatientById(appointment.patientId);
      if (!patient) patient = await loadPatient(appointment.patientId);
      setCancellingAppointmentId(appointmentId);
      setCancellingAppointmentInfo({
        patientName: appointment.patientName,
        isPaid: false,
        patientType: patient.patientType,
      });
      setShowCancelDialog(true);
    } catch (error) {
      toast({
        title: "Unable to load patient before cancellation",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingAppointmentActions((current) => ({ ...current, [key]: false }));
    }
  };

  // Add this function to handle the actual cancellation (after the other handler functions)
  const handleConfirmCancelConsultation = async () => {
    if (!cancellingAppointmentId) return;
    const appointmentId = cancellingAppointmentId;
    const key = `cancel-consultation:${appointmentId}`;
    setPendingAppointmentActions((current) => ({ ...current, [key]: true }));
    try {
      const appointment = await cancelAppointment(appointmentId, `Cancelled by ${user?.name || "Reception"}`);
      toast({ title: "Consultation cancelled", description: `${appointment.patientName}'s visit has been cancelled.` });
    } catch (error) {
      toast({ title: "Failed to cancel consultation", description: error instanceof Error ? error.message : "An unexpected error occurred while cancelling the consultation.", variant: "destructive" });
    } finally {
      setShowCancelDialog(false);
      setCancellingAppointmentId(null);
      setCancellingAppointmentInfo(null);
      setPendingAppointmentActions((current) => ({ ...current, [key]: false }));
    }
  };

  // Handle appointment cancellation
  const handleCancelAppointment = async (appointmentId: string) => {
    const key = `cancel:${appointmentId}`;
    setPendingAppointmentActions((current) => ({ ...current, [key]: true }));
    try {
      const appointment = getAppointmentById(appointmentId);
      if (!appointment) return;

      await cancelAppointment(appointmentId);

      toast({
        title: "Appointment cancelled",
        description: `Appointment for ${appointment.patientName} has been cancelled.`,
      });
    } catch (error) {
      toast({
        title: "Failed to cancel appointment",
        description: error instanceof Error ? error.message : "There was an error cancelling the appointment. Please try again.",
        variant: "destructive",
      });
    } finally {
      setPendingAppointmentActions((current) => ({ ...current, [key]: false }));
    }
  };

  // Handle check-in for scheduled appointments
  const handleCheckInAppointment = async (appointmentId: string) => {
    const key = `check-in:${appointmentId}`;
    setPendingAppointmentActions((current) => ({ ...current, [key]: true }));
    try {
      const appointment = getAppointmentById(appointmentId);
      if (!appointment) return;

      const checkedIn = await checkInAppointment(appointmentId);
      const destination = checkedIn.visitStatus === "awaiting_hmo_authorization" ? "HMO Desk" : "Cash Point";
      toast({ title: "Patient checked in", description: `${appointment.patientName} has been checked in and is awaiting ${destination} authorization/payment.` });
    } catch (error) {
      toast({
        title: "Failed to check in patient",
        description: error instanceof Error ? error.message : "There was an error checking in the patient. Please try again.",
        variant: "destructive",
      });
    } finally {
      setPendingAppointmentActions((current) => ({ ...current, [key]: false }));
    }
  };

  const handlePatientLeft = async (appointment: Appointment) => {
    if (!appointment.visitId || !canClosePatientExit) return;
    setPatientExitAppointment(appointment);
    setPatientExitReason(
      "Patient left before completion - unused paid items credited to balance",
    );
    setPatientExitDialogOpen(true);
  };

  const submitPatientExit = async () => {
    const appointment = patientExitAppointment;
    if (!appointment?.visitId || !patientExitReason.trim()) return;
    const key = `patient-exit:${appointment.id}`;
    setPendingAppointmentActions((current) => ({ ...current, [key]: true }));
    try {
      const result = await closeVisitForPatientExit(
        appointment.visitId,
        patientExitReason.trim(),
      );
      setPatientExitDialogOpen(false);
      toast({
        title: result.status === "completed" ? "Visit closed" : "Visit cancelled",
        description: result.creditedAmount > 0
          ? `₦${result.creditedAmount.toLocaleString()} was credited to ${result.patientNumber}'s balance.`
          : "No unused paid items were eligible for balance credit.",
      });
      try {
        await loadAppointments(true);
      } catch (error) {
        toast({
          title: "Visit closed, but appointments could not refresh",
          description: error instanceof Error ? error.message : "Refresh the page to see the updated status.",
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
      setPendingAppointmentActions((current) => ({ ...current, [key]: false }));
    }
  };

  // Handle edit appointment
  const handleEditAppointment = (appointmentId: string) => {
    const appointment = getAppointmentById(appointmentId);
    if (!appointment) return;

    setEditingAppointment(appointmentId);
    setSelectedPatient(appointment.patientId);
    setConsultationType(appointment.consultationType || "initial");
    setSelectedDoctor(appointment.doctorId || "");
    setSelectedDepartmentId(allDoctors.find(doctor => doctor.id === appointment.doctorId)?.departmentId ?? "");
    setPreferredShiftCode(appointment.preferredShiftCode ?? "");
    setNotes(appointment.notes || "");
    setPresentingComplaints(appointment.presentingComplaints || "");
    setHistoryOfComplaints(appointment.historyOfComplaints || "");

    if (appointment.status === "scheduled") {
      setActiveTab("schedule");
      setDate(new Date(appointment.date));
      setSelectedTime(appointment.time);
      setAppointmentType(appointment.consultationType || "initial");
    } else {
      setActiveTab("immediate");
    }
  };

  // Handle save edited appointment
  const handleSaveEditedAppointment = async () => {
    if (!editingAppointment) return;

    const appointment = getAppointmentById(editingAppointment);
    if (!appointment) return;

    setIsSubmitting(true);

    try {
      // Get patient details
      const patient = getPatientById(selectedPatient || "");
      if (!patient) throw new Error("Patient not found");

      // Get doctor details
      const doctor = selectedDoctor ? getStaffById(selectedDoctor) : null;
      const scheduledEdit = appointment.status === "scheduled";
      const editTypeConfig = scheduledEdit ? scheduledTypeConfig : immediateTypeConfig;
      if (editTypeConfig?.routingTarget === "doctor" && !doctor) throw new Error("Select an active doctor.");

      // Update appointment
      const updatedAppointment = {
        ...appointment,
        patientId: patient.id,
        patientName: patient.name,
        doctor: doctor?.name,
        doctorId: doctor?.id,
        consultationType: (scheduledEdit ? appointmentType : consultationType) as
          | "initial"
          | "follow_up"
          | "specialist"
          | "general"
          | "pediatrician",
        notes: notes || appointment.notes,
        presentingComplaints:
          presentingComplaints || appointment.presentingComplaints,
        historyOfComplaints:
          historyOfComplaints || appointment.historyOfComplaints,
      };

      // If it's a scheduled appointment, update date, time and type
      if (appointment.status === "scheduled") {
        updatedAppointment.date = format(date || new Date(), "yyyy-MM-dd");
        updatedAppointment.time = selectedTime || appointment.time;
        updatedAppointment.type = "consultation";
        updatedAppointment.preferredShiftCode = preferredShiftCode || undefined;
      }

      // Update appointment in store
      await saveAppointment(updatedAppointment);

      toast({
        title: "Appointment updated",
        description: `Appointment for ${patient.name} has been updated.`,
      });

      // Reset form and editing state
      setEditingAppointment(null);
      setSelectedPatient(null);
      setConsultationType("initial");
      setSelectedDoctor("");
      setNotes("");
      setSearchTerm("");
      setSearchSuggestions([]);
      setDate(new Date());
      setSelectedTime("");
      setAppointmentType("initial");
      setPresentingComplaints("");
      setHistoryOfComplaints("");
    } catch (error) {
      toast({
        title: "Failed to update appointment",
        description:
          error instanceof Error ? error.message : "There was an error updating the appointment. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle edit consultation
  const handleEditConsultation = (appointmentId: string) => {
    const appointment = getAppointmentById(appointmentId);
    if (!appointment || !appointment.billId) return;

    // Navigate to edit page
    router.push(`/appointments/edit-consultation/${appointment.billId}`);
  };

  // Handle upgrade/downgrade consultation
  const handleUpgradeConsultation = (appointmentId: string) => {
    const appointment = getAppointmentById(appointmentId);
    if (!appointment || !appointment.billId) return;

    // Navigate to upgrade page
    router.push(`/appointments/upgrade-consultation/${appointment.billId}`);
  };

  // Add this function to check if an appointment is completed (after the other utility functions)
  const isAppointmentCompleted = (appointmentId: string) => {
    const appointment = getAppointmentById(appointmentId);
    return appointment?.status === "completed" || appointment?.visitStatus === "completed";
  };

  // Add this function after the other utility functions (around line 400)
  const canCancelConsultation = (appointmentId: string) => {
    const appointment = getAppointmentById(appointmentId);
    if (!appointment) return false;
    return appointment.status === "In Progress" && (appointment.visitStatus === "awaiting_payment" || appointment.visitStatus === "awaiting_hmo_authorization");
  };

  // Update the getStatusDisplay function to handle completed appointments better
  const getStatusDisplay = (status: string, appointmentId: string) => {
    // If the appointment is actually completed but not marked as such, return "Completed"
    if (status === "In Progress" && isAppointmentCompleted(appointmentId)) {
      return "Completed";
    }

    switch (status) {
      case "scheduled":
        return "Scheduled";
      case "completed":
        return "Completed";
      case "cancelled":
        return "Cancelled";
      default:
        return (
          status.charAt(0).toUpperCase() + status.slice(1).replace("_", " ")
        );
    }
  };

  // Update the getStatusBadgeClass function to handle completed appointments better
  const getStatusBadgeClass = (status: string, appointmentId: string) => {
    // If the appointment is actually completed but not marked as such, use the completed style
    if (status === "In Progress" && isAppointmentCompleted(appointmentId)) {
      return "bg-green-50 text-green-800";
    }

    switch (status) {
      case "scheduled":
        return "bg-blue-50 text-blue-800";
      case "In Progress":
        return "bg-yellow-50 text-yellow-800";
      case "completed":
        return "bg-green-50 text-green-800";
      case "cancelled":
        return "bg-red-50 text-red-800";
      default:
        return "";
    }
  };

  if (!initialLoadFinished && !initialLoadError) {
    return <MainLayout><PageLoading label="Loading appointments..." /></MainLayout>;
  }

  if (initialLoadError) {
    return (
      <MainLayout>
        <div className="space-y-4">
          <h1 className="text-3xl font-bold tracking-tight">Appointments</h1>
          <p role="alert" className="text-sm text-destructive">{initialLoadError || appointmentLoadError}</p>
          <Button disabled={isRetryingInitialLoad} onClick={() => {
            setIsRetryingInitialLoad(true);
            void Promise.allSettled([loadAppointments(true), loadAppointmentOptions(true)])
              .then((results) => {
                const failed = results.find((result) => result.status === "rejected");
                const current = useAppointmentStore.getState();
                if (failed?.status === "rejected") setInitialLoadError(failed.reason instanceof Error ? failed.reason.message : "Unable to load appointments.");
                else if (!current.isLoaded || !current.options) setInitialLoadError("Appointment data did not finish loading. Please retry.");
                else {
                  setInitialLoadError(null);
                  setInitialLoadFinished(true);
                }
              })
              .finally(() => setIsRetryingInitialLoad(false));
          }}>{isRetryingInitialLoad && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isRetryingInitialLoad ? "Retrying..." : "Retry"}</Button>
        </div>
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <DoctorsOnDutyPanel />
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Appointments</h1>
          <p className="text-muted-foreground">
            Schedule appointments and create consultations
          </p>
        </div>

        <Tabs
          defaultValue="immediate"
          onValueChange={setActiveTab}
          value={activeTab}
          className="space-y-4"
        >
          <TabsList className="flex h-auto flex-wrap">
            <TabsTrigger value="immediate">Immediate Consultation</TabsTrigger>
            <TabsTrigger value="schedule">Schedule Appointment</TabsTrigger>
            <TabsTrigger value="today">Today's Appointments</TabsTrigger>
            <TabsTrigger value="upcoming">Upcoming Appointments</TabsTrigger>
            <TabsTrigger value="no_show">
              No-Show / Missed (
              {appointments.filter((appointment) => appointment.status === "no_show").length}
              )
            </TabsTrigger>
            <TabsTrigger value="expired">Auto-Closed / Expired</TabsTrigger>
            <TabsTrigger value="completed">Completed</TabsTrigger>
            <TabsTrigger value="cancelled">Cancelled</TabsTrigger>
            <TabsTrigger value="all">All</TabsTrigger>
          </TabsList>

          <TabsContent value="immediate" className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <PatientSelectionCard
                searchTerm={searchTerm}
                searchBy={searchBy}
                setSearchBy={setSearchBy}
                handleSearchInputChange={handleSearchInputChange}
                handleSearch={handleSearch}
                searchSuggestions={searchSuggestions}
                isLoadingPatientSuggestions={isLoadingPatientSuggestions}
                isSearchingPatients={isSearchingPatients}
                disabled={isSubmitting}
                handleSuggestionSelect={handleSuggestionSelect}
                selectedPatient={selectedPatient}
                getPatientById={getPatientById}
                setSelectedPatient={setSelectedPatient}
                setSearchTerm={setSearchTerm}
                setSearchSuggestions={setSearchSuggestions}
              />

              <Card>
                <CardHeader>
                  <CardTitle>
                    {editingAppointment
                      ? "Edit Consultation"
                      : "Create Consultation"}
                  </CardTitle>
                  <CardDescription>
                    {editingAppointment
                      ? "Edit consultation details"
                      : "Create an immediate consultation for a walk-in patient"}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <fieldset disabled={isSubmitting} className="space-y-4 border-0 p-0">
                  <div className="space-y-2">
                    <Label htmlFor="consultationType">Appointment / Consultation Type</Label>
                    <Select
                      value={consultationType}
                      onValueChange={(value) => {
                        setConsultationType(value);
                        setSelectedDoctor("");
                        const departmentCode = appointmentTypes.find(type => type.value === value)?.defaultDepartmentCode;
                        if (!selectedDepartmentId && departmentCode) setSelectedDepartmentId(defaultDepartmentId(departmentCode));
                      }}
                    >
                      <SelectTrigger id="consultationType">
                        <SelectValue placeholder="Select consultation type" />
                      </SelectTrigger>
                      <SelectContent>
                        {consultationTypes.map((type) => (
                          <SelectItem key={type.value} value={type.value}>
                            {type.label} (₦{type.defaultFee.toLocaleString()})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="immediateDepartment">Department</Label>
                    <Select value={selectedDepartmentId || "all"} onValueChange={(value) => {
                      const departmentId = value === "all" ? "" : value;
                      setSelectedDepartmentId(departmentId);
                      setSelectedDoctor("");
                      const choices = activeDoctors.filter(doctor => !departmentId || doctor.departmentId === departmentId).filter(doctor => includeStandbyOverride || (doctor.isOnDuty && doctor.acceptingNewPatients) || (["emergency", "specialist"].includes(consultationType) && doctor.isStandbyOnCall));
                      if ((immediateTypeConfig?.routingTarget === "doctor" || consultationType === "emergency") && choices.length === 1) setSelectedDoctor(choices[0].id);
                    }}>
                      <SelectTrigger id="immediateDepartment"><SelectValue placeholder="All departments" /></SelectTrigger>
                      <SelectContent><SelectItem value="all">All departments</SelectItem>{departments.map(department => <SelectItem key={department.id} value={department.id}>{department.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>

                  <div className={`space-y-2 ${immediateTypeConfig?.routingTarget === "doctor" || consultationType === "emergency" ? "" : "hidden"}`}>
                    <Label htmlFor="doctor">{consultationType === "emergency" ? "Doctor (Optional — auto-route to Emergency Triage or pick available doctor)" : "Doctor"}</Label>
                    <Select
                      value={selectedDoctor}
                      onValueChange={(value) => { setSelectedDoctor(value); const doctor = allDoctors.find(item => item.id === value); if (doctor?.departmentId) setSelectedDepartmentId(doctor.departmentId); }}
                    >
                      <SelectTrigger id="doctor">
                        <SelectValue placeholder="Select doctor" />
                      </SelectTrigger>
                      <SelectContent>
                        {immediateDoctors.length > 0 ? (
                          immediateDoctors.map((doctor) => (
                            <SelectItem key={doctor.id} value={doctor.id}>
                              {doctor.name} · {doctor.departmentName || doctor.department || "General"} · {doctor.shiftName || "On Duty"}{doctor.waitingQueueCount ? ` · ${doctor.waitingQueueCount} waiting` : ""}{doctor.isStandbyOnCall ? " [On-Call Standby]" : ""}
                            </SelectItem>
                          ))
                        ) : (
                          <SelectItem value="none" disabled>
                            No eligible on-duty doctors available
                          </SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                    {immediateDoctors.length === 0 && (
                      <p className="text-sm text-destructive mt-1">
                        No eligible on-duty doctors available. Enable override or contact
                        administration.
                      </p>
                    )}
                    <label className="flex items-center gap-2 text-sm"><Checkbox checked={includeStandbyOverride} onCheckedChange={value => setIncludeStandbyOverride(value === true)} />Include Standby / Off-Duty Doctors (Override)</label>
                    {includeStandbyOverride && selectedDoctor && !immediateDoctors.find(doctor => doctor.id === selectedDoctor)?.isOnDuty && <p className="text-sm text-amber-700">Selected doctor is currently Off Duty — confirm physical availability before creating consultation.</p>}
                  </div>

                  {immediateTypeConfig?.routingTarget === "diagnostic_only" && <><p className="rounded-md bg-muted p-3 text-sm">Lab-Only Visit (₦0 Consultation Fee) — Select tests below. Patient will go straight to Cash Point (or HMO) and Laboratory.</p><LabTestPicker selected={immediateLabTestIds} onChange={setImmediateLabTestIds} /> </>}
                  {immediateTypeConfig?.routingTarget === "nursing" && <p className="rounded-md bg-muted p-3 text-sm">Nursing / Dressing Visit — Routes directly to Cash Point (or HMO) and Injection / Nursing Room.</p>}
                  {consultationType === "emergency" && <Badge variant="destructive">Emergency Fast-Track: Bypasses upfront payment gate</Badge>}

                  {immediateTypeConfig?.routingTarget === "doctor" || consultationType === "emergency" ? <div className="space-y-2">
                    <Label htmlFor="presentingComplaints">
                      Presenting Complaints{" "}
                      <span className="text-red-500">*</span>
                    </Label>
                    <Textarea
                      id="presentingComplaints"
                      placeholder="Enter patient's current complaints"
                      value={presentingComplaints}
                      onChange={(e) => setPresentingComplaints(e.target.value)}
                      rows={3}
                    />
                  </div> : null}

                  <div className="space-y-2">
                    <Label htmlFor="historyOfComplaints">
                      History of Presenting Complaints
                    </Label>
                    <Textarea
                      id="historyOfComplaints"
                      placeholder="Enter history of presenting complaints (optional)"
                      value={historyOfComplaints}
                      onChange={(e) => setHistoryOfComplaints(e.target.value)}
                      rows={3}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="notes">Notes (Optional)</Label>
                    <Textarea
                      id="notes"
                      placeholder="Add any additional notes here..."
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                    />
                  </div>

                  <div className="space-y-4">
                    {editingAppointment ? (
                      <Button
                        className="w-full"
                        onClick={handleSaveEditedAppointment}
                        disabled={
                          isSubmitting ||
                          !selectedPatient ||
                          !consultationType ||
                          (immediateTypeConfig?.routingTarget === "doctor" && !selectedDoctor)
                        }
                      >
                        {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Edit className="mr-2 h-4 w-4" />}
                        {isSubmitting ? "Saving..." : "Save Changes"}
                      </Button>
                    ) : (
                      <Button
                        className="w-full"
                        onClick={handleCreateConsultation}
                        disabled={
                          isSubmitting ||
                          !selectedPatient ||
                          !consultationType ||
                          (immediateTypeConfig?.routingTarget === "doctor" && !selectedDoctor)
                        }
                      >
                        {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Stethoscope className="mr-2 h-4 w-4" />}
                        {isSubmitting ? "Creating..." : "Create Consultation"}
                      </Button>
                    )}

                    {editingAppointment && (
                      <Button
                        variant="outline"
                        className="w-full"
                        onClick={() => {
                          setEditingAppointment(null);
                          setSelectedPatient(null);
                          setConsultationType("initial");
                          setSelectedDoctor("");
                          setNotes("");
                        }}
                      >
                        Cancel Editing
                      </Button>
                    )}

                    {!editingAppointment && (
                      <div className="text-sm text-muted-foreground">
                        <p>
                          This will create a consultation bill that will be sent
                          to the cash point for payment processing.
                        </p>
                        <p>
                          After payment, the patient will proceed to vitals and
                          then to the doctor.
                        </p>
                      </div>
                    )}
                  </div>
                  </fieldset>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="schedule" className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <PatientSelectionCard
                searchTerm={searchTerm}
                searchBy={searchBy}
                setSearchBy={setSearchBy}
                handleSearchInputChange={handleSearchInputChange}
                handleSearch={handleSearch}
                searchSuggestions={searchSuggestions}
                isLoadingPatientSuggestions={isLoadingPatientSuggestions}
                isSearchingPatients={isSearchingPatients}
                disabled={isSubmitting}
                handleSuggestionSelect={handleSuggestionSelect}
                selectedPatient={selectedPatient}
                getPatientById={getPatientById}
                setSelectedPatient={setSelectedPatient}
                setSearchTerm={setSearchTerm}
                setSearchSuggestions={setSearchSuggestions}
              />

              <Card>
                <CardHeader>
                  <CardTitle>
                    {editingAppointment
                      ? "Edit Appointment"
                      : "Appointment Details"}
                  </CardTitle>
                  <CardDescription>
                    {editingAppointment
                      ? "Edit scheduled appointment"
                      : "Schedule a future appointment"}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <fieldset disabled={isSubmitting} className="space-y-4 border-0 p-0">
                  <div className="space-y-2">
                    <Label htmlFor="date">Date</Label>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant="outline"
                          className={cn(
                            "w-full justify-start text-left font-normal",
                            !date && "text-muted-foreground"
                          )}
                        >
                          <CalendarIcon className="mr-2 h-4 w-4" />
                          {date ? format(date, "PPP") : "Select date"}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0">
                        <Calendar
                          mode="single"
                          selected={date}
                          className="bg-gray-800 text-gray-100"
                          onSelect={(selected) => setDate(selected instanceof Date ? selected : undefined)}
                          disabled={(date: Date) =>
                            date < new Date(new Date().setHours(0, 0, 0, 0))
                          }
                        />
                      </PopoverContent>
                    </Popover>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="time">Time</Label>
                    <Select
                      value={selectedTime}
                      onValueChange={setSelectedTime}
                    >
                      <SelectTrigger id="time">
                        <SelectValue placeholder="Select time">
                          {selectedTime ? (
                            <div className="flex items-center">
                              <Clock className="mr-2 h-4 w-4" />
                              {selectedTime}
                            </div>
                          ) : (
                            "Select time"
                          )}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {timeSlots.map((time) => (
                          <SelectItem key={time} value={time}>
                            {time}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="type">Appointment / Consultation Type</Label>
                    <Select
                      value={appointmentType}
                      onValueChange={(value) => {
                        setAppointmentType(value);
                        setSelectedDoctor("");
                        const departmentCode = appointmentTypes.find(type => type.value === value)?.defaultDepartmentCode;
                        if (!selectedDepartmentId && departmentCode) setSelectedDepartmentId(defaultDepartmentId(departmentCode));
                      }}
                    >
                      <SelectTrigger id="type">
                        <SelectValue placeholder="Select type" />
                      </SelectTrigger>
                      <SelectContent>
                        {appointmentTypes.map((type) => (
                          <SelectItem key={type.value} value={type.value}>
                            {type.label} (₦{type.defaultFee.toLocaleString()})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {appointmentType === "follow_up" && lastCompletedVisitDate(selectedPatient) && <Badge variant="secondary">Last completed visit: {lastCompletedVisitDate(selectedPatient)}</Badge>}

                  {(scheduledTypeConfig?.routingTarget === "doctor" || appointmentType === "emergency") && (
                    <>
                      <div className="space-y-2">
                        <Label htmlFor="scheduledDepartment">Department</Label>
                        <Select value={selectedDepartmentId || "all"} onValueChange={(value) => { const departmentId = value === "all" ? "" : value; setSelectedDepartmentId(departmentId); setSelectedDoctor(""); const matches = activeDoctors.filter(doctor => !departmentId || doctor.departmentId === departmentId); if (matches.length === 1) setSelectedDoctor(matches[0].id); }}>
                          <SelectTrigger id="scheduledDepartment"><SelectValue placeholder="All departments" /></SelectTrigger>
                          <SelectContent><SelectItem value="all">All departments</SelectItem>{departments.map(department => <SelectItem key={department.id} value={department.id}>{department.name}</SelectItem>)}</SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="scheduledDoctor">{appointmentType === "emergency" ? "Doctor (Optional — auto-route to Emergency Triage or pick available doctor)" : "Doctor"}</Label>
                        <Select
                          value={selectedDoctor}
                          onValueChange={(value) => { setSelectedDoctor(value); const doctor = allDoctors.find(item => item.id === value); if (doctor?.departmentId) setSelectedDepartmentId(doctor.departmentId); }}
                        >
                          <SelectTrigger id="scheduledDoctor">
                            <SelectValue placeholder="Select doctor" />
                          </SelectTrigger>
                          <SelectContent>
                            {scheduledDoctors.length > 0 ? (
                              scheduledDoctors.map((doctor) => (
                                <SelectItem key={doctor.id} value={doctor.id}>
                                  {doctor.name}{" "}
                                  {doctor.department
                                    ? `(${doctor.department})`
                                    : ""}
                                  {doctor.status !== "active" &&
                                    ` - ${doctor.status
                                      .replace("_", " ")
                                      .toUpperCase()}`}
                                </SelectItem>
                              ))
                            ) : (
                              <SelectItem value="none" disabled>
                                No doctors available
                              </SelectItem>
                            )}
                          </SelectContent>
                        </Select>
                      </div>
                    </>
                  )}

                  {scheduledTypeConfig?.routingTarget === "diagnostic_only" && <><p className="rounded-md bg-muted p-3 text-sm">Lab-Only Visit (₦0 Consultation Fee) — Select tests below. Patient will go straight to Cash Point (or HMO) and Laboratory.</p><LabTestPicker selected={scheduledLabTestIds} onChange={setScheduledLabTestIds} /></>}
                  {scheduledTypeConfig?.routingTarget === "nursing" && <p className="rounded-md bg-muted p-3 text-sm">Nursing / Dressing Visit — Routes directly to Cash Point (or HMO) and Injection / Nursing Room.</p>}
                  {appointmentType === "emergency" && <Badge variant="destructive">Emergency Fast-Track: Bypasses upfront payment gate</Badge>}

                  <div className="space-y-2">
                    <Label htmlFor="preferredShift">Preferred Doctor Shift</Label>
                    <Select value={preferredShiftCode || "any"} onValueChange={value => setPreferredShiftCode(value === "any" ? "" : value)}>
                      <SelectTrigger id="preferredShift"><SelectValue placeholder="No preference" /></SelectTrigger>
                      <SelectContent><SelectItem value="any">No preference</SelectItem>{(hospitalSettings?.shiftDefinitions ?? []).filter(item => item.active).map(item => <SelectItem key={item.code} value={item.code}>{item.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => router.push("/vaccinations/schedule")}
                  >
                    Schedule Vaccination
                  </Button>
                  <div className="space-y-2">
                    <Label htmlFor="notes">Notes</Label>
                    <Textarea
                      id="notes"
                      placeholder="Add any additional notes here..."
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                    />
                  </div>

                  {(scheduledTypeConfig?.routingTarget === "doctor" || appointmentType === "emergency") && (
                    <>
                      <div className="space-y-2">
                        <Label htmlFor="scheduledPresentingComplaints">
                          Presenting Complaints{" "}
                          <span className="text-red-500">*</span>
                        </Label>
                        <Textarea
                          id="scheduledPresentingComplaints"
                          placeholder="Enter patient's current complaints"
                          value={presentingComplaints}
                          onChange={(e) =>
                            setPresentingComplaints(e.target.value)
                          }
                          rows={3}
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="scheduledHistoryOfComplaints">
                          History of Presenting Complaints
                        </Label>
                        <Textarea
                          id="scheduledHistoryOfComplaints"
                          placeholder="Enter history of presenting complaints (optional)"
                          value={historyOfComplaints}
                          onChange={(e) =>
                            setHistoryOfComplaints(e.target.value)
                          }
                          rows={3}
                        />
                      </div>
                    </>
                  )}

                  {editingAppointment ? (
                    <div className="space-y-2">
                      <Button
                        className="w-full"
                        onClick={handleSaveEditedAppointment}
                        disabled={
                          isSubmitting ||
                          !selectedPatient ||
                          !date ||
                          !selectedTime ||
                          !appointmentType ||
                          (scheduledTypeConfig?.routingTarget === "doctor" && !selectedDoctor)
                        }
                      >
                        <Edit className="mr-2 h-4 w-4" />
                        {isSubmitting ? "Saving..." : "Save Changes"}
                      </Button>
                      <Button
                        variant="outline"
                        className="w-full"
                        onClick={() => {
                          setEditingAppointment(null);
                          setSelectedPatient(null);
                          setDate(new Date());
                          setSelectedTime("");
                          setAppointmentType("initial");
                          setConsultationType("initial");
                          setSelectedDoctor("");
                          setNotes("");
                        }}
                      >
                        Cancel Editing
                      </Button>
                    </div>
                  ) : (
                    <Button
                      className="w-full"
                      onClick={handleScheduleAppointment}
                      disabled={
                        isSubmitting ||
                        !selectedPatient ||
                        !date ||
                        !selectedTime ||
                        !appointmentType ||
                        (scheduledTypeConfig?.routingTarget === "doctor" && !selectedDoctor)
                      }
                    >
                      {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CalendarIcon className="mr-2 h-4 w-4" />}
                      {isSubmitting ? "Scheduling..." : "Schedule Appointment"}
                    </Button>
                  )}
                  </fieldset>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="today" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Today's Appointments</CardTitle>
                <CardDescription>
                  {format(new Date(), "PPP")} - {todaysAppointments.length}{" "}
                  appointments
                </CardDescription>
              </CardHeader>
              <CardContent>
                {todaysAppointments.length === 0 ? (
                  <div className="text-center py-6 text-muted-foreground">
                    No appointments scheduled for today
                  </div>
                ) : (
                  <div className="space-y-4">
                    {visibleTodayAppointments.map((appointment) => (
                      <div
                        key={appointment.id}
                        className="p-4 border rounded-md flex flex-col md:flex-row md:items-center justify-between gap-4"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="font-semibold">
                              {appointment.patientName}
                            </h3>
                            <PatientCareStatusBadge status={appointment.careStatus} />
                            <Badge
                              variant="outline"
                              className={cn(
                                getStatusBadgeClass(
                                  appointment.status,
                                  appointment.id
                                )
                              )}
                            >
                              {getStatusDisplay(
                                appointment.status,
                                appointment.id
                              )}
                            </Badge>
                          </div>
                          <p className="text-sm text-muted-foreground">
                            ID: {appointment.patientId} • {appointment.time} •{" "}
                            {appointment.type}
                            {appointment.consultationType &&
                              ` (${
                                consultationTypes.find(
                                  (ct) =>
                                    ct.value === appointment.consultationType
                                )?.label
                              })`}
                          </p>
                          {appointment.doctor && (
                            <p className="text-sm text-muted-foreground">
                              Doctor: {appointment.doctor}
                            </p>
                          )}
                          {appointment.notes && (
                            <p className="text-sm mt-1">{appointment.notes}</p>
                          )}
                        </div>
                        <div className="flex gap-2 self-end md:self-center">
                          {appointment.status === "scheduled" && (
                            <>
                              <Button
                                size="sm"
                                disabled={pendingAppointmentActions[`check-in:${appointment.id}`]}
                                onClick={() =>
                                  handleCheckInAppointment(appointment.id)
                                }
                              >
                                {pendingAppointmentActions[`check-in:${appointment.id}`] ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckSquare className="mr-2 h-4 w-4" />}
                                {pendingAppointmentActions[`check-in:${appointment.id}`] ? "Checking in..." : "Check In"}
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  handleEditAppointment(appointment.id)
                                }
                              >
                                <Edit className="mr-2 h-4 w-4" />
                                Edit
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={pendingAppointmentActions[`cancel:${appointment.id}`]}
                                onClick={() =>
                                  handleCancelAppointment(appointment.id)
                                }
                              >
                                {pendingAppointmentActions[`cancel:${appointment.id}`] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                {pendingAppointmentActions[`cancel:${appointment.id}`] ? "Cancelling..." : "Cancel"}
                              </Button>
                            </>
                          )}
                          {appointment.status === "In Progress" && (
                            <>
                              {isAppointmentBillPending(appointment.id) &&
                                canChangeDoctorForAppointment(
                                  appointment.id
                                ) && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() =>
                                      handleEditConsultation(appointment.id)
                                    }
                                    title="Edit Doctor"
                                  >
                                    <Edit className="mr-2 h-4 w-4" />
                                    Change Doctor
                                  </Button>
                                )}
                              {isAppointmentBillPaid(appointment.id) &&
                                canChangeDoctorForAppointment(
                                  appointment.id
                                ) && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() =>
                                      handleUpgradeConsultation(appointment.id)
                                    }
                                    title="Upgrade/Downgrade Doctor"
                                  >
                                    <ArrowUpDown className="mr-2 h-4 w-4" />
                                    Change Doctor
                                  </Button>
                                )}
                              {/* Show cancel button if consultation can be cancelled */}
                              {canCancelConsultation(appointment.id) && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="text-red-600 hover:bg-red-50"
                                  disabled={pendingAppointmentActions[`cancel-dialog:${appointment.id}`]}
                                  onClick={() =>
                                    handleOpenCancelDialog(appointment.id)
                                  }
                                  title="Cancel Consultation"
                                >
                                  {pendingAppointmentActions[`cancel-dialog:${appointment.id}`] ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                                </Button>
                              )}
                            </>
                          )}
                          {canClosePatientExit &&
                            appointment.visitId &&
                            appointment.visitStatus &&
                            !["completed", "cancelled"].includes(appointment.visitStatus) && (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={pendingAppointmentActions[`patient-exit:${appointment.id}`]}
                                onClick={() => handlePatientLeft(appointment)}
                              >
                                {pendingAppointmentActions[`patient-exit:${appointment.id}`] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                {pendingAppointmentActions[`patient-exit:${appointment.id}`] ? "Closing visit..." : "Patient Left"}
                              </Button>
                            )}
                          {appointment.status === "cancelled" && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setSelectedPatient(appointment.patientId);
                                setActiveTab("immediate");
                              }}
                            >
                              Create New Consultation
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <PaginationControls page={todayPage} pageSize={appointmentPageSize} totalItems={todaysAppointments.length} onPageChange={setTodayPage} />
              </CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="no_show" className="space-y-4">
            <Card>
              <CardHeader><CardTitle>No-Show / Missed</CardTitle><CardDescription>Prior scheduled appointments that never checked in.</CardDescription></CardHeader>
              <CardContent className="space-y-3">
                {appointments.filter((appointment) => appointment.status === "no_show").map((appointment) => (
                  <div key={appointment.id} className="flex flex-wrap items-center justify-between gap-3 rounded border p-3">
                    <div><strong>{appointment.patientName}</strong><p className="text-sm text-muted-foreground">{appointment.patientId} · {appointment.date} · {appointment.time}</p>{appointment.noShowAt && <Badge variant="destructive" className="mt-2">No-Show</Badge>}</div>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => void handleCheckInAppointment(appointment.id)} disabled={pendingAppointmentActions[`check-in:${appointment.id}`]}>
                        {pendingAppointmentActions[`check-in:${appointment.id}`] ? "Checking in..." : "Late Check-In"}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => { setSelectedPatient(appointment.patientId); setActiveTab("schedule"); }}>Reschedule</Button>
                      <Button size="sm" variant="outline" onClick={() => void handleCancelAppointment(appointment.id)}>Cancel</Button>
                    </div>
                  </div>
                ))}
                {!appointments.some((appointment) => appointment.status === "no_show") && <p className="py-6 text-center text-muted-foreground">No missed appointments.</p>}
              </CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="expired" className="space-y-4">
            <Card>
              <CardHeader><CardTitle>Auto-Closed / Expired</CardTitle><CardDescription>Prior visits closed by the end-of-day sweep.</CardDescription></CardHeader>
              <CardContent className="space-y-3">
                {appointments.filter((appointment) => appointment.autoClosedReason || (appointment.status === "cancelled" && appointment.visitStatus === "cancelled")).map((appointment) => (
                  <div key={appointment.id} className="rounded border p-3">
                    <strong>{appointment.patientName}</strong>
                    <p className="text-sm text-muted-foreground">{appointment.patientId} · {appointment.date}</p>
                    <Badge variant="secondary" className="mt-2">Auto-Closed{typeof appointment.autoClosedCreditedAmount === "number" ? ` (Credited ₦${appointment.autoClosedCreditedAmount.toLocaleString()})` : ""}</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="completed" className="space-y-4">
            <Card><CardHeader><CardTitle>Completed Appointments</CardTitle></CardHeader><CardContent className="space-y-3">{appointments.filter((appointment) => appointment.status === "completed" || appointment.status === "In Progress").map((appointment) => <div key={appointment.id} className="rounded border p-3"><strong>{appointment.patientName}</strong><p className="text-sm text-muted-foreground">{appointment.patientId} · {appointment.date} · {appointment.status}</p></div>)}</CardContent></Card>
          </TabsContent>
          <TabsContent value="cancelled" className="space-y-4">
            <Card><CardHeader><CardTitle>Cancelled Appointments</CardTitle></CardHeader><CardContent className="space-y-3">{appointments.filter((appointment) => appointment.status === "cancelled").map((appointment) => <div key={appointment.id} className="rounded border p-3"><strong>{appointment.patientName}</strong><p className="text-sm text-muted-foreground">{appointment.patientId} · {appointment.date} · {appointment.cancellationReason ?? "Cancelled"}</p></div>)}</CardContent></Card>
          </TabsContent>
          <TabsContent value="all" className="space-y-4">
            <Card><CardHeader><CardTitle>All Appointments</CardTitle></CardHeader><CardContent className="space-y-3">{appointments.map((appointment) => <div key={appointment.id} className="rounded border p-3"><strong>{appointment.patientName}</strong><p className="text-sm text-muted-foreground">{appointment.patientId} · {appointment.date} · {appointment.status}</p></div>)}</CardContent></Card>
          </TabsContent>

          <TabsContent value="upcoming" className="space-y-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <div>
                  <CardTitle>Upcoming Appointments</CardTitle>
                  <CardDescription>
                    View and manage future appointments
                  </CardDescription>
                </div>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" className="ml-auto">
                      <CalendarIcon className="mr-2 h-4 w-4" />
                      {date ? format(date, "PPP") : "Pick a date"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="end">
                    <Calendar
                      mode="single"
                      selected={date}
                      onSelect={(selected) => {
                        setDate(selected instanceof Date ? selected : undefined);
                        setSelectedDatePage(1);
                      }}
                    />
                  </PopoverContent>
                </Popover>
              </CardHeader>
              <CardContent>
                {date ? (
                  selectedDateAppointments.length > 0 ? (
                    <div className="space-y-4">
                      <h3 className="font-medium">
                        Appointments for {format(date, "PPP")} (
                        {selectedDateAppointments.length})
                      </h3>
                      {visibleSelectedDateAppointments.map((appointment) => (
                        <div
                          key={appointment.id}
                          className="p-4 border rounded-md flex flex-col md:flex-row md:items-center justify-between gap-4"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="font-semibold">
                                {appointment.patientName}
                              </h3>
                              <PatientCareStatusBadge status={appointment.careStatus} />
                              <Badge
                                variant="outline"
                                className={cn(
                                  getStatusBadgeClass(
                                    appointment.status,
                                    appointment.id
                                  )
                                )}
                              >
                                {getStatusDisplay(
                                  appointment.status,
                                  appointment.id
                                )}
                              </Badge>
                            </div>
                            <p className="text-sm text-muted-foreground">
                              ID: {appointment.patientId} • {appointment.time} •{" "}
                              {appointment.type}
                              {appointment.consultationType &&
                                ` (${
                                  consultationTypes.find(
                                    (ct) =>
                                      ct.value === appointment.consultationType
                                  )?.label
                                })`}
                            </p>
                            {appointment.doctor && (
                              <p className="text-sm text-muted-foreground">
                                Doctor: {appointment.doctor}
                              </p>
                            )}
                            {appointment.notes && (
                              <p className="text-sm mt-1">
                                {appointment.notes}
                              </p>
                            )}
                          </div>
                          <div className="flex gap-2 self-end md:self-center">
                            {appointment.status === "scheduled" && (
                              <>
                                {format(
                                  new Date(appointment.date),
                                  "yyyy-MM-dd"
                                ) === format(new Date(), "yyyy-MM-dd") && (
                                  <Button
                                    size="sm"
                                    disabled={pendingAppointmentActions[`check-in:${appointment.id}`]}
                                    onClick={() =>
                                      handleCheckInAppointment(appointment.id)
                                    }
                                  >
                                    {pendingAppointmentActions[`check-in:${appointment.id}`] ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckSquare className="mr-2 h-4 w-4" />}
                                    {pendingAppointmentActions[`check-in:${appointment.id}`] ? "Checking in..." : "Check In"}
                                  </Button>
                                )}
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() =>
                                    handleEditAppointment(appointment.id)
                                  }
                                >
                                  <Edit className="mr-2 h-4 w-4" />
                                  Edit
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={pendingAppointmentActions[`cancel:${appointment.id}`]}
                                  onClick={() =>
                                    handleCancelAppointment(appointment.id)
                                  }
                                >
                                  {pendingAppointmentActions[`cancel:${appointment.id}`] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                  {pendingAppointmentActions[`cancel:${appointment.id}`] ? "Cancelling..." : "Cancel"}
                                </Button>
                              </>
                            )}
                            {appointment.status === "cancelled" && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setSelectedPatient(appointment.patientId);
                                  setActiveTab("schedule");
                                }}
                              >
                                Reschedule
                              </Button>
                            )}
                            {appointment.status === "In Progress" && (
                              <>
                                {isAppointmentBillPending(appointment.id) &&
                                  canChangeDoctorForAppointment(
                                    appointment.id
                                  ) && (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      onClick={() =>
                                        handleEditConsultation(appointment.id)
                                      }
                                      title="Edit Doctor"
                                    >
                                      <Edit className="mr-2 h-4 w-4" />
                                      Change Doctor
                                    </Button>
                                  )}
                                {isAppointmentBillPaid(appointment.id) &&
                                  canChangeDoctorForAppointment(
                                    appointment.id
                                  ) && (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      onClick={() =>
                                        handleUpgradeConsultation(
                                          appointment.id
                                        )
                                      }
                                      title="Upgrade/Downgrade Doctor"
                                    >
                                      <ArrowUpDown className="mr-2 h-4 w-4" />
                                      Change Doctor
                                    </Button>
                                  )}
                                {/* Show cancel button if consultation can be cancelled */}
                                {canCancelConsultation(appointment.id) && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="text-red-600 hover:bg-red-50"
                                    disabled={pendingAppointmentActions[`cancel-dialog:${appointment.id}`]}
                                    onClick={() =>
                                      handleOpenCancelDialog(appointment.id)
                                    }
                                    title="Cancel Consultation"
                                  >
                                    {pendingAppointmentActions[`cancel-dialog:${appointment.id}`] ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                                  </Button>
                                )}
                              </>
                            )}
                            {canClosePatientExit &&
                              appointment.visitId &&
                              appointment.visitStatus &&
                              !["completed", "cancelled"].includes(appointment.visitStatus) && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={pendingAppointmentActions[`patient-exit:${appointment.id}`]}
                                  onClick={() => handlePatientLeft(appointment)}
                                >
                                  {pendingAppointmentActions[`patient-exit:${appointment.id}`] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                  {pendingAppointmentActions[`patient-exit:${appointment.id}`] ? "Closing visit..." : "Patient Left"}
                                </Button>
                              )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-center py-6 text-muted-foreground">
                      No appointments scheduled for {format(date, "PPP")}
                    </div>
                  )
                ) : (
                  <div className="text-center py-6 text-muted-foreground">
                    Select a date to view appointments
                  </div>
                )}
                <PaginationControls page={selectedDatePage} pageSize={appointmentPageSize} totalItems={selectedDateAppointments.length} onPageChange={setSelectedDatePage} />
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
      {/* Cancel Consultation Dialog */}
      <Dialog open={showCancelDialog} onOpenChange={setShowCancelDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel Consultation</DialogTitle>
            <DialogDescription>
              Are you sure you want to cancel the consultation for{" "}
              {cancellingAppointmentInfo?.patientName}?
              {cancellingAppointmentInfo?.isPaid &&
                cancellingAppointmentInfo?.patientType === "cash" && (
                  <p className="mt-2 text-sm font-medium text-amber-600">
                    The payment will be refunded to the patient's balance.
                  </p>
                )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={pendingAppointmentActions[`cancel-consultation:${cancellingAppointmentId ?? ""}`]}
              onClick={() => {
                setShowCancelDialog(false);
                setCancellingAppointmentId(null);
                setCancellingAppointmentInfo(null);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={pendingAppointmentActions[`cancel-consultation:${cancellingAppointmentId ?? ""}`]}
              onClick={handleConfirmCancelConsultation}
            >
              {pendingAppointmentActions[`cancel-consultation:${cancellingAppointmentId ?? ""}`] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {pendingAppointmentActions[`cancel-consultation:${cancellingAppointmentId ?? ""}`] ? "Cancelling..." : "Yes, Cancel Consultation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={patientExitDialogOpen} onOpenChange={setPatientExitDialogOpen}>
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
              value={patientExitReason}
              onChange={(event) => setPatientExitReason(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={patientExitAppointment ? pendingAppointmentActions[`patient-exit:${patientExitAppointment.id}`] : false}
              onClick={() => setPatientExitDialogOpen(false)}
            >
              Back
            </Button>
            <Button
              disabled={!patientExitReason.trim() || (patientExitAppointment ? pendingAppointmentActions[`patient-exit:${patientExitAppointment.id}`] : true)}
              onClick={() => void submitPatientExit()}
            >
              Close Visit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Toaster />
    </MainLayout>
  );
}
