"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2, Plus } from "lucide-react";
import { MainLayout } from "@/components/layout/main-layout";
import { PageLoading } from "@/components/ui/page-loading";
import { Badge } from "@/components/ui/badge";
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
import { useToast } from "@/components/ui/use-toast";
import { useAuth } from "@/context/auth-context";
import { useInpatientStore } from "@/lib/client/stores/inpatient-store";
import { hasFeatureRole } from "@/lib/client/permissions";

export default function WardAdministrationPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const {
    admissions,
    wards,
    isLoaded,
    isLoading,
    error,
    load,
    createWard,
    updateWard,
    createBed,
    updateBed,
  } = useInpatientStore();
  const [createWardOpen, setCreateWardOpen] = useState(false);
  const [addBedOpen, setAddBedOpen] = useState(false);
  const [editDepositWardId, setEditDepositWardId] = useState<string | null>(
    null,
  );
  const [editRateBedId, setEditRateBedId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [wardForm, setWardForm] = useState({
    name: "",
    code: "",
    location: "",
    tier: "general",
    depositAmount: "0",
  });
  const [bedForm, setBedForm] = useState({
    wardId: "",
    bedNumber: "",
    type: "Standard",
    dailyRate: "5000",
    status: "available" as "available" | "maintenance" | "cleaning",
  });
  const [depositAmount, setDepositAmount] = useState("");
  const [dailyRate, setDailyRate] = useState("");

  useEffect(() => {
    void load().catch((loadError) =>
      toast({
        title: "Unable to load ward administration",
        description:
          loadError instanceof Error ? loadError.message : "Please retry.",
        variant: "destructive",
      }),
    );
  }, [load, toast]);

  const activeAdmissions = useMemo(
    () =>
      admissions.filter(
        (admission) =>
          admission.status === "admitted" ||
          admission.status === "discharge_initiated",
      ),
    [admissions],
  );
  const canManage = hasFeatureRole(
    user?.role,
    "inpatientAdministration",
  );
  const selectedDepositWard = wards.find(
    (ward) => ward.id === editDepositWardId,
  );
  const selectedRateBed = wards
    .flatMap((ward) => ward.beds)
    .find((bed) => bed.id === editRateBedId);

  async function submitCreateWard() {
    setPending(true);
    try {
      await createWard({
        name: wardForm.name.trim(),
        code: wardForm.code.trim(),
        location: wardForm.location.trim() || undefined,
        tier: wardForm.tier.trim(),
        depositAmount: Number(wardForm.depositAmount),
      });
      toast({ title: "Ward created" });
      setCreateWardOpen(false);
      setWardForm({
        name: "",
        code: "",
        location: "",
        tier: "general",
        depositAmount: "0",
      });
    } catch (error) {
      toast({
        title: "Unable to create ward",
        description:
          error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPending(false);
    }
  }

  async function submitAddBed() {
    setPending(true);
    try {
      await createBed({
        wardId: bedForm.wardId,
        bedNumber: bedForm.bedNumber.trim(),
        type: bedForm.type.trim(),
        dailyRate: Number(bedForm.dailyRate),
        status: bedForm.status,
      });
      toast({ title: "Bed added" });
      setAddBedOpen(false);
      setBedForm({
        wardId: "",
        bedNumber: "",
        type: "Standard",
        dailyRate: "5000",
        status: "available",
      });
    } catch (error) {
      toast({
        title: "Unable to add bed",
        description:
          error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPending(false);
    }
  }

  async function submitDeposit() {
    if (!selectedDepositWard) return;
    setPending(true);
    try {
      await updateWard(selectedDepositWard.id, {
        depositAmount: Number(depositAmount),
      });
      toast({ title: "Ward deposit updated" });
      setEditDepositWardId(null);
    } catch (error) {
      toast({
        title: "Unable to update ward deposit",
        description:
          error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPending(false);
    }
  }

  async function submitRate() {
    if (!selectedRateBed) return;
    setPending(true);
    try {
      await updateBed(selectedRateBed.id, {
        dailyRate: Number(dailyRate),
      });
      toast({ title: "Bed rate updated" });
      setEditRateBedId(null);
    } catch (error) {
      toast({
        title: "Unable to update bed rate",
        description:
          error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPending(false);
    }
  }

  async function updateStatus(
    bedId: string,
    status: "available" | "maintenance" | "cleaning",
  ) {
    setPending(true);
    try {
      await updateBed(bedId, { status });
      toast({ title: "Bed status updated" });
    } catch (error) {
      toast({
        title: "Unable to update bed status",
        description:
          error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setPending(false);
    }
  }

  if (!canManage) {
    return (
      <MainLayout>
        <Card>
          <CardContent className="py-10 text-center">
            <p className="font-medium">Ward administration is restricted.</p>
            <Link
              href="/inpatient"
              className="mt-3 inline-flex items-center text-sm text-primary"
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to Inpatient Dashboard
            </Link>
          </CardContent>
        </Card>
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link
              href="/inpatient"
              className="mb-2 inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to Inpatient Dashboard
            </Link>
            <h1 className="text-3xl font-bold tracking-tight">
              Ward &amp; Bed Administration
            </h1>
            <p className="text-muted-foreground">
              Configure wards, bed rates, deposits, and unoccupied bed status.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Dialog open={createWardOpen} onOpenChange={setCreateWardOpen}>
              <DialogTrigger asChild>
                <Button>
                  <Plus className="mr-2 h-4 w-4" />
                  Create Ward
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Create ward</DialogTitle>
                  <DialogDescription>
                    Add a ward and its default admission deposit.
                  </DialogDescription>
                </DialogHeader>
                <div className="grid gap-3 py-2">
                  <div className="space-y-2">
                    <Label>Ward name</Label>
                    <Input
                      value={wardForm.name}
                      onChange={(event) =>
                        setWardForm((current) => ({
                          ...current,
                          name: event.target.value,
                        }))
                      }
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label>Code</Label>
                      <Input
                        value={wardForm.code}
                        onChange={(event) =>
                          setWardForm((current) => ({
                            ...current,
                            code: event.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Tier</Label>
                      <Input
                        value={wardForm.tier}
                        onChange={(event) =>
                          setWardForm((current) => ({
                            ...current,
                            tier: event.target.value,
                          }))
                        }
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>Location</Label>
                    <Input
                      value={wardForm.location}
                      onChange={(event) =>
                        setWardForm((current) => ({
                          ...current,
                          location: event.target.value,
                        }))
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Default deposit (₦)</Label>
                    <Input
                      type="number"
                      min="0"
                      value={wardForm.depositAmount}
                      onChange={(event) =>
                        setWardForm((current) => ({
                          ...current,
                          depositAmount: event.target.value,
                        }))
                      }
                    />
                  </div>
                </div>
                <DialogFooter>
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() => setCreateWardOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    disabled={
                      pending ||
                      !wardForm.name.trim() ||
                      !wardForm.code.trim()
                    }
                    onClick={() => void submitCreateWard()}
                  >
                    {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Create Ward
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <Dialog open={addBedOpen} onOpenChange={setAddBedOpen}>
              <DialogTrigger asChild>
                <Button variant="outline">
                  <Plus className="mr-2 h-4 w-4" />
                  Add Bed
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Add bed</DialogTitle>
                  <DialogDescription>
                    Add a bed to an existing ward.
                  </DialogDescription>
                </DialogHeader>
                <div className="grid gap-3 py-2">
                  <div className="space-y-2">
                    <Label>Ward</Label>
                    <Select
                      value={bedForm.wardId}
                      onValueChange={(value) =>
                        setBedForm((current) => ({
                          ...current,
                          wardId: value,
                        }))
                      }
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Select ward" />
                      </SelectTrigger>
                      <SelectContent>
                        {wards.map((ward) => (
                          <SelectItem key={ward.id} value={ward.id}>
                            {ward.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label>Bed number</Label>
                      <Input
                        value={bedForm.bedNumber}
                        onChange={(event) =>
                          setBedForm((current) => ({
                            ...current,
                            bedNumber: event.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Type</Label>
                      <Input
                        value={bedForm.type}
                        onChange={(event) =>
                          setBedForm((current) => ({
                            ...current,
                            type: event.target.value,
                          }))
                        }
                      />
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label>Daily rate (₦)</Label>
                      <Input
                        type="number"
                        min="0"
                        value={bedForm.dailyRate}
                        onChange={(event) =>
                          setBedForm((current) => ({
                            ...current,
                            dailyRate: event.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Status</Label>
                      <Select
                        value={bedForm.status}
                        onValueChange={(value) =>
                          setBedForm((current) => ({
                            ...current,
                            status: value as typeof current.status,
                          }))
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="available">Available</SelectItem>
                          <SelectItem value="cleaning">Cleaning</SelectItem>
                          <SelectItem value="maintenance">
                            Maintenance
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
                <DialogFooter>
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() => setAddBedOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    disabled={
                      pending ||
                      !bedForm.wardId ||
                      !bedForm.bedNumber.trim()
                    }
                    onClick={() => void submitAddBed()}
                  >
                    {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Add Bed
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        {error && (
          <div role="alert" className="text-sm text-destructive">
            {error}
          </div>
        )}
        {!isLoaded && !error && (
          <PageLoading label="Loading ward administration..." />
        )}

        <div className="space-y-4">
          {wards.map((ward) => (
            <Card key={ward.id}>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <CardTitle>
                      {ward.name} · {ward.code}
                    </CardTitle>
                    <CardDescription>
                      {ward.tier} · {ward.location || "No location"} · default
                      deposit ₦{ward.depositAmount.toLocaleString()}
                    </CardDescription>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setEditDepositWardId(ward.id);
                      setDepositAmount(String(ward.depositAmount));
                    }}
                  >
                    Edit Deposit
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Bed</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Daily Rate</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {ward.beds.map((bed) => {
                      const occupant = activeAdmissions.find(
                        (admission) => admission.bed.id === bed.id,
                      );
                      return (
                        <TableRow key={bed.id}>
                          <TableCell className="font-medium">
                            Bed {bed.number}
                          </TableCell>
                          <TableCell>{bed.type}</TableCell>
                          <TableCell>
                            ₦{bed.dailyRate.toLocaleString()} / day
                          </TableCell>
                          <TableCell>
                            {bed.status === "occupied" ? (
                              occupant ? (
                                <Link href={`/inpatient/room/${occupant.id}`}>
                                  <Badge>
                                    Occupied ({occupant.patientName})
                                  </Badge>
                                </Link>
                              ) : (
                                <Badge>Occupied</Badge>
                              )
                            ) : (
                              <Select
                                value={bed.status}
                                disabled={pending}
                                onValueChange={(status) =>
                                  void updateStatus(
                                    bed.id,
                                    status as
                                      | "available"
                                      | "maintenance"
                                      | "cleaning",
                                  )
                                }
                              >
                                <SelectTrigger className="h-8 w-36">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="available">
                                    Available
                                  </SelectItem>
                                  <SelectItem value="cleaning">
                                    Cleaning
                                  </SelectItem>
                                  <SelectItem value="maintenance">
                                    Maintenance
                                  </SelectItem>
                                </SelectContent>
                              </Select>
                            )}
                          </TableCell>
                          <TableCell>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setEditRateBedId(bed.id);
                                setDailyRate(String(bed.dailyRate));
                              }}
                            >
                              Edit Rate
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {ward.beds.length === 0 && (
                      <TableRow>
                        <TableCell
                          colSpan={5}
                          className="py-6 text-center text-muted-foreground"
                        >
                          No beds configured for this ward.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          ))}
          {isLoaded && wards.length === 0 && (
            <p className="py-8 text-center text-muted-foreground">
              No wards configured.
            </p>
          )}
        </div>

        <Dialog
          open={Boolean(selectedDepositWard)}
          onOpenChange={(open) => {
            if (!open) setEditDepositWardId(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Edit ward deposit</DialogTitle>
              <DialogDescription>
                {selectedDepositWard?.name}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 py-2">
              <Label>Default admission deposit (₦)</Label>
              <Input
                type="number"
                min="0"
                value={depositAmount}
                onChange={(event) => setDepositAmount(event.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                disabled={pending}
                onClick={() => setEditDepositWardId(null)}
              >
                Cancel
              </Button>
              <Button
                disabled={pending || !depositAmount.trim()}
                onClick={() => void submitDeposit()}
              >
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save Deposit
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog
          open={Boolean(selectedRateBed)}
          onOpenChange={(open) => {
            if (!open) setEditRateBedId(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Edit bed rate</DialogTitle>
              <DialogDescription>
                Bed {selectedRateBed?.number}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 py-2">
              <Label>Daily rate (₦)</Label>
              <Input
                type="number"
                min="0"
                value={dailyRate}
                onChange={(event) => setDailyRate(event.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                disabled={pending}
                onClick={() => setEditRateBedId(null)}
              >
                Cancel
              </Button>
              <Button
                disabled={pending || !dailyRate.trim()}
                onClick={() => void submitRate()}
              >
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save Rate
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </MainLayout>
  );
}
