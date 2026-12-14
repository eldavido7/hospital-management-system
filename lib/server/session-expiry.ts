import "server-only";

import { after } from "next/server";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/server/prisma";
import { parseHospitalDateTime } from "@/lib/server/appointments";
import { closeVisitForPatientExit } from "@/lib/server/patient-exit";

async function mapConcurrent<T, R>(items: T[], concurrency: number, mapper: (item: T) => Promise<R>) {
  const results: R[] = [];
  for (let index = 0; index < items.length; index += concurrency) {
    results.push(...await Promise.all(items.slice(index, index + concurrency).map(mapper)));
  }
  return results;
}

async function startOfToday() {
  const settings = await prisma.hospitalSettings.findUnique({
    where: { id: "default" },
    select: { timezone: true },
  });
  const timezone = settings?.timezone ?? "Africa/Lagos";
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const date = `${values.year}-${values.month}-${values.day}`;
  return parseHospitalDateTime(date, "12:00 AM", timezone);
}

async function performStaleAppointmentAndVisitSweep() {
  const today = await startOfToday();
  const now = new Date();
  let noShows = 0;
  let staleVisitsClosed = 0;
  let creditedAmount = new Prisma.Decimal(0);

  let appointmentCursor: { id: string; scheduledAt: Date } | undefined;
  while (true) {
    const appointments = await prisma.appointment.findMany({
      where: {
        status: "scheduled",
        scheduledAt: { lt: today },
        ...(appointmentCursor ? {
          OR: [
            { scheduledAt: { gt: appointmentCursor.scheduledAt } },
            { scheduledAt: appointmentCursor.scheduledAt, id: { gt: appointmentCursor.id } },
          ],
        } : {}),
      },
      select: {
        id: true,
        appointmentNumber: true,
        scheduledAt: true,
        patient: { select: { patientNumber: true } },
      },
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
      take: 250,
    });
    if (!appointments.length) break;
    const results = await mapConcurrent(appointments, 4, (appointment) => prisma.$transaction(async (tx) => {
      const claimed = await tx.appointment.updateMany({
        where: { id: appointment.id, status: "scheduled" },
        data: {
          status: "no_show",
          noShowAt: now,
          cancelledAt: null,
          cancellationReason: "Missed appointment: prior scheduled date with no check-in.",
        },
      });
      if (claimed.count !== 1) return false;
      await tx.auditEvent.create({
        data: {
          actorId: null,
          action: "appointment.auto_no_show",
          entityType: "appointment",
          entityId: appointment.id,
          metadata: {
            appointmentNumber: appointment.appointmentNumber,
            patientNumber: appointment.patient.patientNumber,
            expiryCutoff: today.toISOString(),
          },
        },
      });
      return true;
    }));
    noShows += results.filter(Boolean).length;
    const lastAppointment = appointments[appointments.length - 1];
    appointmentCursor = { id: lastAppointment.id, scheduledAt: lastAppointment.scheduledAt };
    if (appointments.length < 250) break;
  }

  let visitCursor: { id: string; createdAt: Date } | undefined;
  while (true) {
    const staleVisits = await prisma.visit.findMany({
      where: {
        OR: [
          { createdAt: { lt: today } },
          { appointment: { is: { scheduledAt: { lt: today } } } },
        ],
        status: {
          in: [
            "awaiting_payment",
            "awaiting_hmo_authorization",
            "awaiting_vitals",
            "authorization_denied",
            "in_progress",
            "ongoing_treatment",
            "admission_pending",
            "admitted",
          ],
        },
        admissions: { none: { status: { in: ["admitted", "discharge_initiated"] } } },
        ...(visitCursor ? {
          AND: [{
            OR: [
              { createdAt: { gt: visitCursor.createdAt } },
              { createdAt: visitCursor.createdAt, id: { gt: visitCursor.id } },
            ],
          }],
        } : {}),
      },
      select: { id: true, visitNumber: true, createdAt: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 250,
    });
    if (!staleVisits.length) break;
    const results = await mapConcurrent(staleVisits, 4, async (visit) => {
      try {
        const result = await closeVisitForPatientExit(null, {
          visitNumber: visit.visitNumber,
          reason: "Prior-day outpatient session auto-expired",
          idempotencyKey: `session-expiry:${visit.id}`,
          systemExpiry: true,
          expiryCutoff: today,
        });
        return { closed: !result.alreadyClosed, credited: result.creditedAmount };
      } catch (error) {
        console.error(`Failed to auto-expire visit ${visit.visitNumber}.`, error);
        return { closed: false, credited: 0 };
      }
    });
    staleVisitsClosed += results.filter((result) => result.closed).length;
    creditedAmount = creditedAmount.add(results.reduce((sum, result) => sum.add(result.credited), new Prisma.Decimal(0)));
    const lastVisit = staleVisits[staleVisits.length - 1];
    visitCursor = { id: lastVisit.id, createdAt: lastVisit.createdAt };
    if (staleVisits.length < 250) break;
  }

  return {
    noShows,
    staleVisitsClosed,
    creditedAmount: Number(creditedAmount),
  };
}

type StaleSweepResult = Awaited<ReturnType<typeof performStaleAppointmentAndVisitSweep>>;
let staleSweepRequest: Promise<StaleSweepResult> | null = null;
let lastStaleSweepAt = 0;
let lastStaleSweepResult: StaleSweepResult | null = null;
const STALE_SWEEP_INTERVAL_MS = 60_000;
let staleSweepScheduled = false;

export function runStaleAppointmentAndVisitSweep() {
  if (staleSweepRequest) return staleSweepRequest;
  if (lastStaleSweepResult && Date.now() - lastStaleSweepAt < STALE_SWEEP_INTERVAL_MS) {
    return Promise.resolve(lastStaleSweepResult);
  }
  let request!: Promise<StaleSweepResult>;
  request = performStaleAppointmentAndVisitSweep()
    .then((result) => {
      lastStaleSweepResult = result;
      lastStaleSweepAt = Date.now();
      return result;
    })
    .finally(() => {
      if (staleSweepRequest === request) staleSweepRequest = null;
    });
  staleSweepRequest = request;
  return request;
}

export function scheduleStaleAppointmentAndVisitSweep() {
  if (staleSweepScheduled) return;
  staleSweepScheduled = true;
  after(async () => {
    try {
      await runStaleAppointmentAndVisitSweep();
    } catch (error) {
      console.error("Background appointment and visit expiry sweep failed.", error);
    } finally {
      staleSweepScheduled = false;
    }
  });
}
