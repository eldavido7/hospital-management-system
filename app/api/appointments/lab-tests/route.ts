import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/prisma";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { handleApiError } from "@/lib/server/api";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

export async function GET() {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "appointments");
    scheduleStaleAppointmentAndVisitSweep();
    const tests = await prisma.labTest.findMany({ where: { active: true }, select: { id: true, testCode: true, name: true, price: true }, orderBy: [{ name: "asc" }] });
    return NextResponse.json({ tests: tests.map(test => ({ ...test, price: Number(test.price) })) });
  } catch (error) { return handleApiError(error); }
}
