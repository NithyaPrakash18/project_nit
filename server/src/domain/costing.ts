export interface VarianceResult {
  variancePct: number;
  flagged: boolean;
}

/**
 * Calculates variance percentage ((actual - planned) / planned) * 100
 * rounded to 2 decimal places, and flags if |variancePct| > tolerancePct.
 */
export function calculateVariance(
  plannedQtyMilli: number,
  actualQtyMilli: number,
  tolerancePct: number = 3.0
): VarianceResult {
  if (plannedQtyMilli <= 0) {
    return { variancePct: 0, flagged: actualQtyMilli > 0 };
  }
  const rawPct = ((actualQtyMilli - plannedQtyMilli) / plannedQtyMilli) * 100;
  const variancePct = Math.round(rawPct * 100) / 100;
  const flagged = Math.abs(variancePct) > tolerancePct + 1e-9;
  return { variancePct, flagged };
}

/**
 * Moving Weighted Average Cost (WAC) issue valuation:
 * issueValuePaisa = round(currentTotalValuePaisa * issueQtyMilli / currentStockQtyMilli)
 * Using BigInt intermediate arithmetic prevents floating-point drift when unit rates
 * have fractional paisa (e.g. ₹43.125/kg * 40 kg = exact ₹1,725.00).
 */
export function calculateWacIssueValuePaisa(
  currentStockQtyMilli: number,
  currentTotalValuePaisa: number,
  issueQtyMilli: number
): number {
  if (issueQtyMilli <= 0) return 0;
  if (currentStockQtyMilli <= 0 || currentTotalValuePaisa <= 0) return 0;
  if (issueQtyMilli >= currentStockQtyMilli) {
    // Issuing entire remaining stock clears exact remaining ledger value
    return currentTotalValuePaisa;
  }
  const num = BigInt(currentTotalValuePaisa) * BigInt(issueQtyMilli);
  const den = BigInt(currentStockQtyMilli);
  const rounded = (num + den / 2n) / den;
  return Number(rounded);
}

/**
 * Computes integer cost per packet (in paisa) from total run cost and good output packets.
 */
export function calculateCostPerPacketPaisa(
  totalCostPaisa: number,
  actualGoodYieldMilli: number
): number {
  const packets = actualGoodYieldMilli / 1000;
  if (packets <= 0) return 0;
  return Math.round(totalCostPaisa / packets);
}
