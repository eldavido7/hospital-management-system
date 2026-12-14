"use client";

import { useState, useEffect } from "react";
import { useRouter, useParams } from "next/navigation";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/components/ui/use-toast";
import { ArrowLeft, Loader2, Save, AlertCircle } from "lucide-react";
import { useAppointmentStore } from "@/lib/client/stores/appointment-store";
import { useBillingStore } from "@/lib/client/stores/billing-store";
import { PageLoading } from "@/components/ui/page-loading";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Toaster } from "@/components/ui/toaster";

function getDoctorFee(
  department: string | undefined,
  settings: { generalMedicineFee: number; consultationFee: number; pediatricsFee: number; specialistFee: number },
) {
  const normalizedDepartment = department?.toLowerCase();
  if (normalizedDepartment === "pediatrics") return settings.pediatricsFee;
  if (["cardiology", "orthopedics", "obstetrics & gynecology", "ophthalmology"].includes(normalizedDepartment ?? "")) {
    return settings.specialistFee;
  }
  return settings.generalMedicineFee ?? settings.consultationFee;
}

export default function UpgradeConsultationPage() {
  const router = useRouter();
  const params = useParams();
  const { toast } = useToast();
  const billId = typeof params.billid === "string" ? params.billid : "";
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedDoctor, setSelectedDoctor] = useState<string>("");
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string>("");
  const [consultationType, setConsultationType] = useState<string>("");
  const [originalDoctorName, setOriginalDoctorName] = useState<string>("");
  const [originalConsultationTypeLabel, setOriginalConsultationTypeLabel] =
    useState<string>("");
  const [originalPrice, setOriginalPrice] = useState<number>(0);
  const [canChange, setCanChange] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isStaffPatient, setIsStaffPatient] = useState(false);
  const options = useAppointmentStore((state) => state.options);
  const loadOptions = useAppointmentStore((state) => state.loadOptions);
  const loadConsultationContext = useBillingStore((state) => state.loadConsultationContext);
  const changeConsultation = useBillingStore((state) => state.changeConsultation);
  const activeDoctors = options?.doctors.filter((doctor) => doctor.status === "active") ?? [];
  const departments = options?.departments ?? [];
  const selectedDoctorRecord = activeDoctors.find((doctor) => doctor.id === selectedDoctor);
  const configuredTypeFee = options?.settings.appointmentTypes?.find((type) => type.value === consultationType && type.active)?.defaultFee;
  const grossFee = selectedDoctorRecord && options
    ? configuredTypeFee ?? getDoctorFee(selectedDoctorRecord.department, options.settings)
    : 0;
  const discountedFee = isStaffPatient && options
    ? grossFee * (1 - options.settings.staffDiscount / 100)
    : grossFee;
  const newPrice = Math.round((discountedFee + Number.EPSILON) * 100) / 100;
  const priceDifference = Math.round((newPrice - originalPrice + Number.EPSILON) * 100) / 100;
  const isUpgrade = priceDifference > 0;
  const consultationTypes = options?.settings.appointmentTypes?.filter((type) => type.active && type.routingTarget === "doctor") ?? [];
  const codeForDepartment = (name: string) => name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const doctorsInDepartment = activeDoctors.filter((doctor) => !selectedDepartmentId || doctor.departmentId === selectedDepartmentId);

  const loadData = async (refresh = false) => {
    if (!billId) {
      setLoadError("No bill number was provided.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [, context] = await Promise.all([
        loadOptions(refresh),
        loadConsultationContext(billId, refresh),
      ]);
      if (context.bill.type !== "consultation") {
        throw new Error("Only consultation bills can be upgraded or downgraded.");
      }
      if (context.paidTotal <= 0) {
        router.replace(`/appointments/edit-consultation/${billId}`);
        return;
      }
      const loadedOptions = useAppointmentStore.getState().options;
      if (!loadedOptions) throw new Error("Consultation options did not finish loading. Please retry.");
      const consultationType = context.appointment.consultationType || "initial";
      const doctor = loadedOptions.doctors.find((item) => item.id === context.appointment.doctorId);
      const canChange = ["awaiting_payment", "awaiting_vitals"].includes(context.appointment.visitStatus ?? "");
      setCanChange(canChange);
      setErrorMessage(canChange ? "" : "This consultation has progressed beyond vitals and can no longer be changed.");
      setIsStaffPatient(context.bill.isStaff);
      setSelectedDoctor(context.appointment.doctorId ?? "");
      setSelectedDepartmentId(doctor?.departmentId ?? "");
      setConsultationType(consultationType);
      setOriginalDoctorName(context.appointment.doctor || doctor?.name || "Unknown");
      setOriginalConsultationTypeLabel(loadedOptions.settings.appointmentTypes?.find((item) => item.value === consultationType)?.label || consultationType);
      setOriginalPrice(context.paidTotal);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Unable to load consultation details.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void loadData(); }, [billId]);
  useEffect(() => {
    const config = consultationTypes.find((type) => type.value === consultationType);
    if (!selectedDepartmentId && config?.defaultDepartmentCode) {
      const department = departments.find((item) => codeForDepartment(item.name) === config.defaultDepartmentCode);
      if (department) setSelectedDepartmentId(department.id);
    }
  }, [consultationType, selectedDepartmentId, departments]);
  useEffect(() => { if (doctorsInDepartment.length === 1) setSelectedDoctor(doctorsInDepartment[0].id); }, [selectedDepartmentId, consultationType]);

  const handleProcessChange = async () => {
    if (!selectedDoctor || !consultationType || !canChange) return;
    setIsSubmitting(true);
    try {
      await changeConsultation(billId, selectedDoctor, consultationType);
      toast({
        title: isUpgrade ? "Upgrade processed" : "Downgrade processed",
        description: isUpgrade
          ? `An additional ₦${priceDifference.toLocaleString()} is due.`
          : priceDifference < 0
            ? `₦${Math.abs(priceDifference).toLocaleString()} was credited to the patient's account balance.`
            : "No additional payment or credit is due.",
      });
      router.push("/appointments");
    } catch (error) {
      toast({
        title: "Unable to process consultation change",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) return <MainLayout><PageLoading label="Loading consultation details..." /></MainLayout>;
  if (loadError) return <MainLayout><div className="space-y-4 p-8"><p className="text-destructive">{loadError}</p><Button onClick={() => void loadData(true)} disabled={loading}>{loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{loading ? "Retrying..." : "Retry"}</Button></div></MainLayout>;

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-3xl font-bold tracking-tight">
            {isUpgrade ? "Upgrade" : "Downgrade"} Consultation
          </h1>
          <Button
            variant="outline"
            onClick={() => router.push("/appointments")}
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Appointments
          </Button>
        </div>

        {!canChange && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Cannot change doctor</AlertTitle>
            <AlertDescription>
              {errorMessage ||
                "This consultation cannot be changed because the patient has already seen the doctor."}
            </AlertDescription>
          </Alert>
        )}

        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>
            {isUpgrade
              ? "This will create a new bill for the price difference"
              : "This will add the price difference to the patient's balance"}
          </AlertTitle>
          <AlertDescription>
            {isUpgrade
              ? "The patient will need to pay the additional amount before seeing the new doctor."
              : "For cash patients, the difference will be added to their account balance."}
          </AlertDescription>
        </Alert>

        <Card>
          <CardHeader>
            <CardTitle>Consultation Details</CardTitle>
            <CardDescription>
              Change the doctor for this paid consultation
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="p-4 bg-gray-50 rounded-md space-y-2 mb-4">
              <h3 className="font-medium">Current Consultation</h3>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="text-sm text-muted-foreground">Doctor:</p>
                  <p>{originalDoctorName}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Type:</p>
                  <p>{originalConsultationTypeLabel}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Amount paid:</p>
                  <p>₦{originalPrice.toLocaleString()}</p>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="department">Department</Label>
              <Select value={selectedDepartmentId} onValueChange={(value) => { setSelectedDepartmentId(value); setSelectedDoctor(""); }} disabled={!canChange || isSubmitting}>
                <SelectTrigger id="department"><SelectValue placeholder="Select department" /></SelectTrigger>
                <SelectContent>{departments.map((department) => <SelectItem key={department.id} value={department.id}>{department.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="doctor">New Doctor</Label>
              <Select
                value={selectedDoctor}
                onValueChange={(value) => { setSelectedDoctor(value); setSelectedDepartmentId(activeDoctors.find((doctor) => doctor.id === value)?.departmentId ?? ""); }}
                disabled={!canChange || isSubmitting}
              >
                <SelectTrigger id="doctor">
                  <SelectValue placeholder="Select doctor" />
                </SelectTrigger>
                <SelectContent>
                  {doctorsInDepartment.map((doctor) => (
                    <SelectItem key={doctor.id} value={doctor.id}>
                      {doctor.name}{" "}
                      {doctor.department ? `(${doctor.department})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="consultationType">Consultation Type</Label>
              <Select
                value={consultationType}
                onValueChange={(value) => { setConsultationType(value); setSelectedDoctor(""); const config = consultationTypes.find((type) => type.value === value); const department = departments.find((item) => codeForDepartment(item.name) === config?.defaultDepartmentCode); setSelectedDepartmentId(department?.id ?? ""); }}
                disabled={!canChange || isSubmitting}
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

            <div className="p-4 bg-gray-50 rounded-md space-y-2">
              <div className="flex justify-between">
                <span>Amount paid:</span>
                <span>₦{originalPrice.toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span>New Price:</span>
                <span>₦{newPrice.toLocaleString()}</span>
              </div>
              <div className="flex justify-between font-medium">
                <span>
                  {isUpgrade ? "Additional Amount:" : "Account credit:"}
                </span>
                <span className={isUpgrade ? "text-red-600" : "text-green-600"}>
                  {isUpgrade
                    ? `₦${priceDifference.toLocaleString()}`
                    : `₦${Math.abs(priceDifference).toLocaleString()}`}
                </span>
              </div>
            </div>
          </CardContent>
          <CardFooter className="flex justify-between">
            <Button
              variant="outline"
              disabled={isSubmitting}
              onClick={() => router.push("/appointments")}
            >
              Cancel
            </Button>
            <Button
              onClick={handleProcessChange}
              disabled={
                isSubmitting ||
                !selectedDoctor ||
                !consultationType ||
                !canChange
              }
            >
              {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              {isSubmitting
                ? "Processing..."
                : isUpgrade
                ? "Create Upgrade Bill"
                : "Process Downgrade"}
            </Button>
          </CardFooter>
        </Card>
      </div>
      <Toaster />
    </MainLayout>
  );
}
