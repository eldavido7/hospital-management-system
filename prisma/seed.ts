import "dotenv/config";
import { hash } from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client.js";
import {
  defaultHospitalSettings,
  generateMockDepartments,
  generateMockHMOProviders,
  generateMockStaff,
} from "../lib/data/staff.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL must be configured before running the seed.");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });

// Demo-only credentials for this pre-production installation.
export const DEMO_ADMIN_USERNAME = "admin";
export const DEMO_PASSWORD = "Demo123!";

async function seed() {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "true") {
    throw new Error("Demo seed is disabled in production. Set ALLOW_DEMO_SEED=true only for an intentional demo deployment.");
  }

  const passwordHash = await hash(DEMO_PASSWORD, 12);
  const staffRecords = generateMockStaff();
  const departments = generateMockDepartments();
  const providers = generateMockHMOProviders();

  // Do not wrap this seed in one long interactive transaction. Neon can pause
  // its compute, and many sequential writes can exceed Prisma's transaction
  // startup/timeout window. Every operation below is idempotent and retryable.
  await Promise.all(
    departments.map((department) =>
      prisma.department.upsert({
        where: { name: department.name },
        create: { name: department.name, isActive: department.isActive },
        update: { isActive: department.isActive },
      }),
    ),
  );

  const departmentRows = await prisma.department.findMany({ select: { id: true, name: true } });
  const departmentIdByName = new Map(departmentRows.map((department) => [department.name, department.id]));

  await Promise.all(
    staffRecords.map((staff) =>
      prisma.staffUser.upsert({
        where: { username: staff.username.toLowerCase() },
        create: {
          staffCode: staff.id,
          name: staff.name,
          username: staff.username.toLowerCase(),
          passwordHash,
          role: staff.role,
          email: staff.email.toLowerCase(),
          phone: staff.phone || null,
          status: staff.status,
          joinDate: new Date(`${staff.joinDate}T00:00:00.000Z`),
          departmentId: staff.department ? departmentIdByName.get(staff.department) : undefined,
        },
        update: {
          staffCode: staff.id,
          name: staff.name,
          passwordHash,
          role: staff.role,
          email: staff.email.toLowerCase(),
          phone: staff.phone || null,
          status: staff.status,
          departmentId: staff.department ? departmentIdByName.get(staff.department) : null,
        },
      }),
    ),
  );

  const staffRows = await prisma.staffUser.findMany({
    select: { id: true, username: true, name: true },
  });
  const staffByName = new Map(staffRows.map((staff) => [staff.name, staff]));

  await Promise.all(
    departments.map((department) => {
      const head = staffByName.get(department.head);
      return prisma.department.update({
        where: { name: department.name },
        data: { headStaffId: head?.id ?? null },
      });
    }),
  );

  await Promise.all(
    providers.map((provider) =>
      prisma.hmoProvider.upsert({
        where: { name: provider.name },
        create: {
          name: provider.name,
          contactPerson: provider.contactPerson,
          email: provider.email.toLowerCase(),
          phone: provider.phone,
          isActive: provider.isActive,
        },
        update: {
          contactPerson: provider.contactPerson,
          email: provider.email.toLowerCase(),
          phone: provider.phone,
          isActive: provider.isActive,
        },
      }),
    ),
  );

  await prisma.hospitalSettings.upsert({
    where: { id: "default" },
    create: {
      id: "default",
      hospitalName: defaultHospitalSettings.hospitalName,
      address: defaultHospitalSettings.address,
      phone: defaultHospitalSettings.phone,
      email: defaultHospitalSettings.email,
      taxId: defaultHospitalSettings.taxId,
      consultationFee: defaultHospitalSettings.consultationFee,
      generalMedicineFee: defaultHospitalSettings.generalMedicineFee,
      pediatricsFee: defaultHospitalSettings.pediatricsFee,
      specialistFee: defaultHospitalSettings.specialistFee,
      staffDiscount: defaultHospitalSettings.staffDiscount,
      autoBackup: defaultHospitalSettings.autoBackup,
      emailNotifications: defaultHospitalSettings.emailNotifications,
      timezone: process.env.HOSPITAL_TIMEZONE ?? defaultHospitalSettings.timezone ?? "Africa/Lagos",
      consultationTypes: defaultHospitalSettings.consultationTypes ?? [],
      appointmentTimeSlots: defaultHospitalSettings.appointmentTimeSlots ?? [],
      appointmentTypes: defaultHospitalSettings.appointmentTypes ?? [],
    },
    update: {},
  });

  console.info("Demo staff, departments, HMO providers, and hospital settings are ready.");
  console.info(`Demo login: ${DEMO_ADMIN_USERNAME} / ${DEMO_PASSWORD}`);
  console.info("All seeded staff usernames use the same demo password.");
}

seed()
  .catch((error) => {
    console.error("Demo seed failed.", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
