"use client";

import { useEffect, useState } from "react";

export const MIN_SEARCH_LENGTH = 3;
export const SEARCH_DEBOUNCE_MS = 400;

export function useDebouncedSearch(value: string, delayMs = SEARCH_DEBOUNCE_MS) {
  const normalizedValue = value.trim();
  const [debouncedValue, setDebouncedValue] = useState(normalizedValue);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedValue(normalizedValue),
      delayMs,
    );
    return () => window.clearTimeout(timer);
  }, [normalizedValue, delayMs]);

  return debouncedValue.length >= MIN_SEARCH_LENGTH ? debouncedValue : "";
}
