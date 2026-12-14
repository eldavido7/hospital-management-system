import "server-only";
import { ApiError } from "@/lib/server/api";
import { prisma } from "@/lib/server/prisma";
import { hospitalLocalDate, parseHospitalDateTime } from "@/lib/server/appointments";
import { normalizeShifts } from "@/lib/shared/hospital-config";

export async function readShiftDefinitions() {
  const settings = await prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { shiftDefinitions: true } });
  return normalizeShifts(settings?.shiftDefinitions);
}
function localTime(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return Number(values.hour) * 60 + Number(values.minute);
}
function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
function asAmPm(time: string) {
  const [hourValue, minute] = time.split(":").map(Number);
  const hour = hourValue % 12 || 12;
  return `${hour}:${String(minute).padStart(2, "0")} ${hourValue >= 12 ? "PM" : "AM"}`;
}

export function getExpectedShiftEnd(shift: { startTime: string; endTime: string; crossesMidnight: boolean; isOpenEnded: boolean }, now: Date, timezone: string) {
  if (shift.isOpenEnded) return null;
  const [startHour, startMinute] = shift.startTime.split(":").map(Number);
  const [endHour, endMinute] = shift.endTime.split(":").map(Number);
  const startMins = startHour * 60 + startMinute;
  const endMins = endHour * 60 + endMinute;
  const currentMins = localTime(now, timezone);
  const today = hospitalLocalDate(now, timezone);
  const crosses = shift.crossesMidnight || endMins <= startMins;
  let endDate = today;
  if (crosses) {
    if (startMins === endMins) {
      endDate = addDays(today, 1);
    } else if (startMins > endMins) {
      endDate = currentMins > endMins && currentMins < startMins || currentMins >= startMins ? addDays(today, 1) : today;
    } else {
      endDate = currentMins >= startMins ? addDays(today, 1) : today;
    }
  }
  return parseHospitalDateTime(endDate, asAmPm(shift.endTime), timezone);
}

export async function findCurrentDuty(doctorId: string, now = new Date()) {
  const duty = await prisma.doctorDutyShift.findFirst({
    where: { doctorId, checkedOutAt: null, status: { not: "off_duty" } },
    orderBy: { checkedInAt: "desc" },
  });
  if (!duty) return null;
  const shift = normalizeShifts((await prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { shiftDefinitions: true } }))?.shiftDefinitions).find(item => item.code === duty.shiftCode);
  if (duty.expectedEndAt && now.getTime() > duty.expectedEndAt.getTime() + (shift?.graceMinutes ?? 120) * 60_000) return null;
  return duty;
}

export async function computeExpectedEnd(shiftCode: string, now = new Date()) {
  const [shiftDefinitions, settings] = await Promise.all([
    readShiftDefinitions(),
    prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { timezone: true } }),
  ]);
  const shift = shiftDefinitions.find(item => item.code === shiftCode && item.active);
  if (!shift) throw new ApiError(400, "Select an active hospital shift.", "INVALID_SHIFT");
  const timezone = settings?.timezone ?? "Africa/Lagos";
  if (shift.isOpenEnded) return { shift, expectedEndAt: null };
  const [startHour, startMinute] = shift.startTime.split(":").map(Number);
  const [endHour, endMinute] = shift.endTime.split(":").map(Number);
  const startMins = startHour * 60 + startMinute;
  const endMins = endHour * 60 + endMinute;
  const currentMins = localTime(now, timezone);
  const crosses = shift.crossesMidnight || endMins <= startMins;
  if (!crosses && currentMins < startMins && startMins - currentMins > shift.graceMinutes) throw new ApiError(400, "Shift check-in opens within its configured early grace period.", "SHIFT_CHECKIN_TOO_EARLY");
  if (crosses && startMins === endMins && currentMins < startMins && startMins - currentMins > shift.graceMinutes) throw new ApiError(400, "Shift check-in opens within its configured early grace period.", "SHIFT_CHECKIN_TOO_EARLY");
  if (!crosses && currentMins > endMins + shift.graceMinutes) throw new ApiError(400, "This shift has ended. Select the current shift or On-Call Duty.", "SHIFT_ALREADY_ENDED");
  if (crosses && startMins > endMins && currentMins > endMins && currentMins < startMins && startMins - currentMins > shift.graceMinutes) throw new ApiError(400, "Shift check-in opens within its configured early grace period.", "SHIFT_CHECKIN_TOO_EARLY");
  const expectedEndAt = getExpectedShiftEnd(shift, now, timezone);
  if (expectedEndAt && now.getTime() > expectedEndAt.getTime() + shift.graceMinutes * 60_000) throw new ApiError(400, "This shift has ended. Select the current shift or On-Call Duty.", "SHIFT_ALREADY_ENDED");
  return { shift, expectedEndAt };
}

export async function getDoctorDutyDtos(doctors: Array<{ id: string; staffCode: string; name: string; departmentId: string | null; department: { id: string; name: string } | null }>) {
  const shifts = await readShiftDefinitions();
  const byId = new Map<string, Awaited<ReturnType<typeof findCurrentDuty>>>();
  const now = new Date();
  await Promise.all(doctors.map(async doctor => byId.set(doctor.id, await findCurrentDuty(doctor.id, now))));
  const dutyIds = doctors.filter(doctor => byId.get(doctor.id) && byId.get(doctor.id)!.status !== "on_break").map(doctor => doctor.id);
  const waiting = dutyIds.length ? await prisma.visit.groupBy({
    by: ["doctorId"],
    where: { doctorId: { in: dutyIds }, status: { in: ["awaiting_vitals", "in_progress", "authorization_denied"] }, doctorReviewRequired: true },
    _count: { _all: true },
  }) : [];
  const queueCounts = new Map(waiting.map(item => [item.doctorId, item._count._all]));
  return doctors.map(doctor => {
    const duty = byId.get(doctor.id);
    const shiftName = duty?.shiftName ?? shifts.find(shift => shift.code === duty?.shiftCode)?.name;
    return {
      id: doctor.staffCode, name: doctor.name, role: "doctor" as const,
      status: "active" as const, joinDate: "", department: doctor.department?.name,
      departmentId: doctor.departmentId ?? undefined, departmentName: doctor.department?.name,
      isOnDuty: !!duty && duty.status === "on_duty",
      isStandbyOnCall: !!duty && duty.status === "on_call_standby",
      dutyStatus: duty?.status ?? "off_duty",
      acceptingNewPatients: !!duty?.acceptingNewPatients,
      shiftCode: duty?.shiftCode,
      shiftName,
      expectedEndAt: duty?.expectedEndAt?.toISOString() ?? null,
      waitingQueueCount: queueCounts.get(doctor.id) ?? 0,
    };
  });
}

