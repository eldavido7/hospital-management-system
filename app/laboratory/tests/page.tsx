"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Edit, Loader2, Plus, Search, Trash } from "lucide-react";
import { MainLayout } from "@/components/layout/main-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { useAuth } from "@/context/auth-context";
import { useDebouncedSearch } from "@/lib/client/use-debounced-search";
import { useLaboratoryStore } from "@/lib/client/stores/laboratory-store";
import type { LabCatalogTest } from "@/lib/client/types/laboratory";

type TestForm = {
  name: string;
  description: string;
  category: string;
  price: string;
  active: boolean;
  ranges: string;
};

const emptyForm: TestForm = { name: "", description: "", category: "", price: "", active: true, ranges: "" };

function formatRanges(test: LabCatalogTest) {
  return test.ranges.map((range) =>
    [range.name, range.normalRange, range.unit ?? "", range.category].join(" | "),
  ).join("\n");
}

function parseRanges(text: string, defaultCategory: string) {
  return text.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    const [name = "", normalRange = "", unit = "", category = ""] = line.split("|").map((part) => part.trim());
    if (!name || !normalRange) throw new Error("Each parameter range needs a name and a reference range, separated by |.");
    return { name, normalRange, unit: unit || undefined, category: category || defaultCategory };
  });
}

export default function ManageLabTestsPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { toast } = useToast();
  const tests = useLaboratoryStore((state) => state.tests);
  const isLoading = useLaboratoryStore((state) => state.isLoading);
  const loaded = useLaboratoryStore((state) => state.testsLoaded);
  const error = useLaboratoryStore((state) => state.error);
  const loadTests = useLaboratoryStore((state) => state.loadTests);
  const saveTest = useLaboratoryStore((state) => state.saveTest);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedSearch(search);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<LabCatalogTest | null>(null);
  const [form, setForm] = useState<TestForm>(emptyForm);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [pendingTestId, setPendingTestId] = useState<string | null>(null);
  const [toggleDialogOpen, setToggleDialogOpen] = useState(false);
  const [toggleTest, setToggleTest] = useState<LabCatalogTest | null>(null);
  const pageSize = 10;

  useEffect(() => {
    void loadTests().catch(() => undefined);
  }, [loadTests]);

  const filteredTests = useMemo(() => {
    const query = debouncedSearch.trim().toLowerCase();
    return tests.filter((test) =>
      !query || [test.name, test.category, test.id].some((value) => value.toLowerCase().includes(query)),
    );
  }, [debouncedSearch, tests]);
  const pageCount = Math.max(1, Math.ceil(filteredTests.length / pageSize));
  const currentTests = filteredTests.slice((page - 1) * pageSize, page * pageSize);
  const canEdit = user?.role === "manager" || user?.role === "super_admin";

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setDialogOpen(true);
  }

  function openEdit(test: LabCatalogTest) {
    setEditing(test);
    setForm({
      name: test.name,
      description: test.description,
      category: test.category,
      price: String(test.price),
      active: test.active,
      ranges: formatRanges(test),
    });
    setDialogOpen(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await saveTest({
        name: form.name.trim(),
        description: form.description.trim(),
        category: form.category.trim(),
        price: Number(form.price),
        active: form.active,
        ranges: parseRanges(form.ranges, form.category.trim()),
      }, editing?.id);
      setDialogOpen(false);
      toast({ title: editing ? "Test updated" : "Test added", description: `${form.name} was saved to the laboratory catalog.` });
    } catch (saveError) {
      toast({
        title: "Unable to save test",
        description: saveError instanceof Error ? saveError.message : "Please review the form and try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(test: LabCatalogTest) {
    setToggleTest(test);
    setToggleDialogOpen(true);
  }

  async function submitToggleActive() {
    if (!toggleTest) return;
    const test = toggleTest;
    setPendingTestId(test.id);
    try {
      await saveTest({
        name: test.name,
        description: test.description,
        category: test.category,
        price: test.price,
        active: !test.active,
        ranges: test.ranges,
      }, test.id);
      toast({ title: test.active ? "Test deactivated" : "Test reactivated" });
    } catch (saveError) {
      toast({
        title: "Unable to update test",
        description: saveError instanceof Error ? saveError.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setPendingTestId(null);
      setToggleDialogOpen(false);
      setToggleTest(null);
    }
  }

  async function retryCatalog() {
    setRetrying(true);
    try {
      await loadTests(true);
    } catch (loadError) {
      toast({
        title: "Unable to load laboratory catalog",
        description: loadError instanceof Error ? loadError.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setRetrying(false);
    }
  }

  return (
    <MainLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Manage Lab Tests</h1>
            <p className="text-muted-foreground">Maintain the active test catalog, prices, and parameter reference ranges.</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => router.push("/laboratory")}><ArrowLeft className="mr-2 h-4 w-4" />Back to Laboratory</Button>
            {canEdit ? <Button disabled={saving || pendingTestId !== null} onClick={openCreate}><Plus className="mr-2 h-4 w-4" />Add New Test</Button> : null}
          </div>
        </div>

        <div className="relative max-w-sm">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" type="search" value={search} placeholder="Search tests or categories..." onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }} />
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Laboratory Tests</CardTitle>
            <CardDescription>{filteredTests.length} tests in the persistent catalog</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading && !loaded ? <p className="py-6 text-center text-muted-foreground">Loading catalog…</p> : null}
            {error ? (
              <div className="space-y-2 py-4 text-center text-destructive">
                <p>{error}</p>
                <Button variant="outline" disabled={retrying || isLoading} onClick={() => void retryCatalog()}>{retrying && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{retrying ? "Retrying..." : "Retry"}</Button>
              </div>
            ) : null}
            {loaded ? (
              <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Reference ranges</TableHead>
                      <TableHead>Price (₦)</TableHead>
                      <TableHead>Status</TableHead>
                      {canEdit ? <TableHead className="text-right">Actions</TableHead> : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {currentTests.map((test) => (
                      <TableRow key={test.id}>
                        <TableCell>
                          <div className="font-medium">{test.name}</div>
                          <div className="text-xs text-muted-foreground">{test.id}</div>
                        </TableCell>
                        <TableCell>{test.category}</TableCell>
                        <TableCell className="max-w-sm text-sm">
                          {test.ranges.length
                            ? test.ranges.map((range) => `${range.name}: ${range.normalRange}${range.unit ? ` ${range.unit}` : ""}`).join("; ")
                            : "Not specified"}
                        </TableCell>
                        <TableCell>{test.price.toLocaleString()}</TableCell>
                        <TableCell><Badge variant={test.active ? "default" : "secondary"}>{test.active ? "Active" : "Inactive"}</Badge></TableCell>
                        {canEdit ? (
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-2">
                              <Button size="sm" variant="outline" disabled={saving || pendingTestId !== null} onClick={() => openEdit(test)}><Edit className="h-4 w-4" /><span className="sr-only">Edit</span></Button>
                              <Button size="sm" variant="outline" disabled={saving || pendingTestId !== null} onClick={() => void toggleActive(test)}>
                                {pendingTestId === test.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash className="h-4 w-4" />}<span className="sr-only">{test.active ? "Deactivate" : "Reactivate"}</span>
                              </Button>
                            </div>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    ))}
                    {currentTests.length === 0 ? (
                      <TableRow><TableCell colSpan={canEdit ? 6 : 5} className="py-6 text-center text-muted-foreground">No tests match this search.</TableCell></TableRow>
                    ) : null}
                  </TableBody>
                </Table>
                {pageCount > 1 ? (
                  <div className="mt-4 flex items-center justify-center gap-2">
                    <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage((current) => current - 1)}>Previous</Button>
                    <span className="text-sm">Page {page} of {pageCount}</span>
                    <Button size="sm" variant="outline" disabled={page === pageCount} onClick={() => setPage((current) => current + 1)}>Next</Button>
                  </div>
                ) : null}
              </>
            ) : null}
          </CardContent>
        </Card>

        <Dialog open={dialogOpen} onOpenChange={(nextOpen) => {
          if (nextOpen || !saving) setDialogOpen(nextOpen);
        }}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{editing ? "Edit laboratory test" : "Add laboratory test"}</DialogTitle>
              <DialogDescription>Existing orders retain their price and reference-range snapshots.</DialogDescription>
            </DialogHeader>
            <form onSubmit={(event) => void submit(event)}>
              <fieldset disabled={saving} className="space-y-4 border-0 p-0">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="testName">Test name *</Label>
                  <Input id="testName" value={form.name} required onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="testCategory">Category *</Label>
                  <Input id="testCategory" value={form.category} required onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="testPrice">Price (₦) *</Label>
                  <Input id="testPrice" type="number" min="0.01" step="0.01" value={form.price} required onChange={(event) => setForm((current) => ({ ...current, price: event.target.value }))} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="testDescription">Description</Label>
                  <Input id="testDescription" value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="testRanges">Parameter reference ranges</Label>
                <Textarea id="testRanges" rows={8} value={form.ranges} onChange={(event) => setForm((current) => ({ ...current, ranges: event.target.value }))} placeholder={"Parameter | reference range | unit | category\nHaemoglobin | 130-180 | g/L | Hematology"} />
                <p className="text-xs text-muted-foreground">Enter one parameter per line. Separate the fields with |. Name and range are required.</p>
              </div>
              {editing ? (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={form.active} onChange={(event) => setForm((current) => ({ ...current, active: event.target.checked }))} />
                  Available for new laboratory orders
                </label>
              ) : null}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={saving || pendingTestId !== null}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{saving ? "Saving…" : editing ? "Save changes" : "Create test"}</Button>
              </DialogFooter>
              </fieldset>
            </form>
          </DialogContent>
        </Dialog>
        <Dialog open={toggleDialogOpen} onOpenChange={setToggleDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {toggleTest?.active ? "Deactivate" : "Reactivate"} Laboratory Test
              </DialogTitle>
              <DialogDescription>
                {toggleTest?.name} will be{" "}
                {toggleTest?.active ? "deactivated" : "reactivated"}.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="outline"
                disabled={Boolean(pendingTestId)}
                onClick={() => setToggleDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                variant={toggleTest?.active ? "destructive" : "default"}
                disabled={Boolean(pendingTestId)}
                onClick={() => void submitToggleActive()}
              >
                {pendingTestId && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                {toggleTest?.active ? "Deactivate" : "Reactivate"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </MainLayout>
  );
}
