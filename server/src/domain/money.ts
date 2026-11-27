export interface GstBreakdown {
  taxablePaisa: number;
  cgstPaisa: number;
  sgstPaisa: number;
  igstPaisa: number;
  totalTaxPaisa: number;
  totalPaisa: number;
  isInterstate: boolean;
}

/**
 * Converts INR decimal (e.g. 45.50) to exact integer paisa (4550).
 */
export function inrToPaisa(inr: number): number {
  if (!Number.isFinite(inr)) {
    throw new Error(`Invalid INR amount: ${inr}`);
  }
  return Math.round(inr * 100);
}

export function paisaToInr(paisa: number): number {
  return paisa / 100;
}

export function formatInr(paisa: number): string {
  const neg = paisa < 0;
  const abs = Math.abs(paisa);
  const rupees = (abs / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${neg ? '-' : ''}₹${rupees}`;
}

/**
 * Calculates GST in integer paisa from taxable value and rate in basis points (e.g. 500 = 5%).
 * Intra-state (same state code): splits equally into CGST + SGST.
 * Inter-state (different state code): applies full IGST.
 */
export function calculateGstBreakdown(
  taxablePaisa: number,
  gstRateBps: number,
  factoryStateCode: string,
  placeOfSupplyStateCode: string
): GstBreakdown {
  const isInterstate = factoryStateCode.trim() !== placeOfSupplyStateCode.trim();
  const totalTaxPaisa = Number(
    (BigInt(taxablePaisa) * BigInt(gstRateBps) + 5000n) / 10000n
  );

  if (isInterstate) {
    return {
      taxablePaisa,
      cgstPaisa: 0,
      sgstPaisa: 0,
      igstPaisa: totalTaxPaisa,
      totalTaxPaisa,
      totalPaisa: taxablePaisa + totalTaxPaisa,
      isInterstate: true,
    };
  }

  // Split evenly into CGST and SGST; if odd paisa exists, CGST gets floor and SGST gets remainder
  const cgstPaisa = Math.floor(totalTaxPaisa / 2);
  const sgstPaisa = totalTaxPaisa - cgstPaisa;

  return {
    taxablePaisa,
    cgstPaisa,
    sgstPaisa,
    igstPaisa: 0,
    totalTaxPaisa,
    totalPaisa: taxablePaisa + totalTaxPaisa,
    isInterstate: false,
  };
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigitsToWords(n: number): string {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o ? `${TENS[t]} ${ONES[o]}` : TENS[t];
}

function intToIndianWords(num: number): string {
  if (num === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(num / 10000000);
  num %= 10000000;
  const lakh = Math.floor(num / 100000);
  num %= 100000;
  const thousand = Math.floor(num / 1000);
  num %= 1000;
  const hundred = Math.floor(num / 100);
  const rest = num % 100;

  if (crore) parts.push(`${intToIndianWords(crore)} Crore`);
  if (lakh) parts.push(`${twoDigitsToWords(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (hundred) parts.push(`${ONES[hundred]} Hundred`);
  if (rest) parts.push(twoDigitsToWords(rest));
  return parts.join(' ');
}

export function paisaToIndianWords(paisa: number): string {
  const abs = Math.abs(Math.round(paisa));
  const rupees = Math.floor(abs / 100);
  const remPaisa = abs % 100;
  const rupeePart = `Rupees ${intToIndianWords(rupees)}`;
  if (remPaisa === 0) {
    return `${rupeePart} Only`;
  }
  return `${rupeePart} and ${twoDigitsToWords(remPaisa)} Paise Only`;
}
