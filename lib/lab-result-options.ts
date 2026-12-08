const reactiveResultOptions = ["Non-reactive", "Reactive"] as const;
const negativeResultOptions = ["Negative", "Positive"] as const;
const detectedResultOptions = ["Not detected", "Detected"] as const;
const presenceResultOptions = ["Absent", "Present"] as const;

export function getLabResultOptions(
  testName: string,
  parameterName?: string,
  normalRange?: string,
): readonly string[] | undefined {
  const name = `${testName} ${parameterName ?? ""}`;
  if (
    (/\bhiv\b/i.test(name) && /\b(screen(?:ing)?|antibody|antigen|rapid)\b/i.test(name)) ||
    /\b(?:hbsag|hcv\s+antibody|hepatitis\s+[bc]\s+(?:surface\s+)?(?:antigen|antibody|screen(?:ing)?))\b/i.test(name)
  ) {
    return reactiveResultOptions;
  }
  if (
    (/\bmalaria\b/i.test(testName) && /\b(?:test|screen|parasite|smear|microscopy|rapid)\b/i.test(testName)) ||
    (/\b(?:pregnancy|hcg)\b/i.test(testName) && /\b(?:test|screen|rapid)\b/i.test(testName))
  ) {
    return negativeResultOptions;
  }

  const range = normalRange?.trim().toLowerCase();
  if (!range) return undefined;
  if (/^(?:non[-\s]?reactive|reactive)(?:\s*(?:\/|,|\bor\b)\s*(?:non[-\s]?reactive|reactive))?$/.test(range)) {
    return reactiveResultOptions;
  }
  if (/^(?:negative|positive)(?:\s*(?:\/|,|\bor\b)\s*(?:negative|positive))?$/.test(range)) {
    return negativeResultOptions;
  }
  if (/^(?:not detected|detected)(?:\s*(?:\/|,|\bor\b)\s*(?:not detected|detected))?$/.test(range)) {
    return detectedResultOptions;
  }
  if (/^(?:absent|present)(?:\s*(?:\/|,|\bor\b)\s*(?:absent|present))?$/.test(range)) {
    return presenceResultOptions;
  }
  return undefined;
}

export function canonicalLabResult(value: string, options: readonly string[]) {
  const normalizedValue = value.trim().toLocaleLowerCase();
  return options.find((option) => option.toLocaleLowerCase() === normalizedValue) ?? null;
}

export function isLabResultAbnormal(value: string, range: string) {
  const normalizedRange = range.trim();
  const normalizedValue = value.trim().toLowerCase();
  if (!normalizedRange || !normalizedValue) return false;
  if (/negative|non[-\s]?reactive/i.test(normalizedRange)) {
    return !/\bnon[-\s]?reactive\b/.test(normalizedValue) &&
      /\b(?:positive|reactive)\b/.test(normalizedValue);
  }
  if (normalizedRange.includes(",")) return false;
  const numericValue = Number.parseFloat(normalizedValue.replace(/,/g, ""));
  if (!Number.isFinite(numericValue)) return false;
  const compact = normalizedRange.replace(/,/g, "");
  const between = /^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)/.exec(compact);
  if (between) return numericValue < Number(between[1]) || numericValue > Number(between[2]);
  const bound = /^([<>])\s*(-?\d+(?:\.\d+)?)/.exec(compact);
  if (!bound) return false;
  return bound[1] === "<" ? numericValue >= Number(bound[2]) : numericValue <= Number(bound[2]);
}
