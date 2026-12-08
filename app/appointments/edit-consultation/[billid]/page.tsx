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
import { useBillingStore, type BillingBill } from "@/lib/client/stores/billing-store";
import { PageLoading } from "@/components/ui/page-loading";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Toaster } from "@/components/ui/toaster";

export default function EditConsultationPage() {
  const router = useRouter();
  const params = useParams();
  const { toast } = useToast();
  const billId = typeof params.billid === "string" ? params.billid : "";
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedDoctor, setSelectedDoctor] = useState("");
  const [consultationType, setConsultationType] = useState("");
  const [originalPrice, setOriginalPrice] = useState(0);
  const [newPrice, setNewPrice] = useState(0);
  const [canEdit, setCanEdit] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [doctorName, setDoctorName] = useState("");
  const [consultationTypeLabel, setConsultationTypeLabel] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const options = useAppointmentStore((state) => state.options);
  const loadOptions = useAppointmentStore((state) => state.loadOptions);
  const loadConsultationContext = useBillingStore((state) => state.loadConsultationContext);
  const changeConsultation = useBillingStore((state) => state.changeConsultation);
  const activeDoctors = options?.doctors.filter((doctor) => doctor.status === "active") ?? [];
  const consultationTypes = options?.settings.consultationTypes ?? [
    { value: "initial", label: "Initial Consultation" },
    { value: "follow_up", label: "Follow-up Consultation" },
    { value: "specialist", label: "Specialist Consultation" },
    { value: "emergency", label: "Emergency Consultation" },
  ];
  const getDoctorFee = (doctorId: string) => {
    const doctor = activeDoctors.find((item) => item.id === doctorId);
    const department = doctor?.department?.toLowerCase();
    if (department === "pediatrics") return options?.settings.pediatricsFee ?? 0;
    if (["cardiology", "orthopedics", "obstetrics & gynecology", "ophthalmology"].includes(department ?? "")) return options?.settings.specialistFee ?? 0;
    return options?.settings.generalMedicineFee ?? options?.settings.consultationFee ?? 0;
  };

  const loadData = async (refresh = false) => {
    if (!billId) { setLoadError("No bill number was provided."); setLoading(false); return; }
    setLoading(true);
    setLoadError(null);
    try {
      const [, context] = await Promise.all([loadOptions(refresh), loadConsultationContext(billId, refresh)]);
      if (context.bill.type !== "consultation") throw new Error("Only consultation bills can be edited.");
      if (context.bill.status === "paid" || context.paidTotal > 0) { router.replace(`/appointments/upgrade-consultation/${billId}`); return; }
      const doctor = options?.doctors.find((item) => item.id === context.appointment.doctorId);
      const type = context.appointment.consultationType || "initial";
      setSelectedDoctor(context.appointment.doctorId ?? "");
      setConsultationType(type);
      setDoctorName(context.appointment.doctor || doctor?.name || "Unknown");
      setConsultationTypeLabel(consultationTypes.find((item) => item.value === type)?.label || type);
      setOriginalPrice(context.bill.subtotal);
      setNewPrice(context.bill.subtotal);
      const allowed = context.bill.status === "pending" && ["awaiting_payment", "awaiting_vitals"].includes(context.appointment.visitStatus ?? "");
      setCanEdit(allowed);
      if (!allowed) setErrorMessage("This consultation has progressed beyond vitals and cannot be edited.");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Unable to load consultation details.");
    } finally { setLoading(false); }
  };

  useEffect(() => { void loadData(); }, [billId]);
  useEffect(() => { if (selectedDoctor && options) setNewPrice(getDoctorFee(selectedDoctor)); }, [selectedDoctor, options]);

  const handleSaveChanges = async () => {
    if (!selectedDoctor || !consultationType || !canEdit) return;
    setIsSubmitting(true);
    try {
      await changeConsultation(billId, selectedDoctor, consultationType);
      toast({ title: "Changes saved", description: "The consultation doctor and invoice were updated." });
      router.push("/appointments");
    } catch (error) {
      toast({ title: "Unable to save changes", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
    } finally { setIsSubmitting(false); }
  };

  if (loading) return <MainLayout><PageLoading label="Loading consultation details..." /></MainLayout>;
  if (loadError) return <MainLayout><div className="space-y-4 p-8"><p className="text-destructive">{loadError}</p><Button onClick={() => void loadData(true)} disabled={loading}>{loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{loading ? "Retrying..." : "Retry"}</Button></div></MainLayout>;

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-3xl font-bold tracking-tight">
            Edit Consultation
          </h1>
          <Button
            variant="outline"
            onClick={() => router.push("/appointments")}
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Appointments
          </Button>
        </div>

        {!canEdit && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Cannot edit consultation</AlertTitle>
            <AlertDescription>
              {errorMessage ||
                "This consultation cannot be edited because the patient has already seen the doctor."}
            </AlertDescription>
          </Alert>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Consultation Details</CardTitle>
            <CardDescription>
              Edit the doctor and consultation type for this appointment
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="p-4 bg-gray-50 rounded-md space-y-2 mb-4">
              <h3 className="font-medium">Current Consultation</h3>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="text-sm text-muted-foreground">Doctor:</p>
                  <p>{doctorName}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Type:</p>
                  <p>{consultationTypeLabel}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Price:</p>
                  <p>₦{originalPrice.toLocaleString()}</p>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="doctor">Doctor</Label>
              <Select
                value={selectedDoctor}
                onValueChange={setSelectedDoctor}
                disabled={!canEdit || isSubmitting}
              >
                <SelectTrigger id="doctor">
                  <SelectValue placeholder="Select doctor" />
                </SelectTrigger>
                <SelectContent>
                  {activeDoctors.map((doctor) => (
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
                onValueChange={setConsultationType}
                disabled={!canEdit || isSubmitting}
              >
                <SelectTrigger id="consultationType">
                  <SelectValue placeholder="Select consultation type" />
                </SelectTrigger>
                <SelectContent>
                  {consultationTypes.map((type) => (
                    <SelectItem key={type.value} value={type.value}>
                      {type.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="p-4 bg-gray-50 rounded-md space-y-2">
              <div className="flex justify-between">
                <span>Original Price:</span>
                <span>₦{originalPrice.toLocaleString()}</span>
              </div>
              <div className="flex justify-between font-medium">
                <span>New Price:</span>
                <span>₦{newPrice.toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Difference:</span>
                <span
                  className={
                    newPrice > originalPrice
                      ? "text-red-600"
                      : newPrice < originalPrice
                      ? "text-green-600"
                      : ""
                  }
                >
                  {newPrice > originalPrice
                    ? `+₦${(newPrice - originalPrice).toLocaleString()}`
                    : newPrice < originalPrice
                    ? `-₦${(originalPrice - newPrice).toLocaleString()}`
                    : "₦0"}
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
              onClick={handleSaveChanges}
              disabled={
                isSubmitting || !selectedDoctor || !consultationType || !canEdit
              }
            >
              {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              {isSubmitting ? "Saving..." : "Save Changes"}
            </Button>
          </CardFooter>
        </Card>
      </div>
      <Toaster />
    </MainLayout>
  );
}
