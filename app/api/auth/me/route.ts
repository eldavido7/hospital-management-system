import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/server/auth";
import { handleApiError } from "@/lib/server/api";

export async function GET() {
  try {
    return NextResponse.json({ user: await getCurrentUser() });
  } catch (error) {
    return handleApiError(error);
  }
}
