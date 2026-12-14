import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { normalizeAppointmentTypes, normalizeShifts } from "@/lib/shared/hospital-config";

export const staffSelect = {
  id: true,
  staffCode: true,
  name: true,
  username: true,
  role: true,
  email: true,
  phone: true,
  address: true,
  status: true,
  joinDate: true,
  department: { select: { id: true, name: true } },
} satisfies Prisma.StaffUserSelect;

export function toStaffDto(staff: Prisma.StaffUserGetPayload<{ select: typeof staffSelect }>) {
  return {
    id: staff.staffCode,
    databaseId: staff.id,
    name: staff.name,
    username: staff.username,
    role: staff.role,
    email: staff.email,
    phone: staff.phone ?? undefined,
    address: staff.address ?? undefined,
    department: staff.department?.name,
    departmentId: staff.department?.id,
    status: staff.status,
    joinDate: staff.joinDate.toISOString().slice(0, 10),
  };
}

export function toSettingsDto(settings: {
  hospitalName: string;
  address: string;
  phone: string;
  email: string;
  taxId: string;
  consultationFee: Prisma.Decimal;
  generalMedicineFee: Prisma.Decimal;
  pediatricsFee: Prisma.Decimal;
  specialistFee: Prisma.Decimal;
  staffDiscount: Prisma.Decimal;
  autoBackup: boolean;
  emailNotifications: boolean;
  timezone: string;
  consultationTypes: Prisma.JsonValue;
  appointmentTimeSlots: Prisma.JsonValue;
  appointmentTypes: Prisma.JsonValue;
  shiftDefinitions: Prisma.JsonValue;
}) {
  return {
    ...settings,
    consultationFee: Number(settings.consultationFee),
    generalMedicineFee: Number(settings.generalMedicineFee),
    pediatricsFee: Number(settings.pediatricsFee),
    specialistFee: Number(settings.specialistFee),
    staffDiscount: Number(settings.staffDiscount),
    appointmentTypes: normalizeAppointmentTypes(settings.appointmentTypes),
    shiftDefinitions: normalizeShifts(settings.shiftDefinitions),
  };
}
