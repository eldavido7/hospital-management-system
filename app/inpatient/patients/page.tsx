"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/use-toast";
import { useInpatientStore } from "@/lib/client/stores/inpatient-store";
import { Loader2, Search } from "lucide-react";
import AdmitPatientDialog from "@/components/admit-patient-dialog";

export default function InpatientPatients() {
  const { toast } = useToast();
  const { admissions, isLoaded, isLoading, error, load } = useInpatientStore();
  const [searchTerm, setSearchTerm] = useState("");
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState("active");
  const pageSize = 5;

  useEffect(() => {
    void load().catch((loadError) => toast({
      title: "Unable to load admitted patients",
      description: loadError instanceof Error ? loadError.message : "Please retry.",
      variant: "destructive",
    }));
  }, [load, toast]);

  const filtered = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    const statusAdmissions = admissions.filter((admission) => {
      if (statusFilter === "active") return admission.status === "admitted";
      if (statusFilter === "discharge_pending") return admission.status === "discharge_initiated";
      return admission.status === statusFilter;
    });
    if (!query) return statusAdmissions;
    return statusAdmissions.filter((admission) =>
      [admission.patientName, admission.patientId, admission.bed.number, admission.diagnosis]
        .some((value) => value.toLowerCase().includes(query)),
    );
  }, [admissions, searchTerm, statusFilter]);
  const visibleAdmissions = filtered.slice((page - 1) * pageSize, page * pageSize);

  async function retryLoad() {
    try {
      await load(true);
    } catch (loadError) {
      toast({
        title: "Unable to load admitted patients",
        description: loadError instanceof Error ? loadError.message : "Please retry.",
        variant: "destructive",
      });
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">Admitted Patients</h1>
          <AdmitPatientDialog />
          <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4" /><Input className="w-[250px] pl-8" value={searchTerm} onChange={(event) => { setSearchTerm(event.target.value); setPage(1); }} placeholder="Search patients..." /></div>
        </div>
        {error && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{error}</p><Button variant="outline" disabled={isLoading} onClick={() => void retryLoad()}>{isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isLoading ? "Retrying..." : "Retry"}</Button></div>}
        {isLoading && !isLoaded && <p className="text-sm text-muted-foreground">Loading admitted patients...</p>}
        <Tabs value={statusFilter} onValueChange={(value) => { setStatusFilter(value); setPage(1); }}>
          <TabsList className="grid w-full grid-cols-4">
            <TabsTrigger value="active">Active</TabsTrigger>
            <TabsTrigger value="discharge_pending">Discharge Pending</TabsTrigger>
            <TabsTrigger value="discharged">Discharged</TabsTrigger>
            <TabsTrigger value="cancelled">Cancelled</TabsTrigger>
          </TabsList>
          {["active", "discharge_pending", "discharged", "cancelled"].map((tab) => (
            <TabsContent key={tab} value={tab}>
        <Card>
          <CardHeader><CardTitle>Current Inpatients ({filtered.length})</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader><TableRow><TableHead>Patient Name</TableHead><TableHead>Age/Gender</TableHead><TableHead>Bed</TableHead><TableHead>Diagnosis</TableHead><TableHead>Doctor</TableHead><TableHead>Admission Date</TableHead><TableHead>Actions</TableHead></TableRow></TableHeader>
              <TableBody>
                {visibleAdmissions.map((admission) => (
                  <TableRow key={admission.id}>
                    <TableCell className="font-medium">{admission.patientName}</TableCell>
                    <TableCell>{admission.age} / {admission.gender}</TableCell>
                    <TableCell><Badge variant="outline">{admission.bed.wardCode} {admission.bed.number}</Badge></TableCell>
                    <TableCell>{admission.diagnosis || "—"}</TableCell>
                    <TableCell>{admission.doctor}</TableCell>
                    <TableCell>{new Date(admission.admittedAt).toLocaleDateString()}</TableCell>
                    <TableCell><Link href={`/inpatient/room/${admission.id}`}><Button variant="outline" size="sm">{admission.status === "discharged" || admission.status === "cancelled" ? "View history" : "View admission"}</Button></Link></TableCell>
                  </TableRow>
                ))}
                {isLoaded && filtered.length === 0 && !error && <TableRow><TableCell colSpan={7} className="py-6 text-center text-muted-foreground">No active admissions.</TableCell></TableRow>}
              </TableBody>
            </Table>
            <PaginationControls page={page} pageSize={pageSize} totalItems={filtered.length} onPageChange={setPage} />
          </CardContent>
        </Card>
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </MainLayout>
  );
}
