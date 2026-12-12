"use client";

import type React from "react";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { MainLayout } from "@/components/layout/main-layout";
import { PaginationControls } from "@/components/pagination-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/use-toast";
import { useAuth } from "@/context/auth-context";
import { usePharmacyStore } from "@/lib/client/stores/pharmacy-store";
import { ArrowLeft, Loader2, PackagePlus, Save } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type Props = { type: "medicine" | "consumable"; title: string };
type ProductForm = { code?: string; name: string; description: string; category: string; dosage: string; form: string; price: string; requiresWaterForInjection: boolean };

export function InventoryCatalog({ type, title }: Props) {
  const { toast } = useToast();
  const { user } = useAuth();
  const { products, loadProducts, saveProduct, deactivateProduct, receiveStock, adjustStock, isLoading } = usePharmacyStore();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 5;
  const [form, setForm] = useState<ProductForm>({ name: "", description: "", category: "", dosage: "", form: "tablet", price: "0", requiresWaterForInjection: false });
  const [receive, setReceive] = useState({ code: "", batchNumber: "", expiresAt: "", quantity: "1", reason: "" });
  const [adjust, setAdjust] = useState({ code: "", batchNumber: "", type: "wastage" as "return" | "wastage" | "adjustment", quantity: "1", reason: "" });
  const [pendingForm, setPendingForm] = useState<"product" | "receive" | "adjust" | null>(null);
  const [deactivatingProductId, setDeactivatingProductId] = useState<string | null>(null);
  const [deactivateDialogOpen, setDeactivateDialogOpen] = useState(false);
  const [deactivateCode, setDeactivateCode] = useState("");
  const inventory = useMemo(() => products.filter((item) => item.type === type), [products, type]);
  const filtered = inventory.filter((item) => `${item.name} ${item.id} ${item.category} ${item.dosage}`.toLowerCase().includes(query.toLowerCase()));
  const visibleProducts = filtered.slice((page - 1) * pageSize, page * pageSize);
  const canAdjust = user?.role === "manager" || user?.role === "super_admin";
  const canManage = ["manager", "super_admin", "pharmacist", "registration"].includes(user?.role ?? "");
  const canReceive = ["manager", "super_admin", "pharmacist"].includes(user?.role ?? "");

  useEffect(() => {
    void loadProducts(type).catch((error) => toast({ title: "Unable to load inventory", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" }));
  }, [loadProducts, toast, type]);

  async function submitProduct(event: React.FormEvent) {
    event.preventDefault();
    setPendingForm("product");
    try {
      await saveProduct({ code: form.code, type, name: form.name, description: form.description, category: form.category, dosage: form.dosage, form: form.form, price: Number(form.price), requiresWaterForInjection: form.requiresWaterForInjection });
      toast({ title: form.code ? "Product updated" : "Product added" });
      setForm({ name: "", description: "", category: "", dosage: "", form: "tablet", price: "0", requiresWaterForInjection: false });
      await loadProducts(type, true);
    } catch (error) {
      toast({ title: "Unable to save product", description: error instanceof Error ? error.message : "Review product details.", variant: "destructive" });
    } finally {
      setPendingForm(null);
    }
  }

  async function receiveBatch(event: React.FormEvent) {
    event.preventDefault();
    setPendingForm("receive");
    try {
      await receiveStock({ productCode: receive.code, batchNumber: receive.batchNumber, expiresAt: receive.expiresAt || undefined, quantity: Number(receive.quantity), reason: receive.reason });
      toast({ title: "Stock received" });
      setReceive({ ...receive, batchNumber: "", quantity: "1", reason: "" });
      await loadProducts(type, true);
    } catch (error) {
      toast({ title: "Unable to receive stock", description: error instanceof Error ? error.message : "Review the batch details.", variant: "destructive" });
    } finally {
      setPendingForm(null);
    }
  }

  async function adjustBatch(event: React.FormEvent) {
    event.preventDefault();
    setPendingForm("adjust");
    try {
      await adjustStock({ productCode: adjust.code, batchNumber: adjust.batchNumber, type: adjust.type, quantity: Number(adjust.quantity), reason: adjust.reason });
      toast({ title: "Stock adjustment recorded" });
      setAdjust({ ...adjust, quantity: "1", reason: "" });
      await loadProducts(type, true);
    } catch (error) {
      toast({ title: "Unable to adjust stock", description: error instanceof Error ? error.message : "Review the adjustment.", variant: "destructive" });
    } finally {
      setPendingForm(null);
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
      await loadProducts(type, true);
      toast({ title: "Product deactivated" });
      setDeactivateDialogOpen(false);
    } catch (error) {
      toast({ title: "Unable to deactivate product", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
    } finally {
      setDeactivatingProductId(null);
    }
  }

  const selectedProduct = inventory.find((item) => item.id === receive.code);

  return <MainLayout>
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-3xl font-bold tracking-tight">{title}</h1><p className="text-muted-foreground">Shared batch-tracked inventory; new stock is received by batch, not by editing aggregate counts.</p></div><Button variant="outline" asChild><Link href="/pharmacy"><ArrowLeft className="mr-2 h-4 w-4" /> Pharmacy</Link></Button></div>
      <div className="grid gap-6 lg:grid-cols-2">
        {canManage && <Card><CardHeader><CardTitle>{form.code ? "Edit product" : "Add product"}</CardTitle><CardDescription>Changing product type after creation is not permitted.</CardDescription></CardHeader><CardContent><form onSubmit={submitProduct}><fieldset disabled={isLoading || pendingForm !== null} className="grid gap-3 border-0 p-0 sm:grid-cols-2">
          <Label className="sm:col-span-2">Name<Input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Label>
          <Label>Category<Input value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} /></Label>
          <Label>Price (₦)<Input required type="number" min="0" step="0.01" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} /></Label>
          <Label>Dosage<Input value={form.dosage} onChange={(event) => setForm({ ...form, dosage: event.target.value })} /></Label>
          <Label>Form<Input required value={form.form} onChange={(event) => setForm({ ...form, form: event.target.value, requiresWaterForInjection: event.target.value.toLowerCase() === "injection" && form.requiresWaterForInjection })} /></Label>
          <Label className="sm:col-span-2">Description<Input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></Label>
          {type === "medicine" && form.form.toLowerCase() === "injection" && <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.requiresWaterForInjection} onChange={(event) => setForm({ ...form, requiresWaterForInjection: event.target.checked })} /> Requires Water for Injection for reconstitution</label>}
          <div className="flex gap-2 sm:col-span-2"><Button type="submit" disabled={isLoading || pendingForm !== null}>{pendingForm === "product" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}{pendingForm === "product" ? "Saving..." : "Save product"}</Button>{form.code && <Button type="button" variant="outline" onClick={() => setForm({ name: "", description: "", category: "", dosage: "", form: "tablet", price: "0", requiresWaterForInjection: false })}>New product</Button>}</div>
        </fieldset></form></CardContent></Card>}
        {canReceive && <Card><CardHeader><CardTitle>Receive stock</CardTitle><CardDescription>Create or add to an existing product batch. Expired stock cannot be received.</CardDescription></CardHeader><CardContent><form onSubmit={receiveBatch}><fieldset disabled={isLoading || pendingForm !== null} className="grid gap-3 border-0 p-0 sm:grid-cols-2">
          <Label className="sm:col-span-2">Product<Select value={receive.code} onValueChange={(code) => setReceive({ ...receive, code, batchNumber: "" })}><SelectTrigger><SelectValue placeholder="Select product" /></SelectTrigger><SelectContent>{inventory.filter((item) => item.active).map((item) => <SelectItem key={item.id} value={item.id}>{item.name} ({item.id})</SelectItem>)}</SelectContent></Select></Label>
          <Label>Batch number<Input required value={receive.batchNumber} onChange={(event) => setReceive({ ...receive, batchNumber: event.target.value })} /></Label>
          <Label>Expiry date<Input type="date" value={receive.expiresAt} onChange={(event) => setReceive({ ...receive, expiresAt: event.target.value })} /></Label>
          <Label>Quantity<Input required type="number" min="0.001" step="0.001" value={receive.quantity} onChange={(event) => setReceive({ ...receive, quantity: event.target.value })} /></Label>
          <Label>Reason<Input required value={receive.reason} onChange={(event) => setReceive({ ...receive, reason: event.target.value })} /></Label>
          {selectedProduct && <p className="text-sm text-muted-foreground sm:col-span-2">Current on-hand: {selectedProduct.stock}; available: {selectedProduct.available}.</p>}
          <Button type="submit" disabled={isLoading || pendingForm !== null || !receive.code} className="sm:col-span-2">{pendingForm === "receive" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PackagePlus className="mr-2 h-4 w-4" />}{pendingForm === "receive" ? "Receiving..." : "Receive batch"}</Button>
        </fieldset></form></CardContent></Card>}
      </div>
      {canAdjust && <Card><CardHeader><CardTitle>Return, wastage, or correction</CardTitle><CardDescription>Only managers can adjust stock. Returns and wastage use positive quantities; corrections may be positive or negative.</CardDescription></CardHeader><CardContent><form onSubmit={adjustBatch}><fieldset disabled={isLoading || pendingForm !== null} className="grid gap-3 border-0 p-0 sm:grid-cols-5">
        <Label>Product<Select value={adjust.code} onValueChange={(code) => setAdjust({ ...adjust, code, batchNumber: "" })}><SelectTrigger><SelectValue placeholder="Product" /></SelectTrigger><SelectContent>{inventory.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent></Select></Label>
        <Label>Batch<Select value={adjust.batchNumber} onValueChange={(batchNumber) => setAdjust({ ...adjust, batchNumber })}><SelectTrigger><SelectValue placeholder="Batch" /></SelectTrigger><SelectContent>{inventory.find((item) => item.id === adjust.code)?.batches.map((batch) => <SelectItem key={batch.id} value={batch.batchNumber}>{batch.batchNumber}</SelectItem>)}</SelectContent></Select></Label>
        <Label>Type<Select value={adjust.type} onValueChange={(value) => setAdjust({ ...adjust, type: value as typeof adjust.type })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="return">Return</SelectItem><SelectItem value="wastage">Wastage</SelectItem><SelectItem value="adjustment">Correction</SelectItem></SelectContent></Select></Label>
        <Label>Quantity<Input required type="number" step="0.001" min={adjust.type === "adjustment" ? undefined : "0.001"} value={adjust.quantity} onChange={(event) => setAdjust({ ...adjust, quantity: event.target.value })} /></Label>
        <Label>Reason<Input required value={adjust.reason} onChange={(event) => setAdjust({ ...adjust, reason: event.target.value })} /></Label>
        <Button type="submit" disabled={isLoading || pendingForm !== null || !adjust.code || !adjust.batchNumber} className="sm:col-span-5">{pendingForm === "adjust" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{pendingForm === "adjust" ? "Recording..." : "Record adjustment"}</Button>
      </fieldset></form></CardContent></Card>}
      <Card><CardHeader><CardTitle>Catalog and batch balances</CardTitle><CardDescription>Reserved stock cannot be reduced below its committed quantity.</CardDescription></CardHeader><CardContent className="space-y-4">
        <Input placeholder={`Search ${title.toLowerCase()}...`} value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} />
        <div className="space-y-3">{visibleProducts.map((product) => <article key={product.id} className="rounded-lg border p-4">
          <div className="flex flex-wrap justify-between gap-2"><div><h2 className="font-semibold">{product.name} <span className="font-normal text-muted-foreground">({product.id})</span></h2><p className="text-sm text-muted-foreground">{product.category} · {product.dosage} · {product.form} · ₦{product.price.toLocaleString()}</p><p className="text-sm">Available {product.available} · reserved {product.reserved} · on hand {product.stock}</p></div><div className="flex items-start gap-2"><Badge variant={product.active ? "secondary" : "outline"}>{product.active ? "Active" : "Inactive"}</Badge>{canManage && <Button size="sm" variant="outline" disabled={pendingForm !== null || deactivatingProductId !== null} onClick={() => setForm({ code: product.id, name: product.name, description: product.description, category: product.category, dosage: product.dosage, form: product.form, price: String(product.price), requiresWaterForInjection: product.requiresWaterForInjection })}>Edit</Button>}{canManage && product.active && <Button size="sm" variant="destructive" disabled={pendingForm !== null || deactivatingProductId !== null} onClick={() => void deactivate(product.id)}>{deactivatingProductId === product.id && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{deactivatingProductId === product.id ? "Deactivating..." : "Deactivate"}</Button>}</div></div>
          <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">{product.batches.map((batch) => <span key={batch.id} className="rounded bg-muted px-2 py-1">{batch.batchNumber}: {batch.quantityOnHand} (reserved {batch.reserved}) · expires {batch.expiresAt ?? "not set"}</span>)}</div>
        </article>)}{filtered.length === 0 && <p className="py-6 text-center text-muted-foreground">No products found.</p>}</div>
        <PaginationControls page={page} pageSize={pageSize} totalItems={filtered.length} onPageChange={setPage} />
      </CardContent></Card>
    </div>
    <Dialog open={deactivateDialogOpen} onOpenChange={setDeactivateDialogOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Deactivate Product</DialogTitle>
          <DialogDescription>
            Deactivate {deactivateCode}? It will no longer be available for new
            orders.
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
  </MainLayout>;
}
