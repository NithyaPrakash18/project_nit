export type UnitFamily = 'mass' | 'volume' | 'count';
export type UnitName = 'kg' | 'g' | 'L' | 'ml' | 'piece' | 'packet' | 'carton';

const UNIT_FAMILY_MAP: Record<UnitName, UnitFamily> = {
  kg: 'mass',
  g: 'mass',
  L: 'volume',
  ml: 'volume',
  piece: 'count',
  packet: 'count',
  carton: 'count',
};

export function getUnitFamily(unit: UnitName): UnitFamily {
  const family = UNIT_FAMILY_MAP[unit];
  if (!family) {
    throw new Error(`Unsupported unit: ${unit}`);
  }
  return family;
}

/**
 * Returns the multiplier to convert 1 display unit into integer milli-base units.
 * - mass base: 1 g = 1,000 milli-g (1 kg = 1,000,000)
 * - volume base: 1 ml = 1,000 milli-ml (1 L = 1,000,000)
 * - count base: 1 piece/packet = 1,000 milli-pieces (1 carton = packetsPerCarton * 1,000)
 */
export function getMilliFactor(
  unit: UnitName,
  expectedFamily: UnitFamily,
  packetsPerCarton?: number | null
): number {
  const actualFamily = getUnitFamily(unit);
  if (actualFamily !== expectedFamily) {
    throw new Error(
      `Unit "${unit}" (${actualFamily}) is incompatible with item unit family "${expectedFamily}"`
    );
  }

  switch (unit) {
    case 'g':
    case 'ml':
    case 'piece':
    case 'packet':
      return 1_000;
    case 'kg':
    case 'L':
      return 1_000_000;
    case 'carton': {
      if (!packetsPerCarton || packetsPerCarton <= 0) {
        throw new Error('Cannot convert cartons: packets_per_carton is not configured on item');
      }
      return packetsPerCarton * 1_000;
    }
  }
}

export function toMilliBase(
  qty: number,
  unit: UnitName,
  expectedFamily: UnitFamily,
  packetsPerCarton?: number | null
): number {
  if (!Number.isFinite(qty) || qty < 0) {
    throw new Error(`Invalid quantity: ${qty}`);
  }
  const factor = getMilliFactor(unit, expectedFamily, packetsPerCarton);
  return Math.round(qty * factor);
}

export function fromMilliBase(
  qtyMilli: number,
  targetUnit: UnitName,
  expectedFamily: UnitFamily,
  packetsPerCarton?: number | null
): number {
  const factor = getMilliFactor(targetUnit, expectedFamily, packetsPerCarton);
  return qtyMilli / factor;
}

export function formatQty(
  qtyMilli: number,
  displayUnit: UnitName,
  expectedFamily: UnitFamily,
  packetsPerCarton?: number | null
): string {
  const value = fromMilliBase(qtyMilli, displayUnit, expectedFamily, packetsPerCarton);
  const formatted = Number.isInteger(value)
    ? value.toString()
    : Number(value.toFixed(3)).toString();
  return `${formatted} ${displayUnit}`;
}

export function computeLineValuePaisa(
  qtyMilli: number,
  unitRatePaisa: number,
  unit: UnitName,
  expectedFamily: UnitFamily,
  packetsPerCarton?: number | null
): number {
  const factor = getMilliFactor(unit, expectedFamily, packetsPerCarton);
  const numerator = BigInt(qtyMilli) * BigInt(unitRatePaisa);
  const divisor = BigInt(factor);
  const half = divisor / 2n;
  const rounded = numerator >= 0n ? (numerator + half) / divisor : (numerator - half) / divisor;
  return Number(rounded);
}
