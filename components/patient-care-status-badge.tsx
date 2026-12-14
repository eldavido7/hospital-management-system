import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import type { PatientCareStatus } from "@/lib/client/types/domain";

export function PatientCareStatusBadge({ status }: { status?: PatientCareStatus }) {
  if (!status) return null;
  const href = status.admissionNumber ? `/inpatient/room/${encodeURIComponent(status.admissionNumber)}` : "/inpatient";
  const label = status.kind === "admission_pending"
    ? "Admission Pending"
    : status.kind === "discharge_pending"
      ? `Discharge Pending · ${status.wardName ?? "Ward"} / Bed ${status.bedNumber ?? "—"}`
      : `Admitted · ${status.wardName ?? "Ward"} / Bed ${status.bedNumber ?? "—"}`;
  const color = status.kind === "admission_pending"
    ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
    : status.kind === "discharge_pending"
      ? "border-purple-300 bg-purple-50 text-purple-900 hover:bg-purple-100"
      : "border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100";
  return <Link href={href} aria-label={`${label}; open inpatient workflow`}><Badge variant="outline" className={color}>{label}</Badge></Link>;
}
