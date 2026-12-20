"use client";

import { use, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Loader2, Plus, RefreshCw, Stethoscope } from "lucide-react";
import { MainLayout } from "@/components/layout/main-layout";
import { PageLoading } from "@/components/ui/page-loading";
import { PaginationControls } from "@/components/pagination-controls";
import { Badge } from "@/components/ui/badge";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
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
  DialogTrigger,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { useAuth } from "@/context/auth-context";
import { hasFeatureRole } from "@/lib/client/permissions";
import { useInpatientStore } from "@/lib/client/stores/inpatient-store";
import {
  usePharmacyStore,
  type InventoryProduct,
} from "@/lib/client/stores/pharmacy-store";
import { useLaboratoryStore } from "@/lib/client/stores/laboratory-store";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";

function formatAmount(value: number | undefined) {
  return (value ?? 0).toLocaleString();
}

export default function RoomPage({
  params,
}: {
  params: Promise<{ roomId: string }>;
}) {
  const resolved = use(params);
  const router = useRouter();
  const { toast } = useToast();
  const { user } = useAuth();
  const canWriteDoctorNotes = hasFeatureRole(user?.role, "inpatientDoctor");
  const canWriteNursingNotes = hasFeatureRole(user?.role, "inpatientNursing");
  const canDiscontinueTreatment =
    user?.role === "doctor" || user?.role === "manager" || user?.role === "super_admin";
  const canCancelAdmission =
    user?.role === "manager" || user?.role === "super_admin";
  const {
    admissions,
    beds,
    isLoaded,
    isLoading,
    error,
    load,
    transfer,
    observe,
    orderTreatment,
    administerTreatment,
    discontinueTreatment,
    recordWardNote,
    initiateClinicalDischarge,
    acknowledgeDischarge,
    cancelDischarge,
    recalculateFinalBill,
    loadDischargeDoctors,
    dischargeDoctors,
    checkout,
    cancelAdmission,
    markBedReady,
    orderInpatientMedication,
    convertPayerToHmo,
  } = useInpatientStore();
  const { products, loadProducts, searchProducts } = usePharmacyStore();
  const { tests, loadTests, createRequest } = useLaboratoryStore();
  const admission = admissions.find(
    (item) => item.id === resolved.roomId || item.bed.id === resolved.roomId,
  );

  const [wardNoteOpen, setWardNoteOpen] = useState(false);
  const [vitalsOpen, setVitalsOpen] = useState(false);
  const [treatmentOpen, setTreatmentOpen] = useState(false);
  const [labOpen, setLabOpen] = useState(false);
  const [medicationOpen, setMedicationOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [dischargeOpen, setDischargeOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [resumeDischargeOpen, setResumeDischargeOpen] = useState(false);
  const [resumeDischargeReason, setResumeDischargeReason] = useState("");

  const [transferBedId, setTransferBedId] = useState("");
  const [transferReason, setTransferReason] = useState("");
  const [observation, setObservation] = useState({
    temperature: "",
    bloodPressure: "",
    pulseRate: "",
    respiratoryRate: "",
    oxygenSaturation: "",
    weight: "",
    height: "",
    remarks: "",
  });
  const [treatment, setTreatment] = useState({
    description: "",
    medicationType: "",
    route: "",
    dosage: "",
    duration: "",
    frequency: "",
    instructions: "",
    quantity: "1",
  });
  const [productQuery, setProductQuery] = useState("");
  const debouncedProductQuery = useDebouncedSearch(productQuery);
  const [productResults, setProductResults] = useState<InventoryProduct[]>([]);
  const [selectedProduct, setSelectedProduct] =
    useState<InventoryProduct | null>(null);
  const [selectedConsumableIds, setSelectedConsumableIds] = useState<string[]>(
    [],
  );
  const [wardNote, setWardNote] = useState({
    category: "DOCTOR_ROUND" as
      | "DOCTOR_ROUND"
      | "NURSING_MORNING"
      | "NURSING_AFTERNOON"
      | "NURSING_NIGHT"
      | "INCIDENT_PROCEDURE",
    note: "",
  });
  const [clinicalDischarge, setClinicalDischarge] = useState({
    dischargeSummary: "",
    finalDiagnosis: "",
    dischargeAuthorizedById: "",
    dischargeAuthorizationNote: "",
  });
  const [takeHomeMedication, setTakeHomeMedication] = useState({
    productId: "",
    medication: "",
    quantity: "1",
    dosage: "",
    route: "",
    frequency: "",
    duration: "",
    notes: "",
  });
  const [takeHomeMedications, setTakeHomeMedications] = useState<
    Array<{
      productId: string;
      medication: string;
      quantity: number;
      dosage?: string;
      route?: string;
      frequency?: string;
      duration?: string;
      notes?: string;
    }>
  >([]);
  const [checkoutOverrideReason, setCheckoutOverrideReason] = useState("");
  const [checkoutDisposition, setCheckoutDisposition] = useState<"normal" | "referred" | "dama" | "deceased">("normal");
  const [checkoutDispositionNotes, setCheckoutDispositionNotes] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [discontinueReasons, setDiscontinueReasons] = useState<Record<string, string>>({});
  const [payerConversion, setPayerConversion] = useState({ code: "", tier: "", days: "", reason: "" });
  const [printTarget, setPrintTarget] = useState<"discharge" | "statement" | null>(null);
  const [labTestIds, setLabTestIds] = useState<string[]>([]);
  const [labNotes, setLabNotes] = useState("");
  const [medicationQuery, setMedicationQuery] = useState("");
  const debouncedMedicationQuery = useDebouncedSearch(medicationQuery);
  const [medicationResults, setMedicationResults] = useState<
    InventoryProduct[]
  >([]);
  const [selectedMedication, setSelectedMedication] =
    useState<InventoryProduct | null>(null);
  const [medicationQuantity, setMedicationQuantity] = useState("1");
  const [administration, setAdministration] = useState<
    Record<
      string,
      {
        quantity: string;
        dose: string;
        route: string;
        site: string;
        notes: string;
        outcome: "given" | "held" | "refused";
        outcomeReason: string;
      }
    >
  >({});
  const [pendingActions, setPendingActions] = useState<Record<string, boolean>>(
    {},
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [observationPage, setObservationPage] = useState(1);
  const [treatmentPage, setTreatmentPage] = useState(1);
  const pageSize = 5;

  const consumables = useMemo(
    () =>
      products.filter(
        (product) => product.type === "consumable" && product.active,
      ),
    [products],
  );
  const syringes = consumables.filter((product) =>
    /syringe/i.test(`${product.name} ${product.category}`),
  );
  const waterProducts = consumables.filter((product) =>
    /water for injection|\bwfi\b/i.test(`${product.name} ${product.category}`),
  );
  const cannulas = consumables.filter((product) =>
    /cannula/i.test(`${product.name} ${product.category}`),
  );

  const visibleObservations =
    admission?.observations.slice(
      (observationPage - 1) * pageSize,
      observationPage * pageSize,
    ) ?? [];
  const visibleTreatmentOrders =
    admission?.treatmentOrders.slice(
      (treatmentPage - 1) * pageSize,
      treatmentPage * pageSize,
    ) ?? [];

  useEffect(() => {
    void load().catch(() => undefined);
    if (canWriteNursingNotes) void loadProducts("consumable").catch(() => undefined);
    if (canWriteDoctorNotes) void loadTests().catch(() => undefined);
  }, [canWriteDoctorNotes, canWriteNursingNotes, load, loadProducts, loadTests]);

  useEffect(() => {
    let active = true;
    if (debouncedProductQuery.trim().length < 3) {
      setProductResults([]);
      return () => {
        active = false;
      };
    }
    void searchProducts(debouncedProductQuery)
      .then((results) => {
        if (active)
          setProductResults(
            results.filter((item) => item.type !== "vaccine").slice(0, 5),
          );
      })
      .catch(() => {
        if (active) setProductResults([]);
      });
    return () => {
      active = false;
    };
  }, [debouncedProductQuery, searchProducts]);

  useEffect(() => {
    let active = true;
    if (debouncedMedicationQuery.trim().length < 3) {
      setMedicationResults([]);
      return () => {
        active = false;
      };
    }
    void searchProducts(debouncedMedicationQuery)
      .then((results) => {
        if (active)
          setMedicationResults(
            results.filter((item) => item.type === "medicine").slice(0, 5),
          );
      })
      .catch(() => {
        if (active) setMedicationResults([]);
      });
    return () => {
      active = false;
    };
  }, [debouncedMedicationQuery, searchProducts]);

  async function submitTransfer() {
    if (!admission || !transferBedId || !transferReason.trim()) return;
    setPendingActions((current) => ({ ...current, transfer: true }));
    try {
      await transfer(admission.id, transferBedId, transferReason);
      setTransferReason("");
      setTransferBedId("");
      setTransferOpen(false);
      toast({ title: "Patient transferred" });
    } catch (error) {
      toast({
        title: "Unable to transfer patient",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingActions((current) => ({ ...current, transfer: false }));
    }
  }

  async function submitObservation() {
    if (!admission) return;
    setPendingActions((current) => ({ ...current, observation: true }));
    try {
      await observe(admission.id, {
        temperature: observation.temperature
          ? Number(observation.temperature)
          : undefined,
        bloodPressure: observation.bloodPressure || undefined,
        pulseRate: observation.pulseRate
          ? Number(observation.pulseRate)
          : undefined,
        respiratoryRate: observation.respiratoryRate
          ? Number(observation.respiratoryRate)
          : undefined,
        oxygenSaturation: observation.oxygenSaturation
          ? Number(observation.oxygenSaturation)
          : undefined,
        weight: observation.weight ? Number(observation.weight) : undefined,
        height: observation.height ? Number(observation.height) : undefined,
        remarks: observation.remarks || undefined,
      });
      setObservation({
        temperature: "",
        bloodPressure: "",
        pulseRate: "",
        respiratoryRate: "",
        oxygenSaturation: "",
        weight: "",
        height: "",
        remarks: "",
      });
      setVitalsOpen(false);
      toast({ title: "Observation recorded" });
    } catch (error) {
      toast({
        title: "Unable to record observation",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingActions((current) => ({ ...current, observation: false }));
    }
  }

  async function submitTreatment() {
    if (!admission || !selectedProduct) return;
    setPendingActions((current) => ({ ...current, treatment: true }));
    try {
      await orderTreatment(admission.id, {
        productId: selectedProduct.id,
        description: treatment.description || selectedProduct.name,
        medicationType: treatment.medicationType || undefined,
        route: treatment.route || undefined,
        dosage: treatment.dosage || undefined,
        duration: treatment.duration || undefined,
        frequency: treatment.frequency || undefined,
        instructions: treatment.instructions || undefined,
        quantity: Number(treatment.quantity),
        consumables:
          selectedProduct.form.toLowerCase() === "injection"
            ? selectedConsumableIds.map((productId) => {
                const role = syringes.some((item) => item.id === productId)
                  ? "syringe"
                  : waterProducts.some((item) => item.id === productId)
                    ? "water_for_injection"
                    : "cannula";
                return { productId, quantity: 1, role };
              })
            : undefined,
      });
      setTreatment({
        description: "",
        medicationType: "",
        route: "",
        dosage: "",
        duration: "",
        frequency: "",
        instructions: "",
        quantity: "1",
      });
      setSelectedProduct(null);
      setProductQuery("");
      setSelectedConsumableIds([]);
      setTreatmentOpen(false);
      toast({ title: "Treatment order created" });
    } catch (error) {
      toast({
        title: "Unable to create treatment",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingActions((current) => ({ ...current, treatment: false }));
    }
  }

  function printInpatientView(target: "discharge" | "statement") {
    setPrintTarget(target);
    window.setTimeout(() => window.print(), 50);
  }

  async function submitDiscontinue(orderNumber: string) {
    if (!admission) return;
    const reason = discontinueReasons[orderNumber]?.trim();
    if (!reason) {
      toast({ title: "Discontinuation reason required", variant: "destructive" });
      return;
    }
    setPendingActions((current) => ({ ...current, [`discontinue:${orderNumber}`]: true }));
    try {
      await discontinueTreatment(admission.id, orderNumber, reason);
      toast({ title: "Ward medication discontinued" });
    } catch (error) {
      toast({ title: "Unable to discontinue medication", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    } finally {
      setPendingActions((current) => ({ ...current, [`discontinue:${orderNumber}`]: false }));
    }
  }

  async function submitAdministration(orderNumber: string) {
    if (!admission) return;
    const detail = administration[orderNumber] ?? {
      quantity: "1",
      dose: "",
      route: "",
      site: "",
      notes: "",
      outcome: "given",
      outcomeReason: "",
    };
    setPendingActions((current) => ({ ...current, [orderNumber]: true }));
    try {
      await administerTreatment(admission.id, orderNumber, {
        quantity: Number(detail.quantity),
        dose: detail.dose || undefined,
        route: detail.route || undefined,
        site: detail.site || undefined,
        notes: detail.notes || undefined,
        outcome: detail.outcome,
        outcomeReason: detail.outcomeReason || undefined,
      });
      toast({ title: "Treatment administration recorded" });
    } catch (error) {
      toast({
        title: "Unable to record administration",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingActions((current) => ({ ...current, [orderNumber]: false }));
    }
  }

  async function submitWardNote() {
    if (!admission || !wardNote.note.trim()) return;
    setPendingActions((current) => ({ ...current, wardNote: true }));
    try {
      await recordWardNote(admission.id, wardNote);
      setWardNote({ category: "DOCTOR_ROUND", note: "" });
      setWardNoteOpen(false);
      toast({ title: "Ward note recorded" });
    } catch (error) {
      toast({
        title: "Unable to record ward note",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingActions((current) => ({ ...current, wardNote: false }));
    }
  }

  async function submitClinicalDischarge() {
    if (
      !admission ||
      !clinicalDischarge.dischargeSummary.trim() ||
      (canWriteDoctorNotes && !clinicalDischarge.finalDiagnosis.trim()) ||
      (user?.role === "nurse" &&
        (!clinicalDischarge.dischargeAuthorizedById ||
          !clinicalDischarge.dischargeAuthorizationNote.trim()))
    )
      return;
    setPendingActions((current) => ({
      ...current,
      clinicalDischarge: true,
    }));
    try {
      await initiateClinicalDischarge(admission.id, {
        dischargeSummary: clinicalDischarge.dischargeSummary,
        ...(canWriteDoctorNotes
          ? {
              finalDiagnosis: clinicalDischarge.finalDiagnosis,
              takeHomeMedications: takeHomeMedications.length ? takeHomeMedications : undefined,
            }
          : {
              dischargeAuthorizedById: clinicalDischarge.dischargeAuthorizedById,
              dischargeAuthorizationNote: clinicalDischarge.dischargeAuthorizationNote,
            }),
      });
      setDischargeOpen(false);
      toast({
        title: "Clinical discharge initiated",
        description: "The final bill is reconciled and is awaiting payment and discharge clearance.",
      });
    } catch (error) {
      toast({
        title: "Unable to initiate clinical discharge",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingActions((current) => ({
        ...current,
        clinicalDischarge: false,
      }));
    }
  }

  async function submitCheckout() {
    if (!admission) return;
    setPendingActions((current) => ({ ...current, checkout: true }));
    try {
      await checkout(admission.id, checkoutOverrideReason.trim() || undefined, checkoutDisposition, checkoutDispositionNotes.trim() || undefined);
      toast({
        title: "Checkout completed",
        description: "The bed is now in cleaning status.",
      });
      router.push("/inpatient/patients");
    } catch (error) {
      toast({
        title: "Unable to finalize admission",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingActions((current) => ({ ...current, checkout: false }));
    }
  }

  async function submitCancelDischarge() {
    if (!admission || !resumeDischargeReason.trim()) return;
    setPendingActions((current) => ({ ...current, resumeDischarge: true }));
    try {
      await cancelDischarge(admission.id, resumeDischargeReason);
      setResumeDischargeOpen(false);
      setResumeDischargeReason("");
      toast({ title: "Discharge cancelled", description: "The admission has resumed and bed charges are accruing again." });
    } catch (error) {
      toast({
        title: "Unable to resume admission",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingActions((current) => ({ ...current, resumeDischarge: false }));
    }
  }

  async function submitDischargeAcknowledgement() {
    if (!admission) return;
    setPendingActions((current) => ({ ...current, acknowledgeDischarge: true }));
    try {
      await acknowledgeDischarge(admission.id);
      toast({ title: "Verbal discharge order acknowledged" });
    } catch (error) {
      toast({
        title: "Unable to acknowledge discharge",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingActions((current) => ({ ...current, acknowledgeDischarge: false }));
    }
  }

  async function submitFinalBillRecalculation() {
    if (!admission) return;
    setPendingActions((current) => ({ ...current, recalculateBill: true }));
    try {
      const bill = await recalculateFinalBill(admission.id);
      toast({
        title: "Final bill recalculated",
        description: `${bill.billNumber}: ₦${formatAmount(bill.balanceDue)} due.`,
      });
    } catch (error) {
      toast({
        title: "Unable to recalculate final bill",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingActions((current) => ({ ...current, recalculateBill: false }));
    }
  }

  async function submitCancel() {
    if (!admission || !cancelReason.trim()) return;
    setPendingActions((current) => ({ ...current, cancel: true }));
    try {
      await cancelAdmission(admission.id, cancelReason);
      toast({ title: "Admission cancelled" });
      router.push("/inpatient/patients");
    } catch (error) {
      toast({
        title: "Unable to cancel admission",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingActions((current) => ({ ...current, cancel: false }));
    }
  }

  async function submitLabOrder() {
    if (!admission || !admission.visitNumber || labTestIds.length === 0) return;
    setPendingActions((current) => ({ ...current, lab: true }));
    try {
      await createRequest({
        patientId: admission.patientId,
        visitId: admission.visitNumber,
        admissionNumber: admission.id,
        testIds: labTestIds,
        notes: labNotes || undefined,
      });
      setLabTestIds([]);
      setLabNotes("");
      setLabOpen(false);
      toast({ title: "Inpatient laboratory order created" });
    } catch (error) {
      toast({
        title: "Unable to order laboratory tests",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingActions((current) => ({ ...current, lab: false }));
    }
  }

  async function submitMedicationOrder() {
    if (!admission || !selectedMedication) return;
    setPendingActions((current) => ({ ...current, medication: true }));
    try {
      await orderInpatientMedication(admission.id, [
        {
          productId: selectedMedication.id,
          quantity: Number(medicationQuantity),
        },
      ]);
      setSelectedMedication(null);
      setMedicationQuery("");
      setMedicationQuantity("1");
      setMedicationOpen(false);
      toast({ title: "Inpatient medication order created" });
    } catch (error) {
      toast({
        title: "Unable to order medication",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPendingActions((current) => ({ ...current, medication: false }));
    }
  }

  async function refresh() {
    setIsRefreshing(true);
    try {
      await load(true);
    } catch (refreshError) {
      toast({
        title: "Unable to refresh admission",
        description:
          refreshError instanceof Error
            ? refreshError.message
            : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setIsRefreshing(false);
    }
  }

  const isAdmitted = admission?.status === "admitted";
  const isDischargePending = admission?.status === "discharge_initiated";
  const canRecordVitals = isAdmitted && canWriteNursingNotes;
  const canWriteWardNote =
    isAdmitted && (canWriteDoctorNotes || canWriteNursingNotes);
  const canOrderTreatment = isAdmitted && canWriteDoctorNotes;
  const canAdministerTreatment = isAdmitted && canWriteNursingNotes;
  const canOrderLab = isAdmitted && canWriteDoctorNotes;
  const canOrderMedication = isAdmitted && canWriteDoctorNotes;
  const canTransfer =
    isAdmitted && hasFeatureRole(user?.role, "inpatientBedOperations");
  const canClinicalDischarge =
    isAdmitted && hasFeatureRole(user?.role, "inpatientDischargeInitiation");
  const canCancel =
    isAdmitted &&
    canCancelAdmission;
  const canCancelDischarge =
    isDischargePending && hasFeatureRole(user?.role, "inpatientDischargeCancel");
  const canAcknowledgeDischarge =
    isDischargePending &&
    admission?.dischargeOrderSource === "verbal_order" &&
    !admission.dischargeDoctorAcknowledgedAt &&
    hasFeatureRole(user?.role, "inpatientDischargeAcknowledge") &&
    (user?.role !== "doctor" || admission.dischargeAuthorizedById === user.id);
  const canRecalculateFinalBill =
    isDischargePending &&
    hasFeatureRole(user?.role, "inpatientFinalBillRecalculation");
  const canCheckout =
    isDischargePending && hasFeatureRole(user?.role, "inpatientCheckout");
  const canOverrideCheckout =
    hasFeatureRole(user?.role, "inpatientCheckoutOverride");
  const canMarkBedReady =
    admission?.bed.status === "cleaning" && canWriteNursingNotes;

  const allWardNoteCategories = [
    "DOCTOR_ROUND",
    "NURSING_MORNING",
    "NURSING_AFTERNOON",
    "NURSING_NIGHT",
    "INCIDENT_PROCEDURE",
  ] as const;
  const wardNoteCategories = useMemo(() => {
    if (canWriteDoctorNotes && !canWriteNursingNotes)
      return allWardNoteCategories.slice(0, 1);
    if (canWriteNursingNotes && !canWriteDoctorNotes)
      return allWardNoteCategories.slice(1);
    return allWardNoteCategories;
  }, [canWriteDoctorNotes, canWriteNursingNotes]);

  useEffect(() => {
    if (
      wardNoteCategories.length > 0 &&
      !wardNoteCategories.some((category) => category === wardNote.category)
    ) {
      setWardNote((current) => ({
        ...current,
        category: wardNoteCategories[0],
      }));
    }
  }, [wardNote.category, wardNoteCategories]);

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <Link href="/inpatient">Inpatient Dashboard</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <Link href="/inpatient/patients">Admitted Patients</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              {admission && (
                <>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    <BreadcrumbPage>
                      {admission.patientName} ({admission.id})
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                </>
              )}
            </BreadcrumbList>
          </Breadcrumb>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => router.push("/inpatient/patients")}
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void refresh()}
              disabled={isRefreshing || isLoading}
            >
              {isRefreshing || isLoading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-2 h-4 w-4" />
              )}
              {isRefreshing || isLoading ? "Refreshing..." : "Refresh"}
            </Button>
          </div>
        </div>

        {error && (
          <div role="alert" className="space-y-2 text-sm text-destructive">
            <p>{error}</p>
            <Button
              variant="outline"
              disabled={isRefreshing || isLoading}
              onClick={() => void refresh()}
            >
              Retry
            </Button>
          </div>
        )}
        {!isLoaded && !error && (
          <PageLoading label="Loading inpatient chart..." />
        )}
        {!admission && isLoaded && !error && (
          <Card>
            <CardContent className="py-8 text-center text-muted-foreground">
              Admission or bed not found.
            </CardContent>
          </Card>
        )}

        {admission && (
          <>
            <Card className="sticky top-2 z-20 shadow-sm">
              <CardContent className="grid gap-3 py-4 text-sm md:grid-cols-4">
                <div>
                  <p className="text-xs uppercase text-muted-foreground">
                    Patient
                  </p>
                  <strong>{admission.patientName}</strong>
                  <p className="text-xs text-muted-foreground">
                    {admission.patientId} · {admission.age} / {admission.gender}
                  </p>
                  {admission.allergies?.length ? (
                    <p className="mt-1 rounded border border-destructive/40 px-2 py-1 text-xs font-semibold text-destructive">
                      Allergies: {admission.allergies.join(", ")}
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-muted-foreground">Allergies: none recorded</p>
                  )}
                </div>
                <div>
                  <p className="text-xs uppercase text-muted-foreground">
                    Ward &amp; Bed
                  </p>
                  <strong>
                    {admission.bed.wardName} · Bed {admission.bed.number}
                  </strong>
                  <p className="text-xs text-muted-foreground">
                    {admission.bed.type} · ₦
                    {formatAmount(admission.bed.dailyRate)} / day
                  </p>
                </div>
                <div>
                  <p className="text-xs uppercase text-muted-foreground">
                    Payment
                  </p>
                  <Badge variant="outline">
                    {admission.paymentMode.toUpperCase()}
                  </Badge>
                  {admission.isHmoConverted && (
                    <Badge className="ml-2" variant="secondary">
                      Converted to Cash
                    </Badge>
                  )}
                  {admission.hmoPreAuthCode && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Pre-auth {admission.hmoPreAuthCode}
                    </p>
                  )}
                  {admission.status === "admitted" && admission.paymentMode === "cash" && (user?.role === "manager" || user?.role === "super_admin") && (
                    <div className="mt-2 grid gap-2 rounded border p-2">
                      <strong className="text-xs">Convert active admission to HMO</strong>
                      <Input placeholder="HMO Desk auth code" value={payerConversion.code} onChange={(event) => setPayerConversion((current) => ({ ...current, code: event.target.value }))} />
                      <Input placeholder="Approved tier" value={payerConversion.tier} onChange={(event) => setPayerConversion((current) => ({ ...current, tier: event.target.value }))} />
                      <Input type="number" min="1" placeholder="Approved days" value={payerConversion.days} onChange={(event) => setPayerConversion((current) => ({ ...current, days: event.target.value }))} />
                      <Input placeholder="Conversion reason" value={payerConversion.reason} onChange={(event) => setPayerConversion((current) => ({ ...current, reason: event.target.value }))} />
                      <Button size="sm" disabled={!payerConversion.code.trim() || !payerConversion.tier.trim() || Number(payerConversion.days) < 1 || !payerConversion.reason.trim()} onClick={async () => {
                        try {
                          await convertPayerToHmo(admission.id, { preAuthCode: payerConversion.code, approvedTier: payerConversion.tier, approvedDays: Number(payerConversion.days), reason: payerConversion.reason });
                          toast({ title: "Admission converted to HMO" });
                        } catch (error) {
                          toast({ title: "Unable to convert payer", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
                        }
                      }}>Convert to HMO</Button>
                    </div>
                  )}
                </div>
                <div>
                  <p className="text-xs uppercase text-muted-foreground">
                    Running Bill
                  </p>
                  <strong>₦{formatAmount(admission.billTotal)}</strong>
                  <p className="text-xs text-muted-foreground">
                    Deposit ₦{formatAmount(admission.depositAmount)} · paid ₦
                    {formatAmount(admission.balancePaid)} · due ₦
                    {formatAmount(admission.netBalanceDue)}
                  </p>
                  {admission.runningBreakdown && (
                    <div className="mt-2 space-y-1 text-xs">
                      <p>Bed Charges: ₦{formatAmount(admission.runningBreakdown.bedCharges)}</p>
                      <p>Laboratory: ₦{formatAmount(admission.runningBreakdown.laboratory)} · Pharmacy / Ward Meds: ₦{formatAmount(admission.runningBreakdown.pharmacy + admission.runningBreakdown.wardMedications)}</p>
                      <p>Injections / Consumables: ₦{formatAmount(admission.runningBreakdown.injections + admission.runningBreakdown.consumables)}</p>
                      <p>Deposits / Payments: ₦{formatAmount(admission.runningBreakdown.deposits)} / ₦{formatAmount(admission.runningBreakdown.payments)}</p>
                      {admission.paymentMode === "hmo" && (
                        <p>
                          HMO Covered: ₦{formatAmount(admission.runningBreakdown.hmoCoveredAmount)}
                          {" "}· Patient Share / Overstay: ₦{formatAmount(admission.runningBreakdown.patientShareAmount)}
                          {" "}· Bed HMO/Overstay: ₦{formatAmount(admission.runningBreakdown.bedHmoCoveredAmount)} / ₦{formatAmount(admission.runningBreakdown.bedOverstayAmount)}
                          {" "}· Approved: {admission.hmoApprovedDays ?? 0} day(s)
                          {" "}· Overstay: {admission.hmoOverrunFlag ? admission.hmoOverrunReason : "None"}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
            <div className="flex justify-end gap-2" data-print-hidden="true">
              <Button variant="outline" size="sm" onClick={() => printInpatientView("discharge")}>Print Discharge Summary</Button>
              <Button variant="outline" size="sm" onClick={() => printInpatientView("statement")}>Print Interim Bill</Button>
            </div>

            <Tabs defaultValue="clinical">
              <TabsList className="grid w-full grid-cols-2 lg:grid-cols-4">
                <TabsTrigger value="clinical">
                  Clinical Notes &amp; Vitals
                </TabsTrigger>
                <TabsTrigger value="treatments">
                  Treatments &amp; MAR
                </TabsTrigger>
                <TabsTrigger value="orders">Labs &amp; Pharmacy</TabsTrigger>
                <TabsTrigger value="billing">
                  Billing, Transfer &amp; Discharge
                </TabsTrigger>
              </TabsList>

              <TabsContent value="clinical" className="space-y-4 pt-4">
                <div className="flex flex-wrap gap-2">
                  {(canWriteWardNote || canRecordVitals) && (
                    <>
                      {canWriteWardNote && (
                        <Dialog
                          open={wardNoteOpen}
                          onOpenChange={setWardNoteOpen}
                        >
                          <DialogTrigger asChild>
                            <Button>
                              <Plus className="mr-2 h-4 w-4" />
                              Add Note
                            </Button>
                          </DialogTrigger>
                          <DialogContent>
                            <DialogHeader>
                              <DialogTitle>Add ward note</DialogTitle>
                              <DialogDescription>
                                Record a chronological clinical or nursing note.
                              </DialogDescription>
                            </DialogHeader>
                            <div className="grid gap-3 py-2">
                              <div className="space-y-2">
                                <Label>Category</Label>
                                <Select
                                  value={wardNote.category}
                                  onValueChange={(value) =>
                                    setWardNote((current) => ({
                                      ...current,
                                      category:
                                        value as typeof current.category,
                                    }))
                                  }
                                >
                                  <SelectTrigger>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {wardNoteCategories.map((category) => (
                                      <SelectItem
                                        key={category}
                                        value={category}
                                      >
                                        {category.replaceAll("_", " ")}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="space-y-2">
                                <Label>Note</Label>
                                <Textarea
                                  value={wardNote.note}
                                  onChange={(event) =>
                                    setWardNote((current) => ({
                                      ...current,
                                      note: event.target.value,
                                    }))
                                  }
                                />
                              </div>
                            </div>
                            <DialogFooter>
                              <Button
                                variant="outline"
                                disabled={pendingActions.wardNote}
                                onClick={() => setWardNoteOpen(false)}
                              >
                                Cancel
                              </Button>
                              <Button
                                disabled={
                                  pendingActions.wardNote ||
                                  !wardNote.note.trim()
                                }
                                onClick={() => void submitWardNote()}
                              >
                                {pendingActions.wardNote && (
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                )}
                                Save Note
                              </Button>
                            </DialogFooter>
                          </DialogContent>
                        </Dialog>
                      )}

                      {canRecordVitals && (
                        <Dialog open={vitalsOpen} onOpenChange={setVitalsOpen}>
                          <DialogTrigger asChild>
                            <Button variant="outline">
                              <Stethoscope className="mr-2 h-4 w-4" />
                              Record Vitals
                            </Button>
                          </DialogTrigger>
                          <DialogContent className="sm:max-w-170">
                            <DialogHeader>
                              <DialogTitle>Record vitals</DialogTitle>
                              <DialogDescription>
                                Add the latest inpatient observation.
                              </DialogDescription>
                            </DialogHeader>
                            <div className="grid gap-3 py-2 sm:grid-cols-2">
                              {(
                                [
                                  ["temperature", "Temperature"],
                                  ["bloodPressure", "Blood pressure"],
                                  ["pulseRate", "Pulse"],
                                  ["respiratoryRate", "Respiratory rate"],
                                  ["oxygenSaturation", "O₂ saturation"],
                                  ["weight", "Weight"],
                                  ["height", "Height"],
                                ] as const
                              ).map(([key, label]) => (
                                <div key={key} className="space-y-2">
                                  <Label>{label}</Label>
                                  <Input
                                    value={observation[key]}
                                    onChange={(event) =>
                                      setObservation((current) => ({
                                        ...current,
                                        [key]: event.target.value,
                                      }))
                                    }
                                  />
                                </div>
                              ))}
                              <div className="space-y-2 sm:col-span-2">
                                <Label>Remarks</Label>
                                <Textarea
                                  value={observation.remarks}
                                  onChange={(event) =>
                                    setObservation((current) => ({
                                      ...current,
                                      remarks: event.target.value,
                                    }))
                                  }
                                />
                              </div>
                            </div>
                            <DialogFooter>
                              <Button
                                variant="outline"
                                disabled={pendingActions.observation}
                                onClick={() => setVitalsOpen(false)}
                              >
                                Cancel
                              </Button>
                              <Button
                                disabled={pendingActions.observation}
                                onClick={() => void submitObservation()}
                              >
                                {pendingActions.observation && (
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                )}
                                Record Vitals
                              </Button>
                            </DialogFooter>
                          </DialogContent>
                        </Dialog>
                      )}
                    </>
                  )}
                </div>

                <div className="grid gap-4 lg:grid-cols-2">
                  <Card>
                    <CardHeader>
                      <CardTitle>Ward Notes</CardTitle>
                      <CardDescription>
                        Chronological clinical and nursing notes.
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {admission.wardNotes.map((note) => (
                        <article key={note.id} className="rounded border p-3">
                          <div className="flex justify-between gap-2">
                            <strong>
                              {note.category.replaceAll("_", " ")}
                            </strong>
                            <span className="text-xs text-muted-foreground">
                              {new Date(note.recordedAt).toLocaleString()}
                            </span>
                          </div>
                          <p className="mt-1 text-sm">{note.note}</p>
                          <p className="text-xs text-muted-foreground">
                            {note.author} · {note.authorRole}
                          </p>
                        </article>
                      ))}
                      {admission.wardNotes.length === 0 && (
                        <p className="py-6 text-center text-muted-foreground">
                          No ward notes recorded.
                        </p>
                      )}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle>Vitals History</CardTitle>
                      <CardDescription>
                        Latest observations and nurse attribution.
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {visibleObservations.map((entry) => (
                        <div
                          key={entry.id}
                          className="rounded border p-3 text-sm"
                        >
                          <div className="flex justify-between gap-2">
                            <strong>{entry.nurse}</strong>
                            <span className="text-muted-foreground">
                              {new Date(entry.recordedAt).toLocaleString()}
                            </span>
                          </div>
                          <p>
                            {entry.bloodPressure
                              ? `BP ${entry.bloodPressure}`
                              : ""}
                            {entry.temperature
                              ? ` · ${entry.temperature}°C`
                              : ""}
                            {entry.pulseRate ? ` · ${entry.pulseRate} bpm` : ""}
                          </p>
                          {entry.remarks && (
                            <p className="text-muted-foreground">
                              {entry.remarks}
                            </p>
                          )}
                        </div>
                      ))}
                      <PaginationControls
                        page={observationPage}
                        pageSize={pageSize}
                        totalItems={admission.observations.length}
                        onPageChange={setObservationPage}
                      />
                      {admission.observations.length === 0 && (
                        <p className="py-6 text-center text-muted-foreground">
                          No observations recorded.
                        </p>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>

              <TabsContent value="treatments" className="space-y-4 pt-4">
                {canOrderTreatment && (
                  <Dialog open={treatmentOpen} onOpenChange={setTreatmentOpen}>
                    <DialogTrigger asChild>
                      <Button>
                        <Plus className="mr-2 h-4 w-4" />
                        Order Treatment
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-190">
                      <DialogHeader>
                        <DialogTitle>Order treatment</DialogTitle>
                        <DialogDescription>
                          Search inventory, configure dosage, and attach
                          consumables for injections.
                        </DialogDescription>
                      </DialogHeader>
                      <div className="grid gap-3 py-2 md:grid-cols-2">
                        <div className="space-y-2 md:col-span-2">
                          <Label>Inventory product (3+ characters)</Label>
                          <Input
                            value={productQuery}
                            onChange={(event) => {
                              setProductQuery(event.target.value);
                              setSelectedProduct(null);
                            }}
                          />
                          {productResults.map((product) => (
                            <button
                              key={product.id}
                              type="button"
                              onClick={() => {
                                setSelectedProduct(product);
                                setProductQuery(product.name);
                                setProductResults([]);
                                if (
                                  product.form.toLowerCase() === "injection"
                                ) {
                                  setSelectedConsumableIds([
                                    ...(syringes[0] ? [syringes[0].id] : []),
                                    ...(waterProducts[0]
                                      ? [waterProducts[0].id]
                                      : []),
                                  ]);
                                }
                              }}
                              className="w-full rounded border p-2 text-left hover:bg-muted"
                            >
                              {product.name} · {product.id} · ₦
                              {formatAmount(product.price)} · {product.form}
                            </button>
                          ))}
                          {selectedProduct && (
                            <p className="text-sm text-muted-foreground">
                              Selected: {selectedProduct.name} · available{" "}
                              {selectedProduct.available}
                            </p>
                          )}
                        </div>
                        <div className="space-y-2">
                          <Label>Quantity</Label>
                          <Input
                            type="number"
                            min="0.001"
                            step="0.001"
                            value={treatment.quantity}
                            onChange={(event) =>
                              setTreatment((current) => ({
                                ...current,
                                quantity: event.target.value,
                              }))
                            }
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Medication type</Label>
                          <Input
                            value={treatment.medicationType}
                            onChange={(event) =>
                              setTreatment((current) => ({
                                ...current,
                                medicationType: event.target.value,
                              }))
                            }
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Route</Label>
                          <Input
                            value={treatment.route}
                            onChange={(event) =>
                              setTreatment((current) => ({
                                ...current,
                                route: event.target.value,
                              }))
                            }
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Dosage</Label>
                          <Input
                            value={treatment.dosage}
                            onChange={(event) =>
                              setTreatment((current) => ({
                                ...current,
                                dosage: event.target.value,
                              }))
                            }
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Frequency</Label>
                          <Input
                            value={treatment.frequency}
                            onChange={(event) =>
                              setTreatment((current) => ({
                                ...current,
                                frequency: event.target.value,
                              }))
                            }
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Duration</Label>
                          <Input
                            value={treatment.duration}
                            onChange={(event) =>
                              setTreatment((current) => ({
                                ...current,
                                duration: event.target.value,
                              }))
                            }
                          />
                        </div>
                        <div className="space-y-2 md:col-span-2">
                          <Label>Instructions</Label>
                          <Textarea
                            value={treatment.instructions}
                            onChange={(event) =>
                              setTreatment((current) => ({
                                ...current,
                                instructions: event.target.value,
                              }))
                            }
                          />
                        </div>
                        {selectedProduct?.form.toLowerCase() ===
                          "injection" && (
                          <div className="space-y-2 md:col-span-2">
                            <Label>Required &amp; optional consumables</Label>
                            {[...syringes, ...waterProducts, ...cannulas].map(
                              (product) => (
                                <label
                                  key={product.id}
                                  className="flex items-center gap-2 text-sm"
                                >
                                  <input
                                    type="checkbox"
                                    checked={selectedConsumableIds.includes(
                                      product.id,
                                    )}
                                    onChange={(event) =>
                                      setSelectedConsumableIds((current) =>
                                        event.target.checked
                                          ? [...current, product.id]
                                          : current.filter(
                                              (id) => id !== product.id,
                                            ),
                                      )
                                    }
                                  />
                                  {product.name} · {product.available} available
                                </label>
                              ),
                            )}
                          </div>
                        )}
                      </div>
                      <DialogFooter>
                        <Button
                          variant="outline"
                          disabled={pendingActions.treatment}
                          onClick={() => setTreatmentOpen(false)}
                        >
                          Cancel
                        </Button>
                        <Button
                          disabled={
                            pendingActions.treatment || !selectedProduct
                          }
                          onClick={() => void submitTreatment()}
                        >
                          {pendingActions.treatment && (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          )}
                          Create Order
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                )}

                <Card>
                  <CardHeader>
                    <CardTitle>Treatment Chart &amp; MAR</CardTitle>
                    <CardDescription>
                      Active treatment orders and dose administration history.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {visibleTreatmentOrders.map((order) => {
                      const detail = administration[order.id] ?? {
                        quantity: String(order.quantity),
                        dose: order.dosage,
                        route: order.route,
                        site: "",
                        notes: "",
                        outcome: "given",
                        outcomeReason: "",
                      };
                      return (
                        <div key={order.id} className="rounded border p-3">
                          <div className="flex flex-wrap justify-between gap-2">
                            <div>
                              <strong>{order.description}</strong>
                              <p className="text-sm text-muted-foreground">
                                {order.id} · {order.quantity} · ₦
                                {formatAmount(order.lineTotal)} · {order.status}
                              </p>
                            </div>
                            <Badge variant="outline">{order.status}</Badge>
                          </div>
                          {canDiscontinueTreatment && ["ordered", "administered"].includes(order.status) && (
                            <div className="mt-3 grid gap-2 rounded border border-destructive/30 p-3 md:grid-cols-[1fr_auto]">
                              <Input
                                placeholder="Short discontinuation reason"
                                value={discontinueReasons[order.id] ?? ""}
                                disabled={pendingActions[`discontinue:${order.id}`]}
                                onChange={(event) => setDiscontinueReasons((current) => ({ ...current, [order.id]: event.target.value }))}
                              />
                              <Button
                                variant="destructive"
                                disabled={pendingActions[`discontinue:${order.id}`] || !(discontinueReasons[order.id] ?? "").trim()}
                                onClick={() => void submitDiscontinue(order.id)}
                              >
                                {pendingActions[`discontinue:${order.id}`] && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                Discontinue medication
                              </Button>
                            </div>
                          )}
                          {canAdministerTreatment &&
                            order.status === "ordered" && (
                              <div className="mt-3 grid gap-2 md:grid-cols-5">
                                {(
                                  [
                                    "quantity",
                                    "dose",
                                    "route",
                                    "site",
                                    "notes",
                                  ] as const
                                ).map((key) => (
                                  <div key={key} className="space-y-1">
                                    <Label>
                                      {key[0].toUpperCase() + key.slice(1)}
                                    </Label>
                                    <Input
                                      disabled={pendingActions[order.id]}
                                      value={detail[key]}
                                      onChange={(event) =>
                                        setAdministration((current) => ({
                                          ...current,
                                          [order.id]: {
                                            ...(current[order.id] ?? detail),
                                            [key]: event.target.value,
                                          },
                                        }))
                                      }
                                    />
                                  </div>
                                ))}
                                <div className="space-y-1">
                                  <Label>MAR outcome</Label>
                                  <Select value={detail.outcome} onValueChange={(value) => setAdministration((current) => ({ ...current, [order.id]: { ...(current[order.id] ?? detail), outcome: value as "given" | "held" | "refused" } }))}>
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="given">Given</SelectItem>
                                      <SelectItem value="held">Held</SelectItem>
                                      <SelectItem value="refused">Refused</SelectItem>
                                    </SelectContent>
                                  </Select>
                                </div>
                                {detail.outcome !== "given" && (
                                  <div className="space-y-1 md:col-span-2">
                                    <Label>Outcome reason *</Label>
                                    <Input value={detail.outcomeReason} disabled={pendingActions[order.id]} onChange={(event) => setAdministration((current) => ({ ...current, [order.id]: { ...(current[order.id] ?? detail), outcomeReason: event.target.value } }))} />
                                  </div>
                                )}
                                <Button
                                  disabled={pendingActions[order.id] || (detail.outcome !== "given" && !detail.outcomeReason.trim())}
                                  onClick={() =>
                                    void submitAdministration(order.id)
                                  }
                                >
                                  {pendingActions[order.id] && (
                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                  )}
                                  Administer
                                </Button>
                              </div>
                            )}
                          {order.administrations.map((entry) => (
                            <p
                              key={entry.id}
                              className="mt-2 text-sm text-muted-foreground"
                            >
                              {entry.outcome === "given" ? "Administered" : entry.outcome === "held" ? "Held" : "Refused"} {entry.quantity} · {entry.outcomeReason || entry.outcome} by{" "}
                              {entry.administeredBy} ·{" "}
                              {new Date(entry.administeredAt).toLocaleString()}
                            </p>
                          ))}
                        </div>
                      );
                    })}
                    <PaginationControls
                      page={treatmentPage}
                      pageSize={pageSize}
                      totalItems={admission.treatmentOrders.length}
                      onPageChange={setTreatmentPage}
                    />
                    {admission.treatmentOrders.length === 0 && (
                      <p className="py-6 text-center text-muted-foreground">
                        No treatment orders.
                      </p>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="orders" className="space-y-4 pt-4">
                {canOrderLab && (
                  <div className="flex flex-wrap gap-2">
                    <Dialog open={labOpen} onOpenChange={setLabOpen}>
                      <DialogTrigger asChild>
                        <Button>
                          <Plus className="mr-2 h-4 w-4" />
                          Order Lab Test
                        </Button>
                      </DialogTrigger>
                      <DialogContent className="max-h-[90vh] overflow-y-auto">
                        <DialogHeader>
                          <DialogTitle>Order inpatient lab tests</DialogTitle>
                          <DialogDescription>
                            Select tests for this admission's linked visit.
                          </DialogDescription>
                        </DialogHeader>
                        <div className="grid gap-2 py-2 sm:grid-cols-2">
                          {tests.map((test) => (
                            <label
                              key={test.id}
                              className="flex items-center gap-2 rounded border p-2 text-sm"
                            >
                              <input
                                type="checkbox"
                                checked={labTestIds.includes(test.id)}
                                onChange={(event) =>
                                  setLabTestIds((current) =>
                                    event.target.checked
                                      ? [...current, test.id]
                                      : current.filter((id) => id !== test.id),
                                  )
                                }
                              />
                              {test.name} · ₦{formatAmount(test.price)}
                            </label>
                          ))}
                        </div>
                        <div className="space-y-2">
                          <Label>Notes</Label>
                          <Textarea
                            value={labNotes}
                            onChange={(event) =>
                              setLabNotes(event.target.value)
                            }
                          />
                        </div>
                        <DialogFooter>
                          <Button
                            variant="outline"
                            disabled={pendingActions.lab}
                            onClick={() => setLabOpen(false)}
                          >
                            Cancel
                          </Button>
                          <Button
                            disabled={
                              pendingActions.lab ||
                              labTestIds.length === 0 ||
                              !admission.visitNumber
                            }
                            onClick={() => void submitLabOrder()}
                          >
                            {pendingActions.lab && (
                              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            )}
                            Order Lab Tests
                          </Button>
                        </DialogFooter>
                      </DialogContent>
                    </Dialog>

                    {canOrderMedication && (
                      <Dialog
                        open={medicationOpen}
                        onOpenChange={setMedicationOpen}
                      >
                        <DialogTrigger asChild>
                          <Button variant="outline">
                            <Plus className="mr-2 h-4 w-4" />
                            Order Pharmacy Med
                          </Button>
                        </DialogTrigger>
                        <DialogContent>
                          <DialogHeader>
                            <DialogTitle>Order pharmacy medication</DialogTitle>
                            <DialogDescription>
                              Search the medicine catalog and add one inpatient
                              medication line.
                            </DialogDescription>
                          </DialogHeader>
                          <div className="space-y-3 py-2">
                            <div className="space-y-2">
                              <Label>Medication search (3+ characters)</Label>
                              <Input
                                value={medicationQuery}
                                onChange={(event) => {
                                  setMedicationQuery(event.target.value);
                                  setSelectedMedication(null);
                                }}
                              />
                              {medicationResults.map((product) => (
                                <button
                                  key={product.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedMedication(product);
                                    setMedicationQuery(product.name);
                                    setMedicationResults([]);
                                  }}
                                  className="w-full rounded border p-2 text-left hover:bg-muted"
                                >
                                  {product.name} · {product.id} · ₦
                                  {formatAmount(product.price)} · available{" "}
                                  {product.available}
                                </button>
                              ))}
                            </div>
                            {selectedMedication && (
                              <p className="text-sm">
                                Selected:{" "}
                                <strong>{selectedMedication.name}</strong>
                              </p>
                            )}
                            <div className="space-y-2">
                              <Label>Quantity</Label>
                              <Input
                                type="number"
                                min="0.001"
                                step="0.001"
                                value={medicationQuantity}
                                onChange={(event) =>
                                  setMedicationQuantity(event.target.value)
                                }
                              />
                            </div>
                          </div>
                          <DialogFooter>
                            <Button
                              variant="outline"
                              disabled={pendingActions.medication}
                              onClick={() => setMedicationOpen(false)}
                            >
                              Cancel
                            </Button>
                            <Button
                              disabled={
                                pendingActions.medication || !selectedMedication
                              }
                              onClick={() => void submitMedicationOrder()}
                            >
                              {pendingActions.medication && (
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              )}
                              Order Medication
                            </Button>
                          </DialogFooter>
                        </DialogContent>
                      </Dialog>
                    )}
                  </div>
                )}

                <Card>
                  <CardHeader>
                    <CardTitle>Inpatient Order Status</CardTitle>
                    <CardDescription>
                      Laboratory, pharmacy, and treatment lines on the running
                      admission bill.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Department</TableHead>
                          <TableHead>Description</TableHead>
                          <TableHead>Quantity</TableHead>
                          <TableHead>Amount</TableHead>
                          <TableHead>Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {admission.billItems.map((item) => (
                          <TableRow key={item.id}>
                            <TableCell>
                              {item.sourceDepartment || "Inpatient"}
                            </TableCell>
                            <TableCell>{item.description}</TableCell>
                            <TableCell>{item.quantity}</TableCell>
                            <TableCell>
                              ₦{formatAmount(item.lineTotal)}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline">{item.status}</Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                        {admission.billItems.length === 0 && (
                          <TableRow>
                            <TableCell
                              colSpan={5}
                              className="py-8 text-center text-muted-foreground"
                            >
                              No inpatient orders have been posted.
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="billing" className="space-y-4 pt-4">
                <Card>
                  <CardHeader>
                    <CardTitle>Running Bill</CardTitle>
                    <CardDescription>
                      Itemized inpatient charges and payment ledger.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Description</TableHead>
                          <TableHead>Department</TableHead>
                          <TableHead>Quantity</TableHead>
                          <TableHead>Amount</TableHead>
                          <TableHead>Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {admission.billItems.map((item) => (
                          <TableRow key={item.id}>
                            <TableCell>{item.description}</TableCell>
                            <TableCell>
                              {item.sourceDepartment || "Inpatient"}
                            </TableCell>
                            <TableCell>{item.quantity}</TableCell>
                            <TableCell>
                              ₦{formatAmount(item.lineTotal)}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline">{item.status}</Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    <div className="grid gap-2 text-sm sm:grid-cols-4">
                      <p>
                        <strong>Bill:</strong> ₦
                        {formatAmount(admission.billTotal)}
                      </p>
                      <p>
                        <strong>Deposit:</strong> ₦
                        {formatAmount(admission.depositAmount)}
                      </p>
                      <p>
                        <strong>Paid:</strong> ₦
                        {formatAmount(admission.balancePaid)}
                      </p>
                      <p>
                        <strong>Due:</strong> ₦
                        {formatAmount(admission.netBalanceDue)}
                      </p>
                    </div>
                    {admission.billPayments.map((payment, index) => (
                      <p key={`${payment.paidAt}-${index}`} className="text-sm">
                        {payment.method} · ₦{formatAmount(payment.amount)} ·{" "}
                        {new Date(payment.paidAt).toLocaleString()}
                      </p>
                    ))}
                  </CardContent>
                </Card>

                {canTransfer && (
                  <Card>
                    <CardHeader>
                      <CardTitle>Transfer Bed</CardTitle>
                      <CardDescription>
                        Move the patient to an available bed and preserve
                        transfer history.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Dialog
                        open={transferOpen}
                        onOpenChange={setTransferOpen}
                      >
                        <DialogTrigger asChild>
                          <Button variant="outline">Transfer Bed</Button>
                        </DialogTrigger>
                        <DialogContent>
                          <DialogHeader>
                            <DialogTitle>Transfer bed</DialogTitle>
                            <DialogDescription>
                              Choose an available bed and record the reason.
                            </DialogDescription>
                          </DialogHeader>
                          <div className="grid gap-3 py-2">
                            <div className="space-y-2">
                              <Label>Destination bed</Label>
                              <Select
                                value={transferBedId}
                                onValueChange={setTransferBedId}
                              >
                                <SelectTrigger>
                                  <SelectValue placeholder="Choose available bed" />
                                </SelectTrigger>
                                <SelectContent>
                                  {beds
                                    .filter(
                                      (bed) =>
                                        bed.status === "available" &&
                                        bed.id !== admission.bed.id,
                                    )
                                    .map((bed) => (
                                      <SelectItem key={bed.id} value={bed.id}>
                                        {bed.wardName} · {bed.number}
                                      </SelectItem>
                                    ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-2">
                              <Label>Reason</Label>
                              <Input
                                value={transferReason}
                                onChange={(event) =>
                                  setTransferReason(event.target.value)
                                }
                              />
                            </div>
                          </div>
                          <DialogFooter>
                            <Button
                              variant="outline"
                              disabled={pendingActions.transfer}
                              onClick={() => setTransferOpen(false)}
                            >
                              Cancel
                            </Button>
                            <Button
                              disabled={
                                pendingActions.transfer ||
                                !transferBedId ||
                                !transferReason.trim()
                              }
                              onClick={() => void submitTransfer()}
                            >
                              {pendingActions.transfer && (
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              )}
                              Transfer
                            </Button>
                          </DialogFooter>
                        </DialogContent>
                      </Dialog>
                    </CardContent>
                  </Card>
                )}

                <Card>
                  <CardHeader>
                    <CardTitle>Bed Transfer History</CardTitle>
                    <CardDescription>
                      Chronological source, destination, rate, reason, and actor
                      history.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>From Bed</TableHead>
                          <TableHead>To Bed</TableHead>
                          <TableHead>Reason</TableHead>
                          <TableHead>Actor</TableHead>
                          <TableHead>Timestamp</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {admission.transfers
                          .slice()
                          .sort(
                            (left, right) =>
                              Date.parse(left.transferredAt) -
                              Date.parse(right.transferredAt),
                          )
                          .map((transfer) => (
                            <TableRow key={transfer.id}>
                              <TableCell>
                                {transfer.from} · ₦
                                {formatAmount(transfer.fromDailyRate)} / day
                              </TableCell>
                              <TableCell>
                                {transfer.to} · ₦
                                {formatAmount(transfer.toDailyRate)} / day
                              </TableCell>
                              <TableCell>{transfer.reason}</TableCell>
                              <TableCell>{transfer.actor}</TableCell>
                              <TableCell>
                                {new Date(
                                  transfer.transferredAt,
                                ).toLocaleString()}
                              </TableCell>
                            </TableRow>
                          ))}
                        {admission.transfers.length === 0 && (
                          <TableRow>
                            <TableCell
                              colSpan={5}
                              className="py-6 text-center text-muted-foreground"
                            >
                              No bed transfers recorded.
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>

                {isDischargePending && (
                  <Card>
                    <CardHeader>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <CardTitle>Discharge clearance</CardTitle>
                          <CardDescription>
                            Final billing is frozen at initiation. Payment and HMO clearance must be completed before checkout.
                          </CardDescription>
                        </div>
                        {admission.dischargeOrderSource === "verbal_order" && (
                          <Badge variant={admission.dischargeDoctorAcknowledgedAt ? "secondary" : "outline"}>
                            {admission.dischargeDoctorAcknowledgedAt
                              ? "Verbal Order — Acknowledged"
                              : "Verbal Order — Pending Doctor Review"}
                          </Badge>
                        )}
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {admission.dischargeOrderSource === "verbal_order" && (
                        <div className="space-y-1 text-sm text-muted-foreground">
                          <p>
                            Initiated by {admission.dischargeInitiatedBy ?? "nurse"}; authorized by {admission.dischargeAuthorizedBy ?? "doctor"}.
                          </p>
                          {admission.dischargeAuthorizationNote && (
                            <p>Verbal-order note: {admission.dischargeAuthorizationNote}</p>
                          )}
                        </div>
                      )}
                      <p className="text-sm">
                        Final bill {admission.billNumber ?? "pending"} · balance due ₦{formatAmount(admission.netBalanceDue)}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {canRecalculateFinalBill && (
                          <Button
                            variant="outline"
                            disabled={pendingActions.recalculateBill}
                            onClick={() => void submitFinalBillRecalculation()}
                          >
                            {pendingActions.recalculateBill && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Recalculate Final Bill
                          </Button>
                        )}
                        {canAcknowledgeDischarge && (
                          <Button
                            disabled={pendingActions.acknowledgeDischarge}
                            onClick={() => void submitDischargeAcknowledgement()}
                          >
                            {pendingActions.acknowledgeDischarge && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Acknowledge Verbal Order
                          </Button>
                        )}
                        {canCancelDischarge && (
                          <Dialog open={resumeDischargeOpen} onOpenChange={setResumeDischargeOpen}>
                            <DialogTrigger asChild>
                              <Button variant="outline">Cancel Discharge / Resume Admission</Button>
                            </DialogTrigger>
                            <DialogContent>
                              <DialogHeader>
                                <DialogTitle>Resume admission</DialogTitle>
                                <DialogDescription>
                                  This clears the discharge freeze and resumes bed-charge accrual. The existing bill remains open.
                                </DialogDescription>
                              </DialogHeader>
                              <div className="space-y-2 py-2">
                                <Label>Reason</Label>
                                <Textarea
                                  value={resumeDischargeReason}
                                  onChange={(event) => setResumeDischargeReason(event.target.value)}
                                />
                              </div>
                              <DialogFooter>
                                <Button variant="outline" onClick={() => setResumeDischargeOpen(false)}>Keep Pending</Button>
                                <Button
                                  variant="destructive"
                                  disabled={pendingActions.resumeDischarge || !resumeDischargeReason.trim()}
                                  onClick={() => void submitCancelDischarge()}
                                >
                                  {pendingActions.resumeDischarge && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                  Resume Admission
                                </Button>
                              </DialogFooter>
                            </DialogContent>
                          </Dialog>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                )}

                {canClinicalDischarge && (
                  <Card>
                    <CardHeader>
                      <CardTitle>Step 1 — Clinical Discharge</CardTitle>
                      <CardDescription>
                        {canWriteDoctorNotes
                          ? "Capture the discharge summary, diagnosis, and any take-home medications."
                          : "Record the discharge summary under an active doctor's verbal order."}
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Dialog
                        open={dischargeOpen}
                        onOpenChange={(open) => {
                          setDischargeOpen(open);
                          if (open && user?.role === "nurse") {
                            void loadDischargeDoctors().catch((error) => toast({
                              title: "Unable to load authorizing doctors",
                              description: error instanceof Error ? error.message : "Please retry.",
                              variant: "destructive",
                            }));
                          }
                        }}
                      >
                        <DialogTrigger asChild>
                          <Button variant="destructive">
                            Initiate Clinical Discharge
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-190">
                          <DialogHeader>
                            <DialogTitle>Clinical discharge</DialogTitle>
                            <DialogDescription>
                              Complete the clinical discharge step before final
                              checkout.
                            </DialogDescription>
                          </DialogHeader>
                          <div className="grid gap-3 py-2">
                            <div className="space-y-2">
                              <Label>Discharge summary</Label>
                              <Textarea
                                value={clinicalDischarge.dischargeSummary}
                                onChange={(event) =>
                                  setClinicalDischarge((current) => ({
                                    ...current,
                                    dischargeSummary: event.target.value,
                                  }))
                                }
                              />
                            </div>
                            {user?.role === "nurse" ? (
                              <>
                                <div className="space-y-2">
                                  <Label>Authorizing doctor</Label>
                                  <Select
                                    value={clinicalDischarge.dischargeAuthorizedById}
                                    onValueChange={(value) =>
                                      setClinicalDischarge((current) => ({
                                        ...current,
                                        dischargeAuthorizedById: value,
                                      }))
                                    }
                                  >
                                    <SelectTrigger>
                                      <SelectValue placeholder="Select an active doctor" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {dischargeDoctors.map((doctor) => (
                                        <SelectItem key={doctor.id} value={doctor.id}>
                                          {doctor.name} · {doctor.staffCode}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </div>
                                <div className="space-y-2">
                                  <Label>Verbal-order confirmation note</Label>
                                  <Textarea
                                    value={clinicalDischarge.dischargeAuthorizationNote}
                                    onChange={(event) =>
                                      setClinicalDischarge((current) => ({
                                        ...current,
                                        dischargeAuthorizationNote: event.target.value,
                                      }))
                                    }
                                    placeholder="Example: Verbal order on morning rounds"
                                  />
                                </div>
                              </>
                            ) : (
                              <div className="space-y-2">
                                <Label>Final diagnosis</Label>
                                <Input
                                  value={clinicalDischarge.finalDiagnosis}
                                  onChange={(event) =>
                                    setClinicalDischarge((current) => ({
                                      ...current,
                                      finalDiagnosis: event.target.value,
                                    }))
                                  }
                                />
                              </div>
                            )}
                            {canWriteDoctorNotes && (
                              <>
                            <div className="grid gap-3 sm:grid-cols-3">
                              <div className="space-y-2">
                                <Label>Medication code</Label>
                                <Input
                                  value={takeHomeMedication.productId}
                                  onChange={(event) =>
                                    setTakeHomeMedication((current) => ({
                                      ...current,
                                      productId: event.target.value,
                                    }))
                                  }
                                />
                              </div>
                              <div className="space-y-2">
                                <Label>Medication label</Label>
                                <Input
                                  value={takeHomeMedication.medication}
                                  onChange={(event) =>
                                    setTakeHomeMedication((current) => ({
                                      ...current,
                                      medication: event.target.value,
                                    }))
                                  }
                                />
                              </div>
                              <div className="space-y-2">
                                <Label>Quantity</Label>
                                <Input
                                  type="number"
                                  min="0.001"
                                  step="0.001"
                                  value={takeHomeMedication.quantity}
                                  onChange={(event) =>
                                    setTakeHomeMedication((current) => ({
                                      ...current,
                                      quantity: event.target.value,
                                    }))
                                  }
                                />
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              onClick={() => {
                                if (
                                  !takeHomeMedication.productId.trim() ||
                                  !takeHomeMedication.medication.trim()
                                )
                                  return;
                                setTakeHomeMedications((current) => [
                                  ...current,
                                  {
                                    ...takeHomeMedication,
                                    quantity: Number(
                                      takeHomeMedication.quantity,
                                    ),
                                  },
                                ]);
                                setTakeHomeMedication({
                                  productId: "",
                                  medication: "",
                                  quantity: "1",
                                  dosage: "",
                                  route: "",
                                  frequency: "",
                                  duration: "",
                                  notes: "",
                                });
                              }}
                            >
                              Add Take-home Medication
                            </Button>
                            {takeHomeMedications.map((item, index) => (
                              <p
                                key={`${item.productId}-${index}`}
                                className="text-sm"
                              >
                                {item.medication} · {item.quantity} ·{" "}
                                {item.productId}
                              </p>
                            ))}
                              </>
                            )}
                          </div>
                          <DialogFooter>
                            <Button
                              variant="outline"
                              disabled={pendingActions.clinicalDischarge}
                              onClick={() => setDischargeOpen(false)}
                            >
                              Cancel
                            </Button>
                            <Button
                              variant="destructive"
                              disabled={
                                pendingActions.clinicalDischarge ||
                                !clinicalDischarge.dischargeSummary.trim() ||
                                (canWriteDoctorNotes && !clinicalDischarge.finalDiagnosis.trim()) ||
                                (user?.role === "nurse" &&
                                  (!clinicalDischarge.dischargeAuthorizedById ||
                                    !clinicalDischarge.dischargeAuthorizationNote.trim()))
                              }
                              onClick={() => void submitClinicalDischarge()}
                            >
                              {pendingActions.clinicalDischarge && (
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              )}
                              Initiate Clinical Discharge
                            </Button>
                          </DialogFooter>
                        </DialogContent>
                      </Dialog>
                    </CardContent>
                  </Card>
                )}

                {canCheckout && (
                  <Card>
                    <CardHeader>
                      <CardTitle>Step 2 — Checkout</CardTitle>
                      <CardDescription>
                        Finalize bed segments, settlement, and HMO clearance.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Dialog
                        open={checkoutOpen}
                        onOpenChange={setCheckoutOpen}
                      >
                        <DialogTrigger asChild>
                          <Button>Complete Checkout</Button>
                        </DialogTrigger>
                        <DialogContent>
                          <DialogHeader>
                            <DialogTitle>Final checkout</DialogTitle>
                            <DialogDescription>
                              Checkout is available after the final balance and HMO clearance are settled.
                            </DialogDescription>
                          </DialogHeader>
                          <div className="space-y-3 py-2 text-sm">
                            <p>
                              Running bill: ₦{formatAmount(admission.billTotal)}{" "}
                              · balance paid: ₦
                              {formatAmount(admission.balancePaid)} · net due: ₦
                              {formatAmount(admission.netBalanceDue)}
                            </p>
                            <div className="grid gap-3 md:grid-cols-2">
                              <div className="space-y-2">
                                <Label>Discharge disposition</Label>
                                <Select value={checkoutDisposition} onValueChange={(value) => setCheckoutDisposition(value as "normal" | "referred" | "dama" | "deceased")}>
                                  <SelectTrigger><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="normal">Normal</SelectItem>
                                    <SelectItem value="referred">Referred</SelectItem>
                                    <SelectItem value="dama">Discharged Against Medical Advice (DAMA)</SelectItem>
                                    <SelectItem value="deceased">Deceased</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="space-y-2">
                                <Label>Disposition / referral notes</Label>
                                <Textarea value={checkoutDispositionNotes} onChange={(event) => setCheckoutDispositionNotes(event.target.value)} />
                              </div>
                            </div>
                            {admission.hmoOverrunFlag && (
                              <p className="text-destructive">
                                {admission.hmoOverrunReason}
                              </p>
                            )}
                            {canOverrideCheckout && (
                              <div className="space-y-2">
                                <Label>
                                  Super-admin / manager override reason
                                  {admission.netBalanceDue > 0 ? " (required for unpaid balance)" : ""}
                                </Label>
                                <Input
                                  value={checkoutOverrideReason}
                                  onChange={(event) =>
                                    setCheckoutOverrideReason(event.target.value)
                                  }
                                />
                              </div>
                            )}
                          </div>
                          <DialogFooter>
                            <Button
                              variant="outline"
                              disabled={pendingActions.checkout}
                              onClick={() => setCheckoutOpen(false)}
                            >
                              Cancel
                            </Button>
                            <Button
                              disabled={
                                pendingActions.checkout ||
                                (canOverrideCheckout &&
                                  admission.netBalanceDue > 0 &&
                                  !checkoutOverrideReason.trim())
                              }
                              onClick={() => void submitCheckout()}
                            >
                              {pendingActions.checkout && (
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              )}
                              Complete Checkout
                            </Button>
                          </DialogFooter>
                        </DialogContent>
                      </Dialog>
                    </CardContent>
                  </Card>
                )}

                {canCancel && (
                  <Card>
                    <CardHeader>
                      <CardTitle>Cancel Admission</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
                        <DialogTrigger asChild>
                          <Button variant="destructive">
                            Cancel Admission
                          </Button>
                        </DialogTrigger>
                        <DialogContent>
                          <DialogHeader>
                            <DialogTitle>Cancel admission</DialogTitle>
                            <DialogDescription>
                              Record the reason for cancelling this admission.
                            </DialogDescription>
                          </DialogHeader>
                          <div className="space-y-2 py-2">
                            <Label>Cancellation reason</Label>
                            <Input
                              value={cancelReason}
                              onChange={(event) =>
                                setCancelReason(event.target.value)
                              }
                            />
                          </div>
                          <DialogFooter>
                            <Button
                              variant="outline"
                              disabled={pendingActions.cancel}
                              onClick={() => setCancelOpen(false)}
                            >
                              Cancel
                            </Button>
                            <Button
                              variant="destructive"
                              disabled={
                                pendingActions.cancel || !cancelReason.trim()
                              }
                              onClick={() => void submitCancel()}
                            >
                              {pendingActions.cancel && (
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              )}
                              Cancel Admission
                            </Button>
                          </DialogFooter>
                        </DialogContent>
                      </Dialog>
                    </CardContent>
                  </Card>
                )}

                {(admission.status === "discharged" ||
                  admission.status === "cancelled") && (
                  <Card>
                    <CardHeader>
                      <CardTitle>Read-only Admission History</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2 text-sm">
                      <p>
                        Status: <strong>{admission.status}</strong>
                      </p>
                      {admission.dischargeSummary && (
                        <p>Discharge summary: {admission.dischargeSummary}</p>
                      )}
                      {admission.finalDiagnosis && (
                        <p>Final diagnosis: {admission.finalDiagnosis}</p>
                      )}
                      {admission.emergencyBypassReason && (
                        <p>
                          Emergency bypass: {admission.emergencyBypassReason}
                        </p>
                      )}
                    </CardContent>
                  </Card>
                )}

                {canMarkBedReady && (
                  <Button
                    variant="outline"
                    disabled={pendingActions.bedReady}
                    onClick={async () => {
                      setPendingActions((current) => ({
                        ...current,
                        bedReady: true,
                      }));
                      try {
                        await markBedReady(admission.bed.id);
                        toast({ title: "Bed marked available" });
                      } catch (error) {
                        toast({
                          title: "Unable to mark bed available",
                          description:
                            error instanceof Error
                              ? error.message
                              : "Please retry.",
                          variant: "destructive",
                        });
                      } finally {
                        setPendingActions((current) => ({
                          ...current,
                          bedReady: false,
                        }));
                      }
                    }}
                  >
                    {pendingActions.bedReady && (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    )}
                    Mark Bed Ready
                  </Button>
                )}
              </TabsContent>
            </Tabs>
            {printTarget === "discharge" && (
              <Card className="printable-receipt inpatient-print-sheet">
                <CardHeader>
                  <CardTitle>Discharge Summary / Clearance Slip</CardTitle>
                  <CardDescription>{admission.patientName} · {admission.patientId}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <p><strong>Admission:</strong> {admission.admittedAt} · <strong>Discharge:</strong> {admission.dischargedAt ?? admission.dischargeInitiatedAt ?? "Pending"}</p>
                  <p><strong>Allergies:</strong> {admission.allergies?.join(", ") || "None recorded"}</p>
                  <p><strong>Diagnosis:</strong> {admission.finalDiagnosis || admission.diagnosis}</p>
                  <p><strong>Disposition:</strong> {admission.dischargeDisposition ?? "normal"} · {admission.dispositionNotes || "No disposition notes"}</p>
                  <p><strong>Ward segments:</strong> {admission.bedChargePreview.map((line) => `${line.wardName} / Bed ${line.bedNumber}: ${line.days} day(s) @ ₦${formatAmount(line.dailyRate)}`).join("; ")}</p>
                  <p><strong>Treatment summary:</strong> {admission.treatmentOrders.map((order) => `${order.description} (${order.status})`).join("; ") || "None"}</p>
                  <p><strong>Financial clearance:</strong> ₦{formatAmount(admission.netBalanceDue)} estimated due · {admission.billStatus ?? "unpaid"}</p>
                  {admission.dischargeAuthorizationNote && <p><strong>Verbal-order sign-off:</strong> {admission.dischargeAuthorizationNote}</p>}
                </CardContent>
              </Card>
            )}
            {printTarget === "statement" && (
              <Card className="printable-receipt inpatient-print-sheet">
                <CardHeader>
                  <CardTitle>Interim Running Bill / Statement</CardTitle>
                  <CardDescription>{admission.patientName} · {admission.patientId} · Admission {admission.id}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <p><strong>Stay:</strong> {admission.admittedAt} to {admission.dischargedAt ?? admission.dischargeInitiatedAt ?? "Current"}</p>
                  <div><strong>Bed segments</strong><ul className="list-disc pl-5">{admission.bedChargePreview.map((line) => <li key={`${line.bedNumber}-${line.start}`}>{line.wardName} / Bed {line.bedNumber}: {line.days} day(s) @ ₦{formatAmount(line.dailyRate)} = ₦{formatAmount(line.amount)}</li>)}</ul></div>
                  <p><strong>Laboratory:</strong> ₦{formatAmount(admission.runningBreakdown.laboratory)} · <strong>Pharmacy / Ward Meds:</strong> ₦{formatAmount(admission.runningBreakdown.pharmacy + admission.runningBreakdown.wardMedications)} · <strong>Injections / Consumables:</strong> ₦{formatAmount(admission.runningBreakdown.injections + admission.runningBreakdown.consumables)}</p>
                  <p><strong>Deposits:</strong> ₦{formatAmount(admission.runningBreakdown.deposits)} · <strong>Payments:</strong> ₦{formatAmount(admission.runningBreakdown.payments)} · <strong>Estimated Balance Due:</strong> ₦{formatAmount(admission.netBalanceDue)}</p>
                  {admission.paymentMode === "hmo" && <p><strong>HMO:</strong> {admission.hmoApprovedDays ?? 0} approved days · Full Canonical HMO Covered ₦{formatAmount(admission.runningBreakdown.hmoCoveredAmount)} · Full Canonical Patient Share ₦{formatAmount(admission.runningBreakdown.patientShareAmount)} · Bed HMO/Overstay ₦{formatAmount(admission.runningBreakdown.bedHmoCoveredAmount)} / ₦{formatAmount(admission.runningBreakdown.bedOverstayAmount)} · {admission.hmoOverrunFlag ? admission.hmoOverrunReason : "No overstay"} · Pre-auth {admission.hmoPreAuthCode ?? "—"}</p>}
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>
    </MainLayout>
  );
}
