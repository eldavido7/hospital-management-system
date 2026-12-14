import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { computeExpectedEnd, findCurrentDuty, getDoctorDutyDtos, readShiftDefinitions } from "@/lib/server/doctor-duty";

const bodySchema = z.object({
  action: z.enum(["check_in", "break", "resume", "stop_accepting", "start_accepting", "switch", "extend", "end_shift"]),
  doctorCode: z.string().optional(), shiftCode: z.string().optional(),
  onCallMode: z.enum(["on_duty", "on_call_standby"]).optional(),
  minutes: z.number().int().min(15).max(720).optional(),
  handoverToDoctorCode: z.string().optional(), finishQueueOnly: z.boolean().optional(),
  handoverNote: z.string().trim().max(2000).optional(),
  reason: z.string().trim().max(500).optional(),
});
const managers = ["super_admin", "manager"];

export async function GET() {
  try {
    const actor = await requireUser();
    if (actor.role !== "doctor" && ![...managers, "registration"].includes(actor.role)) throw new ApiError(403, "You do not have permission to view doctor duty status.", "FORBIDDEN");
    const where = actor.role === "doctor" ? { role: "doctor" as const, id: actor.id } : { role: "doctor" as const, status: "active" as const };
    const [doctors, handoverRows, settings, shiftDefinitions] = await Promise.all([
      prisma.staffUser.findMany({ where, include: { department: { select: { id: true, name: true } } }, orderBy: { name: "asc" } }),
      actor.role === "doctor" && actor.departmentId
        ? prisma.staffUser.findMany({ where: { role: "doctor", status: "active", departmentId: actor.departmentId }, select: { id: true, staffCode: true, name: true, departmentId: true, department: { select: { id: true, name: true } } }, orderBy: { name: "asc" } })
        : Promise.resolve([]),
      prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { timezone: true } }),
      readShiftDefinitions(),
    ]);
    const now = new Date();
    const shifts = await Promise.all(doctors.map(async doctor => ({
      doctorCode: doctor.staffCode, doctorName: doctor.name,
      departmentId: doctor.departmentId, departmentName: doctor.department?.name,
      duty: await findCurrentDuty(doctor.id, now),
    })));
    const duty = actor.role === "doctor" ? shifts.find(shift => shift.doctorCode === actor.staffCode)?.duty ?? null : undefined;
    const handoverDoctors = actor.role === "doctor" ? await getDoctorDutyDtos(handoverRows) : [];
    return NextResponse.json({ shifts, duty, doctors: handoverDoctors, timezone: settings?.timezone ?? "Africa/Lagos", shiftDefinitions });
  } catch (error) { return handleApiError(error); }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    const input = await readJson(request, bodySchema);
    const delegated = actor.role !== "doctor";
    if (delegated && !managers.includes(actor.role)) throw new ApiError(403, "Only a doctor, manager, or super admin may update doctor duty status.", "FORBIDDEN");
    if (delegated && input.doctorCode && !input.reason?.trim()) throw new ApiError(400, "A reason is required when managing another doctor's shift.", "DUTY_OVERRIDE_REASON_REQUIRED");
    const doctor = delegated
      ? await prisma.staffUser.findFirst({ where: { staffCode: input.doctorCode, role: "doctor", status: "active" } })
      : await prisma.staffUser.findUnique({ where: { id: actor.id } });
    if (!doctor || doctor.role !== "doctor") throw new ApiError(404, "Doctor not found.", "DOCTOR_NOT_FOUND");
    const now = new Date();
    const current = await findCurrentDuty(doctor.id, now);
    const result = await prisma.$transaction(async tx => {
      let updated;
      if (input.action === "check_in" || input.action === "switch") {
        if (input.action === "switch" && !current) throw new ApiError(409, "There is no active shift to switch.", "NO_ACTIVE_DUTY");
        if (input.action === "check_in" && current) throw new ApiError(409, "This doctor is already checked in.", "ALREADY_ON_DUTY");
        if (current) await tx.doctorDutyShift.update({ where: { id: current.id }, data: { status: "off_duty", checkedOutAt: now, handoverNote: input.handoverNote ?? null } });
        else await tx.doctorDutyShift.updateMany({ where: { doctorId: doctor.id, checkedOutAt: null, status: { not: "off_duty" } }, data: { status: "off_duty", checkedOutAt: now } });
        const { shift, expectedEndAt } = await computeExpectedEnd(input.shiftCode ?? "", now);
        const status = shift.code === "on_call" ? (input.onCallMode ?? "on_duty") : "on_duty";
        updated = await tx.doctorDutyShift.create({ data: { doctorId: doctor.id, shiftCode: shift.code, shiftName: shift.name, status, acceptingNewPatients: status === "on_duty", checkedInAt: now, expectedEndAt, createdById: actor.id } });
      } else {
        if (!current) throw new ApiError(409, "This doctor is not currently on duty.", "NOT_ON_DUTY");
        if (input.action === "break") updated = await tx.doctorDutyShift.update({ where: { id: current.id }, data: { status: "on_break", resumeStatus: current.status } });
        else if (input.action === "resume") updated = await tx.doctorDutyShift.update({ where: { id: current.id }, data: { status: current.resumeStatus ?? "on_duty", resumeStatus: null } });
        else if (input.action === "stop_accepting") updated = await tx.doctorDutyShift.update({ where: { id: current.id }, data: { acceptingNewPatients: false } });
        else if (input.action === "start_accepting") updated = await tx.doctorDutyShift.update({ where: { id: current.id }, data: { acceptingNewPatients: true } });
        else if (input.action === "extend") {
          if (!current.expectedEndAt) throw new ApiError(400, "Open-ended on-call duty does not need an extension.", "OPEN_ENDED_DUTY");
          updated = await tx.doctorDutyShift.update({ where: { id: current.id }, data: { expectedEndAt: new Date(current.expectedEndAt.getTime() + (input.minutes ?? 60) * 60_000) } });
        } else {
          const waiting = await tx.visit.findMany({ where: { doctorId: doctor.id, status: { in: ["awaiting_vitals", "in_progress", "authorization_denied"] }, doctorReviewRequired: true }, select: { id: true } });
          if (waiting.length && input.handoverToDoctorCode) {
            const target = await tx.staffUser.findFirst({ where: { staffCode: input.handoverToDoctorCode, role: "doctor", status: "active", departmentId: doctor.departmentId }, select: { id: true } });
            const targetDuty = target ? await findCurrentDuty(target.id, now) : null;
            if (!target || targetDuty?.status !== "on_duty" || !targetDuty.acceptingNewPatients) throw new ApiError(400, "Choose an active on-duty doctor in the same department.", "INVALID_HANDOVER_DOCTOR");
            for (const visit of waiting) {
              await tx.visit.update({ where: { id: visit.id }, data: { doctorId: target.id } });
              await tx.visitAssignmentChange.create({ data: { visitId: visit.id, fromDoctorId: doctor.id, toDoctorId: target.id, actorId: actor.id, reason: input.handoverNote ?? "Doctor shift handover" } });
            }
          } else if (waiting.length && !input.finishQueueOnly) {
            throw new ApiError(409, "Hand over waiting patients or stop accepting new walk-ins and finish the current queue.", "HANDOVER_REQUIRED");
          } else if (waiting.length && input.finishQueueOnly) {
            updated = await tx.doctorDutyShift.update({ where: { id: current.id }, data: { acceptingNewPatients: false } });
          }
          if (!updated) updated = await tx.doctorDutyShift.update({ where: { id: current.id }, data: { status: "off_duty", checkedOutAt: now, acceptingNewPatients: false, handoverNote: input.handoverNote ?? null } });
        }
      }
      await writeAudit({ actorId: actor.id, action: `doctor.duty.${input.action}`, entityType: "doctor_duty_shift", entityId: updated.id, metadata: { doctorId: doctor.id, doctorCode: doctor.staffCode, shiftCode: updated.shiftCode, delegated, reason: delegated ? input.reason!.trim() : null } }, tx);
      return updated;
    });
    return NextResponse.json({ duty: result });
  } catch (error) { return handleApiError(error); }
}
