import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { listClinicalQueue } from "@/lib/server/clinical";
import { assertFeatureRole } from "@/lib/server/permissions";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

const queueSchema = z.enum(["vitals", "doctor"]);

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    const queue = queueSchema.parse(new URL(request.url).searchParams.get("type"));
    assertFeatureRole(actor, queue === "vitals" ? "vitals" : "doctorQueue");
    scheduleStaleAppointmentAndVisitSweep();
    const visits = await listClinicalQueue(actor, queue);
    return NextResponse.json({ visits });
  } catch (error) {
    return handleApiError(error);
  }
}
