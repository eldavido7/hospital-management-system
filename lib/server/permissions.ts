import "server-only";
import type { StaffRole } from "@/lib/client/types/domain";
import { ApiError } from "@/lib/server/api";
import type { AuthenticatedUser } from "@/lib/server/auth";

export const staffRoles = [
  "super_admin",
  "manager",
  "registration",
  "cash_point",
  "vitals",
  "doctor",
  "injection_room",
  "lab",
  "pharmacist",
  "hmo_desk",
  "hmo_admin",
  "records_officer",
] as const satisfies readonly StaffRole[];

export const featureRoles = {
  dashboard: staffRoles,
  patientSearch: staffRoles,
  patientRegistration: ["super_admin", "manager", "registration", "hmo_desk"],
  patientRecordMaintenance: ["super_admin", "manager", "records_officer"],
  patientRecordOptions: ["super_admin", "manager", "registration", "hmo_desk", "records_officer"],
  appointments: ["super_admin", "manager", "registration", "doctor", "hmo_desk"],
  billing: ["super_admin", "manager", "cash_point"],
  patientExit: ["super_admin", "manager", "cash_point", "registration"],
  patientBillingHistory: ["super_admin", "manager", "cash_point", "doctor", "vitals"],
  vitals: ["super_admin", "manager", "vitals"],
  doctorQueue: ["super_admin", "manager", "doctor", "vitals"],
  injectionRoom: ["super_admin", "manager", "injection_room"],
  laboratory: ["super_admin", "manager", "lab"],
  labWorkflow: ["super_admin", "manager", "doctor", "lab"],
  pharmacy: ["super_admin", "manager", "pharmacist"],
  pharmacyOrders: ["super_admin", "manager", "pharmacist", "injection_room", "hmo_desk"],
  inventoryCatalog: ["super_admin", "manager", "pharmacist", "injection_room", "vitals", "registration"],
  inventoryManagement: ["super_admin", "manager", "pharmacist", "registration"],
  inventoryReceiving: ["super_admin", "manager", "pharmacist"],
  inventoryAdjustments: ["super_admin", "manager"],
  vaccinationReview: ["super_admin", "manager", "vitals"],
  vaccinationAdministration: ["super_admin", "manager", "injection_room"],
  vaccinationHistory: ["super_admin", "manager", "doctor", "vitals", "injection_room", "registration", "records_officer"],
  hmoDesk: ["super_admin", "manager", "hmo_desk"],
  hmoClaims: ["super_admin", "manager", "hmo_desk", "hmo_admin"],
  reports: ["super_admin", "manager", "records_officer", "hmo_admin"],
  settings: ["super_admin", "manager"],
  vaccinations: ["super_admin", "manager", "registration", "injection_room"],
  inpatient: ["super_admin", "manager", "injection_room", "doctor"],
  inpatientObservations: ["super_admin", "manager", "vitals", "doctor"],
  inpatientTreatment: ["super_admin", "manager", "doctor", "pharmacist", "injection_room"],
} as const satisfies Record<string, readonly StaffRole[]>;

export function assertFeatureRole<K extends keyof typeof featureRoles>(
  user: AuthenticatedUser,
  feature: K,
) {
  if (!(featureRoles[feature] as readonly string[]).includes(user.role)) {
    throw new ApiError(403, "You do not have permission to perform this action.", "FORBIDDEN");
  }
}

export function assertAdminRole(user: AuthenticatedUser) {
  assertFeatureRole(user, "settings");
}
