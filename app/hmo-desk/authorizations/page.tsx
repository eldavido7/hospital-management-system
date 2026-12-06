"use client";

import { useEffect, useState } from "react";
import { MainLayout } from "@/components/layout/main-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/use-toast";
import { usePharmacyStore } from "@/lib/client/stores/pharmacy-store";
import { useVaccinationStore } from "@/lib/client/stores/vaccination-store";
import { Check, RefreshCw, X } from "lucide-react";

export default function HmoAuthorizationsPage() {
  const { toast } = useToast();
  const pharmacy = usePharmacyStore();
  const vaccinations = useVaccinationStore();
  const [reasons, setReasons] = useState<Record<string, string>>({});

  async function refresh() {
    await Promise.all([pharmacy.loadOrders("awaiting_authorization", true), vaccinations.loadOrders("awaiting_authorization", true)]);
  }

  useEffect(() => {
    void refresh().catch((error) => toast({ title: "Unable to load authorizations", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" }));
  }, []);

  async function decide(kind: "pharmacy" | "vaccination", id: string, decision: "approve" | "reject") {
    const reason = reasons[id]?.trim();
    if (!reason) {
      toast({ title: "Reason required", description: "Record the authorization reference or reason for the decision.", variant: "destructive" });
      return;
    }
    try {
      if (kind === "pharmacy") await pharmacy.authorizeOrder(id, decision, reason);
      else await vaccinations.authorize(id, decision, reason);
      toast({ title: decision === "approve" ? "Service authorized" : "Authorization rejected", description: id });
      await refresh();
    } catch (error) {
      toast({ title: "Unable to save HMO decision", description: error instanceof Error ? error.message : "Refresh and retry.", variant: "destructive" });
    }
  }

  return <MainLayout>
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3"><div><h1 className="text-3xl font-bold tracking-tight">HMO Service Authorizations</h1><p className="text-muted-foreground">Pre-service decisions release pharmacy fulfillment or vaccination administration. These are not post-service claims or settlement.</p></div><Button variant="outline" onClick={() => void refresh()}><RefreshCw className="mr-2 h-4 w-4" /> Refresh</Button></div>
      <Card><CardHeader><CardTitle>Pharmacy authorizations ({pharmacy.orders.length})</CardTitle><CardDescription>Orders remain blocked until an HMO decision is recorded.</CardDescription></CardHeader><CardContent className="space-y-3">
        {pharmacy.orders.map((order) => <article key={order.id} className="space-y-3 rounded border p-4"><div className="flex justify-between gap-2"><div><strong>{order.patient.name} · {order.patient.id}</strong><p className="text-sm text-muted-foreground">{order.id} · {order.patient.hmoProvider ?? "HMO"} · bill {order.billNumber} · ₦{order.total?.toLocaleString()}</p></div><Badge variant="outline">Awaiting authorization</Badge></div><ul className="list-inside list-disc text-sm">{order.items.map((item) => <li key={item.id}>{item.name} · {item.dosage} · quantity {item.quantity}</li>)}</ul><Label>Authorization reference or decision reason<Input value={reasons[order.id] ?? ""} onChange={(event) => setReasons((current) => ({ ...current, [order.id]: event.target.value }))} /></Label><div className="flex gap-2"><Button size="sm" onClick={() => void decide("pharmacy", order.id, "approve")}><Check className="mr-2 h-4 w-4" /> Approve</Button><Button size="sm" variant="destructive" onClick={() => void decide("pharmacy", order.id, "reject")}><X className="mr-2 h-4 w-4" /> Reject</Button></div></article>)}
        {!pharmacy.orders.length && <p className="py-5 text-center text-muted-foreground">No pharmacy authorization requests.</p>}
      </CardContent></Card>
      <Card><CardHeader><CardTitle>Vaccination authorizations ({vaccinations.orders.length})</CardTitle><CardDescription>Vaccinations remain blocked until an HMO decision is recorded.</CardDescription></CardHeader><CardContent className="space-y-3">
        {vaccinations.orders.map((order) => <article key={order.id} className="space-y-3 rounded border p-4"><div className="flex justify-between gap-2"><div><strong>{order.patientName} · {order.patientId}</strong><p className="text-sm text-muted-foreground">{order.id} · {order.hmoProvider ?? "HMO"} · {order.vaccineName} · {order.doseType} · bill {order.billNumber} · ₦{order.price.toLocaleString()}</p></div><Badge variant="outline">Awaiting authorization</Badge></div><Label>Authorization reference or decision reason<Input value={reasons[order.id] ?? ""} onChange={(event) => setReasons((current) => ({ ...current, [order.id]: event.target.value }))} /></Label><div className="flex gap-2"><Button size="sm" onClick={() => void decide("vaccination", order.id, "approve")}><Check className="mr-2 h-4 w-4" /> Approve</Button><Button size="sm" variant="destructive" onClick={() => void decide("vaccination", order.id, "reject")}><X className="mr-2 h-4 w-4" /> Reject</Button></div></article>)}
        {!vaccinations.orders.length && <p className="py-5 text-center text-muted-foreground">No vaccination authorization requests.</p>}
      </CardContent></Card>
    </div>
  </MainLayout>;
}
