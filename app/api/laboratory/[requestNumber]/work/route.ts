import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { startLabRequest } from "@/lib/server/laboratory";
import { assertFeatureRole } from "@/lib/server/permissions";

type Context = { params: Promise<{ requestNumber: string }> };

export async function POST(_request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "laboratory");
    const { requestNumber } = await context.params;
    const labRequest = await startLabRequest(actor, requestNumber);
    return NextResponse.json({ labRequest });
  } catch (error) {
    return handleApiError(error);
  }
}
