import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertAdminRole } from "@/lib/server/permissions";
import { writeAudit } from "@/lib/server/audit";

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    code: z.string().trim().max(40).optional().nullable(),
    contactPerson: z.string().trim().min(1).max(160).optional(),
    email: z.email().max(254).optional(),
    phone: z.string().trim().min(1).max(40).optional(),
    coverageNotes: z.string().trim().max(1000).optional().nullable(),
    tariffTier: z.string().trim().max(80).optional().nullable(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0);

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser();
    assertAdminRole(actor);
    const { id } = await context.params;
    const input = await readJson(request, updateSchema);

    const hmoProvider = await prisma.$transaction(async (tx) => {
      const current = await tx.hmoProvider.findUnique({ where: { id } });
      if (!current) throw new ApiError(404, "HMO provider not found.", "NOT_FOUND");
      const updated = await tx.hmoProvider.update({
        where: { id },
        data: { ...input, email: input.email?.toLowerCase() },
      });
      await writeAudit(
        {
          actorId: actor.id,
          action: "admin.hmo_provider.updated",
          entityType: "hmo_provider",
          entityId: id,
          metadata: { changedFields: Object.keys(input) },
        },
        tx,
      );
      return updated;
    });

    return NextResponse.json({ hmoProvider });
  } catch (error) {
    return handleApiError(error);
  }
}
