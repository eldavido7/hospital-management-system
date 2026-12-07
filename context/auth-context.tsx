"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import {
  SESSION_REFRESH_INTERVAL_MS,
  useAuthStore,
  type ClientUser,
} from "@/lib/client/stores/auth-store";
import type { StaffRole } from "@/lib/client/types/domain";

export type { StaffRole };
export type UserRole = StaffRole;
export type User = ClientUser;

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  hasRestoredSession: boolean;
  login: (username: string, password: string) => Promise<void>;
  updateProfile: (profile: { name: string; email: string; phone?: string; address?: string }) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const user = useAuthStore((state) => state.user);
  const isLoading = useAuthStore((state) => state.isLoading);
  const hasRestoredSession = useAuthStore((state) => state.hasRestoredSession);
  const restoreSession = useAuthStore((state) => state.restoreSession);
  const refreshSession = useAuthStore((state) => state.refreshSession);
  const expireSession = useAuthStore((state) => state.expireSession);
  const login = useAuthStore((state) => state.login);
  const updateProfile = useAuthStore((state) => state.updateProfile);
  const changePassword = useAuthStore((state) => state.changePassword);
  const logout = useAuthStore((state) => state.logout);

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  useEffect(() => {
    const handleExpiredSession = () => expireSession();
    window.addEventListener("hms:session-expired", handleExpiredSession);
    return () => window.removeEventListener("hms:session-expired", handleExpiredSession);
  }, [expireSession]);

  useEffect(() => {
    if (!user || !hasRestoredSession) return;

    const refresh = () => { void refreshSession(); };
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const interval = window.setInterval(refresh, SESSION_REFRESH_INTERVAL_MS);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refreshWhenVisible);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [user?.id, hasRestoredSession, refreshSession]);

  return (
    <AuthContext.Provider value={{ user, isAuthenticated: !!user, isLoading, hasRestoredSession, login, updateProfile, changePassword, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
}
