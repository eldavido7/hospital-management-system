"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";

type PaginationControlsProps = {
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (page: number) => void;
};

export function PaginationControls({
  page,
  pageSize,
  totalItems,
  onPageChange,
}: PaginationControlsProps) {
  const safePageSize = Number.isFinite(pageSize) && pageSize > 0 ? pageSize : 1;
  const safeTotalItems =
    Number.isFinite(totalItems) && totalItems > 0 ? totalItems : 0;
  const totalPages = Math.max(1, Math.ceil(safeTotalItems / safePageSize));
  const validPage = Number.isFinite(page)
    ? Math.min(Math.max(1, page), totalPages)
    : 1;
  const onPageChangeRef = useRef(onPageChange);
  onPageChangeRef.current = onPageChange;

  useEffect(() => {
    if (page !== validPage) onPageChangeRef.current(validPage);
  }, [page, validPage]);

  if (safeTotalItems <= safePageSize) return null;

  return (
    <div className="flex items-center justify-center gap-3 pt-2">
      <Button
        variant="outline"
        size="sm"
        onClick={() => onPageChange(Math.max(1, validPage - 1))}
        disabled={validPage <= 1}
      >
        Previous
      </Button>
      <span className="text-sm text-muted-foreground">
        Page {validPage} of {totalPages}
      </span>
      <Button
        variant="outline"
        size="sm"
        onClick={() => onPageChange(Math.min(totalPages, validPage + 1))}
        disabled={validPage >= totalPages}
      >
        Next
      </Button>
    </div>
  );
}
