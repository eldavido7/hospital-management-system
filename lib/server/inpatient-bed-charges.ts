import { Prisma } from "@/lib/generated/prisma/client";

export type BedChargeSegment = {
  bedId: string;
  bedNumber: string;
  wardName: string;
  wardTier: string;
  dailyRate: Prisma.Decimal;
  start: Date;
  end: Date;
};

export function hospitalLocalCalendarDateKey(date: Date, timezone = "Africa/Lagos") {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function hospitalCalendarDayDifference(start: Date, end: Date, timezone = "Africa/Lagos") {
  if (end.getTime() <= start.getTime()) return 0;
  const startDate = new Date(`${hospitalLocalCalendarDateKey(start, timezone)}T00:00:00.000Z`);
  const endDate = new Date(`${hospitalLocalCalendarDateKey(end, timezone)}T00:00:00.000Z`);
  return Math.max(0, Math.round((endDate.getTime() - startDate.getTime()) / 86400000));
}

export function calculateInpatientBedCharges(
  segments: BedChargeSegment[],
  end: Date,
  timezone = "Africa/Lagos",
) {
  if (segments.length === 0) return { billableDays: 1, allocations: [], charges: [] };

  const normalized = segments.map((segment) => ({
    ...segment,
    end: segment.end.getTime() > end.getTime() ? end : segment.end,
  }));
  const stayStart = normalized[0].start;
  const billableDays = Math.max(1, hospitalCalendarDayDifference(stayStart, end, timezone));
  const allocations = normalized.map((segment) =>
    Math.max(
      0,
      hospitalCalendarDayDifference(segment.start, segment.end, timezone),
    ),
  );
  const allocated = allocations.reduce((sum, value) => sum + value, 0);
  if (allocated < billableDays) {
    allocations[allocations.length - 1] += billableDays - allocated;
  } else if (allocated > billableDays) {
    let excess = allocated - billableDays;
    for (let index = allocations.length - 1; index >= 0 && excess > 0; index -= 1) {
      const reduce = Math.min(excess, allocations[index]);
      allocations[index] -= reduce;
      excess -= reduce;
    }
  }

  const charges = normalized.map((segment, index) => {
    const days = allocations[index] ?? 0;
    return {
      segment,
      days,
      amount: new Prisma.Decimal(segment.dailyRate).mul(days).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    };
  });

  return { billableDays, allocations, charges };
}
