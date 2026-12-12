"use client";

import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/components/ui/use-toast";
import { useAuth } from "@/context/auth-context";
import { InventoryProduct, usePharmacyStore } from "@/lib/client/stores/pharmacy-store";
import { ArrowLeft, Loader2, Plus, Save } from "lucide-react";
import Link from "next/link";

type VaccineForm = {
  code?: string;
  name: string;
  description: string;
  category: string;
  price: string;
  totalRequiredDoses: string;
  intervalDays: string;
  governmentProvided: boolean;
  minimumAgeYears: string;
  maximumAgeYears: string;
};

const emptyForm: VaccineForm = {
  name: "", description: "", category: "", price: "0", totalRequiredDoses: "1",
  intervalDays: "", governmentProvided: false, minimumAgeYears: "", maximumAgeYears: "",
};

export default function ManageVaccinesPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { products, loadProducts, saveProduct, deactivateProduct, receiveStock } = usePharmacyStore();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 5;
  const [form, setForm] = useState<VaccineForm>(emptyForm);
  const [batchProduct, setBatchProduct] = useState("");
  const [batchNumber, setBatchNumber] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [batchQuantity, setBatchQuantity] = useState("1");
  const [batchReason, setBatchReason] = useState("");
  const [submittingProduct, setSubmittingProduct] = useState(false);
  const [receivingBatch, setReceivingBatch] = useState(false);
  const [deactivatingProductId, setDeactivatingProductId] = useState<string | null>(null);
  const [deactivateDialogOpen, setDeactivateDialogOpen] = useState(false);
  const [deactivateCode, setDeactivateCode] = useState("");
  const vaccines = useMemo(() => products.filter((item) => item.type === "vaccine"), [products]);
  const canManage = ["manager", "super_admin", "pharmacist", "registration"].includes(user?.role ?? "");
  const canReceive = ["manager", "super_admin", "pharmacist"].includes(user?.role ?? "");
  const filtered = vaccines.filter((item) => `${item.name} ${item.id} ${item.category}`.toLowerCase().includes(query.toLowerCase()));
  const visibleVaccines = filtered.slice((page - 1) * pageSize, page * pageSize);

  useEffect(() => {
    void loadProducts("vaccine").catch((error) => toast({ title: "Unable to load vaccines", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" }));
  }, [loadProducts, toast]);

  function edit(product: InventoryProduct) {
    setForm({
      code: product.id,
      name: product.name,
      description: product.description,
      category: product.category,
      price: String(product.price),
      totalRequiredDoses: String(product.totalRequiredDoses ?? 1),
      intervalDays: product.intervalDays ? String(product.intervalDays) : "",
      governmentProvided: product.governmentProvided,
      minimumAgeYears: product.minimumAgeYears === undefined ? "" : String(product.minimumAgeYears),
      maximumAgeYears: product.maximumAgeYears === undefined ? "" : String(product.maximumAgeYears),
    });
  }

  async function submitProduct(event: React.FormEvent) {
    event.preventDefault();
    setSubmittingProduct(true);
    try {
      await saveProduct({
        code: form.code,
        type: "vaccine",
        name: form.name,
        description: form.description,
        category: form.category,
        dosage: "",
        form: "vaccine",
        price: Number(form.price),
        totalRequiredDoses: Number(form.totalRequiredDoses),
        intervalDays: form.intervalDays ? Number(form.intervalDays) : undefined,
        governmentProvided: form.governmentProvided,
        minimumAgeYears: form.minimumAgeYears ? Number(form.minimumAgeYears) : undefined,
        maximumAgeYears: form.maximumAgeYears ? Number(form.maximumAgeYears) : undefined,
      });
      toast({ title: form.code ? "Vaccine updated" : "Vaccine added" });
      setForm(emptyForm);
      await loadProducts("vaccine", true);
    } catch (error) {
      toast({ title: "Unable to save vaccine", description: error instanceof Error ? error.message : "Review the vaccine details.", variant: "destructive" });
    } finally {
      setSubmittingProduct(false);
    }
  }

  async function receive(event: React.FormEvent) {
    event.preventDefault();
    setReceivingBatch(true);
    try {
      await receiveStock({ productCode: batchProduct, batchNumber, expiresAt: expiresAt || undefined, quantity: Number(batchQuantity), reason: batchReason });
      toast({ title: "Vaccine batch received", description: `${batchQuantity} doses added to stock.` });
      setBatchNumber("");
      setBatchQuantity("1");
      setBatchReason("");
      await loadProducts("vaccine", true);
    } catch (error) {
      toast({ title: "Unable to receive batch", description: error instanceof Error ? error.message : "Review batch details.", variant: "destructive" });
    } finally {
      setReceivingBatch(false);
    }
  }

  async function deactivate(code: string) {
    setDeactivateCode(code);
    setDeactivateDialogOpen(true);
  }

  async function submitDeactivate() {
    if (!deactivateCode) return;
    setDeactivatingProductId(deactivateCode);
    try {
      await deactivateProduct(deactivateCode);
      await loadProducts("vaccine", true);
      toast({ title: "Vaccine deactivated" });
      setDeactivateDialogOpen(false);
    } catch (error) {
      toast({ title: "Unable to deactivate vaccine", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    } finally {
      setDeactivatingProductId(null);
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-2"><div><h1 className="text-3xl font-bold tracking-tight">Vaccine Catalog</h1><p className="text-muted-foreground">Manage vaccine rules and dated batch stock.</p></div><Button variant="outline" asChild><Link href="/vaccinations"><ArrowLeft className="mr-2 h-4 w-4" /> Vaccination Center</Link></Button></div>
        <div className="grid gap-6 lg:grid-cols-2">
          {canManage && <Card><CardHeader><CardTitle>{form.code ? "Edit vaccine" : "Add vaccine"}</CardTitle><CardDescription>Eligibility limits and series rules are enforced by the server.</CardDescription></CardHeader><CardContent>
            <form onSubmit={submitProduct}>
              <fieldset disabled={submittingProduct} className="grid gap-3 sm:grid-cols-2">
              <Label className="sm:col-span-2">Name<Input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Label>
              <Label>Category / type<Input required value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} /></Label>
              <Label>Price per dose (₦)<Input required type="number" min="0" step="0.01" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} /></Label>
              <Label>Required doses<Input required type="number" min="1" step="1" value={form.totalRequiredDoses} onChange={(event) => setForm({ ...form, totalRequiredDoses: event.target.value })} /></Label>
              <Label>Interval (days)<Input type="number" min="1" step="1" value={form.intervalDays} onChange={(event) => setForm({ ...form, intervalDays: event.target.value })} /></Label>
              <Label>Minimum age (years)<Input type="number" min="0" step="1" value={form.minimumAgeYears} onChange={(event) => setForm({ ...form, minimumAgeYears: event.target.value })} /></Label>
              <Label>Maximum age (years)<Input type="number" min="0" step="1" value={form.maximumAgeYears} onChange={(event) => setForm({ ...form, maximumAgeYears: event.target.value })} /></Label>
              <Label className="sm:col-span-2">Description<Input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></Label>
              <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.governmentProvided} onChange={(event) => setForm({ ...form, governmentProvided: event.target.checked })} /> Government-provided (no patient charge)</label>
              <div className="flex gap-2 sm:col-span-2"><Button type="submit" disabled={submittingProduct}>{submittingProduct ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}{submittingProduct ? "Saving..." : "Save vaccine"}</Button>{form.code && <Button type="button" variant="outline" onClick={() => setForm(emptyForm)}>New vaccine</Button>}</div>
              </fieldset>
            </form>
          </CardContent></Card>}
          {canReceive && <Card><CardHeader><CardTitle>Receive a batch</CardTitle><CardDescription>Batch and expiry tracking is required. Stock is reserved using first-expiring-first-out order.</CardDescription></CardHeader><CardContent>
            <form onSubmit={receive}>
              <fieldset disabled={receivingBatch} className="grid gap-3 sm:grid-cols-2">
              <Label className="sm:col-span-2">Vaccine</Label>
              <select aria-label="Vaccine" className="h-10 rounded-md border bg-background px-3 sm:col-span-2" required value={batchProduct} onChange={(event) => setBatchProduct(event.target.value)}><option value="">Select vaccine</option>{vaccines.filter((item) => item.active).map((item) => <option key={item.id} value={item.id}>{item.name} ({item.id})</option>)}</select>
              <Label>Batch number<Input required value={batchNumber} onChange={(event) => setBatchNumber(event.target.value)} /></Label>
              <Label>Expiry date<Input type="date" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} /></Label>
              <Label>Quantity<input required type="number" min="0.001" step="0.001" className="mt-1 h-10 w-full rounded-md border bg-background px-3" value={batchQuantity} onChange={(event) => setBatchQuantity(event.target.value)} /></Label>
              <Label>Reason<Input required value={batchReason} onChange={(event) => setBatchReason(event.target.value)} /></Label>
              <Button type="submit" disabled={receivingBatch} className="sm:col-span-2">{receivingBatch ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}{receivingBatch ? "Receiving..." : "Receive stock"}</Button>
              </fieldset>
            </form>
          </CardContent></Card>}
        </div>
        <Card><CardHeader><CardTitle>Vaccines</CardTitle><CardDescription>Catalog entries cannot be removed if historical records reference them; deactivate instead.</CardDescription></CardHeader><CardContent className="space-y-4">
          <Input placeholder="Search vaccines..." value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} />
          <div className="space-y-3">{visibleVaccines.map((product) => <article key={product.id} className="rounded-lg border p-4">
            <div className="flex flex-wrap justify-between gap-2"><div><h2 className="font-semibold">{product.name} <span className="text-sm font-normal text-muted-foreground">({product.id})</span></h2><p className="text-sm text-muted-foreground">{product.category} · {product.totalRequiredDoses} dose(s){product.intervalDays ? `, ${product.intervalDays}-day interval` : ""} · ₦{product.price.toLocaleString()} {product.governmentProvided ? "· Government provided" : ""}</p><p className="text-sm">Available {product.available} · reserved {product.reserved} · on hand {product.stock}</p></div><div className="flex items-start gap-2"><Badge variant={product.active ? "secondary" : "outline"}>{product.active ? "Active" : "Inactive"}</Badge>{canManage && <Button size="sm" variant="outline" disabled={deactivatingProductId !== null} onClick={() => edit(product)}>Edit</Button>}{canManage && product.active && <Button size="sm" variant="destructive" disabled={deactivatingProductId !== null} onClick={() => void deactivate(product.id)}>{deactivatingProductId === product.id && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{deactivatingProductId === product.id ? "Deactivating..." : "Deactivate"}</Button>}</div></div>
            <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">{product.batches.map((batch) => <span key={batch.id} className="rounded bg-muted px-2 py-1">{batch.batchNumber}: {batch.quantityOnHand} (reserved {batch.reserved}) · expires {batch.expiresAt ?? "not set"}</span>)}</div>
          </article>)}{filtered.length === 0 && <p className="py-6 text-center text-muted-foreground">No vaccines found.</p>}</div>
          <PaginationControls page={page} pageSize={pageSize} totalItems={filtered.length} onPageChange={setPage} />
        </CardContent></Card>
      </div>
      <Dialog open={deactivateDialogOpen} onOpenChange={setDeactivateDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Deactivate Vaccine</DialogTitle>
            <DialogDescription>
              Deactivate {deactivateCode}? It will no longer be available for
              new appointments.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={Boolean(deactivatingProductId)} onClick={() => setDeactivateDialogOpen(false)}>Cancel</Button>
            <Button variant="destructive" disabled={Boolean(deactivatingProductId)} onClick={() => void submitDeactivate()}>
              {deactivatingProductId && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Deactivate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </MainLayout>
  );
}
