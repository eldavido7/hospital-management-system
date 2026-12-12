"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2, Search, X } from "lucide-react";
import AdmitPatientDialog from "@/components/admit-patient-dialog";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/use-toast";
import { useInpatientStore } from "@/lib/client/stores/inpatient-store";
import { useAuth } from "@/context/auth-context";
import { hasFeatureRole } from "@/lib/client/permissions";

const statusTabs = [
  { value: "active", label: "Active" },
  { value: "discharge_pending", label: "Discharge Pending" },
  { value: "discharged", label: "Discharged" },
  { value: "cancelled", label: "Cancelled" },
] as const;

export default function InpatientPatients() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { admissions, isLoaded, isLoading, error, load } = useInpatientStore();
  const [searchTerm, setSearchTerm] = useState("");
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState("active");
  const pageSize = 5;
  const canAdmit = hasFeatureRole(
    user?.role,
    "inpatientAdministration",
  );

  useEffect(() => {
    void load().catch((loadError) =>
      toast({
        title: "Unable to load admitted patients",
        description:
          loadError instanceof Error ? loadError.message : "Please retry.",
        variant: "destructive",
      }),
    );
  }, [load, toast]);

  const filtered = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    const statusAdmissions = admissions.filter((admission) => {
      if (statusFilter === "active") return admission.status === "admitted";
      if (statusFilter === "discharge_pending")
        return admission.status === "discharge_initiated";
      return admission.status === statusFilter;
    });
    if (!query) return statusAdmissions;
    return statusAdmissions.filter((admission) =>
      [
        admission.patientName,
        admission.patientId,
        admission.bed.number,
        admission.diagnosis,
      ].some((value) => value.toLowerCase().includes(query)),
    );
  }, [admissions, searchTerm, statusFilter]);
  const visibleAdmissions = filtered.slice(
    (page - 1) * pageSize,
    page * pageSize,
  );

  async function retryLoad() {
    try {
      await load(true);
    } catch (loadError) {
      toast({
        title: "Unable to load admitted patients",
        description:
          loadError instanceof Error ? loadError.message : "Please retry.",
        variant: "destructive",
      });
    }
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
              Admitted Patients
            </h1>
            <p className="text-muted-foreground">
              Search and open active or historical inpatient charts.
            </p>
          </div>
          {canAdmit && <AdmitPatientDialog />}
        </div>

        {error && (
          <div role="alert" className="space-y-2 text-sm text-destructive">
            <p>{error}</p>
            <Button
              variant="outline"
              disabled={isLoading}
              onClick={() => void retryLoad()}
            >
              {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {isLoading ? "Retrying..." : "Retry"}
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[250px] flex-1">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-8"
              value={searchTerm}
              onChange={(event) => {
                setSearchTerm(event.target.value);
                setPage(1);
              }}
              placeholder="Search patient, ID, bed, or diagnosis..."
            />
          </div>
          {searchTerm && (
            <Button
              variant="outline"
              onClick={() => {
                setSearchTerm("");
                setPage(1);
              }}
            >
              <X className="mr-2 h-4 w-4" />
              Clear
            </Button>
          )}
        </div>

        {isLoading && !isLoaded && (
          <p className="text-sm text-muted-foreground">
            Loading admitted patients...
          </p>
        )}

        <Tabs
          value={statusFilter}
          onValueChange={(value) => {
            setStatusFilter(value);
            setPage(1);
          }}
        >
          <TabsList className="grid w-full grid-cols-2 lg:grid-cols-4">
            {statusTabs.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {statusTabs.map((tab) => (
            <TabsContent key={tab.value} value={tab.value} className="pt-4">
              <Card>
                <CardHeader>
                  <CardTitle>
                    {tab.label} Inpatients ({filtered.length})
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Patient</TableHead>
                        <TableHead>Age / Gender</TableHead>
                        <TableHead>Bed</TableHead>
                        <TableHead>Diagnosis</TableHead>
                        <TableHead>Doctor</TableHead>
                        <TableHead>Admitted</TableHead>
                        <TableHead>Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleAdmissions.map((admission) => (
                        <TableRow key={admission.id}>
                          <TableCell>
                            <strong>{admission.patientName}</strong>
                            <p className="text-xs text-muted-foreground">
                              {admission.patientId}
                            </p>
                          </TableCell>
                          <TableCell>
                            {admission.age} / {admission.gender}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline">
                              {admission.bed.wardCode} {admission.bed.number}
                            </Badge>
                          </TableCell>
                          <TableCell>{admission.diagnosis || "—"}</TableCell>
                          <TableCell>{admission.doctor}</TableCell>
                          <TableCell>
                            {new Date(
                              admission.admittedAt,
                            ).toLocaleDateString()}
                          </TableCell>
                          <TableCell>
                            <Link href={`/inpatient/room/${admission.id}`}>
                              <Button variant="outline" size="sm">
                                Open Chart →
                              </Button>
                            </Link>
                          </TableCell>
                        </TableRow>
                      ))}
                      {isLoaded && filtered.length === 0 && !error && (
                        <TableRow>
                          <TableCell
                            colSpan={7}
                            className="py-8 text-center text-muted-foreground"
                          >
                            No {tab.label.toLowerCase()} admissions.
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                  <PaginationControls
                    page={page}
                    pageSize={pageSize}
                    totalItems={filtered.length}
                    onPageChange={setPage}
                  />
                </CardContent>
              </Card>
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </MainLayout>
  );
}
