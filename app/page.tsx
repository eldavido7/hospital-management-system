"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/auth-context";
import { PageLoading } from "@/components/ui/page-loading";

export default function Home() {
  const router = useRouter();
  const { isAuthenticated, hasRestoredSession } = useAuth();

  useEffect(() => {
    if (hasRestoredSession) {
      router.replace(isAuthenticated ? "/dashboard" : "/login");
    }
  }, [hasRestoredSession, isAuthenticated, router]);

  return (
    <div className="flex min-h-screen items-center justify-center">
      <PageLoading />
    </div>
  );
}
