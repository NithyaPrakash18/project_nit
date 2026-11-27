import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toMilliBase, fromMilliBase, computeLineValuePaisa } from '../src/domain/units.js';
import { calculateGstBreakdown, inrToPaisa, paisaToIndianWords } from '../src/domain/money.js';
import {
  calculateVariance,
  calculateWacIssueValuePaisa,
  calculateCostPerPacketPaisa,
} from '../src/domain/costing.js';

describe('Unit Conversions & Exact Quantities', () => {
  it('converts mass (kg <-> g) and volume (L <-> ml) accurately', () => {
    assert.equal(toMilliBase(40, 'kg', 'mass'), 40_000_000);
    assert.equal(toMilliBase(1.2, 'kg', 'mass'), 1_200_000);
    assert.equal(fromMilliBase(1_200_000, 'g', 'mass'), 1200);
    assert.equal(toMilliBase(10.5, 'L', 'volume'), 10_500_000);
    assert.equal(fromMilliBase(10_500_000, 'ml', 'volume'), 10500);
  });

  it('converts cartons <-> packets using item packets_per_carton', () => {
    const qtyMilli = toMilliBase(9, 'carton', 'count', 20);
    assert.equal(qtyMilli, 180_000);
    assert.equal(fromMilliBase(qtyMilli, 'packet', 'count', 20), 180);
  });

  it('rejects incompatible unit family conversions', () => {
    assert.throws(() => toMilliBase(5, 'L', 'mass'), /incompatible/i);
    assert.throws(() => toMilliBase(5, 'kg', 'count'), /incompatible/i);
  });

  it('computes line value in integer paisa without float drift', () => {
    const fiftyKg = toMilliBase(60, 'kg', 'mass');
    assert.equal(computeLineValuePaisa(fiftyKg, 4500, 'kg', 'mass'), 270_000);
    const halfKg = toMilliBase(500, 'g', 'mass');
    assert.equal(computeLineValuePaisa(halfKg, 4500, 'kg', 'mass'), 2250);
  });
});

describe('GST & Integer Paisa Arithmetic', () => {
  it('computes intra-state CGST + SGST (Tamil Nadu -> Tamil Nadu @ 5%)', () => {
    // 150 packets * ₹50 = ₹7,500 = 750,000 paisa
    const taxable = 150 * inrToPaisa(50);
    const gst = calculateGstBreakdown(taxable, 500, '33', '33');
    assert.equal(gst.isInterstate, false);
    assert.equal(gst.taxablePaisa, 750_000);
    assert.equal(gst.cgstPaisa, 18_750); // ₹187.50
    assert.equal(gst.sgstPaisa, 18_750); // ₹187.50
    assert.equal(gst.igstPaisa, 0);
    assert.equal(gst.totalPaisa, 787_500); // ₹7,875.00
  });

  it('computes inter-state IGST (Tamil Nadu -> Karnataka @ 5%)', () => {
    // 120 packets * ₹50 = ₹6,000 = 600,000 paisa
    const taxable = 120 * inrToPaisa(50);
    const gst = calculateGstBreakdown(taxable, 500, '33', '29');
    assert.equal(gst.isInterstate, true);
    assert.equal(gst.cgstPaisa, 0);
    assert.equal(gst.sgstPaisa, 0);
    assert.equal(gst.igstPaisa, 30_000); // ₹300.00
    assert.equal(gst.totalPaisa, 630_000); // ₹6,300.00
  });

  it('formats Indian currency words cleanly', () => {
    assert.equal(paisaToIndianWords(787_500), 'Rupees Seven Thousand Eight Hundred Seventy Five Only');
  });
});

describe('WAC Costing & Variance Logic', () => {
  it('computes exact Moving Weighted Average Cost for benchmark flour issue', () => {
    // Opening: 100 kg @ ₹42 = ₹4,200 (420,000 paisa)
    // Purchase: 60 kg @ ₹45 = ₹2,700 (270,000 paisa)
    // Total stock: 160 kg, total value: ₹6,900 (690,000 paisa) -> ₹43.125/kg
    // Issue: 40 kg -> exact ₹1,725.00 (172,500 paisa)
    const issueVal = calculateWacIssueValuePaisa(160_000_000, 690_000, 40_000_000);
    assert.equal(issueVal, 172_500);
  });

  it('flags oil (+5%) and yield (-6%) variance beyond 3% tolerance', () => {
    const oilVar = calculateVariance(10_000_000, 10_500_000, 3.0);
    assert.equal(oilVar.variancePct, 5);
    assert.equal(oilVar.flagged, true);

    const yieldVar = calculateVariance(200_000, 188_000, 3.0);
    assert.equal(yieldVar.variancePct, -6);
    assert.equal(yieldVar.flagged, true);

    const flourVar = calculateVariance(40_000_000, 40_000_000, 3.0);
    assert.equal(flourVar.variancePct, 0);
    assert.equal(flourVar.flagged, false);
  });

  it('computes benchmark cost per packet accurately', () => {
    // Material ₹3,435 (1725 flour + 1470 oil + 240 spice) + Packaging ₹620 (485 pouches + 135 cartons) + Overhead ₹1,800 = ₹5,855
    const totalCostPaisa = 585_500;
    const costPerPkt = calculateCostPerPacketPaisa(totalCostPaisa, 188_000);
    assert.equal(costPerPkt, 3114); // ₹31.14 per packet
  });
});
