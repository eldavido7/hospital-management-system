import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { listHmoVisitAuthorizationQueue } from "@/lib/server/clinical";
import { listLabRequests } from "@/lib/server/laboratory";
import { assertFeatureRole } from "@/lib/server/permissions";

export async function GET() {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "hmoDesk");
    const [visits, labRequests] = await Promise.all([
      listHmoVisitAuthorizationQueue(),
      listLabRequests(actor, { status: "awaiting_authorization", page: 1, pageSize: 100 }),
    ]);
    return NextResponse.json({ visits, labRequests: labRequests.requests });
  } catch (error) {
    return handleApiError(error);
  }
}
