import { Router } from 'express';
import { getDb } from '../db/connection.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  getSalesRegisterReport,
  getGstSummaryReport,
  getPurchaseRegisterReport,
  getStockReport,
  getProductionReport,
  getCollectionsAndOutstandingReport,
  getOwnerDashboardSummary,
  type DateFilter,
} from '../services/reportsService.js';
import {
  generateMonthlyReportWorkbookBuffer,
  generateMonthlyReportPdfBuffer,
  generateCsvForReport,
  generateTallyXmlExport,
} from '../services/exportService.js';

export const reportRouter = Router();
reportRouter.use(requireAuth);

function parseDateFilter(query: Record<string, unknown>): DateFilter {
  return {
    fromDate: typeof query.fromDate === 'string' && query.fromDate ? query.fromDate : undefined,
    toDate: typeof query.toDate === 'string' && query.toDate ? query.toDate : undefined,
  };
}

reportRouter.get('/dashboard', requireRole('owner', 'admin', 'auditor', 'production'), (_req, res) => {
  const db = getDb();
  res.json(getOwnerDashboardSummary(db));
});

reportRouter.get('/sales', requireRole('admin', 'auditor', 'owner'), (req, res) => {
  const db = getDb();
  res.json(getSalesRegisterReport(db, parseDateFilter(req.query)));
});

reportRouter.get('/gst', requireRole('admin', 'auditor', 'owner'), (req, res) => {
  const db = getDb();
  res.json(getGstSummaryReport(db, parseDateFilter(req.query)));
});

reportRouter.get('/purchases', requireRole('admin', 'auditor', 'owner', 'production'), (req, res) => {
  const db = getDb();
  res.json(getPurchaseRegisterReport(db, parseDateFilter(req.query)));
});

reportRouter.get('/stock', requireRole('admin', 'auditor', 'owner', 'production'), (req, res) => {
  const db = getDb();
  res.json(getStockReport(db, parseDateFilter(req.query)));
});

reportRouter.get('/production', requireRole('admin', 'auditor', 'owner', 'production'), (req, res) => {
  const db = getDb();
  res.json({ runs: getProductionReport(db, parseDateFilter(req.query)) });
});

reportRouter.get('/collections', requireRole('admin', 'auditor', 'owner'), (req, res) => {
  const db = getDb();
  res.json(getCollectionsAndOutstandingReport(db, parseDateFilter(req.query)));
});

reportRouter.get('/audit-logs', requireRole('admin', 'auditor', 'owner'), (_req, res) => {
  const db = getDb();
  const logs = db
    .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200')
    .all();
  res.json({ logs });
});

reportRouter.get('/export/xlsx', requireRole('admin', 'auditor', 'owner'), async (req, res) => {
  const db = getDb();
  const buffer = await generateMonthlyReportWorkbookBuffer(db, parseDateFilter(req.query));
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', 'attachment; filename="cauvery-audit-pack.xlsx"');
  res.send(buffer);
});

reportRouter.get('/export/pdf', requireRole('admin', 'auditor', 'owner'), async (req, res) => {
  const db = getDb();
  const buffer = await generateMonthlyReportPdfBuffer(db, parseDateFilter(req.query));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="cauvery-audit-pack.pdf"');
  res.send(buffer);
});

reportRouter.get('/export/csv', requireRole('admin', 'auditor', 'owner'), (req, res) => {
  const db = getDb();
  const type = typeof req.query.type === 'string' ? req.query.type : 'sales';
  const csv = generateCsvForReport(db, type, parseDateFilter(req.query));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${type}-report.csv"`);
  res.send(csv);
});

reportRouter.get('/export/tally-xml', requireRole('admin', 'auditor', 'owner'), (req, res) => {
  const db = getDb();
  const xml = generateTallyXmlExport(db, parseDateFilter(req.query));
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="tally-vouchers.xml"');
  res.send(xml);
});
