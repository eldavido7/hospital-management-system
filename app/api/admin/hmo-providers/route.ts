import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertAdminRole } from "@/lib/server/permissions";
import { writeAudit } from "@/lib/server/audit";

const hmoSchema = z.object({
  name: z.string().trim().min(1).max(160),
  code: z.string().trim().max(40).optional().nullable(),
  contactPerson: z.string().trim().min(1).max(160),
  email: z.email().max(254),
  phone: z.string().trim().min(1).max(40),
  coverageNotes: z.string().trim().max(1000).optional().nullable(),
  tariffTier: z.string().trim().max(80).optional().nullable(),
  isActive: z.boolean().optional(),
});

export async function GET() {
  try {
    const actor = await requireUser();
    assertAdminRole(actor);
    const hmoProviders = await prisma.hmoProvider.findMany({ orderBy: { name: "asc" } });
    return NextResponse.json({ hmoProviders });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertAdminRole(actor);
    const input = await readJson(request, hmoSchema);
    const hmoProvider = await prisma.$transaction(async (tx) => {
      const created = await tx.hmoProvider.create({
        data: {
          ...input,
          email: input.email.toLowerCase(),
          isActive: input.isActive ?? true,
        },
      });
      await writeAudit(
        {
          actorId: actor.id,
          action: "admin.hmo_provider.created",
          entityType: "hmo_provider",
          entityId: created.id,
        },
        tx,
      );
      return created;
    });
    return NextResponse.json({ hmoProvider }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
