import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import type { DatabaseSync } from 'node:sqlite';
import { paisaToIndianWords } from '../domain/money.js';
import { getInvoiceDetail } from './salesService.js';
import {
  getSalesRegisterReport,
  getGstSummaryReport,
  getPurchaseRegisterReport,
  getStockReport,
  getProductionReport,
  getCollectionsAndOutstandingReport,
  type DateFilter,
} from './reportsService.js';

function pdfRs(paisa: number): string {
  const neg = paisa < 0;
  const val = (Math.abs(paisa) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${neg ? '-' : ''}Rs. ${val}`;
}

function escapeXml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function generateInvoicePdfBuffer(
  db: DatabaseSync,
  invoiceId: number
): Promise<Buffer> {
  const company = db
    .prepare('SELECT * FROM company_settings WHERE id = 1')
    .get() as Record<string, string>;
  const inv = getInvoiceDetail(db, invoiceId) as Record<string, any> | null;
  if (!inv) {
    throw new Error(`Invoice #${invoiceId} not found`);
  }

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header banner
    doc.fontSize(16).font('Helvetica-Bold').text('TAX INVOICE', { align: 'center' });
    doc.moveDown(0.3);
    doc.fontSize(13).text(company.name, { align: 'center' });
    doc
      .fontSize(9)
      .font('Helvetica')
      .text(company.address, { align: 'center' })
      .text(`GSTIN: ${company.gstin}  |  State: ${company.state_name} (${company.state_code})  |  Ph: ${company.phone}`, {
        align: 'center',
      });

    doc.moveDown(0.7);
    doc.moveTo(40, doc.y).lineTo(555, doc.y).stroke('#44403c');
    doc.moveDown(0.5);

    const topY = doc.y;
    // Left: Bill To
    doc.fontSize(9).font('Helvetica-Bold').text('Bill To:', 40, topY);
    doc
      .font('Helvetica')
      .text(inv.customer_name, 40, topY + 14)
      .text(inv.customer_address || '', 40, topY + 27, { width: 250 })
      .text(
        `GSTIN: ${inv.customer_gstin || 'Unregistered'}  |  Place of Supply: ${inv.place_of_supply_state_name} (${inv.place_of_supply_state_code})`,
        40,
        topY + 54,
        { width: 270 }
      );

    // Right: Invoice Meta
    doc.font('Helvetica-Bold').text(`Invoice No: ${inv.invoice_no}`, 330, topY);
    doc
      .font('Helvetica')
      .text(`Invoice Date: ${inv.invoice_date}`, 330, topY + 14)
      .text(`Due Date: ${inv.due_date}`, 330, topY + 27)
      .text(`Order Ref: ${inv.order_no}`, 330, topY + 40)
      .text(`Status: ${inv.status}  |  Regime: ${inv.is_interstate ? 'IGST' : 'CGST + SGST'}`, 330, topY + 53);

    doc.y = topY + 80;
    doc.moveTo(40, doc.y).lineTo(555, doc.y).stroke('#d6d3d1');
    doc.moveDown(0.4);

    // Table Header
    const colX = { item: 40, hsn: 185, qty: 245, rate: 295, taxable: 355, tax: 425, total: 495 };
    const hdrY = doc.y;
    doc.fontSize(8.5).font('Helvetica-Bold');
    doc.text('Product', colX.item, hdrY);
    doc.text('HSN', colX.hsn, hdrY);
    doc.text('Qty (Pkt)', colX.qty, hdrY);
    doc.text('Rate', colX.rate, hdrY);
    doc.text('Taxable', colX.taxable, hdrY);
    doc.text(inv.is_interstate ? 'IGST' : 'CGST+SGST', colX.tax, hdrY);
    doc.text('Total', colX.total, hdrY);

    doc.moveDown(0.4);
    doc.moveTo(40, doc.y).lineTo(555, doc.y).stroke('#78716c');
    doc.moveDown(0.4);

    doc.font('Helvetica').fontSize(8.5);
    for (const line of inv.lines) {
      const y = doc.y;
      const qtyPkt = (line.qty_milli / 1000).toFixed(0);
      const gstAmt = inv.is_interstate ? line.igst_paisa : line.cgst_paisa + line.sgst_paisa;
      doc.text(`${line.product_name}`, colX.item, y, { width: 140 });
      doc.text(line.hsn_code, colX.hsn, y);
      doc.text(qtyPkt, colX.qty, y);
      doc.text(pdfRs(line.unit_price_paisa), colX.rate, y);
      doc.text(pdfRs(line.taxable_paisa), colX.taxable, y);
      doc.text(`${pdfRs(gstAmt)} (${(line.gst_rate_bps / 100).toFixed(0)}%)`, colX.tax, y);
      doc.text(pdfRs(line.total_paisa), colX.total, y);
      doc.moveDown(0.8);
    }

    doc.moveTo(40, doc.y).lineTo(555, doc.y).stroke('#78716c');
    doc.moveDown(0.6);

    // Totals Box
    const sumX = 340;
    doc.fontSize(9).font('Helvetica');
    doc.text(`Taxable Value:`, sumX, doc.y);
    doc.text(pdfRs(inv.taxable_paisa), 470, doc.y - 11, { align: 'right', width: 85 });

    if (inv.is_interstate) {
      doc.text(`IGST:`, sumX, doc.y + 3);
      doc.text(pdfRs(inv.igst_paisa), 470, doc.y - 8, { align: 'right', width: 85 });
    } else {
      doc.text(`CGST:`, sumX, doc.y + 3);
      doc.text(pdfRs(inv.cgst_paisa), 470, doc.y - 8, { align: 'right', width: 85 });
      doc.text(`SGST:`, sumX, doc.y + 3);
      doc.text(pdfRs(inv.sgst_paisa), 470, doc.y - 8, { align: 'right', width: 85 });
    }

    doc.moveDown(0.3);
    doc.font('Helvetica-Bold').fontSize(10.5);
    doc.text(`Invoice Total:`, sumX, doc.y);
    doc.text(pdfRs(inv.total_paisa), 470, doc.y - 12, { align: 'right', width: 85 });

    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(9);
    doc.text(`Paid to Date: ${pdfRs(inv.paid_paisa)}   |   Balance Due: ${pdfRs(inv.outstanding_paisa)}`, 40, doc.y);

    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(8.5).text('Amount in Words: ', { continued: true });
    doc.font('Helvetica').text(paisaToIndianWords(inv.total_paisa));

    if (inv.irn_mock) {
      doc.moveDown(0.6);
      doc.fontSize(7.5).fillColor('#57534e').text(`Mock e-Invoice IRN: ${inv.irn_mock}`);
      doc.fillColor('#000000');
    }

    doc.moveDown(2);
    doc.fontSize(8.5).text(`For ${company.name}`, 380, doc.y);
    doc.moveDown(1.8);
    doc.text('Authorised Signatory', 380, doc.y);

    doc.end();
  });
}

export function generateMonthlyReportPdfBuffer(
  db: DatabaseSync,
  filter: DateFilter
): Promise<Buffer> {
  const company = db
    .prepare('SELECT * FROM company_settings WHERE id = 1')
    .get() as Record<string, string>;
  const sales = getSalesRegisterReport(db, filter);
  const gst = getGstSummaryReport(db, filter) as any;
  const stock = getStockReport(db, filter) as any;
  const prod = getProductionReport(db, filter) as any[];
  const coll = getCollectionsAndOutstandingReport(db, filter) as any;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 36 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(14).font('Helvetica-Bold').text(`${company.name} — Monthly Auditor Pack`, { align: 'center' });
    doc
      .fontSize(8.5)
      .font('Helvetica')
      .text(
        `GSTIN: ${company.gstin}  |  Period: ${filter.fromDate || 'Beginning'} to ${filter.toDate || 'Current'}`,
        { align: 'center' }
      );
    doc.moveDown(0.8);

    // 1. GSTR-3B Summary
    doc.fontSize(11).font('Helvetica-Bold').text('1. GST Summary of Outward Supplies (GSTR-3B Shape)');
    doc.fontSize(8.5).font('Helvetica').moveDown(0.2);
    const g3b = gst.gstr3b || {};
    doc.text(
      `Invoices: ${g3b.invoice_count || 0}  |  Taxable: ${pdfRs(g3b.total_taxable_paisa || 0)}  |  CGST: ${pdfRs(g3b.total_cgst_paisa || 0)}  |  SGST: ${pdfRs(g3b.total_sgst_paisa || 0)}  |  IGST: ${pdfRs(g3b.total_igst_paisa || 0)}  |  Total: ${pdfRs(g3b.total_invoice_paisa || 0)}`
    );
    doc.moveDown(0.6);

    // 2. Sales Register
    doc.fontSize(11).font('Helvetica-Bold').text('2. Sales Register');
    doc.fontSize(8).font('Helvetica').moveDown(0.2);
    for (const inv of sales.invoices as any[]) {
      doc.text(
        `${inv.invoice_no} | ${inv.invoice_date} | ${inv.customer_name} (${inv.place_of_supply_state_name}) | Taxable ${pdfRs(inv.taxable_paisa)} | Total ${pdfRs(inv.total_paisa)} | Paid ${pdfRs(inv.paid_paisa)} | ${inv.status}`
      );
    }
    if ((sales.invoices as any[]).length === 0) doc.text('No invoices in selected range.');
    doc.moveDown(0.6);

    // 3. Stock Summary
    doc.fontSize(11).font('Helvetica-Bold').text('3. Stock Summary (Ledger-Reconciled)');
    doc.fontSize(8).font('Helvetica').moveDown(0.2);
    for (const s of stock.summary) {
      const unitDiv = s.unit_family === 'count' ? 1000 : 1000000;
      const op = (s.opening_milli / unitDiv).toFixed(2);
      const rec = (s.receipts_milli / unitDiv).toFixed(2);
      const iss = (s.issues_milli / unitDiv).toFixed(2);
      const cl = (s.closing_milli / unitDiv).toFixed(2);
      doc.text(
        `${s.sku} ${s.name} (${s.default_unit}): Open ${op} + Rec ${rec} - Iss ${iss} = Close ${cl} | Value ${pdfRs(s.closing_value_paisa)}`
      );
    }
    doc.moveDown(0.6);

    // 4. Production & Variance
    doc.fontSize(11).font('Helvetica-Bold').text('4. Production Runs, Variance & Cost per Packet');
    doc.fontSize(8).font('Helvetica').moveDown(0.2);
    for (const r of prod) {
      doc.text(
        `${r.run_no} (${r.run_date}) | ${r.product_name} | Planned ${r.planned_yield_milli / 1000} vs Good ${r.actual_good_yield_milli / 1000} pkt (Var ${r.yield_variance_pct}%${r.yield_flagged ? ' FLAGGED' : ''}) | Total Cost ${pdfRs(r.total_cost_paisa)} | Cost/Pkt ${pdfRs(r.cost_per_packet_paisa)}`
      );
    }
    if (prod.length === 0) doc.text('No production runs in selected range.');
    doc.moveDown(0.6);

    // 5. Receivables & Ageing
    doc.fontSize(11).font('Helvetica-Bold').text('5. Customer Outstanding & Ageing');
    doc.fontSize(8).font('Helvetica').moveDown(0.2);
    for (const c of coll.outstandingByCustomer) {
      doc.text(
        `${c.customerName}: Invoiced ${pdfRs(c.invoicedPaisa)} | Paid ${pdfRs(c.paidPaisa)} | Outstanding ${pdfRs(c.outstandingPaisa)} (0-30d: ${pdfRs(c.bucket0_30Paisa)})`
      );
    }
    if (coll.outstandingByCustomer.length === 0) doc.text('No receivables in selected range.');

    doc.end();
  });
}

export async function generateMonthlyReportWorkbookBuffer(
  db: DatabaseSync,
  filter: DateFilter
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Cauvery Crunch Order-to-Audit System';
  wb.created = new Date();

  const sales = getSalesRegisterReport(db, filter) as any;
  const gst = getGstSummaryReport(db, filter) as any;
  const purchases = getPurchaseRegisterReport(db, filter) as any;
  const stock = getStockReport(db, filter) as any;
  const prod = getProductionReport(db, filter) as any[];
  const coll = getCollectionsAndOutstandingReport(db, filter) as any;

  // Sheet 1: Sales Register
  const s1 = wb.addWorksheet('Sales Register');
  s1.addRow([
    'Invoice No',
    'Date',
    'Customer',
    'GSTIN',
    'Place of Supply',
    'Taxable (INR)',
    'CGST (INR)',
    'SGST (INR)',
    'IGST (INR)',
    'Total (INR)',
    'Paid (INR)',
    'Status',
  ]);
  for (const inv of sales.invoices) {
    s1.addRow([
      inv.invoice_no,
      inv.invoice_date,
      inv.customer_name,
      inv.customer_gstin || '',
      `${inv.place_of_supply_state_code}-${inv.place_of_supply_state_name}`,
      inv.taxable_paisa / 100,
      inv.cgst_paisa / 100,
      inv.sgst_paisa / 100,
      inv.igst_paisa / 100,
      inv.total_paisa / 100,
      inv.paid_paisa / 100,
      inv.status,
    ]);
  }

  // Sheet 2: GST Summary
  const s2 = wb.addWorksheet('GST Summary');
  s2.addRow(['GSTR-3B Outward Supplies']);
  s2.addRow(['Invoices', 'Taxable (INR)', 'CGST (INR)', 'SGST (INR)', 'IGST (INR)', 'Total (INR)']);
  s2.addRow([
    gst.gstr3b.invoice_count,
    gst.gstr3b.total_taxable_paisa / 100,
    gst.gstr3b.total_cgst_paisa / 100,
    gst.gstr3b.total_sgst_paisa / 100,
    gst.gstr3b.total_igst_paisa / 100,
    gst.gstr3b.total_invoice_paisa / 100,
  ]);
  s2.addRow([]);
  s2.addRow(['HSN Summary']);
  s2.addRow(['HSN', 'Description', 'GST %', 'Qty (Pkt)', 'Taxable (INR)', 'CGST', 'SGST', 'IGST', 'Total']);
  for (const h of gst.hsnSummary) {
    s2.addRow([
      h.hsn_code,
      h.description,
      h.gst_rate_pct,
      h.total_qty_milli / 1000,
      h.taxable_paisa / 100,
      h.cgst_paisa / 100,
      h.sgst_paisa / 100,
      h.igst_paisa / 100,
      h.total_paisa / 100,
    ]);
  }

  // Sheet 3: Purchase Register
  const s3 = wb.addWorksheet('Purchase Register');
  s3.addRow(['Purchase No', 'Date', 'Supplier', 'Supplier GSTIN', 'Item', 'Batch', 'Qty', 'Unit', 'Rate (INR)', 'GST (INR)', 'Total (INR)']);
  for (const pl of purchases.lines) {
    const div = pl.input_unit === 'kg' || pl.input_unit === 'L' ? 1000000 : 1000;
    s3.addRow([
      pl.purchase_no,
      pl.purchase_date,
      pl.supplier_name,
      '',
      pl.item_name,
      pl.batch_code,
      pl.qty_milli / div,
      pl.input_unit,
      pl.unit_rate_paisa / 100,
      pl.gst_paisa / 100,
      pl.line_total_paisa / 100,
    ]);
  }

  // Sheet 4: Stock Summary
  const s4 = wb.addWorksheet('Stock Summary');
  s4.addRow(['SKU', 'Item', 'Category', 'Unit', 'Opening', 'Receipts', 'Issues', 'Adjustments', 'Closing', 'Closing Value (INR)']);
  for (const st of stock.summary) {
    const div = st.unit_family === 'count' ? 1000 : 1000000;
    s4.addRow([
      st.sku,
      st.name,
      st.item_type,
      st.default_unit,
      st.opening_milli / div,
      st.receipts_milli / div,
      st.issues_milli / div,
      st.adjustments_milli / div,
      st.closing_milli / div,
      st.closing_value_paisa / 100,
    ]);
  }

  // Sheet 5: Stock Ledger
  const s5 = wb.addWorksheet('Stock Ledger');
  s5.addRow(['ID', 'Timestamp', 'SKU', 'Item', 'Movement', 'Batch', 'Qty Change', 'Unit', 'Value Change (INR)', 'Source Ref', 'Notes']);
  for (const l of stock.ledger) {
    const div = l.unit_family === 'count' ? 1000 : 1000000;
    s5.addRow([
      l.id,
      l.created_at,
      l.sku,
      l.item_name,
      l.movement_type,
      l.batch_code || '',
      l.qty_milli / div,
      l.default_unit,
      l.value_paisa / 100,
      l.source_ref,
      l.notes || '',
    ]);
  }

  // Sheet 6: Production & Costing
  const s6 = wb.addWorksheet('Production & Costing');
  s6.addRow(['Run No', 'Date', 'Product', 'Planned Pkt', 'Actual Good Pkt', 'Damaged Pouches', 'Yield Var %', 'Flagged', 'Material (INR)', 'Packaging (INR)', 'Overhead (INR)', 'Total Cost (INR)', 'Cost/Pkt (INR)']);
  for (const r of prod) {
    s6.addRow([
      r.run_no,
      r.run_date,
      r.product_name,
      r.planned_yield_milli / 1000,
      r.actual_good_yield_milli / 1000,
      r.damaged_pouches_milli / 1000,
      r.yield_variance_pct,
      r.yield_flagged ? 'YES' : 'NO',
      r.material_cost_paisa / 100,
      r.packaging_cost_paisa / 100,
      r.overhead_cost_paisa / 100,
      r.total_cost_paisa / 100,
      r.cost_per_packet_paisa / 100,
    ]);
  }

  // Sheet 7: Receivables & Ageing
  const s7 = wb.addWorksheet('Receivables & Ageing');
  s7.addRow(['Customer', 'Type', 'State', 'Invoiced (INR)', 'Paid (INR)', 'Outstanding (INR)', '0-30 Days', '31-60 Days', '61-90 Days', '90+ Days']);
  for (const c of coll.outstandingByCustomer) {
    s7.addRow([
      c.customerName,
      c.customerType,
      c.stateName,
      c.invoicedPaisa / 100,
      c.paidPaisa / 100,
      c.outstandingPaisa / 100,
      c.bucket0_30Paisa / 100,
      c.bucket31_60Paisa / 100,
      c.bucket61_90Paisa / 100,
      c.bucket90PlusPaisa / 100,
    ]);
  }

  // Style header rows across sheets
  for (const sheet of wb.worksheets) {
    const header = sheet.getRow(1);
    header.font = { bold: true };
    sheet.columns.forEach((col) => {
      col.width = 18;
    });
  }

  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}

export function generateCsvForReport(
  db: DatabaseSync,
  reportType: string,
  filter: DateFilter
): string {
  const rows: unknown[][] = [];

  if (reportType === 'sales') {
    const sales = getSalesRegisterReport(db, filter) as any;
    rows.push(['Invoice No', 'Date', 'Customer', 'State', 'Taxable (INR)', 'CGST', 'SGST', 'IGST', 'Total (INR)', 'Paid (INR)', 'Status']);
    for (const inv of sales.invoices) {
      rows.push([
        inv.invoice_no,
        inv.invoice_date,
        inv.customer_name,
        inv.place_of_supply_state_name,
        (inv.taxable_paisa / 100).toFixed(2),
        (inv.cgst_paisa / 100).toFixed(2),
        (inv.sgst_paisa / 100).toFixed(2),
        (inv.igst_paisa / 100).toFixed(2),
        (inv.total_paisa / 100).toFixed(2),
        (inv.paid_paisa / 100).toFixed(2),
        inv.status,
      ]);
    }
  } else if (reportType === 'stock') {
    const stock = getStockReport(db, filter) as any;
    rows.push(['SKU', 'Item', 'Category', 'Unit', 'Opening', 'Receipts', 'Issues', 'Adjustments', 'Closing', 'Closing Value (INR)']);
    for (const st of stock.summary) {
      const div = st.unit_family === 'count' ? 1000 : 1000000;
      rows.push([
        st.sku,
        st.name,
        st.item_type,
        st.default_unit,
        st.opening_milli / div,
        st.receipts_milli / div,
        st.issues_milli / div,
        st.adjustments_milli / div,
        st.closing_milli / div,
        (st.closing_value_paisa / 100).toFixed(2),
      ]);
    }
  } else if (reportType === 'production') {
    const prod = getProductionReport(db, filter) as any[];
    rows.push(['Run No', 'Date', 'Product', 'Planned Pkt', 'Good Pkt', 'Damaged Pouches', 'Yield Var %', 'Total Cost (INR)', 'Cost/Pkt (INR)']);
    for (const r of prod) {
      rows.push([
        r.run_no,
        r.run_date,
        r.product_name,
        r.planned_yield_milli / 1000,
        r.actual_good_yield_milli / 1000,
        r.damaged_pouches_milli / 1000,
        r.yield_variance_pct,
        (r.total_cost_paisa / 100).toFixed(2),
        (r.cost_per_packet_paisa / 100).toFixed(2),
      ]);
    }
  } else {
    const coll = getCollectionsAndOutstandingReport(db, filter) as any;
    rows.push(['Customer', 'Invoiced (INR)', 'Paid (INR)', 'Outstanding (INR)', '0-30 Days', '31-60 Days', '61-90 Days', '90+ Days']);
    for (const c of coll.outstandingByCustomer) {
      rows.push([
        c.customerName,
        (c.invoicedPaisa / 100).toFixed(2),
        (c.paidPaisa / 100).toFixed(2),
        (c.outstandingPaisa / 100).toFixed(2),
        (c.bucket0_30Paisa / 100).toFixed(2),
        (c.bucket31_60Paisa / 100).toFixed(2),
        (c.bucket61_90Paisa / 100).toFixed(2),
        (c.bucket90PlusPaisa / 100).toFixed(2),
      ]);
    }
  }

  return rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
}

export function generateTallyXmlExport(db: DatabaseSync, filter: DateFilter): string {
  const company = db
    .prepare('SELECT name FROM company_settings WHERE id = 1')
    .get() as { name: string };
  const sales = getSalesRegisterReport(db, filter) as any;
  const purchases = getPurchaseRegisterReport(db, filter) as any;

  const voucherBlocks: string[] = [];

  for (const inv of sales.invoices) {
    if (inv.status === 'CANCELLED') continue;
    const totalInr = (inv.total_paisa / 100).toFixed(2);
    const taxableInr = (inv.taxable_paisa / 100).toFixed(2);
    const dateTally = String(inv.invoice_date).replace(/-/g, '');
    voucherBlocks.push(`
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="Sales" ACTION="Create">
          <DATE>${escapeXml(dateTally)}</DATE>
          <VOUCHERNUMBER>${escapeXml(inv.invoice_no)}</VOUCHERNUMBER>
          <PARTYLEDGERNAME>${escapeXml(inv.customer_name)}</PARTYLEDGERNAME>
          <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(inv.customer_name)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>-${totalInr}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Sales GST</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <AMOUNT>${taxableInr}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          ${
            inv.is_interstate
              ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Output IGST</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${(inv.igst_paisa / 100).toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`
              : `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Output CGST</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${(inv.cgst_paisa / 100).toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>
                 <ALLLEDGERENTRIES.LIST><LEDGERNAME>Output SGST</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${(inv.sgst_paisa / 100).toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`
          }
        </VOUCHER>
      </TALLYMESSAGE>`);
  }

  for (const pur of purchases.purchases) {
    const totalInr = (pur.total_paisa / 100).toFixed(2);
    const subInr = (pur.subtotal_paisa / 100).toFixed(2);
    const dateTally = String(pur.purchase_date).replace(/-/g, '');
    voucherBlocks.push(`
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="Purchase" ACTION="Create">
          <DATE>${escapeXml(dateTally)}</DATE>
          <VOUCHERNUMBER>${escapeXml(pur.purchase_no)}</VOUCHERNUMBER>
          <PARTYLEDGERNAME>${escapeXml(pur.supplier_name)}</PARTYLEDGERNAME>
          <VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(pur.supplier_name)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <AMOUNT>${totalInr}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Raw Material Purchases</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>-${subInr}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
        </VOUCHER>
      </TALLYMESSAGE>`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(company.name)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>${voucherBlocks.join('\n')}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}
