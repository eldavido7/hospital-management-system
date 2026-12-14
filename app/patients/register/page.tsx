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
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ArrowLeft, Loader2, Save } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";
import { usePatientStore } from "@/lib/client/stores/patient-store";
import { format } from "date-fns";
import { Checkbox } from "@/components/ui/checkbox";
import { PageLoading } from "@/components/ui/page-loading";

export default function PatientRegisterPage() {
  const router = useRouter();
  const { toast } = useToast();
  const {
    registrationOptions,
    loadRegistrationOptions,
    createPatient,
  } = usePatientStore();
  const staff = registrationOptions?.staff ?? [];
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRetryingOptions, setIsRetryingOptions] = useState(false);
  const [optionsLoadError, setOptionsLoadError] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  // Form state
  const [formData, setFormData] = useState({
    firstName: "",
    lastName: "",
    dob: undefined as Date | undefined,
    gender: "Male",
    phone: "",
    email: "",
    address: "",
    patientType: "cash",
    hmoProvider: "",
    hmoPolicyNumber: "",
    medicalHistory: "",
    allergies: "",
    isStaff: false,
    staffId: undefined as string | undefined,
    isMinor: false,
    guardian: {
      name: "",
      relationship: "Parent",
      phone: "",
      email: "",
      address: "",
    },
    // New fields
    salutation: "",
    maritalStatus: "Single",
    religion: "",
    nationality: "Nigerian",
    stateOfOrigin: "",
    occupation: "",
    bloodGroup: "",
    nextOfKin: {
      fullName: "",
      phone: "",
      address: "",
      relationship: "Spouse",
    },
  });

  // Add a function to check if patient is a minor based on DOB
  const isMinor = (dob: Date | undefined): boolean => {
    if (!dob) return false;
    const today = new Date();
    const birthDate = new Date(dob);
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    if (
      monthDiff < 0 ||
      (monthDiff === 0 && today.getDate() < birthDate.getDate())
    ) {
      age--;
    }
    return age < 18;
  };

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    const { name, value } = e.target;
    setFormErrors((current) => { const next = { ...current }; delete next[name]; return next; });

    // Check if this is a guardian field
    if (name.startsWith("guardian.")) {
      const guardianField = name.split(".")[1];
      setFormData((prev) => ({
        ...prev,
        guardian: {
          ...prev.guardian,
          [guardianField]: value,
        },
      }));
    }
    // Check if this is a next of kin field
    else if (name.startsWith("nextOfKin.")) {
      const nextOfKinField = name.split(".")[1];
      setFormData((prev) => ({
        ...prev,
        nextOfKin: {
          ...prev.nextOfKin,
          [nextOfKinField]: value,
        },
      }));
    } else {
      setFormData((prev) => ({ ...prev, [name]: value }));
    }
  };

  const handleSelectChange = (name: string, value: any) => {
    setFormData((prev) => ({ ...prev, [name]: value }));
    setFormErrors((current) => { const next = { ...current }; delete next[name]; return next; });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const errors: Record<string, string> = {};
      if (!formData.firstName.trim()) errors.firstName = "First name is required.";
      if (!formData.lastName.trim()) errors.lastName = "Last name is required.";
      if (!formData.dob || Number.isNaN(formData.dob.getTime())) errors.dob = "Date of birth is required.";
      else if (formData.dob > new Date()) errors.dob = "Date of birth cannot be in the future.";
      if (!formData.phone.trim() || !/\d/.test(formData.phone)) errors.phone = "Enter a valid phone number.";
      if (!formData.gender) errors.gender = "Select a gender.";
      if (!formData.patientType) errors.patientType = "Select a patient type.";
      if (formData.patientType === "hmo" && !formData.hmoProvider.trim()) errors.hmoProvider = "Select an HMO provider.";
      if (formData.patientType === "hmo" && !formData.hmoPolicyNumber.trim()) errors.hmoPolicyNumber = "HMO enrollee or policy ID is required.";
      if (!formData.nextOfKin.fullName.trim()) errors["nextOfKin.fullName"] = "Next of kin full name is required.";
      if (!formData.nextOfKin.phone.trim()) errors["nextOfKin.phone"] = "Next of kin phone is required.";

      // Validate guardian details if patient is a minor
      const patientIsMinor = isMinor(formData.dob);
      if (patientIsMinor && !formData.guardian.name.trim()) errors["guardian.name"] = "Guardian name is required for a minor.";
      if (patientIsMinor && !formData.guardian.phone.trim()) errors["guardian.phone"] = "Guardian phone is required for a minor.";
      setFormErrors(errors);
      if (Object.keys(errors).length) {
        toast({ title: "Check required fields", description: "Complete the fields marked below before registering.", variant: "destructive" });
        return;
      }

      setIsSubmitting(true);
      const optional = (value: string) => value.trim() || undefined;

      const result = await createPatient({
        firstName: formData.firstName,
        lastName: formData.lastName,
        dob: format(formData.dob!, "yyyy-MM-dd"),
        gender: formData.gender,
        phone: formData.phone,
        email: optional(formData.email),
        address: optional(formData.address),
        patientType: formData.patientType,
        hmoProvider: formData.patientType === "hmo" ? formData.hmoProvider : undefined,
        hmoPolicyNumber: formData.patientType === "hmo" ? optional(formData.hmoPolicyNumber) : undefined,
        medicalHistory: formData.medicalHistory
          ? formData.medicalHistory.split("\n")
          : [],
        allergies: formData.allergies ? formData.allergies.split("\n") : [],
        isStaff: formData.isStaff || false,
        isMinor: patientIsMinor,
        staffId: formData.isStaff ? formData.staffId : undefined,
        ...(patientIsMinor && { guardian: { name: formData.guardian.name.trim(), phone: formData.guardian.phone.trim(), relationship: optional(formData.guardian.relationship), email: optional(formData.guardian.email), address: optional(formData.guardian.address) } }),
        salutation: optional(formData.salutation),
        maritalStatus: optional(formData.maritalStatus),
        religion: optional(formData.religion),
        nationality: optional(formData.nationality),
        stateOfOrigin: optional(formData.stateOfOrigin),
        occupation: optional(formData.occupation),
        bloodGroup: optional(formData.bloodGroup),
        nextOfKin: { fullName: formData.nextOfKin.fullName.trim(), phone: formData.nextOfKin.phone.trim(), address: optional(formData.nextOfKin.address), relationship: optional(formData.nextOfKin.relationship) },
      });
      const patient = result.patient;

      // Show success message
      toast({
        title: "Patient registered successfully",
        description: `Patient ID: ${patient.id}`,
      });
      if (result.duplicateWarning) {
        toast({
          title: "Note: Patient exists with different type",
          description: `This patient already exists as a ${result.duplicateWarning.patientType} patient (ID: ${result.duplicateWarning.patientId}).`,
          variant: "destructive",
        });
      }

      // Redirect to patient detail page
      router.push(`/patients/${patient.id}`);
    } catch (error) {
      console.error("Error registering patient:", error);
      toast({
        title: error instanceof Error && /already exists/i.test(error.message) ? "Patient already exists" : "Registration failed",
        description: error instanceof Error ? error.message : "There was an error registering the patient. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    void loadRegistrationOptions()
      .then(() => {
        if (!usePatientStore.getState().registrationOptions) {
          throw new Error("Registration options did not finish loading. Please retry.");
        }
        setOptionsLoadError(null);
      })
      .catch((error) => setOptionsLoadError(error instanceof Error ? error.message : "Unable to load registration options."));
  }, [loadRegistrationOptions]);

  useEffect(() => {
    if (formData.dob) {
      const minor = isMinor(formData.dob);
      setFormData((prev) => ({
        ...prev,
        isMinor: minor,
      }));
    }
  }, [formData.dob]);

  if (!registrationOptions) {
    return (
      <MainLayout>
        {optionsLoadError ? (
          <div className="space-y-4">
            <p role="alert" className="text-sm text-destructive">{optionsLoadError}</p>
            <Button disabled={isRetryingOptions} onClick={() => {
              setIsRetryingOptions(true);
              setOptionsLoadError(null);
              void loadRegistrationOptions(true)
                .then(() => {
                  if (!usePatientStore.getState().registrationOptions) throw new Error("Registration options did not finish loading. Please retry.");
                })
                .catch((error) => setOptionsLoadError(error instanceof Error ? error.message : "Unable to load registration options."))
                .finally(() => setIsRetryingOptions(false));
            }}>{isRetryingOptions && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isRetryingOptions ? "Retrying..." : "Retry"}</Button>
          </div>
        ) : <PageLoading label="Loading registration options..." />}
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              Register New Patient
            </h1>
            <p className="text-muted-foreground">
              Add a new patient to the system
            </p>
          </div>
          <Button
            variant="outline"
            onClick={() => router.push("/patients/search")}
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Search
          </Button>
        </div>

        <form onSubmit={handleSubmit} noValidate>
          <fieldset disabled={isSubmitting} className="border-0 p-0">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle>Personal Information</CardTitle>
                <CardDescription>
                  Enter the patient's personal details
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="salutation">Salutation (Optional)</Label>
                    <Select
                      value={formData.salutation}
                      onValueChange={(value) =>
                        handleSelectChange("salutation", value)
                      }
                    >
                      <SelectTrigger id="salutation">
                        <SelectValue placeholder="Select salutation" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Mr">Mr</SelectItem>
                        <SelectItem value="Mrs">Mrs</SelectItem>
                        <SelectItem value="Miss">Miss</SelectItem>
                        <SelectItem value="Ms">Ms</SelectItem>
                        <SelectItem value="Dr">Dr</SelectItem>
                        <SelectItem value="Prof">Prof</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="firstName">
                      First Name <span className="text-red-500">*</span>
                    </Label>
                    <Input
                      id="firstName"
                      name="firstName"
                      value={formData.firstName}
                      onChange={handleInputChange}
                      placeholder="Enter patient's first name"
                      aria-invalid={!!formErrors.firstName}
                      required
                    />
                    {formErrors.firstName && <p role="alert" className="text-sm text-destructive">{formErrors.firstName}</p>}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="lastName">
                      Last Name <span className="text-red-500">*</span>
                    </Label>
                    <Input
                      id="lastName"
                      name="lastName"
                      value={formData.lastName}
                      onChange={handleInputChange}
                      placeholder="Enter patient's last name"
                      aria-invalid={!!formErrors.lastName}
                      required
                    />
                    {formErrors.lastName && <p role="alert" className="text-sm text-destructive">{formErrors.lastName}</p>}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="dob">
                      Date of Birth <span className="text-red-500">*</span>
                    </Label>
                    <Input
                      id="dob"
                      name="dob"
                      type="date"
                      max={format(new Date(), "yyyy-MM-dd")}
                      aria-invalid={!!formErrors.dob}
                      onChange={(e) => {
                        const date = e.target.value
                          ? new Date(e.target.value)
                          : undefined;
                        handleSelectChange("dob", date);
                      }}
                      required
                    />
                    {formErrors.dob && <p role="alert" className="text-sm text-destructive">{formErrors.dob}</p>}
                  </div>

                  <div className="space-y-2">
                    <Label>
                      Gender <span className="text-red-500">*</span>
                    </Label>
                    <RadioGroup
                      defaultValue="Male"
                      value={formData.gender}
                      required
                      aria-invalid={!!formErrors.gender}
                      onValueChange={(value) =>
                        handleSelectChange("gender", value)
                      }
                      className="flex space-x-4"
                    >
                      <div className="flex items-center space-x-2">
                        <RadioGroupItem value="Male" id="male" />
                        <Label htmlFor="male" className="font-normal">
                          Male
                        </Label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <RadioGroupItem value="Female" id="female" />
                        <Label htmlFor="female" className="font-normal">
                          Female
                        </Label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <RadioGroupItem value="Other" id="other" />
                        <Label htmlFor="other" className="font-normal">
                          Other
                        </Label>
                      </div>
                    </RadioGroup>
                    {formErrors.gender && <p role="alert" className="text-sm text-destructive">{formErrors.gender}</p>}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="maritalStatus">Marital Status (Optional)</Label>
                    <Select
                      value={formData.maritalStatus}
                      onValueChange={(value) =>
                        handleSelectChange("maritalStatus", value)
                      }
                    >
                      <SelectTrigger id="maritalStatus">
                        <SelectValue placeholder="Select marital status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Single">Single</SelectItem>
                        <SelectItem value="Married">Married</SelectItem>
                        <SelectItem value="Divorced">Divorced</SelectItem>
                        <SelectItem value="Widowed">Widowed</SelectItem>
                        <SelectItem value="Separated">Separated</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="religion">Religion (Optional)</Label>
                    <Input
                      id="religion"
                      name="religion"
                      value={formData.religion}
                      onChange={handleInputChange}
                      placeholder="Enter religion"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="nationality">Nationality (Optional)</Label>
                    <Input
                      id="nationality"
                      name="nationality"
                      value={formData.nationality}
                      onChange={handleInputChange}
                      placeholder="Enter nationality"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="stateOfOrigin">State of Origin (Optional)</Label>
                    <Input
                      id="stateOfOrigin"
                      name="stateOfOrigin"
                      value={formData.stateOfOrigin}
                      onChange={handleInputChange}
                      placeholder="Enter state of origin"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="phone">
                      Phone Number <span className="text-red-500">*</span>
                    </Label>
                    <Input
                      id="phone"
                      name="phone"
                      value={formData.phone}
                      onChange={handleInputChange}
                      placeholder="Enter phone number"
                      aria-invalid={!!formErrors.phone}
                      required
                    />
                    {formErrors.phone && <p role="alert" className="text-sm text-destructive">{formErrors.phone}</p>}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="email">Email Address (Optional)</Label>
                    <Input
                      id="email"
                      name="email"
                      type="email"
                      value={formData.email}
                      onChange={handleInputChange}
                      placeholder="Enter email address"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="occupation">Occupation (Optional)</Label>
                    <Input
                      id="occupation"
                      name="occupation"
                      value={formData.occupation}
                      onChange={handleInputChange}
                      placeholder="Enter occupation"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="bloodGroup">Blood Group (Optional)</Label>
                    <Select
                      value={formData.bloodGroup}
                      onValueChange={(value) =>
                        handleSelectChange("bloodGroup", value)
                      }
                    >
                      <SelectTrigger id="bloodGroup">
                        <SelectValue placeholder="Select blood group" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="A+">A+</SelectItem>
                        <SelectItem value="A-">A-</SelectItem>
                        <SelectItem value="B+">B+</SelectItem>
                        <SelectItem value="B-">B-</SelectItem>
                        <SelectItem value="AB+">AB+</SelectItem>
                        <SelectItem value="AB-">AB-</SelectItem>
                        <SelectItem value="O+">O+</SelectItem>
                        <SelectItem value="O-">O-</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="address">Address (Optional)</Label>
                  <Textarea
                    id="address"
                    name="address"
                    value={formData.address}
                    onChange={handleInputChange}
                    placeholder="Enter residential address"
                    rows={3}
                  />
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Medical Information</CardTitle>
                <CardDescription>
                  Enter the patient's medical details
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label>
                    Patient Type <span className="text-red-500">*</span>
                  </Label>
                  <RadioGroup
                    defaultValue="cash"
                    value={formData.patientType}
                    required
                    aria-invalid={!!formErrors.patientType}
                    onValueChange={(value) =>
                      handleSelectChange("patientType", value)
                    }
                    className="flex space-x-4"
                  >
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem value="cash" id="cash" />
                      <Label htmlFor="cash" className="font-normal">
                        Cash
                      </Label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem value="hmo" id="hmo" />
                      <Label htmlFor="hmo" className="font-normal">
                        HMO
                      </Label>
                    </div>
                  </RadioGroup>
                  {formErrors.patientType && <p role="alert" className="text-sm text-destructive">{formErrors.patientType}</p>}
                </div>

                {formData.patientType === "hmo" && (
                  <div className="space-y-2">
                    <Label htmlFor="hmoProvider">
                      HMO Provider <span className="text-red-500">*</span>
                    </Label>
                    <Select
                      required={formData.patientType === "hmo"}
                      value={formData.hmoProvider}
                      onValueChange={(value) =>
                        handleSelectChange("hmoProvider", value)
                      }
                    >
                      <SelectTrigger id="hmoProvider" aria-required="true" aria-invalid={!!formErrors.hmoProvider}>
                        <SelectValue placeholder="Select HMO provider" />
                      </SelectTrigger>
                      <SelectContent>
                        {registrationOptions.hmoProviders.filter((provider) => provider.isActive).map((provider) => <SelectItem key={provider.id} value={provider.name}>{provider.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {formErrors.hmoProvider && <p role="alert" className="text-sm text-destructive">{formErrors.hmoProvider}</p>}
                  </div>
                )}

                {formData.patientType === "hmo" && <div className="space-y-2"><Label htmlFor="hmoPolicyNumber">HMO Enrollee / Policy ID <span className="text-red-500">*</span></Label><Input id="hmoPolicyNumber" name="hmoPolicyNumber" value={formData.hmoPolicyNumber} onChange={handleInputChange} required aria-invalid={!!formErrors.hmoPolicyNumber} placeholder="Enter the HMO ID on the patient's card" />{formErrors.hmoPolicyNumber && <p role="alert" className="text-sm text-destructive">{formErrors.hmoPolicyNumber}</p>}</div>}

                {/* Staff Patient Section */}
                <div className="space-y-2">
                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id="isStaff"
                      checked={formData.isStaff || false}
                      onCheckedChange={(checked) =>
                        setFormData({
                          ...formData,
                          isStaff: checked === true,
                        })
                      }
                    />
                    <Label htmlFor="isStaff">Register as Staff Member (Optional)</Label>
                  </div>

                  {formData.isStaff && (
                    <div className="space-y-2 pl-6 mt-2">
                      <Label htmlFor="staffId">Staff Account Link (Optional)</Label>
                      <Select
                        value={formData.staffId || ""}
                        onValueChange={(value) => {
                          const selectedStaff = staff.find(
                            (s) => s.id === value
                          );
                          if (selectedStaff) {
                            setFormData({
                              ...formData,
                              staffId: value,
                              firstName: selectedStaff.name,
                              email: selectedStaff.email || formData.email,
                              phone: selectedStaff.phone || formData.phone,
                            });
                          }
                        }}
                      >
                        <SelectTrigger id="staffId">
                          <SelectValue placeholder="Select staff member" />
                        </SelectTrigger>
                        <SelectContent>
                          {staff
                            .filter((s) => s.status === "active")
                            .map((s) => (
                              <SelectItem key={s.id} value={s.id}>
                                {s.name} ({s.role.replace("_", " ")})
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                      <p className="text-sm text-muted-foreground">
                        Staff members receive a {registrationOptions?.staffDiscount ?? 0}
                        % discount on services
                      </p>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="medicalHistory">Medical History (Optional)</Label>
                  <Textarea
                    id="medicalHistory"
                    name="medicalHistory"
                    value={formData.medicalHistory}
                    onChange={handleInputChange}
                    placeholder="Enter medical history (one per line)"
                    rows={4}
                  />
                  <p className="text-xs text-muted-foreground">
                    Enter each condition on a new line
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="allergies">Allergies (Optional)</Label>
                  <Textarea
                    id="allergies"
                    name="allergies"
                    value={formData.allergies}
                    onChange={handleInputChange}
                    placeholder="Enter allergies (one per line)"
                    rows={4}
                  />
                  <p className="text-xs text-muted-foreground">
                    Enter each allergy on a new line
                  </p>
                </div>
              </CardContent>
            </Card>
            {/* Next of Kin Information Section */}
            <Card>
              <CardHeader>
                <CardTitle>Next of Kin Information</CardTitle>
                <CardDescription>
                  Enter details of patient's next of kin
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="nextOfKin.fullName">
                    Full Name <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    id="nextOfKin.fullName"
                    name="nextOfKin.fullName"
                    value={formData.nextOfKin.fullName}
                    onChange={handleInputChange}
                    placeholder="Enter next of kin's full name"
                    aria-invalid={!!formErrors["nextOfKin.fullName"]}
                    required
                  />
                  {formErrors["nextOfKin.fullName"] && <p role="alert" className="text-sm text-destructive">{formErrors["nextOfKin.fullName"]}</p>}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="nextOfKin.relationship">Relationship (Optional)</Label>
                  <Select
                    value={formData.nextOfKin.relationship}
                    onValueChange={(value) => {
                      setFormData((prev) => ({
                        ...prev,
                        nextOfKin: {
                          ...prev.nextOfKin,
                          relationship: value,
                        },
                      }));
                    }}
                  >
                    <SelectTrigger id="nextOfKin.relationship">
                      <SelectValue placeholder="Select relationship" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Spouse">Spouse</SelectItem>
                      <SelectItem value="Parent">Parent</SelectItem>
                      <SelectItem value="Child">Child</SelectItem>
                      <SelectItem value="Sibling">Sibling</SelectItem>
                      <SelectItem value="Friend">Friend</SelectItem>
                      <SelectItem value="Other">Other</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="nextOfKin.phone">
                    Phone Number <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    id="nextOfKin.phone"
                    name="nextOfKin.phone"
                    value={formData.nextOfKin.phone}
                    onChange={handleInputChange}
                    placeholder="Enter next of kin's phone number"
                    aria-invalid={!!formErrors["nextOfKin.phone"]}
                    required
                  />
                  {formErrors["nextOfKin.phone"] && <p role="alert" className="text-sm text-destructive">{formErrors["nextOfKin.phone"]}</p>}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="nextOfKin.address">Address (Optional)</Label>
                  <Textarea
                    id="nextOfKin.address"
                    name="nextOfKin.address"
                    value={formData.nextOfKin.address}
                    onChange={handleInputChange}
                    placeholder="Enter next of kin's address"
                    rows={3}
                  />
                </div>
              </CardContent>
            </Card>
            {/* Guardian Information Section (Conditional) */}
            {formData.isMinor && (
              <Card>
                <CardHeader>
                  <CardTitle>Guardian Information</CardTitle>
                  <CardDescription>
                    Enter guardian details for minor patient
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="guardian.name">
                      Guardian's Full Name{" "}
                      <span className="text-red-500">*</span>
                    </Label>
                    <Input
                      id="guardian.name"
                      name="guardian.name"
                      value={formData.guardian.name}
                      onChange={handleInputChange}
                      placeholder="Enter guardian's full name"
                      required={formData.isMinor}
                    />
                    {formErrors["guardian.name"] && <p role="alert" className="text-sm text-destructive">{formErrors["guardian.name"]}</p>}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="guardian.relationship">Relationship to Patient (Optional)</Label>
                    <Select
                      value={formData.guardian.relationship}
                      onValueChange={(value) => {
                        setFormData((prev) => ({
                          ...prev,
                          guardian: {
                            ...prev.guardian,
                            relationship: value,
                          },
                        }));
                      }}
                    >
                      <SelectTrigger id="guardian.relationship">
                        <SelectValue placeholder="Select relationship" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Parent">Parent</SelectItem>
                        <SelectItem value="Mother">Mother</SelectItem>
                        <SelectItem value="Father">Father</SelectItem>
                        <SelectItem value="Grandparent">Grandparent</SelectItem>
                        <SelectItem value="Uncle">Uncle</SelectItem>
                        <SelectItem value="Aunt">Aunt</SelectItem>
                        <SelectItem value="Sibling">Sibling</SelectItem>
                        <SelectItem value="Legal Guardian">
                          Legal Guardian
                        </SelectItem>
                        <SelectItem value="Other">Other</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="guardian.phone">
                      Guardian's Phone Number{" "}
                      <span className="text-red-500">*</span>
                    </Label>
                    <Input
                      id="guardian.phone"
                      name="guardian.phone"
                      value={formData.guardian.phone}
                      onChange={handleInputChange}
                      placeholder="Enter guardian's phone number"
                      required={formData.isMinor}
                    />
                    {formErrors["guardian.phone"] && <p role="alert" className="text-sm text-destructive">{formErrors["guardian.phone"]}</p>}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="guardian.email">Guardian's Email Address (Optional)</Label>
                    <Input
                      id="guardian.email"
                      name="guardian.email"
                      type="email"
                      value={formData.guardian.email}
                      onChange={handleInputChange}
                      placeholder="Enter guardian's email address"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="guardian.address">Guardian's Address (Optional)</Label>
                    <Textarea
                      id="guardian.address"
                      name="guardian.address"
                      value={formData.guardian.address}
                      onChange={handleInputChange}
                      placeholder="Enter guardian's address if different from patient"
                      rows={3}
                    />
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Next of Kin Information Section */}
          </div>

          <div className="mt-6 flex justify-end">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              {isSubmitting ? "Registering..." : "Register Patient"}
            </Button>
          </div>
          </fieldset>
        </form>
      </div>
    </MainLayout>
  );
}
