import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { writeAudit } from "@/lib/server/audit";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

const completionSchema = z.object({ visitNumber: z.string().min(1), notes: z.string().trim().min(1).max(3000), consumables: z.string().trim().max(2000).optional() });
export async function GET() {
  try {
    const actor = await requireUser(); assertFeatureRole(actor, "injectionRoom");
    scheduleStaleAppointmentAndVisitSweep();
    const visits = await prisma.visit.findMany({ where: { routingTarget: "nursing", type: "post_op_dressing", status: { in: ["awaiting_vitals", "in_progress"] } }, include: { patient: { select: { patientNumber: true, firstName: true, lastName: true } }, appointment: { select: { appointmentNumber: true } } }, orderBy: { checkedInAt: "asc" } });
    return NextResponse.json({ visits: visits.map(visit => ({ visitNumber: visit.visitNumber, patientNumber: visit.patient.patientNumber, patientName: `${visit.patient.firstName} ${visit.patient.lastName}`.trim(), notes: visit.notes ?? "", appointmentNumber: visit.appointment?.appointmentNumber })) });
  } catch (error) { return handleApiError(error); }
}
export async function POST(request: Request) {
  try {
    const actor = await requireUser(); assertFeatureRole(actor, "injectionRoom");
    const input = await readJson(request, completionSchema);
    const visit = await prisma.visit.findUnique({ where: { visitNumber: input.visitNumber }, include: { appointment: true } });
    if (!visit || visit.routingTarget !== "nursing" || visit.type !== "post_op_dressing") throw new ApiError(404, "Wound dressing task not found.", "DRESSING_TASK_NOT_FOUND");
    if (!["awaiting_vitals", "in_progress"].includes(visit.status)) throw new ApiError(409, "This task is not ready for completion.", "DRESSING_TASK_NOT_READY");
    await prisma.$transaction(async tx => {
      await tx.visit.update({ where: { id: visit.id }, data: { status: "completed", completedAt: new Date(), notes: `${visit.notes ? `${visit.notes}\n` : ""}Dressing: ${input.notes.trim()}${input.consumables?.trim() ? `\nConsumables: ${input.consumables.trim()}` : ""}` } });
      if (visit.appointmentId) await tx.appointment.update({ where: { id: visit.appointmentId }, data: { status: "completed" } });
      await writeAudit({ actorId: actor.id, action: "nursing.dressing_completed", entityType: "visit", entityId: visit.id, metadata: { visitNumber: visit.visitNumber, notes: input.notes.trim(), consumables: input.consumables?.trim() ?? "" } }, tx);
    });
    return NextResponse.json({ completed: true });
  } catch (error) { return handleApiError(error); }
}
