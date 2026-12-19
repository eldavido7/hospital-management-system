"use client";

import type React from "react";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { MainLayout } from "@/components/layout/main-layout";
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
import { useToast } from "@/components/ui/use-toast";
import { ArrowLeft, Loader2, Search, Users, X } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { UserRole } from "@/context/auth-context";
import { useAdminStore } from "@/lib/client/stores/admin-store";
import type { ManagedStaff, ManagedDepartment } from "@/lib/client/stores/admin-store";
import type { HospitalSettings } from "@/lib/client/types/domain";
import { standardAppointmentTypes, standardShifts } from "@/lib/shared/hospital-config";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Textarea } from "@/components/ui/textarea";
import { Toaster } from "@/components/ui/toaster";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import { apiRequest } from "@/lib/client/api/request";
import { PaginationControls } from "@/components/pagination-controls";

type AuditLog = {
  id: string;
  timestamp: string;
  actorName?: string;
  actorCode?: string;
  actorRole?: string;
  action: string;
  entityType: string;
  entityId?: string;
  summary: string;
  metadata: Record<string, unknown>;
};

function auditRoleLabel(role?: string) {
  if (role === "vitals") return "Nurse (legacy Vitals)";
  if (role === "injection_room") return "Nurse (legacy Injection Room)";
  return role?.replaceAll("_", " ") ?? "—";
}

type AuditFilters = {
  action: string;
  entityType: string;
  actorCode: string;
  from: string;
  to: string;
};

const emptyAuditFilters: AuditFilters = {
  action: "",
  entityType: "",
  actorCode: "",
  from: "",
  to: "",
};

export default function SettingsPage() {
  const router = useRouter();
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [staffSearchOpen, setStaffSearchOpen] = useState(false);
  const [staffSearchQuery, setStaffSearchQuery] = useState("");
  const debouncedStaffSearchQuery = useDebouncedSearch(staffSearchQuery);
  const [staffSearchResults, setStaffSearchResults] = useState<
    Array<{ id: string; name: string }>
  >([]);
  const [activeTab, setActiveTab] = useState("users");
  const [pendingStatus, setPendingStatus] = useState<Record<string, boolean>>(
    {},
  );
  const [editingStaff, setEditingStaff] = useState<ManagedStaff | null>(null);
  const [editingDepartment, setEditingDepartment] = useState<ManagedDepartment | null>(null);
  const [editingHmo, setEditingHmo] = useState<import("@/lib/client/types/domain").HMOProvider | null>(null);
  const [staffEditPassword, setStaffEditPassword] = useState("");
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditPage, setAuditPage] = useState(1);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditDraftFilters, setAuditDraftFilters] =
    useState<AuditFilters>(emptyAuditFilters);
  const [auditFilters, setAuditFilters] =
    useState<AuditFilters>(emptyAuditFilters);
  const auditCache = useRef(new Map<string, { logs: AuditLog[]; total: number }>());
  const auditPageSize = 10;

  // Administration data is fetched from the authenticated backend.
  const {
    staff,
    updateStaff,
    createStaff,
    hmoProviders,
    addHMOProvider,
    updateHMOProvider,
    departments,
    addDepartment,
    updateDepartment,
    hospitalSettings,
    updateHospitalSettings,
    loadAdminData,
    isLoading: isAdminLoading,
    isLoaded: isAdminLoaded,
    error: adminError,
  } = useAdminStore();

  // Form states
  const [newUser, setNewUser] = useState({
    name: "",
    username: "",
    email: "",
    role: "registration" as UserRole,
    password: "",
    confirmPassword: "",
    phone: "",
    department: "",
  });

  const [newHmoProvider, setNewHmoProvider] = useState({
    name: "",
    contactPerson: "",
    email: "",
    phone: "",
  });

  const [newDepartment, setNewDepartment] = useState({
    name: "",
    head: "",
    headId: "",
  });

  const [editedHospitalSettings, setEditedHospitalSettings] =
    useState<HospitalSettings>(
      () =>
        hospitalSettings ?? {
          hospitalName: "",
          address: "",
          phone: "",
          email: "",
          taxId: "",
          consultationFee: 0,
          generalMedicineFee: 0,
          pediatricsFee: 0,
          specialistFee: 0,
          autoBackup: false,
          emailNotifications: false,
          staffDiscount: 0,
          timezone: "Africa/Lagos",
          consultationTypes: [],
          appointmentTimeSlots: [],
          appointmentTypes: standardAppointmentTypes,
          shiftDefinitions: standardShifts,
        },
    );

  useEffect(() => {
    loadAdminData()
      .then(() => {
        const current = useAdminStore.getState();
        if (!current.isLoaded)
          throw new Error(
            "Administration data did not finish loading. Please retry.",
          );
        const loadedSettings = current.hospitalSettings;
        if (loadedSettings) setEditedHospitalSettings(loadedSettings);
      })
      .catch((error) => {
        toast({
          title: "Could not load administration data",
          description:
            error instanceof Error ? error.message : "Please try again.",
          variant: "destructive",
        });
      });
  }, [loadAdminData, toast]);

  const loadAuditLogs = useCallback(async (force = false) => {
    const key = JSON.stringify({ ...auditFilters, page: auditPage, pageSize: auditPageSize });
    if (!force) {
      const cached = auditCache.current.get(key);
      if (cached) {
        setAuditLogs(cached.logs);
        setAuditTotal(cached.total);
        setAuditError(null);
        return;
      }
    }
    setAuditLoading(true);
    setAuditError(null);
    try {
      const params = new URLSearchParams({
        page: String(auditPage),
        pageSize: String(auditPageSize),
      });
      if (auditFilters.action.trim())
        params.set("action", auditFilters.action.trim());
      if (auditFilters.entityType.trim())
        params.set("entityType", auditFilters.entityType.trim());
      if (auditFilters.actorCode.trim())
        params.set("actorCode", auditFilters.actorCode.trim());
      if (auditFilters.from) params.set("from", auditFilters.from);
      if (auditFilters.to) params.set("to", auditFilters.to);
      const result = await apiRequest<{
        logs: AuditLog[];
        total: number;
      }>(`/api/admin/audit-logs?${params.toString()}`);
      setAuditLogs(result.logs);
      setAuditTotal(result.total);
      auditCache.current.set(key, { logs: result.logs, total: result.total });
    } catch (error) {
      setAuditLogs([]);
      setAuditTotal(0);
      setAuditError(
        error instanceof Error ? error.message : "Unable to load audit logs.",
      );
    } finally {
      setAuditLoading(false);
    }
  }, [auditFilters, auditPage]);

  useEffect(() => {
    if (activeTab === "audit") void loadAuditLogs();
  }, [activeTab, loadAuditLogs]);

  // Effect for staff search
  useEffect(() => {
    if (!debouncedStaffSearchQuery) {
      setStaffSearchResults([]);
      return;
    }

    const query = debouncedStaffSearchQuery.toLowerCase();
    const results = staff
      .filter(
        (s) =>
          s.status === "active" &&
          (s.name.toLowerCase().includes(query) ||
            s.username.toLowerCase().includes(query)),
      )
      .map((s) => ({
        id: s.id,
        name: s.name,
      }));

    setStaffSearchResults(results);
  }, [debouncedStaffSearchQuery, staff]);

  const handleToggleUserStatus = async (userId: string) => {
    const staffMember = staff.find((s) => s.id === userId);
    if (!staffMember) return;

    const updatedStaff = {
      ...staffMember,
      status:
        staffMember.status === "active"
          ? "inactive"
          : ("active" as "active" | "inactive" | "on_leave"),
    };

    setPendingStatus((current) => ({ ...current, [`user:${userId}`]: true }));
    try {
      await updateStaff(updatedStaff);
      toast({
        title: "User status updated",
        description: "The user's status has been updated successfully.",
      });
    } catch (error) {
      toast({
        title: "Could not update user",
        description:
          error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setPendingStatus((current) => ({
        ...current,
        [`user:${userId}`]: false,
      }));
    }
  };

  const handleToggleHmoStatus = async (hmoId: string) => {
    const provider = hmoProviders.find((hmo) => hmo.id === hmoId);
    if (!provider) return;

    const updatedProvider = {
      ...provider,
      isActive: !provider.isActive,
    };

    setPendingStatus((current) => ({ ...current, [`hmo:${hmoId}`]: true }));
    try {
      await updateHMOProvider(updatedProvider);
      toast({
        title: "HMO provider status updated",
        description: "The HMO provider's status has been updated successfully.",
      });
    } catch (error) {
      toast({
        title: "Could not update HMO provider",
        description:
          error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setPendingStatus((current) => ({ ...current, [`hmo:${hmoId}`]: false }));
    }
  };

  const handleToggleDepartmentStatus = async (departmentId: string) => {
    const department = departments.find((dept) => dept.id === departmentId);
    if (!department) return;

    const updatedDepartment = {
      ...department,
      isActive: !department.isActive,
    };

    setPendingStatus((current) => ({
      ...current,
      [`department:${departmentId}`]: true,
    }));
    try {
      await updateDepartment(updatedDepartment);
      toast({
        title: "Department status updated",
        description: "The department's status has been updated successfully.",
      });
    } catch (error) {
      toast({
        title: "Could not update department",
        description:
          error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setPendingStatus((current) => ({
        ...current,
        [`department:${departmentId}`]: false,
      }));
    }
  };

  async function saveStaffEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingStaff) return;
    setIsSubmitting(true);
    try {
      await updateStaff(editingStaff, staffEditPassword || undefined);
      setEditingStaff(null);
      setStaffEditPassword("");
      toast({ title: "User updated", description: `${editingStaff.name}'s account details were saved.` });
    } catch (error) {
      toast({ title: "Could not update user", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
    } finally { setIsSubmitting(false); }
  }

  async function saveDepartmentEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingDepartment) return;
    setIsSubmitting(true);
    try {
      await updateDepartment(editingDepartment);
      setEditingDepartment(null);
      toast({ title: "Department updated", description: `${editingDepartment.name} was saved.` });
    } catch (error) {
      toast({ title: "Could not update department", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
    } finally { setIsSubmitting(false); }
  }

  async function saveHmoEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingHmo) return;
    setIsSubmitting(true);
    try {
      await updateHMOProvider(editingHmo);
      setEditingHmo(null);
      toast({ title: "HMO provider updated", description: `${editingHmo.name} was saved.` });
    } catch (error) {
      toast({ title: "Could not update HMO provider", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
    } finally { setIsSubmitting(false); }
  }

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();

    if (newUser.password !== newUser.confirmPassword) {
      toast({
        title: "Passwords do not match",
        description: "Please make sure the passwords match.",
        variant: "destructive",
      });
      return;
    }

    setIsSubmitting(true);

    try {
      await createStaff({
        name: newUser.name,
        username: newUser.username,
        password: newUser.password,
        role: newUser.role,
        email: newUser.email,
        phone: newUser.phone,
        departmentId: departments.find(
          (item) => item.name === newUser.department,
        )?.id,
      });

      // Reset form
      setNewUser({
        name: "",
        username: "",
        email: "",
        role: "registration" as UserRole,
        password: "",
        confirmPassword: "",
        phone: "",
        department: "",
      });

      toast({
        title: "User added successfully",
        description: `${
          newUser.name
        } has been added as a ${newUser.role.replace("_", " ")}.`,
      });
    } catch (error) {
      toast({
        title: "Error adding user",
        description:
          error instanceof Error
            ? error.message
            : "There was an error adding the user. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddHmoProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      await addHMOProvider({
        name: newHmoProvider.name,
        contactPerson: newHmoProvider.contactPerson,
        email: newHmoProvider.email,
        phone: newHmoProvider.phone,
      });

      // Reset form
      setNewHmoProvider({
        name: "",
        contactPerson: "",
        email: "",
        phone: "",
      });

      toast({
        title: "HMO provider added successfully",
        description: `${newHmoProvider.name} has been added to the system.`,
      });
    } catch (error) {
      toast({
        title: "Error adding HMO provider",
        description:
          error instanceof Error
            ? error.message
            : "There was an error adding the HMO provider. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      await addDepartment({
        name: newDepartment.name,
        head: newDepartment.head,
        headStaffCode: newDepartment.headId,
        isActive: true,
      });

      // Reset form
      setNewDepartment({
        name: "",
        head: "",
        headId: "",
      });

      toast({
        title: "Department added successfully",
        description: `${newDepartment.name} has been added to the system.`,
      });
    } catch (error) {
      toast({
        title: "Error adding department",
        description:
          error instanceof Error
            ? error.message
            : "There was an error adding the department. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveHospitalSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      // Update hospital settings
      await updateHospitalSettings({
        ...editedHospitalSettings,
        consultationFee: Number(editedHospitalSettings.consultationFee),
      });

      toast({
        title: "Settings saved successfully",
        description: "The hospital settings have been updated.",
      });
    } catch (error) {
      toast({
        title: "Error saving settings",
        description:
          error instanceof Error
            ? error.message
            : "There was an error saving the settings. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSelectStaff = (staffId: string, staffName: string) => {
    setNewDepartment({
      ...newDepartment,
      head: staffName,
      headId: staffId,
    });
    setStaffSearchOpen(false);
    setStaffSearchQuery("");
  };

  // Function to handle consultation types changes
  const handleConsultationTypeChange = (
    index: number,
    field: "value" | "label",
    value: string,
  ) => {
    const updatedTypes = [...(editedHospitalSettings.consultationTypes || [])];
    updatedTypes[index] = {
      ...updatedTypes[index],
      [field]: value,
    };

    setEditedHospitalSettings({
      ...editedHospitalSettings,
      consultationTypes: updatedTypes,
    });
  };

  // Function to add a new consultation type
  const handleAddConsultationType = () => {
    const updatedTypes = [...(editedHospitalSettings.consultationTypes || [])];
    updatedTypes.push({ value: "", label: "" });

    setEditedHospitalSettings({
      ...editedHospitalSettings,
      consultationTypes: updatedTypes,
    });
  };

  const updateShift = <K extends keyof NonNullable<HospitalSettings["shiftDefinitions"]>[number]>(index: number, field: K, value: NonNullable<HospitalSettings["shiftDefinitions"]>[number][K]) => {
    const shifts = [...(editedHospitalSettings.shiftDefinitions ?? standardShifts)];
    shifts[index] = { ...shifts[index], [field]: value };
    setEditedHospitalSettings({ ...editedHospitalSettings, shiftDefinitions: shifts });
  };

  const updateAppointmentConfig = <K extends keyof NonNullable<HospitalSettings["appointmentTypes"]>[number]>(index: number, field: K, value: NonNullable<HospitalSettings["appointmentTypes"]>[number][K]) => {
    const appointmentTypes = [...(editedHospitalSettings.appointmentTypes ?? standardAppointmentTypes)];
    appointmentTypes[index] = { ...appointmentTypes[index], [field]: value };
    setEditedHospitalSettings({ ...editedHospitalSettings, appointmentTypes });
  };

  // Function to remove a consultation type
  const handleRemoveConsultationType = (index: number) => {
    const updatedTypes = [...(editedHospitalSettings.consultationTypes || [])];
    updatedTypes.splice(index, 1);

    setEditedHospitalSettings({
      ...editedHospitalSettings,
      consultationTypes: updatedTypes,
    });
  };

  // Function to handle time slots changes
  const handleTimeSlotsChange = (value: string) => {
    // Parse the textarea value into an array of time slots
    const slots = value
      .split("\n")
      .map((slot) => slot.trim())
      .filter((slot) => slot.length > 0);

    setEditedHospitalSettings({
      ...editedHospitalSettings,
      appointmentTimeSlots: slots,
    });
  };

  // Function to handle appointment types changes
  const handleAppointmentTypeChange = (
    index: number,
    field: "value" | "label",
    value: string,
  ) => {
    const updatedTypes = [...(editedHospitalSettings.appointmentTypes || standardAppointmentTypes)];
    updatedTypes[index] = {
      ...updatedTypes[index],
      [field]: value,
    };

    setEditedHospitalSettings({
      ...editedHospitalSettings,
      appointmentTypes: updatedTypes,
    });
  };

  // Function to add a new appointment type
  const handleAddAppointmentType = () => {
    const updatedTypes = [...(editedHospitalSettings.appointmentTypes || [])];
    updatedTypes.push({ value: "new_type", label: "New Appointment Type", category: "Consultation", defaultFee: 0, durationMinutes: 30, routingTarget: "doctor", bypassUpfrontPayment: false, active: false });

    setEditedHospitalSettings({
      ...editedHospitalSettings,
      appointmentTypes: updatedTypes,
    });
  };

  // Function to remove an appointment type
  const handleRemoveAppointmentType = (index: number) => {
    const updatedTypes = [...(editedHospitalSettings.appointmentTypes || [])];
    updatedTypes.splice(index, 1);

    setEditedHospitalSettings({
      ...editedHospitalSettings,
      appointmentTypes: updatedTypes,
    });
  };

  function applyAuditFilters() {
    setAuditFilters(auditDraftFilters);
    setAuditPage(1);
  }

  function clearAuditFilters() {
    setAuditDraftFilters(emptyAuditFilters);
    setAuditFilters(emptyAuditFilters);
    setAuditPage(1);
  }

  if (!isAdminLoaded) {
    return (
      <MainLayout>
        {adminError ? (
          <div className="space-y-4">
            <p role="alert" className="text-sm text-destructive">
              {adminError}
            </p>
            <Button
              disabled={isAdminLoading}
              onClick={() => {
                void loadAdminData().catch(() => undefined);
              }}
            >
              {isAdminLoading && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              {isAdminLoading ? "Retrying..." : "Retry"}
            </Button>
          </div>
        ) : isAdminLoading ? (
          <PageLoading label="Loading administration data..." />
        ) : (
          <div className="space-y-4">
            <p role="alert" className="text-sm text-destructive">
              Administration data did not finish loading.
            </p>
            <Button
              disabled={isAdminLoading}
              onClick={() => {
                void loadAdminData().catch(() => undefined);
              }}
            >
              {isAdminLoading && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              {isAdminLoading ? "Retrying..." : "Retry"}
            </Button>
          </div>
        )}
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              System Settings
            </h1>
            <p className="text-muted-foreground">
              Manage users, departments, and system configuration
            </p>
          </div>
          <Button variant="outline" onClick={() => router.push("/dashboard")}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Dashboard
          </Button>
        </div>

        {isAdminLoading && (
          <p className="text-sm text-muted-foreground">
            Loading administration data…
          </p>
        )}
        {adminError && (
          <p role="alert" className="text-sm text-destructive">
            {adminError}
          </p>
        )}

        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <TabsList className="grid w-full grid-cols-7">
            <TabsTrigger value="users">
              <Users className="mr-2 h-4 w-4" />
              Users
            </TabsTrigger>
            <TabsTrigger value="hmo">HMO Providers</TabsTrigger>
            <TabsTrigger value="departments">Departments</TabsTrigger>
            <TabsTrigger value="hospital">Hospital Settings</TabsTrigger>
            <TabsTrigger value="shifts">Hospital Shifts</TabsTrigger>
            <TabsTrigger value="tariffs">Appointment Types & Tariffs</TabsTrigger>
            <TabsTrigger value="audit">Audit Logs</TabsTrigger>
          </TabsList>

          <TabsContent value="users" className="space-y-4 mt-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="md:col-span-2">
                <Card>
                  <CardHeader>
                    <CardTitle>User Management</CardTitle>
                    <CardDescription>
                      Manage system users and their access levels
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Name</TableHead>
                          <TableHead>Username</TableHead>
                          <TableHead>Email</TableHead>
                          <TableHead>Role</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {staff.map((user) => (
                          <TableRow key={user.id}>
                            <TableCell className="font-medium">
                              {user.name}
                            </TableCell>
                            <TableCell>{user.username}</TableCell>
                            <TableCell>{user.email}</TableCell>
                            <TableCell className="capitalize">
                              {user.role.replace("_", " ")}
                            </TableCell>
                            <TableCell>
                              <span
                                className={`px-2 py-1 rounded-full text-xs ${
                                  user.status === "active"
                                    ? "bg-green-100 text-green-800"
                                    : "bg-red-100 text-red-800"
                                }`}
                              >
                                {user.status === "active"
                                  ? "Active"
                                  : "Inactive"}
                              </span>
                            </TableCell>
                            <TableCell>
                              <Button variant="ghost" size="sm" onClick={() => setEditingStaff(user)}>Edit</Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={pendingStatus[`user:${user.id}`]}
                                onClick={() => handleToggleUserStatus(user.id)}
                              >
                                {pendingStatus[`user:${user.id}`] && (
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                )}
                                {pendingStatus[`user:${user.id}`]
                                  ? "Saving..."
                                  : user.status === "active"
                                    ? "Deactivate"
                                    : "Activate"}
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              </div>

              <div>
                <Card>
                  <CardHeader>
                    <CardTitle>Add New User</CardTitle>
                    <CardDescription>Create a new user account</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <form onSubmit={handleAddUser}>
                      <fieldset
                        disabled={isSubmitting}
                        className="space-y-4 border-0 p-0"
                      >
                        <div className="space-y-2">
                          <Label htmlFor="name">Full Name</Label>
                          <Input
                            id="name"
                            value={newUser.name}
                            onChange={(e) =>
                              setNewUser({ ...newUser, name: e.target.value })
                            }
                            required
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="username">Username</Label>
                          <Input
                            id="username"
                            value={newUser.username}
                            onChange={(e) =>
                              setNewUser({
                                ...newUser,
                                username: e.target.value,
                              })
                            }
                            required
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="email">Email</Label>
                          <Input
                            id="email"
                            type="email"
                            value={newUser.email}
                            onChange={(e) =>
                              setNewUser({ ...newUser, email: e.target.value })
                            }
                            required
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="phone">Phone</Label>
                          <Input
                            id="phone"
                            value={newUser.phone}
                            onChange={(e) =>
                              setNewUser({ ...newUser, phone: e.target.value })
                            }
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="department">Department</Label>
                          <Select
                            value={newUser.department}
                            onValueChange={(value) =>
                              setNewUser({ ...newUser, department: value })
                            }
                          >
                            <SelectTrigger id="department">
                              <SelectValue placeholder="Select department" />
                            </SelectTrigger>
                            <SelectContent>
                              {departments
                                .filter((dept) => dept.isActive)
                                .map((dept) => (
                                  <SelectItem key={dept.id} value={dept.name}>
                                    {dept.name}
                                  </SelectItem>
                                ))}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="role">Role</Label>
                          <Select
                            value={newUser.role}
                            onValueChange={(value) =>
                              setNewUser({
                                ...newUser,
                                role: value as UserRole,
                              })
                            }
                          >
                            <SelectTrigger id="role">
                              <SelectValue placeholder="Select role" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="super_admin">
                                Super Admin
                              </SelectItem>
                              <SelectItem value="manager">Manager</SelectItem>
                              <SelectItem value="registration">
                                Registration
                              </SelectItem>
                              <SelectItem value="cash_point">
                                Cash Point
                              </SelectItem>
                              <SelectItem value="nurse">Nurse</SelectItem>
                              <SelectItem value="doctor">Doctor</SelectItem>
                              <SelectItem value="lab">Laboratory</SelectItem>
                              <SelectItem value="pharmacist">
                                Pharmacist
                              </SelectItem>
                              <SelectItem value="hmo_desk">HMO Desk</SelectItem>
                              <SelectItem value="hmo_admin">
                                HMO Admin
                              </SelectItem>
                              <SelectItem value="records_officer">
                                Records Officer
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="password">Password</Label>
                          <Input
                            id="password"
                            type="password"
                            value={newUser.password}
                            minLength={6}
                            onChange={(e) =>
                              setNewUser({
                                ...newUser,
                                password: e.target.value,
                              })
                            }
                            required
                          />
                          <p className="text-xs text-muted-foreground">
                            Use at least 6 characters.
                          </p>
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="confirmPassword">
                            Confirm Password
                          </Label>
                          <Input
                            id="confirmPassword"
                            type="password"
                            value={newUser.confirmPassword}
                            onChange={(e) =>
                              setNewUser({
                                ...newUser,
                                confirmPassword: e.target.value,
                              })
                            }
                            required
                          />
                        </div>

                        <Button
                          type="submit"
                          className="w-full"
                          disabled={isSubmitting}
                        >
                          {isSubmitting && (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          )}
                          {isSubmitting ? "Adding User..." : "Add User"}
                        </Button>
                      </fieldset>
                    </form>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="hmo" className="space-y-4 mt-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="md:col-span-2">
                <Card>
                  <CardHeader>
                    <CardTitle>HMO Providers</CardTitle>
                    <CardDescription>
                      Manage HMO providers and their details
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Name</TableHead>
                          <TableHead>Contact Person</TableHead>
                          <TableHead>Email</TableHead>
                          <TableHead>Phone</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {hmoProviders.map((hmo) => (
                          <TableRow key={hmo.id}>
                            <TableCell className="font-medium">
                              {hmo.name}
                            </TableCell>
                            <TableCell>{hmo.contactPerson}</TableCell>
                            <TableCell>{hmo.email}</TableCell>
                            <TableCell>{hmo.phone}</TableCell>
                            <TableCell>
                              <span
                                className={`px-2 py-1 rounded-full text-xs ${
                                  hmo.isActive
                                    ? "bg-green-100 text-green-800"
                                    : "bg-red-100 text-red-800"
                                }`}
                              >
                                {hmo.isActive ? "Active" : "Inactive"}
                              </span>
                            </TableCell>
                            <TableCell>
                              <Button variant="ghost" size="sm" onClick={() => setEditingHmo(hmo)}>Edit</Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={pendingStatus[`hmo:${hmo.id}`]}
                                onClick={() => handleToggleHmoStatus(hmo.id)}
                              >
                                {pendingStatus[`hmo:${hmo.id}`] && (
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                )}
                                {pendingStatus[`hmo:${hmo.id}`]
                                  ? "Saving..."
                                  : hmo.isActive
                                    ? "Deactivate"
                                    : "Activate"}
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              </div>

              <div>
                <Card>
                  <CardHeader>
                    <CardTitle>Add HMO Provider</CardTitle>
                    <CardDescription>
                      Add a new HMO provider to the system
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <form onSubmit={handleAddHmoProvider}>
                      <fieldset
                        disabled={isSubmitting}
                        className="space-y-4 border-0 p-0"
                      >
                        <div className="space-y-2">
                          <Label htmlFor="hmoName">Provider Name</Label>
                          <Input
                            id="hmoName"
                            value={newHmoProvider.name}
                            onChange={(e) =>
                              setNewHmoProvider({
                                ...newHmoProvider,
                                name: e.target.value,
                              })
                            }
                            required
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="contactPerson">Contact Person</Label>
                          <Input
                            id="contactPerson"
                            value={newHmoProvider.contactPerson}
                            onChange={(e) =>
                              setNewHmoProvider({
                                ...newHmoProvider,
                                contactPerson: e.target.value,
                              })
                            }
                            required
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="hmoEmail">Email</Label>
                          <Input
                            id="hmoEmail"
                            type="email"
                            value={newHmoProvider.email}
                            onChange={(e) =>
                              setNewHmoProvider({
                                ...newHmoProvider,
                                email: e.target.value,
                              })
                            }
                            required
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="hmoPhone">Phone</Label>
                          <Input
                            id="hmoPhone"
                            value={newHmoProvider.phone}
                            onChange={(e) =>
                              setNewHmoProvider({
                                ...newHmoProvider,
                                phone: e.target.value,
                              })
                            }
                            required
                          />
                        </div>

                        <Button
                          type="submit"
                          className="w-full"
                          disabled={isSubmitting}
                        >
                          {isSubmitting && (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          )}
                          {isSubmitting
                            ? "Adding Provider..."
                            : "Add HMO Provider"}
                        </Button>
                      </fieldset>
                    </form>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="departments" className="space-y-4 mt-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="md:col-span-2">
                <Card>
                  <CardHeader>
                    <CardTitle>Departments</CardTitle>
                    <CardDescription>
                      Manage hospital departments
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Department Name</TableHead>
                          <TableHead>Department Head</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {departments.map((dept) => (
                          <TableRow key={dept.id}>
                            <TableCell className="font-medium">
                              {dept.name}
                            </TableCell>
                            <TableCell>{dept.head}</TableCell>
                            <TableCell>
                              <span
                                className={`px-2 py-1 rounded-full text-xs ${
                                  dept.isActive
                                    ? "bg-green-100 text-green-800"
                                    : "bg-red-100 text-red-800"
                                }`}
                              >
                                {dept.isActive ? "Active" : "Inactive"}
                              </span>
                            </TableCell>
                            <TableCell>
                              <Button variant="ghost" size="sm" onClick={() => setEditingDepartment(dept)}>Edit</Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={
                                  pendingStatus[`department:${dept.id}`]
                                }
                                onClick={() =>
                                  handleToggleDepartmentStatus(dept.id)
                                }
                              >
                                {pendingStatus[`department:${dept.id}`] && (
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                )}
                                {pendingStatus[`department:${dept.id}`]
                                  ? "Saving..."
                                  : dept.isActive
                                    ? "Deactivate"
                                    : "Activate"}
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              </div>

              <div>
                <Card>
                  <CardHeader>
                    <CardTitle>Add Department</CardTitle>
                    <CardDescription>
                      Add a new department to the system
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <form onSubmit={handleAddDepartment}>
                      <fieldset
                        disabled={isSubmitting}
                        className="space-y-4 border-0 p-0"
                      >
                        <div className="space-y-2">
                          <Label htmlFor="deptName">Department Name</Label>
                          <Input
                            id="deptName"
                            value={newDepartment.name}
                            onChange={(e) =>
                              setNewDepartment({
                                ...newDepartment,
                                name: e.target.value,
                              })
                            }
                            required
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="deptHead">Department Head</Label>
                          <div className="flex gap-2">
                            <Input
                              id="deptHead"
                              value={newDepartment.head}
                              readOnly
                              placeholder="Search for staff member"
                              onClick={() => setStaffSearchOpen(true)}
                              className="cursor-pointer"
                              required
                            />
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              onClick={() => setStaffSearchOpen(true)}
                            >
                              <Search className="h-4 w-4" />
                            </Button>
                            {newDepartment.head && (
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                onClick={() =>
                                  setNewDepartment({
                                    ...newDepartment,
                                    head: "",
                                    headId: "",
                                  })
                                }
                              >
                                <X className="h-4 w-4" />
                              </Button>
                            )}
                          </div>
                        </div>

                        <Button
                          type="submit"
                          className="w-full"
                          disabled={isSubmitting}
                        >
                          {isSubmitting && (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          )}
                          {isSubmitting
                            ? "Adding Department..."
                            : "Add Department"}
                        </Button>
                      </fieldset>
                    </form>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="hospital" className="space-y-4 mt-4">
            <Card>
              <CardHeader>
                <CardTitle>Hospital Settings</CardTitle>
                <CardDescription>
                  Configure general hospital information and settings
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSaveHospitalSettings}>
                  <fieldset
                    disabled={isSubmitting}
                    className="space-y-6 border-0 p-0"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <Label htmlFor="hospitalName">Hospital Name</Label>
                        <Input
                          id="hospitalName"
                          value={editedHospitalSettings.hospitalName}
                          onChange={(e) =>
                            setEditedHospitalSettings({
                              ...editedHospitalSettings,
                              hospitalName: e.target.value,
                            })
                          }
                          required
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="address">Address</Label>
                        <Input
                          id="address"
                          value={editedHospitalSettings.address}
                          onChange={(e) =>
                            setEditedHospitalSettings({
                              ...editedHospitalSettings,
                              address: e.target.value,
                            })
                          }
                          required
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="phone">Phone Number</Label>
                        <Input
                          id="phone"
                          value={editedHospitalSettings.phone}
                          onChange={(e) =>
                            setEditedHospitalSettings({
                              ...editedHospitalSettings,
                              phone: e.target.value,
                            })
                          }
                          required
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="email">Email Address</Label>
                        <Input
                          id="email"
                          type="email"
                          value={editedHospitalSettings.email}
                          onChange={(e) =>
                            setEditedHospitalSettings({
                              ...editedHospitalSettings,
                              email: e.target.value,
                            })
                          }
                          required
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="taxId">Tax ID</Label>
                        <Input
                          id="taxId"
                          value={editedHospitalSettings.taxId}
                          onChange={(e) =>
                            setEditedHospitalSettings({
                              ...editedHospitalSettings,
                              taxId: e.target.value,
                            })
                          }
                        />
                      </div>

                      {/* Replace the single consultation fee field with these three fields */}
                      <div className="space-y-4">
                        <h3 className="text-lg font-medium">
                          Consultation Fees
                        </h3>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                          <div className="space-y-2">
                            <Label htmlFor="generalMedicineFee">
                              General Medicine Fee (₦)
                            </Label>
                            <Input
                              id="generalMedicineFee"
                              type="number"
                              value={editedHospitalSettings.generalMedicineFee}
                              onChange={(e) =>
                                setEditedHospitalSettings({
                                  ...editedHospitalSettings,
                                  generalMedicineFee: Number(e.target.value),
                                  consultationFee: Number(e.target.value), // Update legacy field for backward compatibility
                                })
                              }
                              required
                            />
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="pediatricsFee">
                              Pediatrics Fee (₦)
                            </Label>
                            <Input
                              id="pediatricsFee"
                              type="number"
                              value={editedHospitalSettings.pediatricsFee}
                              onChange={(e) =>
                                setEditedHospitalSettings({
                                  ...editedHospitalSettings,
                                  pediatricsFee: Number(e.target.value),
                                })
                              }
                              required
                            />
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="specialistFee">
                              Specialist Fee (₦)
                            </Label>
                            <Input
                              id="specialistFee"
                              type="number"
                              value={editedHospitalSettings.specialistFee}
                              onChange={(e) =>
                                setEditedHospitalSettings({
                                  ...editedHospitalSettings,
                                  specialistFee: Number(e.target.value),
                                })
                              }
                              required
                            />
                          </div>
                        </div>
                      </div>

                      {/* Add staff discount settings */}
                      <div className="space-y-4">
                        <h3 className="text-lg font-medium">Staff Benefits</h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <Label htmlFor="staffDiscount">
                              Staff Discount (%)
                            </Label>
                            <Input
                              id="staffDiscount"
                              type="number"
                              min="0"
                              max="100"
                              value={editedHospitalSettings.staffDiscount}
                              onChange={(e) =>
                                setEditedHospitalSettings({
                                  ...editedHospitalSettings,
                                  staffDiscount: Number(e.target.value),
                                })
                              }
                              required
                            />
                            <p className="text-sm text-muted-foreground">
                              Discount percentage applied to staff members when
                              they are patients
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Remove or comment out this block
                    <div className="space-y-2">
                      <Label htmlFor="consultationFee">Default Consultation Fee (₦)</Label>
                      <Input
                        id="consultationFee"
                        type="number"
                        value={editedHospitalSettings.consultationFee}
                        onChange={(e) =>
                          setEditedHospitalSettings({
                            ...editedHospitalSettings,
                            consultationFee: Number(e.target.value),
                          })
                        }
                        required
                      />
                    </div>
                    */}
                    </div>

                    <div className="space-y-4">
                      <h3 className="text-lg font-medium">
                        Appointment Settings
                      </h3>

                      <div className="space-y-4">
                        <Label>Consultation Types</Label>
                        <div className="space-y-2">
                          {(editedHospitalSettings.consultationTypes || []).map(
                            (type, index) => (
                              <div
                                key={index}
                                className="flex items-center gap-2"
                              >
                                <Input
                                  placeholder="Value (e.g. initial)"
                                  value={type.value}
                                  onChange={(e) =>
                                    handleConsultationTypeChange(
                                      index,
                                      "value",
                                      e.target.value,
                                    )
                                  }
                                  className="flex-1"
                                />
                                <Input
                                  placeholder="Label (e.g. Initial Consultation)"
                                  value={type.label}
                                  onChange={(e) =>
                                    handleConsultationTypeChange(
                                      index,
                                      "label",
                                      e.target.value,
                                    )
                                  }
                                  className="flex-1"
                                />
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="icon"
                                  onClick={() =>
                                    handleRemoveConsultationType(index)
                                  }
                                >
                                  <X className="h-4 w-4" />
                                </Button>
                              </div>
                            ),
                          )}
                          <Button
                            type="button"
                            variant="outline"
                            onClick={handleAddConsultationType}
                            className="w-full"
                          >
                            Add Consultation Type
                          </Button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="timeSlots">
                          Appointment Time Slots
                        </Label>
                        <Textarea
                          id="timeSlots"
                          placeholder="Enter time slots, one per line (e.g. 08:00 AM)"
                          value={(
                            editedHospitalSettings.appointmentTimeSlots || []
                          ).join("\n")}
                          onChange={(e) =>
                            handleTimeSlotsChange(e.target.value)
                          }
                          className="min-h-37.5"
                        />
                        <p className="text-sm text-muted-foreground">
                          Enter one time slot per line (e.g. 08:00 AM)
                        </p>
                      </div>

                      <div className="space-y-4">
                        <Label>Appointment Types</Label>
                        <div className="space-y-2">
                          {(editedHospitalSettings.appointmentTypes || []).map(
                            (type, index) => (
                              <div
                                key={index}
                                className="flex items-center gap-2"
                              >
                                <Input
                                  placeholder="Value (e.g. consultation)"
                                  value={type.value}
                                  onChange={(e) =>
                                    handleAppointmentTypeChange(
                                      index,
                                      "value",
                                      e.target.value,
                                    )
                                  }
                                  className="flex-1"
                                />
                                <Input
                                  placeholder="Label (e.g. Consultation)"
                                  value={type.label}
                                  onChange={(e) =>
                                    handleAppointmentTypeChange(
                                      index,
                                      "label",
                                      e.target.value,
                                    )
                                  }
                                  className="flex-1"
                                />
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="icon"
                                  onClick={() =>
                                    handleRemoveAppointmentType(index)
                                  }
                                >
                                  <X className="h-4 w-4" />
                                </Button>
                              </div>
                            ),
                          )}
                          <Button
                            type="button"
                            variant="outline"
                            onClick={handleAddAppointmentType}
                            className="w-full"
                          >
                            Add Appointment Type
                          </Button>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-4">
                      <h3 className="text-lg font-medium">System Settings</h3>

                      <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                          <Label htmlFor="autoBackup">
                            Automatic Daily Backup
                          </Label>
                          <p className="text-sm text-muted-foreground">
                            Automatically backup the system database daily
                          </p>
                        </div>
                        <Switch
                          id="autoBackup"
                          checked={editedHospitalSettings.autoBackup}
                          onCheckedChange={(checked) =>
                            setEditedHospitalSettings({
                              ...editedHospitalSettings,
                              autoBackup: checked,
                            })
                          }
                        />
                      </div>

                      {/* <div className="flex items-center justify-between">
                      <div className="space-y-0.5">
                        <Label htmlFor="emailNotifications">
                          Email Notifications
                        </Label>
                        <p className="text-sm text-muted-foreground">
                          Send email notifications to patients for appointments
                        </p>
                      </div>
                      <Switch
                        id="emailNotifications"
                        checked={editedHospitalSettings.emailNotifications}
                        onCheckedChange={(checked) =>
                          setEditedHospitalSettings({
                            ...editedHospitalSettings,
                            emailNotifications: checked,
                          })
                        }
                      />
                    </div> */}
                    </div>

                    <Button type="submit" disabled={isSubmitting}>
                      {isSubmitting && (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      )}
                      {isSubmitting ? "Saving Settings..." : "Save Settings"}
                    </Button>
                  </fieldset>
                </form>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="shifts" className="mt-4">
            <form onSubmit={handleSaveHospitalSettings} className="space-y-4">
              {(editedHospitalSettings.shiftDefinitions ?? standardShifts).map((shift, index) => (
                <Card key={shift.code}>
                  <CardHeader><CardTitle>{shift.name}</CardTitle></CardHeader>
                  <CardContent className="grid gap-4 md:grid-cols-4">
                    <div className="space-y-2"><Label>Shift code</Label><Input value={shift.code} onChange={e => updateShift(index, "code", e.target.value)} /></div>
                    <div className="space-y-2"><Label>Name</Label><Input value={shift.name} onChange={e => updateShift(index, "name", e.target.value)} /></div>
                    <div className="space-y-2"><Label>Start (24-hour)</Label><Input placeholder="08:00" disabled={shift.isOpenEnded} value={shift.startTime} onChange={e => updateShift(index, "startTime", e.target.value)} /></div>
                    <div className="space-y-2"><Label>End (24-hour)</Label><Input placeholder="20:00" disabled={shift.isOpenEnded} value={shift.endTime} onChange={e => updateShift(index, "endTime", e.target.value)} /></div>
                    <div className="space-y-2"><Label>Grace period (minutes)</Label><Input type="number" min={0} max={1440} value={shift.graceMinutes} onChange={e => updateShift(index, "graceMinutes", Number(e.target.value))} /></div>
                    <label className="flex items-center gap-2"><Switch checked={shift.crossesMidnight} onCheckedChange={value => updateShift(index, "crossesMidnight", value)} />Crosses midnight</label>
                    <label className="flex items-center gap-2"><Switch checked={shift.isOpenEnded} onCheckedChange={value => updateShift(index, "isOpenEnded", value)} />Open-ended</label>
                    <label className="flex items-center gap-2"><Switch checked={shift.active} onCheckedChange={value => updateShift(index, "active", value)} />Active</label>
                  </CardContent>
                </Card>
              ))}
              <Button type="submit" disabled={isSubmitting}>{isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save Hospital Shifts</Button>
            </form>
          </TabsContent>

          <TabsContent value="tariffs" className="mt-4">
            <form onSubmit={handleSaveHospitalSettings} className="space-y-4">
              {(editedHospitalSettings.appointmentTypes ?? standardAppointmentTypes).map((item, index) => (
                <Card key={item.value}>
                  <CardHeader className="pb-3"><CardTitle className="text-base">{item.label}</CardTitle></CardHeader>
                  <CardContent className="grid gap-4 md:grid-cols-4">
                    <div className="space-y-2"><Label>Code</Label><Input value={item.value} onChange={e => updateAppointmentConfig(index, "value", e.target.value)} /></div>
                    <div className="space-y-2"><Label>Label</Label><Input value={item.label} onChange={e => updateAppointmentConfig(index, "label", e.target.value)} /></div>
                    <div className="space-y-2"><Label>Category</Label><Input value={item.category} onChange={e => updateAppointmentConfig(index, "category", e.target.value)} /></div>
                    <div className="space-y-2"><Label>Fee (₦)</Label><Input type="number" min={0} value={item.defaultFee} onChange={e => updateAppointmentConfig(index, "defaultFee", Number(e.target.value))} /></div>
                    <div className="space-y-2"><Label>Duration (minutes)</Label><Input type="number" min={1} value={item.durationMinutes} onChange={e => updateAppointmentConfig(index, "durationMinutes", Number(e.target.value))} /></div>
                    <div className="space-y-2"><Label>Routing</Label><Select value={item.routingTarget} onValueChange={value => updateAppointmentConfig(index, "routingTarget", value as typeof item.routingTarget)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="doctor">Doctor</SelectItem><SelectItem value="nursing">Nursing / Triage</SelectItem><SelectItem value="diagnostic_only">Diagnostic only</SelectItem></SelectContent></Select></div>
                    <div className="space-y-2"><Label>Default department</Label><Select value={item.defaultDepartmentCode ?? "none"} onValueChange={value => updateAppointmentConfig(index, "defaultDepartmentCode", value === "none" ? undefined : value)}><SelectTrigger><SelectValue placeholder="No default" /></SelectTrigger><SelectContent><SelectItem value="none">No default</SelectItem>{departments.filter(department => department.isActive).map(department => <SelectItem key={department.id} value={department.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}>{department.name}</SelectItem>)}</SelectContent></Select></div>
                    <div className="flex flex-col gap-3 pt-6"><label className="flex items-center gap-2"><Switch checked={item.bypassUpfrontPayment} onCheckedChange={value => updateAppointmentConfig(index, "bypassUpfrontPayment", value)} />Bypass upfront payment</label><label className="flex items-center gap-2"><Switch checked={item.active} onCheckedChange={value => updateAppointmentConfig(index, "active", value)} />Active</label></div>
                  </CardContent>
                </Card>
              ))}
              <Button type="submit" disabled={isSubmitting}>{isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save Appointment Types & Tariffs</Button>
            </form>
          </TabsContent>

          <TabsContent value="audit" className="space-y-4 mt-4">
            <Card>
              <CardHeader>
                <CardTitle>Audit Logs</CardTitle>
                <CardDescription>
                  Search persisted audit events by action, entity, actor, and
                  date range.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 md:grid-cols-5">
                  <div className="space-y-2">
                    <Label>Action</Label>
                    <Input
                      value={auditDraftFilters.action}
                      onChange={(event) =>
                        setAuditDraftFilters((current) => ({
                          ...current,
                          action: event.target.value,
                        }))
                      }
                      placeholder="clinical."
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Entity type</Label>
                    <Input
                      value={auditDraftFilters.entityType}
                      onChange={(event) =>
                        setAuditDraftFilters((current) => ({
                          ...current,
                          entityType: event.target.value,
                        }))
                      }
                      placeholder="visit"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Actor code</Label>
                    <Input
                      value={auditDraftFilters.actorCode}
                      onChange={(event) =>
                        setAuditDraftFilters((current) => ({
                          ...current,
                          actorCode: event.target.value,
                        }))
                      }
                      placeholder="STAFF-001"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>From</Label>
                    <Input
                      type="date"
                      value={auditDraftFilters.from}
                      onChange={(event) =>
                        setAuditDraftFilters((current) => ({
                          ...current,
                          from: event.target.value,
                        }))
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>To</Label>
                    <Input
                      type="date"
                      value={auditDraftFilters.to}
                      onChange={(event) =>
                        setAuditDraftFilters((current) => ({
                          ...current,
                          to: event.target.value,
                        }))
                      }
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={auditLoading}
                    onClick={applyAuditFilters}
                  >
                    {auditLoading && (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    )}
                    Apply Filters
                  </Button>
                  <Button
                    variant="outline"
                    disabled={auditLoading}
                    onClick={clearAuditFilters}
                  >
                    Clear
                  </Button>
                </div>

                {auditError && (
                  <div role="alert" className="space-y-2 text-destructive">
                    <p>{auditError}</p>
                    <Button
                      variant="outline"
                      disabled={auditLoading}
                      onClick={() => void loadAuditLogs()}
                    >
                      Retry
                    </Button>
                  </div>
                )}

                {auditLoading && auditLogs.length === 0 ? (
                  <PageLoading label="Loading audit logs..." />
                ) : (
                  <>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Timestamp</TableHead>
                          <TableHead>Actor</TableHead>
                          <TableHead>Action</TableHead>
                          <TableHead>Entity</TableHead>
                          <TableHead>Summary</TableHead>
                          <TableHead>Metadata</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {auditLogs.map((log) => (
                          <TableRow key={log.id}>
                            <TableCell>
                              {new Date(log.timestamp).toLocaleString()}
                            </TableCell>
                            <TableCell>
                              <p className="font-medium">
                                {log.actorName ?? "System"}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {log.actorCode ?? "—"} ·{" "}
                                {auditRoleLabel(log.actorRole)}
                              </p>
                            </TableCell>
                            <TableCell>{log.action}</TableCell>
                            <TableCell>
                              <p>{log.entityType}</p>
                              <p className="text-xs text-muted-foreground">
                                {log.entityId ?? "—"}
                              </p>
                            </TableCell>
                            <TableCell>{log.summary}</TableCell>
                            <TableCell>
                              <pre className="max-w-xs whitespace-pre-wrap text-xs">
                                {JSON.stringify(log.metadata)}
                              </pre>
                            </TableCell>
                          </TableRow>
                        ))}
                        {auditLogs.length === 0 && !auditLoading && (
                          <TableRow>
                            <TableCell
                              colSpan={6}
                              className="py-8 text-center text-muted-foreground"
                            >
                              No audit logs match the filters.
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                    <PaginationControls
                      page={auditPage}
                      pageSize={auditPageSize}
                      totalItems={auditTotal}
                      onPageChange={setAuditPage}
                    />
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      {/* Staff Search Dialog */}
      <Dialog open={staffSearchOpen} onOpenChange={setStaffSearchOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Search Staff</DialogTitle>
            <DialogDescription>
              Search for a staff member to assign as department head
            </DialogDescription>
          </DialogHeader>
          <Command className="rounded-lg border shadow-md" shouldFilter={false}>
            <CommandInput
              placeholder="Search staff by name or username..."
              value={staffSearchQuery}
              onValueChange={setStaffSearchQuery}
            />
            <CommandList>
              <CommandEmpty>
                {staffSearchQuery.trim().length < 3
                  ? "Type at least 3 characters to search."
                  : "No staff members found."}
              </CommandEmpty>
              <CommandGroup heading="Active Staff">
                {staffSearchResults.map((staffMember) => (
                  <CommandItem
                    key={staffMember.id}
                    onSelect={() =>
                      handleSelectStaff(staffMember.id, staffMember.name)
                    }
                    className="cursor-pointer"
                  >
                    {staffMember.name}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
      <Dialog open={!!editingStaff} onOpenChange={(open) => { if (!open) { setEditingStaff(null); setStaffEditPassword(""); } }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader><DialogTitle>Edit Staff User</DialogTitle><DialogDescription>Update account details and access. A new password revokes existing sessions.</DialogDescription></DialogHeader>
          {editingStaff && <form onSubmit={saveStaffEdit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label>Name</Label><Input required value={editingStaff.name} onChange={(event) => setEditingStaff({ ...editingStaff, name: event.target.value })} /></div>
              <div className="space-y-2"><Label>Username</Label><Input value={editingStaff.username} disabled /></div>
              <div className="space-y-2"><Label>Email</Label><Input required type="email" value={editingStaff.email} onChange={(event) => setEditingStaff({ ...editingStaff, email: event.target.value })} /></div>
              <div className="space-y-2"><Label>Phone</Label><Input value={editingStaff.phone ?? ""} onChange={(event) => setEditingStaff({ ...editingStaff, phone: event.target.value })} /></div>
              <div className="space-y-2"><Label>Role</Label><Select value={editingStaff.role} onValueChange={(value) => setEditingStaff({ ...editingStaff, role: value as UserRole })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["super_admin", "manager", "registration", "cash_point", "nurse", "doctor", "lab", "pharmacist", "hmo_desk", "hmo_admin", "records_officer"].map((role) => <SelectItem key={role} value={role}>{role.replaceAll("_", " ")}</SelectItem>)}</SelectContent></Select></div>
              <div className="space-y-2"><Label>Department</Label><Select value={editingStaff.departmentId ?? "none"} onValueChange={(value) => { const department = departments.find((item) => item.id === value); setEditingStaff({ ...editingStaff, departmentId: value === "none" ? undefined : value, department: department?.name }); }}><SelectTrigger><SelectValue placeholder="Select department" /></SelectTrigger><SelectContent><SelectItem value="none">No department</SelectItem>{departments.filter((item) => item.isActive).map((department) => <SelectItem key={department.id} value={department.id}>{department.name}</SelectItem>)}</SelectContent></Select></div>
              <div className="space-y-2"><Label>Status</Label><Select value={editingStaff.status} onValueChange={(value) => setEditingStaff({ ...editingStaff, status: value as ManagedStaff["status"] })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem><SelectItem value="on_leave">On leave</SelectItem></SelectContent></Select></div>
              <div className="space-y-2"><Label>Staff Code</Label><Input value={editingStaff.id} disabled /></div>
              <div className="space-y-2 sm:col-span-2"><Label>New Password (optional)</Label><Input type="password" minLength={8} maxLength={128} autoComplete="new-password" value={staffEditPassword} onChange={(event) => setStaffEditPassword(event.target.value)} placeholder="Leave blank to keep the current password" /></div>
            </div>
            <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setEditingStaff(null)}>Cancel</Button><Button disabled={isSubmitting}>{isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save User</Button></div>
          </form>}
        </DialogContent>
      </Dialog>
      <Dialog open={!!editingDepartment} onOpenChange={(open) => { if (!open) setEditingDepartment(null); }}>
        <DialogContent className="sm:max-w-lg"><DialogHeader><DialogTitle>Edit Department</DialogTitle><DialogDescription>Update the department name, code, description, and availability.</DialogDescription></DialogHeader>
          {editingDepartment && <form onSubmit={saveDepartmentEdit} className="space-y-4">
            <div className="space-y-2"><Label>Name</Label><Input required value={editingDepartment.name} onChange={(event) => setEditingDepartment({ ...editingDepartment, name: event.target.value })} /></div>
            <div className="space-y-2"><Label>Code</Label><Input maxLength={40} value={editingDepartment.code ?? ""} onChange={(event) => setEditingDepartment({ ...editingDepartment, code: event.target.value })} /></div>
            <div className="space-y-2"><Label>Description</Label><Textarea maxLength={1000} value={editingDepartment.description ?? ""} onChange={(event) => setEditingDepartment({ ...editingDepartment, description: event.target.value })} /></div>
            <div className="flex items-center justify-between"><Label htmlFor="edit-department-active">Active</Label><Switch id="edit-department-active" checked={editingDepartment.isActive} onCheckedChange={(checked) => setEditingDepartment({ ...editingDepartment, isActive: checked })} /></div>
            <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setEditingDepartment(null)}>Cancel</Button><Button disabled={isSubmitting}>{isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save Department</Button></div>
          </form>}
        </DialogContent>
      </Dialog>
      <Dialog open={!!editingHmo} onOpenChange={(open) => { if (!open) setEditingHmo(null); }}>
        <DialogContent className="sm:max-w-lg"><DialogHeader><DialogTitle>Edit HMO Provider</DialogTitle><DialogDescription>Update provider contact, coverage, tariff, and availability details.</DialogDescription></DialogHeader>
          {editingHmo && <form onSubmit={saveHmoEdit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label>Name</Label><Input required value={editingHmo.name} onChange={(event) => setEditingHmo({ ...editingHmo, name: event.target.value })} /></div>
              <div className="space-y-2"><Label>Code</Label><Input maxLength={40} value={editingHmo.code ?? ""} onChange={(event) => setEditingHmo({ ...editingHmo, code: event.target.value })} /></div>
              <div className="space-y-2"><Label>Contact Person</Label><Input required value={editingHmo.contactPerson} onChange={(event) => setEditingHmo({ ...editingHmo, contactPerson: event.target.value })} /></div>
              <div className="space-y-2"><Label>Email</Label><Input required type="email" value={editingHmo.email} onChange={(event) => setEditingHmo({ ...editingHmo, email: event.target.value })} /></div>
              <div className="space-y-2"><Label>Phone</Label><Input required value={editingHmo.phone} onChange={(event) => setEditingHmo({ ...editingHmo, phone: event.target.value })} /></div>
              <div className="space-y-2"><Label>Tariff Tier</Label><Input value={editingHmo.tariffTier ?? ""} onChange={(event) => setEditingHmo({ ...editingHmo, tariffTier: event.target.value })} /></div>
              <div className="space-y-2 sm:col-span-2"><Label>Coverage Notes</Label><Textarea maxLength={1000} value={editingHmo.coverageNotes ?? ""} onChange={(event) => setEditingHmo({ ...editingHmo, coverageNotes: event.target.value })} /></div>
            </div>
            <div className="flex items-center justify-between"><Label htmlFor="edit-hmo-active">Active</Label><Switch id="edit-hmo-active" checked={editingHmo.isActive} onCheckedChange={(checked) => setEditingHmo({ ...editingHmo, isActive: checked })} /></div>
            <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setEditingHmo(null)}>Cancel</Button><Button disabled={isSubmitting}>{isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save Provider</Button></div>
          </form>}
        </DialogContent>
      </Dialog>
      <Toaster />
    </MainLayout>
  );
}
