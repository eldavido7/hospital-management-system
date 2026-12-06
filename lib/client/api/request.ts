export async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(url, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    headers,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (
      response.status === 401 &&
      payload?.code === "UNAUTHENTICATED" &&
      typeof window !== "undefined"
    ) {
      window.dispatchEvent(new Event("hms:session-expired"));
    }
    throw new Error(payload?.error || "The request could not be completed.");
  }
  return payload as T;
}
