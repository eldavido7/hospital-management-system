import "server-only";
import {
  featureRoles,
  staffRoles,
} from "@/lib/client/permissions";
import { ApiError } from "@/lib/server/api";
import type { AuthenticatedUser } from "@/lib/server/auth";

export { featureRoles, staffRoles };

export function assertFeatureRole<K extends keyof typeof featureRoles>(
  user: AuthenticatedUser,
  feature: K,
) {
  if (!(featureRoles[feature] as readonly string[]).includes(user.role)) {
    throw new ApiError(403, "You do not have permission to perform this action.", "FORBIDDEN");
  }
}

export function assertAdminRole(user: AuthenticatedUser) {
  assertFeatureRole(user, "settings");
}
