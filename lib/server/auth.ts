import "server-only";
import { createHmac, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { StaffRole } from "@/lib/client/types/domain";
import type { Prisma, PrismaClient } from "@/lib/generated/prisma/client";
import { ApiError } from "@/lib/server/api";
import { prisma } from "@/lib/server/prisma";

export const SESSION_COOKIE_NAME = "hms_session";
export const SESSION_DURATION_MS = 1000 * 60 * 60 * 12;

export interface AuthenticatedUser {
  id: string;
  staffCode: string;
  name: string;
  username: string;
  role: StaffRole;
  email: string;
  phone: string | null;
  address: string | null;
  status: "active" | "inactive" | "on_leave";
  department: string | null;
  departmentId?: string | null;
}

function getSessionSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error("SESSION_SECRET must be set to at least 32 bytes.");
  }
  return secret;
}

function signSessionId(sessionId: string) {
  return createHmac("sha256", getSessionSecret()).update(sessionId).digest("base64url");
}

function hashSessionId(sessionId: string) {
  return createHash("sha256").update(sessionId).digest("hex");
}

function encodeCookie(sessionId: string) {
  return `${sessionId}.${signSessionId(sessionId)}`;
}

function decodeCookie(value: string | undefined) {
  if (!value) return null;
  const separator = value.lastIndexOf(".");
  if (separator < 1) return null;

  const sessionId = value.slice(0, separator);
  const suppliedSignature = value.slice(separator + 1);
  const expectedSignature = signSessionId(sessionId);
  const supplied = Buffer.from(suppliedSignature);
  const expected = Buffer.from(expectedSignature);

  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
  return sessionId;
}

export async function createAuthSession(
  staffId: string,
  writer: PrismaClient | Prisma.TransactionClient = prisma,
) {
  const sessionId = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
  await writer.authSession.create({
    data: {
      tokenHash: hashSessionId(sessionId),
      staffId,
      expiresAt,
    },
  });

  return { cookieValue: encodeCookie(sessionId), expiresAt };
}

export async function getCurrentSession() {
  const cookieStore = await cookies();
  const sessionId = decodeCookie(cookieStore.get(SESSION_COOKIE_NAME)?.value);
  if (!sessionId) return null;

  const session = await prisma.authSession.findUnique({
    where: { tokenHash: hashSessionId(sessionId) },
    include: { staff: { include: { department: true } } },
  });
  if (!session) return null;

  const now = new Date();
  if (session.expiresAt <= now || session.staff.status !== "active") {
    await prisma.authSession.deleteMany({ where: { id: session.id } });
    return null;
  }

  const expiresAt = new Date(now.getTime() + SESSION_DURATION_MS);
  const renewed = await prisma.authSession.updateMany({
    where: { id: session.id, expiresAt: { gt: now } },
    data: { expiresAt },
  });
  if (renewed.count === 0) return null;

  return {
    user: {
      id: session.staff.id,
      staffCode: session.staff.staffCode,
      name: session.staff.name,
      username: session.staff.username,
      role: session.staff.role as StaffRole,
      email: session.staff.email,
      phone: session.staff.phone,
      address: session.staff.address,
      status: session.staff.status,
      department: session.staff.department?.name ?? null,
      departmentId: session.staff.departmentId,
    } satisfies AuthenticatedUser,
    cookieValue: encodeCookie(sessionId),
    expiresAt,
  };
}

export async function getCurrentUser(): Promise<AuthenticatedUser | null> {
  return (await getCurrentSession())?.user ?? null;
}

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) throw new ApiError(401, "Authentication required.", "UNAUTHENTICATED");
  return user;
}

export function requireRoles(user: AuthenticatedUser, roles: StaffRole[]) {
  if (!roles.includes(user.role)) {
    throw new ApiError(403, "You do not have permission to perform this action.", "FORBIDDEN");
  }
}

export async function deleteCurrentSession() {
  const cookieStore = await cookies();
  const sessionId = decodeCookie(cookieStore.get(SESSION_COOKIE_NAME)?.value);
  if (sessionId) {
    await prisma.authSession.deleteMany({ where: { tokenHash: hashSessionId(sessionId) } });
  }
}

export function sessionCookieOptions(expiresAt: Date) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    expires: expiresAt,
  };
}

export function expiredSessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    expires: new Date(0),
  };
}
