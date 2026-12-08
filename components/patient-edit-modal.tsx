"use client";

import type React from "react";

import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { usePatientStore } from "@/lib/client/stores/patient-store";
import type { Patient } from "@/lib/client/types/domain";
import { useToast } from "./ui/use-toast";
import { Toaster } from "@/components/ui/toaster";
import { Loader2, Save } from "lucide-react";

function getAge(dateOfBirth?: string) {
  if (!dateOfBirth) return 0;
  const birthDate = new Date(`${dateOfBirth}T00:00:00`);
  const today = new Date();
  let age = today.getFullYear() - birthDate.getFullYear();
  if (
    today.getMonth() < birthDate.getMonth() ||
    (today.getMonth() === birthDate.getMonth() &&
      today.getDate() < birthDate.getDate())
  ) {
    age -= 1;
  }
  return age;
}

function createFormData(patient: Patient): Patient {
  return {
    ...patient,
    medicalHistoryStr: patient.medicalHistory?.join("\n") || "",
    allergiesStr: patient.allergies?.join(", ") || "",
    nextOfKin: {
      fullName: patient.nextOfKin?.fullName ?? "",
      phone: patient.nextOfKin?.phone ?? "",
      address: patient.nextOfKin?.address ?? "",
      relationship: patient.nextOfKin?.relationship ?? "",
    },
    guardian: patient.guardian ?? {
      name: "",
      relationship: "",
      phone: "",
      email: "",
      address: "",
    },
  };
}

interface PatientEditModalProps {
  patient: Patient;
  open: boolean;
  onClose: () => void;
  onSave: (patient: Patient) => void | Promise<void>;
}

export function PatientEditModal({
  patient,
  open,
  onClose,
  onSave,
}: PatientEditModalProps) {
  const registrationOptions = usePatientStore((state) => state.registrationOptions);
  const loadRegistrationOptions = usePatientStore((state) => state.loadRegistrationOptions);
  const hmoProviders = registrationOptions?.hmoProviders ?? [];
  const activeHMOProviders = hmoProviders.filter(
    (provider) => provider.isActive
  );

  const [formData, setFormData] = useState<Patient>(() => createFormData(patient));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isMinor = getAge(formData.dob) < 18;
  const { toast } = useToast();

  useEffect(() => {
    if (open) void loadRegistrationOptions().catch((error) => toast({
      title: "Unable to load registration options",
      description: error instanceof Error ? error.message : "Please retry.",
      variant: "destructive",
    }));
    if (open) {
      setFormData(createFormData(patient));
    }
  }, [open, patient, loadRegistrationOptions, toast]);

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
      ...(name === "dob" ? { age: getAge(value) } : {}),
    }));
  };

  const handleSelectChange = (name: string, value: string) => {
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleGuardianChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      guardian: {
        ...(prev.guardian || { name: "", relationship: "", phone: "" }),
        [name.replace("guardian.", "")]: value,
      },
    }));
  };

  const handleNextOfKinChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    const { name, value } = e.target;
    const field = name.replace("nextOfKin.", "");
    setFormData((prev) => ({
      ...prev,
      nextOfKin: {
        ...prev.nextOfKin!,
        [field]: value,
      },
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (
      isMinor &&
      (!formData.guardian?.name ||
        !formData.guardian.relationship ||
        !formData.guardian.phone)
    ) {
      toast({
        title: "Missing Fields",
        description: "Please fill in all required fields.",
      });

      return;
    }

    if (
      !formData.name ||
      !formData.dob ||
      !formData.gender ||
      !formData.phone ||
      !formData.nextOfKin?.fullName ||
      !formData.nextOfKin?.phone
    ) {
      toast({
        title: "Missing Fields",
        description: "Please fill in all required fields.",
      });

      return;
    }

    setIsSubmitting(true);
    try {
      await onSave(formData);
      onClose();
    } catch {
      // The parent reports the update error; keep the form open for correction or retry.
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      if (!nextOpen && !isSubmitting) onClose();
    }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Patient Information</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 py-4">
          <fieldset disabled={isSubmitting} className="space-y-4 border-0 p-0">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="name">Full Name</Label>
              <Input
                id="name"
                name="name"
                value={formData.name}
                onChange={handleChange}
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="dob">Date of Birth</Label>
              <Input
                id="dob"
                name="dob"
                type="date"
                max={new Date().toISOString().slice(0, 10)}
                value={formData.dob ?? ""}
                onChange={handleChange}
                required
              />
              <p className="text-xs text-muted-foreground">
                Age: {formData.age}
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="gender">Gender</Label>
              <Select
                name="gender"
                value={formData.gender}
                onValueChange={(value) => handleSelectChange("gender", value)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select gender" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Male">Male</SelectItem>
                  <SelectItem value="Female">Female</SelectItem>
                  <SelectItem value="Other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="phone">Phone Number</Label>
              <Input
                id="phone"
                name="phone"
                value={formData.phone}
                onChange={handleChange}
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                name="email"
                type="email"
                value={formData.email}
                onChange={handleChange}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="address">Address</Label>
              <Input
                id="address"
                name="address"
                value={formData.address}
                onChange={handleChange}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="patientType">Patient Type</Label>
              <Select
                name="patientType"
                value={formData.patientType}
                onValueChange={(value) =>
                  handleSelectChange("patientType", value as "cash" | "hmo")
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select patient type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="hmo">HMO</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {formData.patientType === "hmo" && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="hmoProvider">HMO Provider</Label>
                  <Select
                    name="hmoProvider"
                    value={formData.hmoProvider || ""}
                    onValueChange={(value) =>
                      handleSelectChange("hmoProvider", value)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select HMO provider" />
                    </SelectTrigger>
                    <SelectContent>
                      {activeHMOProviders.map((provider) => (
                        <SelectItem key={provider.id} value={provider.name}>
                          {provider.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="hmoPolicyNumber">HMO Policy Number</Label>
                  <Input
                    id="hmoPolicyNumber"
                    name="hmoPolicyNumber"
                    value={formData.hmoPolicyNumber ?? ""}
                    onChange={handleChange}
                  />
                </div>
              </>
            )}

            <div className="space-y-2 md:col-span-2">
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="isMinor"
                  checked={isMinor}
                  disabled
                />
                <Label htmlFor="isMinor">Patient is a minor (based on date of birth)</Label>
              </div>
            </div>

            <div className="space-y-2 md:col-span-2">
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="isStaff"
                  checked={!!formData.isStaff}
                  onCheckedChange={(checked) =>
                    setFormData((prev) => ({
                      ...prev,
                      isStaff: checked === true,
                      staffId: checked === true ? prev.staffId : undefined,
                    }))
                  }
                />
                <Label htmlFor="isStaff">Patient is a hospital staff member</Label>
              </div>
              {formData.isStaff && (
                <div className="space-y-2">
                  <Label htmlFor="staffId">Staff Member</Label>
                  <Select
                    value={formData.staffId ?? ""}
                    onValueChange={(value) =>
                      handleSelectChange("staffId", value)
                    }
                  >
                    <SelectTrigger id="staffId">
                      <SelectValue placeholder="Select staff member" />
                    </SelectTrigger>
                    <SelectContent>
                      {registrationOptions?.staff
                        .filter((staff) => staff.status === "active")
                        .map((staff) => (
                          <SelectItem key={staff.id} value={staff.id}>
                            {staff.name} ({staff.role.replaceAll("_", " ")})
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="salutation">Salutation</Label>
              <Select
                value={formData.salutation ?? ""}
                onValueChange={(value) => handleSelectChange("salutation", value)}
              >
                <SelectTrigger id="salutation"><SelectValue placeholder="Select salutation" /></SelectTrigger>
                <SelectContent>
                  {["Mr", "Mrs", "Miss", "Ms", "Dr", "Prof"].map((item) => (
                    <SelectItem key={item} value={item}>{item}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="maritalStatus">Marital Status</Label>
              <Select
                value={formData.maritalStatus ?? ""}
                onValueChange={(value) => handleSelectChange("maritalStatus", value)}
              >
                <SelectTrigger id="maritalStatus"><SelectValue placeholder="Select marital status" /></SelectTrigger>
                <SelectContent>
                  {["Single", "Married", "Divorced", "Widowed", "Separated"].map((item) => (
                    <SelectItem key={item} value={item}>{item}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {(["religion", "nationality", "stateOfOrigin", "occupation"] as const).map((field) => (
              <div className="space-y-2" key={field}>
                <Label htmlFor={field}>{field === "stateOfOrigin" ? "State of Origin" : field[0].toUpperCase() + field.slice(1)}</Label>
                <Input
                  id={field}
                  name={field}
                  value={formData[field] ?? ""}
                  onChange={handleChange}
                />
              </div>
            ))}

            <div className="space-y-2">
              <Label htmlFor="bloodGroup">Blood Group</Label>
              <Select
                value={formData.bloodGroup ?? ""}
                onValueChange={(value) => handleSelectChange("bloodGroup", value)}
              >
                <SelectTrigger id="bloodGroup"><SelectValue placeholder="Select blood group" /></SelectTrigger>
                <SelectContent>
                  {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((item) => (
                    <SelectItem key={item} value={item}>{item}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <section className="space-y-3 rounded-md border p-4">
            <h3 className="font-medium">Next of Kin Information</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="nextOfKin.fullName">Full Name</Label>
                <Input id="nextOfKin.fullName" name="nextOfKin.fullName" value={formData.nextOfKin?.fullName ?? ""} onChange={handleNextOfKinChange} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="nextOfKin.relationship">Relationship</Label>
                <Input id="nextOfKin.relationship" name="nextOfKin.relationship" value={formData.nextOfKin?.relationship ?? ""} onChange={handleNextOfKinChange} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="nextOfKin.phone">Phone Number</Label>
                <Input id="nextOfKin.phone" name="nextOfKin.phone" value={formData.nextOfKin?.phone ?? ""} onChange={handleNextOfKinChange} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="nextOfKin.address">Address</Label>
                <Input id="nextOfKin.address" name="nextOfKin.address" value={formData.nextOfKin?.address ?? ""} onChange={handleNextOfKinChange} />
              </div>
            </div>
          </section>

          {isMinor && (
            <div className="border p-4 rounded-md space-y-4">
              <h3 className="font-medium">Guardian Information</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="guardian.name">Guardian Name</Label>
                  <Input
                    id="guardian.name"
                    name="guardian.name"
                    value={formData.guardian?.name || ""}
                    onChange={handleGuardianChange}
                    required={isMinor}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="guardian.relationship">
                    Relationship to Patient
                  </Label>
                  <Input
                    id="guardian.relationship"
                    name="guardian.relationship"
                    value={formData.guardian?.relationship || ""}
                    onChange={handleGuardianChange}
                    required={isMinor}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="guardian.phone">Guardian Phone</Label>
                  <Input
                    id="guardian.phone"
                    name="guardian.phone"
                    value={formData.guardian?.phone || ""}
                    onChange={handleGuardianChange}
                    required={isMinor}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="guardian.email">Guardian Email</Label>
                  <Input
                    id="guardian.email"
                    name="guardian.email"
                    type="email"
                    value={formData.guardian?.email || ""}
                    onChange={handleGuardianChange}
                  />
                </div>

                <div className="space-y-2 md:col-span-2">
                  <Label htmlFor="guardian.address">Guardian Address</Label>
                  <Input
                    id="guardian.address"
                    name="guardian.address"
                    value={formData.guardian?.address || ""}
                    onChange={handleGuardianChange}
                  />
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="allergiesStr">Allergies (comma separated)</Label>
            <Input
              id="allergiesStr"
              name="allergiesStr"
              value={formData.allergiesStr}
              onChange={handleChange}
              placeholder="Penicillin, Peanuts, etc."
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="medicalHistoryStr">
              Medical History (one condition per line)
            </Label>
            <Textarea
              id="medicalHistoryStr"
              name="medicalHistoryStr"
              value={formData.medicalHistoryStr}
              onChange={handleChange}
              placeholder="Hypertension&#10;Diabetes&#10;Asthma"
              rows={4}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              {isSubmitting ? "Saving..." : "Save Changes"}
            </Button>
          </DialogFooter>
          </fieldset>
        </form>
      </DialogContent>
      <Toaster />
    </Dialog>
  );
}
