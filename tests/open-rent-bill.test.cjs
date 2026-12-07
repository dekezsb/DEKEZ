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
};

const { pickOldestOpenRentBill, isOpenRentBillForPayment, tenantCanAccessOwnInvoice } = require('../lib/payments/open-rent-bill.ts');

function bill(over = {}) {
  return {
    id: 'b1',
    bill_month: '2026-12-01',
    due_date: '2026-12-23',
    issued_at: '2026-12-22T16:00:00.000Z',
    invoice_number: 'DINV2612-102',
    amount: 350,
    paid_amount: 0,
    status: 'unpaid',
    tenant_facing: true,
    removed_at: null,
    ...over,
  };
}

test('oldest open rent bill includes unpaid invoices with a future issued_at', () => {
  const future = bill();
  const olderUnpaid = bill({
    id: 'b0',
    bill_month: '2026-11-01',
    due_date: '2026-11-07',
    issued_at: '2026-11-06T16:00:00.000Z',
    invoice_number: 'DINV2611-010',
  });
  const paid = bill({ id: 'paid', status: 'paid', paid_amount: 350, invoice_number: 'DINV2612-001' });
  const hidden = bill({ id: 'hidden', tenant_facing: false, invoice_number: 'DINV2612-002' });
  const removed = bill({ id: 'removed', removed_at: '2026-12-01', invoice_number: 'DINV2612-003' });
  const picked = pickOldestOpenRentBill([future, paid, hidden, removed, olderUnpaid]);
  assert.equal(picked?.id, 'b0');
  assert.equal(isOpenRentBillForPayment(future), true);
  assert.equal(isOpenRentBillForPayment(paid), false);
  assert.equal(isOpenRentBillForPayment(hidden), false);
  assert.equal(isOpenRentBillForPayment(removed), false);
});

test('tenant can open an unpaid invoice before the 7-day visibility window', () => {
  assert.equal(
    tenantCanAccessOwnInvoice({
      dueDate: '2026-12-23',
      status: 'unpaid',
      amount: 350,
      paidAmount: 0,
      removedAt: null,
    }),
    true,
  );
  assert.equal(
    tenantCanAccessOwnInvoice({
      dueDate: '2026-12-23',
      status: 'paid',
      amount: 350,
      paidAmount: 350,
      removedAt: null,
    }),
    false,
  );
});

test('rent slip upload links the oldest open bill and does not skip a future issued_at', () => {
  const actions = read('app/payments/actions.ts');
  assert.match(actions, /pickOldestOpenRentBill/);
  assert.doesNotMatch(actions, /isTenantInvoiceVisible/);
  assert.doesNotMatch(actions, /proof_early/);
  const portal = read('lib/data/tenant-portal.ts');
  assert.match(portal, /\.in\("status", \["unpaid", "partially_paid"\]\)/);
  assert.match(portal, /a tenant can attach a rent slip before issued_at/);
  const whatsapp = read('lib/whatsapp/tenant-tools.ts');
  assert.match(whatsapp, /pickOldestOpenRentBill/);
  const page = read('app/invoices/[id]/page.tsx');
  assert.match(page, /tenantCanAccessOwnInvoice\(invoice\)/);
  const route = read('app/api/invoices/[id]/pdf/route.ts');
  assert.match(route, /tenantCanAccessOwnInvoice\(invoice\)/);
});

test('rental payment verification rows show Verify, not Link to rent invoice', () => {
  const row = read('app/payment-verification/payment-slip-row.tsx');
  const page = read('app/payment-verification/page.tsx');
  const actions = read('app/payment-verification/actions.ts');
  assert.equal(row.includes('needsRentLink'), false);
  assert.equal(row.includes('Link to rent invoice'), false);
  assert.equal(row.includes('unlinked-rent'), false);
  assert.match(row, /PaymentRecordActions/);
  assert.equal(page.includes('needsRentLink'), false);
  assert.match(page, /This tenant has no unpaid rent invoice, so the slip cannot be verified yet/);
  assert.equal(page.includes('Use "Link to rent invoice" first'), false);
  assert.match(actions, /pickOldestOpenRentBill/);
  // Auto-link happens on Verify; the old early-exit that blocked unlinked rent slips must be gone.
  const firstProof = actions.indexOf('if (\n    decision === "verified" &&\n    currentSubmission.bill_type === "monthly_rent" &&\n    !currentSubmission.rent_bill_id\n  ) {\n    finish(returnTo, "error=proof_needs_invoice");');
  assert.equal(firstProof, -1);
  assert.match(actions, /action: "reassigned"/);
  assert.match(actions, /proof_needs_invoice/);
});
