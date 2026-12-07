const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  return resolve.call(this, request.startsWith('@/') ? path.join(root, request.slice(2)) : request, ...args);
};
for (const ext of ['.ts', '.tsx']) {
  Module._extensions[ext] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
    fileName: f,
  }).outputText, f);
}

test('tenant invoice print opens a PDF instead of window.print, which fails in the PWA', () => {
  const button = read('components/invoices/invoice-print-button.tsx');
  assert.match(button, /pdfHref/);
  assert.match(button, /target="_blank"/);
  assert.doesNotMatch(button, /window\.print/);
  const page = read('app/invoices/[id]/page.tsx');
  assert.match(page, /pdfHref={`\/api\/invoices\/\$\{invoice\.id\}\/pdf`}/);
  const portal = read('components/tenant/tenant-portal.tsx');
  assert.match(portal, /\/api\/invoices\/\$\{bill\.id\}\/pdf/);
  assert.match(portal, /Print \/ Save PDF/);
  const route = read('app/api/invoices/[id]/pdf/route.ts');
  assert.match(route, /createRentalInvoicePdf/);
  assert.match(route, /requireRole\(\["super_admin", "admin", "owner", "tenant"\]\)/);
  assert.doesNotMatch(route, /module: "rent_due_tracker"/);
  assert.match(route, /tenantCanAccessOwnInvoice/);
  assert.match(route, /Content-Type": "application\/pdf"/);
});

test('invoice page loader can open a bill listed by tenancy when rent_bills.tenant_id is not the profile', () => {
  const source = read('lib/data/rental-invoices.ts');
  assert.match(source, /async function loadAuthorizedRentBill/);
  assert.match(source, /profile_id", user.id/);
  assert.match(source, /privileged: true/);
});

test('rental invoice PDF contains the invoice number, tenant, amounts and bank details', async () => {
  const { createRentalInvoicePdf, rentalInvoicePdfFilename } = require('../lib/invoices/rental-invoice-pdf.ts');
  assert.equal(rentalInvoicePdfFilename('DINV2612-001'), 'DINV2612-001.pdf');
  assert.equal(rentalInvoicePdfFilename('DINV-2026-1255'), 'DINV-2026-1255.pdf');
  assert.equal(rentalInvoicePdfFilename('INV 2612-001'), 'INV-2612-001.pdf');
  const bytes = await createRentalInvoicePdf({
    id: 'inv-1',
    invoiceNumber: 'INV2612-001',
    invoiceDate: '2026-12-01',
    retainUntil: '2033-12-01',
    billMonth: '2026-12-01',
    dueDate: '2026-12-07',
    amount: 400,
    grossRentAmount: 400,
    referralCreditAmount: 0,
    depositAmount: 0,
    extraChargeAmount: 0,
    lineItems: [],
    depositPaidAmount: 0,
    invoiceTotal: 400,
    invoicePaidAmount: 0,
    paidAmount: 0,
    outstanding: 400,
    status: 'unpaid',
    invoiceStatus: 'unpaid',
    invoiceSource: 'automatic',
    tenantFacing: true,
    notes: null,
    removedAt: null,
    removedBy: null,
    removalReason: null,
    tenantName: 'Ali Akbar',
    tenantPhone: '012-3456789',
    tenantEmail: null,
    tenantIdentityNumber: '900101-12-1234',
    propertyId: 'p1',
    propertyName: 'Selayang',
    propertyCode: 'SLY',
    propertyArea: null,
    propertyAddress: 'Selayang, Kota Kinabalu',
    propertyIsCommercial: false,
    roomId: 'r1',
    roomName: 'Room 7',
    tenancyId: 'ty-1',
    contractStart: '2026-06-01',
    contractEnd: null,
    receipts: [],
    receiptCount: 0,
  });
  const buffer = Buffer.from(bytes);
  assert.equal(buffer.subarray(0, 4).toString(), '%PDF');
  const zlib = require('node:zlib');
  const chunks = [];
  for (let i = 0; i < buffer.length - 2; i += 1) {
    if (buffer[i] === 0x78 && [0x01, 0x9c, 0xda].includes(buffer[i + 1])) {
      try { chunks.push(zlib.inflateSync(buffer.subarray(i)).toString('latin1')); }
      catch { /* not a stream start */ }
    }
  }
  const decoded = chunks.join('\n').replace(/<([0-9A-Fa-f]+)>/g, (_, hex) => {
    try { return Buffer.from(hex, 'hex').toString('latin1'); }
    catch { return ''; }
  });
  assert.match(decoded, /INV2612-001/);
  assert.match(decoded, /Ali Akbar/);
  assert.match(decoded, /Selayang/);
  assert.match(decoded, /Room 7/);
  assert.match(decoded, /3247421720/);
  assert.match(decoded, /Public Bank Berhad/);
  assert.ok(bytes.length > 2000);
});

test('invoice PDF download uses the invoice number as the filename', () => {
  const route = read('app/api/invoices/[id]/pdf/route.ts');
  assert.match(route, /rentalInvoicePdfFilename\(invoice\.invoiceNumber\)/);
  assert.match(route, /Content-Disposition": `inline; filename="\$\{filename\}"`/);
});

test('printed invoice stays on one A4 page and does not print receipt images', () => {
  const css = read('app/globals.css');
  assert.match(css, /size: A4 portrait/);
  assert.match(css, /#verified-payment-receipts/);
  const page = read('app/invoices/[id]/page.tsx');
  assert.doesNotMatch(page, /print:break-before-page/);
});

test('new rental invoices must use DINVYYMM-NNN and never invent the old DINV-YYYY format', () => {
  const trigger = read('supabase/migrations/20261207040000_rental_invoice_numbers_new_style_only.sql');
  assert.match(trigger, /next_document_number\('DINV', new\.bill_month::date\)/);
  assert.match(trigger, /\^DINV-\[0-9\]\{4\}-\[0-9\]\+\$/);
  const billing = read('lib/billing/rent-billing.ts');
  assert.doesNotMatch(billing, /invoice_number:/);
  const historical = read('supabase/migrations/20261127090100_document_numbering_new_style.sql');
  assert.match(historical, /next_document_number\('DINV', new\.bill_month::date\)/);
});

test('a full commercial invoice with deposit lines still fits on one A4 page', async () => {
  const { PDFDocument } = require('pdf-lib');
  const { createRentalInvoicePdf, rentalInvoicePdfFilename } = require('../lib/invoices/rental-invoice-pdf.ts');
  const bytes = await createRentalInvoicePdf({
    id: 'inv-gr',
    invoiceNumber: 'DINV-2026-1255',
    invoiceDate: '2026-12-01',
    retainUntil: '2033-12-01',
    billMonth: '2026-12-01',
    dueDate: '2026-12-01',
    amount: 600,
    grossRentAmount: 600,
    referralCreditAmount: 50,
    depositAmount: 1500,
    extraChargeAmount: 80,
    lineItems: [
      { id: 'li-1', description: 'Aircond repair shared', amount: 50 },
      { id: 'li-2', description: 'Utility adjustment November', amount: 30 },
    ],
    depositPaidAmount: 0,
    invoiceTotal: 2130,
    invoicePaidAmount: 0,
    paidAmount: 0,
    outstanding: 2130,
    status: 'payment_submitted',
    invoiceStatus: 'payment_submitted',
    invoiceSource: 'automatic',
    tenantFacing: true,
    notes: 'Please keep this invoice for your company records and quote the invoice number on the bank slip.',
    removedAt: null,
    removedBy: null,
    removalReason: null,
    tenantName: 'GR & CO',
    tenantPhone: '012-3456789',
    tenantEmail: null,
    tenantIdentityNumber: '123456-12-1234',
    propertyId: 'p-bds',
    propertyName: 'Bundusan',
    propertyCode: 'BDS',
    propertyArea: null,
    propertyAddress: 'Bundusan, Penampang, Kota Kinabalu, Sabah, Malaysia',
    propertyIsCommercial: true,
    roomId: 'r6',
    roomName: 'Room 6',
    tenancyId: 'ty-gr',
    contractStart: '2026-06-01',
    contractEnd: null,
    receipts: [],
    receiptCount: 0,
  });
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), 1);
  assert.equal(rentalInvoicePdfFilename('DINV-2026-1255'), 'DINV-2026-1255.pdf');
});

test('rental invoice search also matches old numbers through document_number_aliases', () => {
  const source = read('lib/data/rental-invoices.ts');
  assert.match(source, /from\("document_number_aliases"\)/);
  assert.match(source, /ilike\("legacy_number", searchPattern\)/);
  assert.match(source, /source_table", "rent_bills"/);
  const portal = read('components/tenant/tenant-portal.tsx');
  assert.doesNotMatch(portal, /searchText|invoice search/i);
});
