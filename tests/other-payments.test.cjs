const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const resolve = Module._resolveFilename;
const load = Module._load;

// ---- fake Supabase -------------------------------------------------------
let tables, accessed, actor, role, visibleProperties, uploads, removed, revalidated;
function resetDb() {
  tables = {
    tenants: [{ id: 'person-1', profile_id: 'tenant-user' }],
    tenancies: [
      { id: 'ty-1', tenant_id: 'person-1', company_id: 'co', organization_id: null, property_id: 'prop', unit_id: null, room_id: 'room-1', status: 'active', billing_status: 'active', checkout_date: null, deposit: 500, tenants: { profile_id: 'tenant-user' } },
      { id: 'ty-2', tenant_id: 'person-9', company_id: 'co', organization_id: null, property_id: 'prop', unit_id: null, room_id: 'room-9', status: 'active', billing_status: 'active', checkout_date: null, deposit: 300, tenants: { profile_id: 'someone-else' } },
    ],
    smart_meters: [],
    payment_submissions: [],
    payment_attachments: [],
    payments: [],
    payment_verification_audit_logs: [],
    profiles: [{ id: 'staff-1', full_name: 'Staff One' }],
    tenant_records: [],
    rent_bills: [{ id: 'bill-1', tenancy_id: 'ty-1', bill_month: '2026-11-01', amount: 400, deposit_amount: 0, paid_amount: 0, status: 'unpaid', removed_at: null }],
    rental_invoice_line_items: [],
    rent_bill_audit_logs: [],
  };
  accessed = new Set();
  uploads = [];
  removed = [];
  revalidated = [];
}
let idCounter = 0;
function builder(table) {
  accessed.add(table);
  const filters = [];
  let op = 'select', payload = null, limit = Infinity, single = false;
  const run = () => {
    const rows = tables[table] ?? [];
    const match = (row) => filters.every((f) => f(row));
    if (op === 'insert') {
      const list = Array.isArray(payload) ? payload : [payload];
      const created = list.map((row) => ({ id: `id-${++idCounter}`, ...row }));
      if (table === 'payment_submissions' && created.some((r) => r.submission_key && rows.some((x) => x.submission_key === r.submission_key))) {
        return { data: null, error: { code: '23505', message: 'duplicate' } };
      }
      if (table === 'payments' && globalThis.__paymentInsertError) return { data: null, error: { message: 'boom' } };
      rows.push(...created);
      return { data: single ? created[0] : created, error: null };
    }
    if (op === 'update') {
      const hit = rows.filter(match);
      hit.forEach((row) => Object.assign(row, payload));
      const copies = hit.map((row) => ({ ...row }));
      return { data: single ? copies[0] ?? null : copies, error: null };
    }
    if (op === 'delete') {
      const gone = [];
      const kept = [];
      for (const row of rows) (match(row) ? gone : kept).push(row);
      rows.length = 0;
      rows.push(...kept);
      return { data: single ? gone[0] ?? null : gone, error: null };
    }
    const hit = rows.filter(match).slice(0, limit).map((row) => ({ ...row }));
    return { data: single ? hit[0] ?? null : hit, error: null };
  };
  const api = {
    select() { return api; },
    insert(value) { op = 'insert'; payload = value; return api; },
    update(value) { op = 'update'; payload = value; return api; },
    delete() { op = 'delete'; return api; },
    eq(k, v) { filters.push((r) => r[k] === v); return api; },
    neq(k, v) { filters.push((r) => r[k] !== v); return api; },
    in(k, v) { filters.push((r) => v.includes(r[k])); return api; },
    is(k, v) { filters.push((r) => (r[k] ?? null) === v); return api; },
    not() { return api; },
    order() { return api; },
    limit(n) { limit = n; return api; },
    maybeSingle() { single = true; return Promise.resolve(run()); },
    single() { single = true; return Promise.resolve(run()); },
    then(resolveFn, rejectFn) { return Promise.resolve(run()).then(resolveFn, rejectFn); },
  };
  return api;
}
const db = {
  from: builder,
  storage: { from: () => ({
    upload: async (p, bytes, options) => { uploads.push({ p, size: bytes.length, options }); return { error: null }; },
    remove: async (p) => { removed.push(...p); return { error: null }; },
  }) },
};

Module._resolveFilename = function (request, ...args) {
  return resolve.call(this, request.startsWith('@/') ? path.join(root, request.slice(2)) : request, ...args);
};
Module._load = function (request, ...args) {
  if (request === 'next/cache') return { revalidatePath: (p) => revalidated.push(p) };
  if (request === 'next/navigation') return { useRouter: () => ({ refresh() {} }), redirect(url) { throw Error(url); } };
  if (request === '@/lib/auth/session') return { requireRole: async (allowed) => { if (!allowed.includes(role)) throw Error('Forbidden'); return role; } };
  if (request === '@/lib/data/organization') return { getCurrentUser: async () => actor, getProperties: async () => visibleProperties };
  if (request === '@/lib/supabase/admin') return { createAdminClient: () => db };
  if (request === './actions') return { reviewPaymentSubmission() {}, reviewPaymentSubmissionInline() {}, reversePaymentSubmission() {} };
  return load.call(this, request, ...args);
};
for (const ext of ['.ts', '.tsx']) {
  Module._extensions[ext] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
    fileName: f,
  }).outputText, f);
}

const other = require('../lib/payments/other-payment.ts');
const { submitOtherPayment, submitOtherPaymentForTenant } = require('../app/other-payments/actions.ts');
const { reviewOtherPaymentInline } = require('../app/payment-verification/other-payment-actions.ts');

const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const KEY1 = '11111111-1111-4111-8111-111111111111';
const KEY2 = '22222222-2222-4222-8222-222222222222';

function slip(name = 'slip.jpg', type = 'image/jpeg', size = 2048, fill = 7) {
  return new File([Buffer.alloc(size, fill)], name, { type });
}
function form(values = {}) {
  const data = new FormData();
  const base = {
    paymentType: 'key_replacement', amount: '25.00', paymentDate: '2026-11-20', paymentMethod: 'bank_transfer',
    referenceNumber: 'REF123456', description: '', note: '', submissionKey: KEY1, tenancyId: 'ty-1', receipt: slip(),
  };
  for (const [k, v] of Object.entries({ ...base, ...values })) if (v !== null) data.set(k, v);
  return data;
}
function beforeEachCase() {
  resetDb();
  actor = { id: 'tenant-user' };
  role = 'tenant';
  visibleProperties = [{ id: 'prop' }];
  globalThis.__paymentInsertError = false;
}

// ---- pure rules ----------------------------------------------------------
test('four types map to safe payment categories and never to monthly_rent', () => {
  assert.deepEqual(other.OTHER_PAYMENT_TYPES.map((t) => t.value), ['top_up', 'key_replacement', 'deposit', 'other']);
  assert.equal(other.otherPaymentCategory('key_replacement'), 'key_lock');
  assert.equal(other.otherPaymentCategory('top_up'), 'top_up_utilities');
  assert.equal(other.otherPaymentCategory('deposit'), 'deposit');
  assert.equal(other.otherPaymentCategory('other'), 'other');
  for (const type of other.OTHER_PAYMENT_TYPES) assert.notEqual(other.otherPaymentCategory(type.value), 'monthly_rent');
  assert.deepEqual(other.otherPaymentInvoiceCharge('key_replacement'), { category: 'key_lock', description: 'Lost key / key replacement' });
  assert.deepEqual(other.otherPaymentInvoiceCharge('top_up'), { category: 'top_up_utilities', description: 'Electricity top-up' });
  assert.deepEqual(other.otherPaymentInvoiceCharge('other', 'Parking sticker'), { category: 'other', description: 'Other payment — Parking sticker' });
  assert.equal(other.otherPaymentInvoiceCharge('deposit'), null);
  assert.equal(other.otherPaymentDescriptionFromNote('For: Parking sticker\nNote: paid today'), 'Parking sticker');
  assert.equal(other.otherPaymentDisplayLabel('key_replacement'), 'Other payment — Lost key / key replacement');
  assert.equal(other.isOtherPaymentSubmission({ bill_type: 'other_payment' }), true);
  assert.equal(other.isOtherPaymentSubmission({ bill_type: 'other' }), false);
  assert.equal(other.isOtherPaymentSubmission({ bill_type: 'monthly_rent' }), false);
  assert.deepEqual(other.OTHER_PAYMENT_METHODS.map((m) => m.value), ['bank_transfer', 'duitnow', 'online_payment']);
});

test('field validation: amount, date, method, description and note', () => {
  const ok = { type: 'key_replacement', amount: 25, paymentDate: '2026-11-20', paymentMethod: 'duitnow', referenceNumber: ' ABC 123 ', description: '', note: ' hi ' };
  const good = other.validateOtherPaymentFields(ok, '2026-11-26');
  assert.equal(good.ok, true);
  assert.equal(good.value.referenceNumber, 'ABC 123');
  assert.equal(good.value.note, 'hi');
  const bad = (patch) => other.validateOtherPaymentFields({ ...ok, ...patch }, '2026-11-26').error;
  assert.equal(bad({ type: 'monthly_rent' }), 'type');
  assert.equal(bad({ amount: 0 }), 'amount');
  assert.equal(bad({ amount: -5 }), 'amount');
  assert.equal(bad({ amount: 10.123 }), 'amount');
  assert.equal(bad({ amount: 50001 }), 'amount');
  assert.equal(bad({ paymentDate: '2026-11-27' }), 'date');
  assert.equal(bad({ paymentDate: '2026-02-30' }), 'date');
  assert.equal(bad({ paymentMethod: 'cash' }), 'method');
  assert.equal(bad({ paymentMethod: 'other' }), 'method');
  assert.equal(bad({ referenceNumber: 'x'.repeat(121) }), 'reference');
  assert.equal(bad({ type: 'other', description: 'ab' }), 'description');
  assert.equal(other.validateOtherPaymentFields({ ...ok, type: 'other', description: 'Parking sticker' }, '2026-11-26').ok, true);
  assert.equal(bad({ note: 'n'.repeat(501) }), 'note');
});

test('deposit balance cannot exceed the deposit still owed', () => {
  assert.deepEqual(other.depositBalanceCheck({ depositRequired: 500, depositReceived: 300, amount: 200 }), { remaining: 200, fits: true });
  assert.equal(other.depositBalanceCheck({ depositRequired: 500, depositReceived: 300, amount: 200.01 }).fits, false);
  assert.equal(other.depositBalanceCheck({ depositRequired: 500, depositReceived: 500, amount: 1 }).fits, false);
  assert.equal(other.depositBalanceCheck({ depositRequired: 0, depositReceived: 0, amount: 1 }).remaining, 0);
});

test('invoice settlement books the charge without changing unpaid rent', () => {
  const unpaid = other.settleInvoiceForOtherCharge({
    rentAmount: 400, depositAmount: 0, existingExtraTotal: 0,
    existingPaidAmount: 0, existingDepositPaid: 0, chargeAmount: 25,
  });
  assert.equal(unpaid.billAmount, 425);
  assert.equal(unpaid.newPaidAmount, 25);
  assert.equal(unpaid.status, 'partially_paid');
  assert.equal(unpaid.billAmount - unpaid.newPaidAmount, 400, 'rent still outstanding');
  const paid = other.settleInvoiceForOtherCharge({
    rentAmount: 400, depositAmount: 0, existingExtraTotal: 0,
    existingPaidAmount: 400, existingDepositPaid: 0, chargeAmount: 25,
  });
  assert.equal(paid.billAmount, 425);
  assert.equal(paid.newPaidAmount, 425);
  assert.equal(paid.status, 'paid');
  const withDeposit = other.settleInvoiceForOtherCharge({
    rentAmount: 400, depositAmount: 500, existingExtraTotal: 0,
    existingPaidAmount: 400, existingDepositPaid: 500, chargeAmount: 25,
  });
  assert.equal(withDeposit.status, 'paid');
  assert.equal(withDeposit.newPaidAmount, 425);
});

// ---- tenant submission ---------------------------------------------------
test('tenant request: lost key is RM50 collect on site with no slip', async () => {
  beforeEachCase();
  const result = await submitOtherPayment(form({ receipt: null, amount: '999', paymentMethod: 'bank_transfer' }));
  assert.equal(result.ok, true);
  assert.match(result.message, /RM50/);
  const [row] = tables.payment_submissions;
  assert.equal(row.bill_type, 'other_payment');
  assert.equal(row.payment_type, 'key_replacement');
  assert.equal(row.amount, 50);
  assert.equal(row.payment_method, other.OTHER_PAYMENT_COLLECT_METHOD);
  assert.equal(row.receipt_url, null);
  assert.equal(row.receipt_sha256, null);
  assert.equal(row.reference_number, null);
  assert.equal(row.verification_status, 'pending_verification');
  assert.equal(row.rent_bill_id, undefined);
  assert.match(row.payment_note, /No payment slip uploaded/);
  assert.equal(uploads.length, 0);
  assert.equal(tables.payment_attachments.length, 0);
  assert.equal(other.OTHER_PAYMENT_REQUEST_FEES.key_replacement, 50);
});

test('tenant request: no slip, no amount typed, other needs a description, duplicate pending is reused', async () => {
  beforeEachCase();
  const missing = await submitOtherPayment(form({ paymentType: 'other', receipt: null, description: '' }));
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'fields');
  assert.equal(tables.payment_submissions.length, 0);

  const first = await submitOtherPayment(form({ paymentType: 'other', receipt: null, description: 'Parking sticker', amount: '1' }));
  assert.equal(first.ok, true);
  assert.equal(tables.payment_submissions[0].amount, 0);
  assert.equal(tables.payment_submissions[0].payment_method, other.OTHER_PAYMENT_COLLECT_METHOD);
  assert.equal(tables.payment_submissions[0].receipt_url, null);
  assert.match(tables.payment_submissions[0].payment_note, /Parking sticker|For:/);

  const again = await submitOtherPayment(form({
    paymentType: 'other', receipt: null, description: 'Parking sticker', submissionKey: KEY2,
  }));
  assert.equal(again.ok, true);
  assert.equal(again.code, 'duplicate');
  assert.equal(tables.payment_submissions.length, 1);

  const otherRoom = await submitOtherPayment(form({ tenancyId: 'ty-2', receipt: null }));
  assert.equal(otherRoom.ok, false);
  assert.equal(otherRoom.code, 'tenancy');
});

test('tenant request: electricity top-up is refused when the room has a smart meter box', async () => {
  beforeEachCase();
  tables.smart_meters.push({
    id: 'meter-1', room_id: 'room-1', meter_type: 'electricity', provider: 'ttlock', status: 'active',
  });
  const result = await submitOtherPayment(form({ paymentType: 'top_up', receipt: null }));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'meter_top_up');
  assert.match(result.message, /Electricity Top-Up box/);
  assert.equal(tables.payment_submissions.length, 0);
});

test('admin verifies a collect-on-site request after the fee is collected; amount 0 needs the collected amount', async () => {
  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  pendingSlip({
    amount: 50, payment_method: other.OTHER_PAYMENT_COLLECT_METHOD, reference_number: null, receipt_url: null,
  });
  const result = await review({ bankReference: '' });
  assert.deepEqual(result, { error: null, verified: true });
  assert.equal(tables.payments[0].amount, 50);
  assert.equal(tables.payments[0].payment_method, other.OTHER_PAYMENT_COLLECT_METHOD);
  assert.equal(tables.payment_submissions[0].verification_status, 'verified');
  assert.equal(tables.payment_submissions[0].amount, 50);

  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  pendingSlip({
    payment_type: 'other', amount: 0, payment_method: other.OTHER_PAYMENT_COLLECT_METHOD,
    reference_number: null, payment_note: 'For: Parking sticker',
  });
  assert.equal((await review({ bankReference: '' })).error, 'other_payment_amount');
  assert.equal(tables.payments.length, 0);
  const collected = await review({ bankReference: '', amountCollected: '15.00' });
  assert.deepEqual(collected, { error: null, verified: true });
  assert.equal(tables.payments[0].amount, 15);
  assert.equal(tables.payment_submissions[0].amount, 15);
  assert.equal(tables.rental_invoice_line_items[0].amount, 15);
});

// ---- staff submission ----------------------------------------------------
test('staff can submit for a tenant: recorded as staff-submitted, still pending verification', async () => {
  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  const result = await submitOtherPaymentForTenant(form());
  assert.equal(result.ok, true);
  const [row] = tables.payment_submissions;
  assert.equal(row.tenant_id, 'tenant-user', 'filed under the tenant so it shows in their history');
  assert.equal(row.submitted_by_staff_id, 'staff-1');
  assert.equal(row.verification_status, 'pending_verification');
  assert.match(row.payment_note, /Submitted by management \(Staff One\)/);
  assert.equal(tables.payments.length, 0);
  assert.match(result.message, /Payment Verification/);
});

test('staff cannot submit for a property outside their access, a checked-out tenancy, or as a tenant', async () => {
  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  visibleProperties = [{ id: 'other-prop' }];
  assert.equal((await submitOtherPaymentForTenant(form())).code, 'tenancy');
  visibleProperties = [{ id: 'prop' }];
  tables.tenancies[0].checkout_date = '2026-11-01';
  assert.equal((await submitOtherPaymentForTenant(form())).code, 'tenancy');
  tables.tenancies[0].checkout_date = null;
  assert.equal((await submitOtherPaymentForTenant(form({ tenancyId: '' }))).code, 'tenancy');
  role = 'tenant';
  await assert.rejects(() => submitOtherPaymentForTenant(form()), /Forbidden/);
  role = 'admin';
  await assert.rejects(() => submitOtherPayment(form()), /Forbidden/);
  assert.equal(tables.payment_submissions.length, 0);
});

test('staff submission for a tenant without a portal login uses their tenant record', async () => {
  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  tables.tenancies[0].tenants = { profile_id: null };
  assert.equal((await submitOtherPaymentForTenant(form())).code, 'tenancy');
  tables.tenant_records.push({ id: 'rec-1', tenancy_id: 'ty-1' });
  const ok = await submitOtherPaymentForTenant(form());
  assert.equal(ok.ok, true);
  assert.equal(tables.payment_submissions[0].tenant_id, null);
  assert.equal(tables.payment_submissions[0].tenant_record_id, 'rec-1');
});

// ---- verification --------------------------------------------------------
function pendingSlip(patch = {}) {
  tables.payment_submissions.push({
    id: 'sub-1', verification_status: 'pending_verification', bill_type: 'other_payment', rent_bill_id: null,
    tenant_id: 'tenant-user', tenant_record_id: null, tenancy_id: null, property_id: 'prop', unit_id: null, room_id: 'room-1',
    payment_type: 'key_replacement', amount: 25, payment_date: '2026-11-20', payment_method: 'bank_transfer',
    reference_number: 'REF123456', payment_note: null, ...patch,
  });
}
function review(values = {}) {
  const data = new FormData();
  for (const [k, v] of Object.entries({ submissionId: 'sub-1', decision: 'verified', bankReference: 'REF123456', ...values })) data.set(k, v);
  return reviewOtherPaymentInline(data);
}

test('verifying an income payment adds an invoice line, settles only that charge and never marks unpaid rent paid', async () => {
  const cases = [
    ['key_replacement', 'key_lock', 'Lost key / key replacement'],
    ['top_up', 'top_up_utilities', 'Electricity top-up'],
    ['other', 'other', 'Other payment'],
  ];
  for (const [type, category, description] of cases) {
    beforeEachCase();
    role = 'admin';
    actor = { id: 'staff-1' };
    pendingSlip({ payment_type: type, payment_note: type === 'other' ? 'For: Parking sticker' : null });
    const result = await review();
    assert.deepEqual(result, { error: null, verified: true }, type);
    assert.equal(tables.payments.length, 1, type);
    const payment = tables.payments[0];
    assert.equal(payment.category, category, type);
    assert.equal(payment.rent_bill_id, 'bill-1', type);
    assert.equal(payment.amount, 25);
    assert.equal(payment.status, 'confirmed');
    assert.equal(payment.tenancy_id, 'ty-1');
    assert.equal(payment.tenant_id, 'tenant-user');
    assert.equal(payment.payment_submission_id, 'sub-1');
    assert.equal(payment.reference_number, 'REF123456');
    assert.equal(tables.payment_submissions[0].verification_status, 'verified');
    assert.equal(tables.payment_submissions[0].tenancy_id, 'ty-1');
    assert.equal(tables.payment_submissions[0].rent_bill_id, 'bill-1');
    assert.equal(tables.payment_submissions[0].bill_month, '2026-11-01');
    const line = tables.rental_invoice_line_items[0];
    assert.equal(tables.rental_invoice_line_items.length, 1, type);
    assert.equal(line.category, category, type);
    assert.equal(line.rent_bill_id, 'bill-1');
    assert.equal(line.payment_submission_id, 'sub-1');
    assert.equal(line.amount, 25);
    if (type === 'other') assert.equal(line.description, 'Other payment — Parking sticker');
    else assert.equal(line.description, description);
    assert.equal(tables.rent_bills[0].paid_amount, 25, 'only the new charge is settled');
    assert.equal(tables.rent_bills[0].amount, 400, 'rent amount is unchanged');
    assert.equal(tables.rent_bills[0].status, 'partially_paid');
    assert.equal(tables.rent_bill_audit_logs.length, 1);
    assert.equal(tables.payment_verification_audit_logs.at(-1).action, 'verified');
  }
});

test('verifying against a paid invoice keeps the invoice paid and does not reopen rent', async () => {
  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  tables.rent_bills[0].paid_amount = 400;
  tables.rent_bills[0].status = 'paid';
  pendingSlip();
  assert.equal((await review()).verified, true);
  assert.equal(tables.rent_bills[0].paid_amount, 425);
  assert.equal(tables.rent_bills[0].amount, 400);
  assert.equal(tables.rent_bills[0].status, 'paid');
  assert.equal(tables.rental_invoice_line_items[0].category, 'key_lock');
});

test('verification needs that month\'s invoice before income can be booked', async () => {
  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  tables.rent_bills[0].bill_month = '2026-10-01';
  pendingSlip();
  assert.equal((await review()).error, 'other_payment_invoice');
  assert.equal(tables.payments.length, 0);
  assert.equal(tables.rental_invoice_line_items.length, 0);
  assert.equal(tables.payment_submissions[0].verification_status, 'pending_verification');

  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  tables.rent_bills[0].status = 'cancelled';
  pendingSlip({ payment_type: 'top_up' });
  assert.equal((await review()).error, 'other_payment_invoice');
  assert.equal(tables.payments.length, 0);
});

test('verifying twice does not post a second payment', async () => {
  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  pendingSlip();
  assert.equal((await review()).verified, true);
  assert.equal((await review()).error, 'already_verified');
  assert.equal(tables.payments.length, 1);
});

test('verification refuses a slip tied to a rent bill, the wrong type, or a bank-transfer slip without a bank code', async () => {
  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  pendingSlip({ rent_bill_id: 'bill-1' });
  assert.equal((await review()).error, 'other_payment_review');
  tables.payment_submissions.length = 0;
  pendingSlip({ payment_type: 'monthly_rent' });
  assert.equal((await review()).error, 'other_payment_review');
  tables.payment_submissions.length = 0;
  pendingSlip({ bill_type: 'monthly_rent' });
  assert.equal((await review()).error, 'review', 'only other-payment slips can be verified here');
  tables.payment_submissions.length = 0;
  pendingSlip({ reference_number: null });
  assert.equal((await review({ bankReference: '' })).error, 'bank_reference_required');
  assert.equal(tables.payments.length, 0);
  visibleProperties = [];
  assert.equal((await review({ bankReference: 'REF123456' })).error, 'review');
});

test('deposit balance: capped at the deposit still owed, legacy slip-only deposits go to review', async () => {
  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  tables.tenancies[0].deposit = 500;
  tables.payments.push({ id: 'old', tenancy_id: 'ty-1', category: 'deposit', amount: 300, status: 'confirmed', reversed_at: null, payment_submission_id: null });
  pendingSlip({ payment_type: 'deposit', amount: 250 });
  assert.equal((await review()).error, 'other_payment_deposit_amount');
  assert.equal(tables.payments.length, 1);
  tables.payment_submissions[0].amount = 200;
  const billBefore = JSON.stringify(tables.rent_bills);
  assert.equal((await review()).verified, true);
  assert.equal(tables.payments.at(-1).category, 'deposit');
  assert.equal(tables.payments.at(-1).amount, 200);
  assert.equal(tables.payments.at(-1).rent_bill_id, null);
  assert.equal(tables.rental_invoice_line_items.length, 0, 'deposit is a liability, not income');
  assert.equal(JSON.stringify(tables.rent_bills), billBefore);
  assert.equal(tables.payment_submissions[0].rent_bill_id, null);

  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  tables.payment_submissions.push({ id: 'legacy', verification_status: 'verified', tenancy_id: 'ty-1', payment_type: 'deposit', amount: 300, bill_type: 'deposit' });
  pendingSlip({ payment_type: 'deposit', amount: 100 });
  assert.equal((await review()).error, 'other_payment_deposit_review');
  assert.equal(tables.payments.length, 0);
});

test('if the payment cannot be posted the slip goes back to pending', async () => {
  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  pendingSlip();
  const billBefore = JSON.stringify(tables.rent_bills);
  globalThis.__paymentInsertError = true;
  assert.equal((await review()).error, 'review');
  assert.equal(tables.payment_submissions[0].verification_status, 'pending_verification');
  assert.equal(tables.payment_submissions[0].rent_bill_id, null);
  assert.equal(tables.payment_submissions[0].tenancy_id, null);
  assert.equal(tables.payments.length, 0);
  assert.equal(tables.rental_invoice_line_items.length, 0);
  assert.equal(JSON.stringify(tables.rent_bills), billBefore);
});

test('verification fails safely when the tenant has no single active room tenancy', async () => {
  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  pendingSlip({ room_id: 'room-unknown' });
  assert.equal((await review()).error, 'other_payment_tenancy');
  assert.equal(tables.payments.length, 0);
  assert.equal(tables.payment_submissions[0].verification_status, 'pending_verification');
});

test('rejecting needs a reason, posts nothing and keeps rent untouched', async () => {
  beforeEachCase();
  role = 'admin';
  actor = { id: 'staff-1' };
  pendingSlip();
  assert.equal((await review({ decision: 'rejected', notes: '' })).error, 'reason');
  assert.deepEqual(await review({ decision: 'rejected', notes: 'Slip unreadable' }), { error: null, verified: false });
  assert.equal(tables.payment_submissions[0].verification_status, 'rejected');
  assert.equal(tables.payment_submissions[0].rejection_reason, 'Slip unreadable');
  assert.equal(tables.payments.length, 0);
  assert.equal(accessed.has('rent_bills'), false);
  assert.equal(tables.payment_verification_audit_logs.at(-1).action, 'rejected');
});

// ---- wiring --------------------------------------------------------------
test('the rent verification action refuses other-payment slips so they can never be applied to a rent bill', () => {
  const source = read('app/payment-verification/actions.ts');
  assert.match(source, /isOtherPaymentSubmission\(currentSubmission\)/);
  assert.match(source, /error=other_payment_review/);
  assert.match(source, /select\("id, verification_status, bill_type,/);
  const guard = source.indexOf('isOtherPaymentSubmission(currentSubmission)');
  assert.ok(guard > 0 && guard < source.indexOf('let effectiveTenancyId'), 'guard runs before any allocation');
});

test('migration is additive and forbids a rent bill on a pending other payment', () => {
  const sql = read('supabase/migrations/20261126120000_other_payments.sql');
  assert.match(sql, /add column if not exists submitted_by_staff_id uuid/);
  assert.match(sql, /check \([\s\S]*bill_type <> 'other_payment'[\s\S]*rent_bill_id is null[\s\S]*verification_status = 'verified'/);
  assert.doesNotMatch(sql, /\b(drop|truncate)\b|delete from/i);
  assert.doesNotMatch(sql, /update public\./i);
  assert.doesNotMatch(sql, /insert into/i);
});

test('undo migration reverses the invoice line and clears the other-payment invoice link', () => {
  const sql = read('supabase/migrations/20261126131500_other_payment_income_reversal.sql');
  assert.match(sql, /create or replace function public\.reverse_verified_payment_submission/);
  assert.match(sql, /delete from public\.rental_invoice_line_items/);
  assert.match(sql, /set paid_amount = v_rent_paid/);
  assert.match(sql, /v_submission\.bill_type = 'other_payment' then null/);
  assert.match(sql, /to service_role;/);
  assert.doesNotMatch(sql, /to authenticated/);
  assert.match(sql, /verification_status = 'verified'/);
});

test('tenant portal has request buttons only; staff payments page still has the slip form', () => {
  const portal = read('components/tenant/tenant-portal.tsx');
  assert.match(portal, /OtherPaymentCard/);
  assert.match(portal, /submitOtherPayment/);
  assert.match(portal, /OtherPaymentForm/);
  assert.match(portal, /lost key:/);
  assert.match(portal, /RM50/);
  assert.match(portal, /name="paymentDate"/);
  assert.match(portal, /<RentSlipForm/);
  assert.match(read('components/tenant/rent-slip-form.tsx'), /uploadMonthlyPaymentProof/);
  assert.match(portal, /id="electricity-top-up"/);
  assert.match(portal, /!isOtherPaymentSubmission\(submission\)/, 'rent pending notice ignores other payments');
  const staffPage = read('app/payments/page.tsx');
  assert.match(staffPage, /submitOtherPaymentForTenant/);
  assert.match(staffPage, /id="other-payment"/);
  const verification = read('app/payment-verification/page.tsx');
  assert.match(verification, /otherPayment: isOtherPaymentSubmission\(submission\)/);
  assert.match(verification, /Other payments only/);
  assert.match(verification, /submitted_by_staff_id/);
  const form = read('components/tenant/other-payment-form.tsx');
  assert.match(form, /mode === "tenant"/);
  assert.match(form, /label="Lost key"/);
  assert.match(form, /Request \$\{label\}/);
  assert.match(form, /paymentType="key_replacement"/);
  assert.match(form, /Do not upload a bank slip here/);
  assert.match(form, /prepareSlipForUpload/);
  assert.match(form, /heic/);
  assert.match(form, /Cash is not accepted/);
  assert.match(form, /bank transfer, DuitNow or online payment/);
  assert.doesNotMatch(form, /Other non-cash payment/);
  const tenantBranch = form.slice(form.indexOf('if (mode === "tenant")'), form.indexOf('return (\n    <form'));
  assert.doesNotMatch(tenantBranch, /name="receipt"/);
  assert.doesNotMatch(tenantBranch, /name="amount"/);
  assert.match(read('lib/payments/slip-upload.ts'), /heic-to/, 'HEIC slips are converted in the browser');
  assert.match(read('lib/payments/payment-category.ts'), /key_replacement/);
  assert.match(read('lib/payments/payment-category.ts'), /top_up_utilities/);
  assert.match(read('package.json'), /tests\/other-payments\.test\.cjs/);
  assert.match(read('app/payment-verification/page.tsx'), /other_payment_invoice/);
});

test('verification row labels the type, keeps one row of nine cells and its blue/green colours', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { PaymentSlipRow } = require('../app/payment-verification/payment-slip-row.tsx');
  const row = {
    submissionId: 's', status: 'pending_verification', tenantName: 'Fixture Tenant', propertyName: 'SLS', roomName: 'D1', billMonth: '-',
    paymentDate: '2026-11-20', amountSubmitted: 'RM 25.00', amountSubmittedValue: 25, paymentPurpose: 'key_replacement',
    invoiceOutstanding: 0, rentOutstanding: 0, depositOutstanding: 0, referenceNumber: 'REF123456', receiptIsImage: true, receiptUrl: '/x.png',
    otherPayment: { typeLabel: 'Lost key / key replacement', submittedByStaff: 'Staff One' },
  };
  const html = renderToStaticMarkup(React.createElement('table', null, React.createElement('tbody', null,
    React.createElement(PaymentSlipRow, { row, paymentMethod: 'bank_transfer', paymentNote: 'For: spare key', canCorrectPurpose: true, canReverse: true, returnTo: '/payment-verification', errorMessages: {} }))));
  assert.equal((html.match(/<tr /g) || []).length, 1);
  assert.equal((html.match(/<td /g) || []).length, 9);
  assert.match(html, /OTHER PAYMENT/);
  assert.match(html, /Other payment — Lost key \/ key replacement/);
  assert.match(html, /Submitted by staff: Staff One/);
  assert.match(html, /bg-sky-100\/70 hover:bg-sky-100/);
  assert.match(html, /EXISTING TENANT PAYMENT/);
  assert.match(html, /data-other-payment-review/);
  assert.doesNotMatch(html, /Monthly Rent/);
  assert.doesNotMatch(html, /name="paymentPurposeOverride"/, 'no rent allocation controls on an other payment');
  const verified = renderToStaticMarkup(React.createElement('table', null, React.createElement('tbody', null,
    React.createElement(PaymentSlipRow, { row: { ...row, status: 'verified', verifiedBy: 'Admin', verifiedAt: '2026-11-21T01:00:00Z' }, paymentMethod: 'bank_transfer', canCorrectPurpose: true, canReverse: true, returnTo: '/payment-verification', errorMessages: {} }))));
  assert.match(verified, /Undo verification/);
  assert.doesNotMatch(verified, /data-other-payment-review/);
});
