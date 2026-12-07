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
  assert.match(route, /isTenantInvoiceVisible/);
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
  assert.equal(rentalInvoicePdfFilename('INV 2612-001'), 'DEKEZ-INV-2612-001.pdf');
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
