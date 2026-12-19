import type { StaffRole } from "@/lib/client/types/domain";

export const staffRoles = [
  "super_admin",
  "manager",
  "registration",
  "cash_point",
  "nurse",
  "doctor",
  "lab",
  "pharmacist",
  "hmo_desk",
  "hmo_admin",
  "records_officer",
] as const satisfies readonly StaffRole[];

export const featureRoles = {
  dashboard: staffRoles,
  patientSearch: staffRoles,
  patientRegistration: ["super_admin", "manager", "registration"],
  patientRecordMaintenance: ["super_admin", "manager", "records_officer"],
  patientRecordOptions: ["super_admin", "manager", "registration", "hmo_desk", "records_officer"],
  patientMedicalRecords: ["super_admin", "manager", "doctor", "nurse", "lab", "pharmacist", "hmo_desk", "hmo_admin", "records_officer"],
  appointments: ["super_admin", "manager", "registration", "hmo_desk"],
  billing: ["super_admin", "manager", "cash_point"],
  patientExit: ["super_admin", "manager", "cash_point", "registration"],
  patientBillingHistory: ["super_admin", "manager", "cash_point", "registration", "hmo_desk", "hmo_admin", "records_officer"],
  vitals: ["super_admin", "manager", "nurse"],
  doctorQueue: ["super_admin", "manager", "doctor"],
  visitAssignment: ["super_admin", "manager", "doctor"],
  injectionRoom: ["super_admin", "manager", "nurse"],
  laboratory: ["super_admin", "manager", "lab"],
  labWorkflow: ["super_admin", "manager", "doctor", "lab", "records_officer"],
  pharmacy: ["super_admin", "manager", "pharmacist"],
  pharmacyOrders: ["super_admin", "manager", "pharmacist", "nurse", "hmo_desk"],
  inventoryCatalog: ["super_admin", "manager", "pharmacist", "nurse", "registration"],
  inventoryManagement: ["super_admin", "manager", "pharmacist", "registration"],
  inventoryReceiving: ["super_admin", "manager", "pharmacist"],
  inventoryAdjustments: ["super_admin", "manager"],
  vaccinationReview: ["super_admin", "manager", "nurse"],
  vaccinationAdministration: ["super_admin", "manager", "nurse", "doctor"],
  vaccineManagement: ["super_admin", "manager"],
  vaccinationScheduling: ["super_admin", "manager", "registration"],
  vaccinationHistory: ["super_admin", "manager", "doctor", "nurse", "records_officer"],
  hmoDesk: ["super_admin", "manager", "hmo_desk", "hmo_admin"],
  hmoClaims: ["super_admin", "manager", "hmo_desk", "hmo_admin"],
  reports: ["super_admin", "manager", "records_officer", "hmo_admin"],
  settings: ["super_admin", "manager"],
  vaccinations: ["super_admin", "manager", "registration", "nurse", "doctor"],
  inpatientRead: ["super_admin", "manager", "registration", "cash_point", "doctor", "nurse"],
  inpatientAdministration: ["super_admin", "manager", "registration"],
  inpatientDoctor: ["super_admin", "manager", "doctor"],
  inpatientNursing: ["super_admin", "manager", "nurse"],
  inpatientDischargeInitiation: ["super_admin", "manager", "doctor", "nurse"],
  inpatientDischargeCancel: ["super_admin", "manager", "doctor"],
  inpatientDischargeAcknowledge: ["super_admin", "manager", "doctor"],
  inpatientCheckout: ["super_admin", "manager", "doctor", "nurse"],
  inpatientCheckoutOverride: ["super_admin", "manager"],
  inpatientFinalBillRecalculation: ["super_admin", "manager", "doctor", "nurse", "cash_point"],
  inpatientStructure: ["super_admin", "manager"],
  inpatientBedOperations: ["super_admin", "manager", "nurse"],
  inpatientBilling: ["super_admin", "manager", "cash_point"],
} as const satisfies Record<string, readonly StaffRole[]>;

export type FeatureRole = keyof typeof featureRoles;

export function hasFeatureRole(
  role: StaffRole | null | undefined,
  feature: FeatureRole,
) {
  return Boolean(
    role &&
      (featureRoles[feature] as readonly StaffRole[]).includes(role),
  );
}

const routePermissions: Array<{ prefix: string; feature: FeatureRole }> = [
  { prefix: "/patients/register", feature: "patientRegistration" },
  { prefix: "/patients/search", feature: "patientSearch" },
  { prefix: "/patients", feature: "patientSearch" },
  { prefix: "/appointments", feature: "appointments" },
  { prefix: "/vitals", feature: "vitals" },
  { prefix: "/doctor/queue", feature: "doctorQueue" },
  { prefix: "/injection-room", feature: "injectionRoom" },
  { prefix: "/laboratory/tests", feature: "labWorkflow" },
  { prefix: "/laboratory", feature: "labWorkflow" },
  { prefix: "/pharmacy/medicines", feature: "inventoryCatalog" },
  { prefix: "/pharmacy/consumables", feature: "inventoryCatalog" },
  { prefix: "/pharmacy", feature: "pharmacy" },
  { prefix: "/vaccinations/manage", feature: "vaccineManagement" },
  { prefix: "/vaccinations/schedule", feature: "vaccinationScheduling" },
  { prefix: "/vaccinations", feature: "vaccinations" },
  { prefix: "/hmo-desk/authorizations", feature: "hmoDesk" },
  { prefix: "/hmo-desk", feature: "hmoClaims" },
  { prefix: "/hmo", feature: "hmoDesk" },
  { prefix: "/billing", feature: "billing" },
  { prefix: "/inpatient/wards", feature: "inpatientStructure" },
  { prefix: "/inpatient", feature: "inpatientRead" },
  { prefix: "/reports", feature: "reports" },
  { prefix: "/settings", feature: "settings" },
  { prefix: "/profile", feature: "dashboard" },
  { prefix: "/dashboard", feature: "dashboard" },
  { prefix: "/", feature: "dashboard" },
];

export function canAccessRoute(
  pathname: string,
  role: StaffRole | null | undefined,
) {
  const permission = routePermissions.find(
    ({ prefix }) =>
      pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  return permission ? hasFeatureRole(role, permission.feature) : true;
}
