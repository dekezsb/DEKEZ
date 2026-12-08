// Tenant rent slip uploads: file type sniffing, browser preparation (with a
// sharp-backed fake canvas), and the server actions against an in-memory
// fake Supabase. Nothing here touches the network or production storage.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const sharp = require('sharp');

const root = path.resolve(__dirname, '..');
const resolve = Module._resolveFilename;
const load = Module._load;

// ---- fake Supabase --------------------------------------------------------
let tables, objects, removed, actor, role, logs, failInsert;
let heicCalls = 0;
let idCounter = 0;
function resetDb() {
  tables = {
    tenants: [{ id: 'person-1', profile_id: 'tenant-user' }],
    tenancies: [
      { id: 'ty-7', tenant_id: 'person-1', property_id: 'ptt', unit_id: null, room_id: 'r7', status: 'active', checkout_date: null },
      { id: 'ty-3', tenant_id: 'person-1', property_id: 'ptt', unit_id: null, room_id: 'r3', status: 'active', checkout_date: null },
      { id: 'ty-x', tenant_id: 'person-9', property_id: 'ptt', unit_id: null, room_id: 'r9', status: 'active', checkout_date: null },
    ],
    rent_bills: [
      bill('nov-7', 'ty-7', '2026-11-01', 350),
      bill('dec-7', 'ty-7', '2026-12-01', 350),
      bill('dec-3', 'ty-3', '2026-12-01', 300),
      bill('dec-x', 'ty-x', '2026-12-01', 400),
      { ...bill('oct-7', 'ty-7', '2026-10-01', 350), paid_amount: 350, status: 'paid' },
    ],
    payment_submissions: [],
    payment_attachments: [],
  };
  objects = new Map();
  removed = [];
  logs = [];
  heicCalls = 0;
  failInsert = null;
  actor = { id: 'tenant-user' };
  role = 'tenant';
}
function bill(id, tenancy, month, amount) {
  return { id, tenancy_id: tenancy, tenant_id: null, property_id: 'ptt', unit_id: null, room_id: tenancy, bill_month: month, due_date: month, issued_at: month, amount, deposit_amount: 0, paid_amount: 0, status: 'unpaid', tenant_facing: true, removed_at: null, invoice_number: `INV-${id}` };
}
function builder(table) {
  const filters = [];
  let op = 'select', payload = null, limit = Infinity, single = false;
  const run = () => {
    const rows = tables[table] ?? (tables[table] = []);
    const match = (row) => filters.every((f) => f(row));
    if (op === 'insert') {
      const list = Array.isArray(payload) ? payload : [payload];
      if (table === 'payment_submissions' && failInsert) return { data: null, error: failInsert };
      // payment_submissions_one_pending_per_rent_bill
      if (table === 'payment_submissions' && list.some((r) => r.rent_bill_id && rows.some((x) => x.rent_bill_id === r.rent_bill_id && x.verification_status === 'pending_verification'))) {
        return { data: null, error: { code: '23505', message: 'duplicate key' } };
      }
      const created = list.map((row) => ({ id: `id-${++idCounter}`, ...row }));
      rows.push(...created);
      return { data: single ? created[0] : created, error: null };
    }
    if (op === 'update') {
      const hit = rows.filter(match);
      hit.forEach((row) => Object.assign(row, payload));
      return { data: hit, error: null };
    }
    const hit = rows.filter(match).slice(0, limit).map((row) => ({ ...row }));
    return { data: single ? hit[0] ?? null : hit, error: null };
  };
  const api = {
    select() { return api; },
    insert(value) { op = 'insert'; payload = value; return api; },
    update(value) { op = 'update'; payload = value; return api; },
    eq(k, v) { filters.push((r) => r[k] === v); return api; },
    in(k, v) { filters.push((r) => v.includes(r[k])); return api; },
    is(k, v) { filters.push((r) => (r[k] ?? null) === v); return api; },
    order() { return api; },
    limit(n) { limit = n; return api; },
    maybeSingle() { single = true; return Promise.resolve(run()); },
    single() { single = true; return Promise.resolve(run()); },
    then(a, b) { return Promise.resolve(run()).then(a, b); },
  };
  return api;
}
const storageApi = {
  createSignedUploadUrl: async (p) => ({ data: { token: `token-for-${p}`, path: p }, error: null }),
  info: async (p) => objects.has(p) ? { data: { size: objects.get(p).size, contentType: objects.get(p).type }, error: null } : { data: null, error: { message: 'Object not found' } },
  createSignedUrl: async (p) => objects.has(p) ? { data: { signedUrl: `https://signed/${p}` }, error: null } : { data: null, error: { message: 'Object not found' } },
  upload: async (p, bytes, options) => {
    if (bytes.length > 10 * 1024 * 1024) return { error: { message: 'Payload too large' } };
    if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(options.contentType)) return { error: { message: 'mime type not supported' } };
    objects.set(p, { size: bytes.length, type: options.contentType }); return { error: null };
  },
  remove: async (paths) => { for (const p of paths) { removed.push(p); objects.delete(p); } return { error: null }; },
};
const db = { from: builder, storage: { from: (bucket) => { assert.equal(bucket, 'payment-receipts'); return storageApi; } } };

// ---- module stubs ----------------------------------------------------------
Module._resolveFilename = function (request, ...args) {
  return resolve.call(this, request.startsWith('@/') ? path.join(root, request.slice(2)) : request, ...args);
};
Module._load = function (request, ...args) {
  if (request === 'next/cache') return { revalidatePath() {} };
  if (request === 'next/navigation') return { redirect(url) { const e = Error(url); e.redirect = url; throw e; } };
  if (request === '@/lib/auth/session') return { requireRole: async (allowed) => { if (!allowed.includes(role)) throw Error('Forbidden'); return role; } };
  if (request === '@/lib/data/organization') return { getCurrentUser: async () => actor };
  if (request === '@/lib/supabase/admin') return { createAdminClient: () => db };
  if (request === '@/lib/supabase/server') return { createClient: async () => db };
  if (request === 'heic-to/next') {
    return { heicTo: async ({ blob }) => { heicCalls += 1; const head = Buffer.from(await blob.slice(0, 12).arrayBuffer()); if (head.toString('latin1', 4, 8) !== 'ftyp') throw Error('not heic'); return new Blob([await sharp({ create: { width: 3024, height: 4032, channels: 3, background: '#ddd' } }).jpeg({ quality: 95 }).toBuffer()], { type: 'image/jpeg' }); } };
  }
  return load.call(this, request, ...args);
};
for (const ext of ['.ts', '.tsx']) {
  Module._extensions[ext] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
    fileName: f,
  }).outputText, f);
}
const realConsoleError = console.error;
console.error = (...args) => { if (String(args[0]).includes('[rent-slip-upload]')) logs.push(args[1]); else realConsoleError(...args); };

// ---- fake browser canvas backed by sharp ------------------------------------
// createImageBitmap decodes with sharp (so HEIC fails like on Android Chrome);
// canvas.toBlob re-encodes the drawn image at the canvas size and quality.
globalThis.createImageBitmap = async (blob) => {
  const bytes = Buffer.from(await blob.arrayBuffer());
  const meta = await sharp(bytes).metadata(); // throws for HEIC / junk
  return { width: meta.width, height: meta.height, bytes, close() {} };
};
globalThis.Image = class { set src(_) { setTimeout(() => this.onerror?.(new Error('no decoder')), 0); } };
globalThis.URL.createObjectURL = () => 'blob:fake';
globalThis.URL.revokeObjectURL = () => {};
globalThis.document = {
  createElement(tag) {
    assert.equal(tag, 'canvas');
    let source = null;
    return {
      width: 0, height: 0,
      getContext() { const canvas = this; return { fillRect() {}, set fillStyle(_) {}, drawImage(bitmap) { source = bitmap; canvas._drawn = true; } }; },
      toBlob(callback, type, quality) {
        sharp(source.bytes).resize(this.width, this.height).jpeg({ quality: Math.round(quality * 100) }).toBuffer()
          .then((out) => callback(new Blob([out], { type }))).catch(() => callback(null));
      },
    };
  },
};

const slipFile = require('../lib/payments/slip-file.ts');
const plan = require('../lib/payments/slip-submission.ts');
const browser = require('../lib/payments/slip-upload.ts');
const actions = require('../app/payments/actions.ts');

const MB = 1024 * 1024;
const HEIC_HEAD = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(4), Buffer.from('mif1heic'), Buffer.alloc(2000, 3)]);

async function bigCameraJpeg() {
  // Random noise compresses badly, like a real 12 MP+ camera photo of a slip.
  const width = 4000, height = 3000;
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 2654435761) >>> 24 ^ (i & 0xff);
  return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 97 }).toBuffer();
}

async function expectRedirect(promise) {
  try { await promise; } catch (error) { if (error.redirect) return error.redirect; throw error; }
  assert.fail('expected a redirect');
}
function form(values) {
  const data = new FormData();
  const base = { amount: '350.00', paymentDate: '2026-12-05', paymentMethod: 'bank_transfer' };
  for (const [k, v] of Object.entries({ ...base, ...values })) {
    if (Array.isArray(v)) v.forEach((x) => data.append(k, x)); else if (v !== null && v !== undefined) data.set(k, v);
  }
  return data;
}
/** Simulates the browser: ticket + direct upload into the fake bucket. */
async function directUpload({ size = 800 * 1024, type = 'image/jpeg', sha256 = 'a'.repeat(64) } = {}) {
  const ticket = await actions.createRentSlipUpload({ size, type, sha256 });
  assert.equal(ticket.ok, true, JSON.stringify(ticket));
  objects.set(ticket.path, { size, type });
  return ticket.path;
}

// ---- pure rules ---------------------------------------------------------------
test('magic bytes beat empty or wrong MIME types from Android pickers', async () => {
  const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).png().toBuffer();
  const webp = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).webp().toBuffer();
  assert.equal(slipFile.sniffSlipType(jpeg), 'image/jpeg');
  assert.equal(slipFile.sniffSlipType(png), 'image/png');
  assert.equal(slipFile.sniffSlipType(webp), 'image/webp');
  assert.equal(slipFile.sniffSlipType(Buffer.from('%PDF-1.7\n')), 'application/pdf');
  assert.equal(slipFile.sniffSlipType(Buffer.from('\r\n%PDF-1.4')), 'application/pdf');
  assert.equal(slipFile.sniffSlipType(HEIC_HEAD), 'image/heic');
  assert.equal(slipFile.sniffSlipType(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmif1')])), 'image/heif');
  assert.equal(slipFile.sniffSlipType(Buffer.from('hello')), null);
  assert.equal(slipFile.resolveSlipType('IMG_2041', '', jpeg), 'image/jpeg');
  assert.equal(slipFile.resolveSlipType('slip.pdf', 'application/octet-stream', Buffer.from('%PDF-1.7')), 'application/pdf');
  assert.equal(slipFile.resolveSlipType('photo.jpg', 'image/jpeg', png), 'image/png', 'bytes win over a wrong label');
  assert.equal(slipFile.resolveSlipType('IMG_1.HEIC', '', null), 'image/heic');
  assert.equal(slipFile.resolveSlipType('scan', 'image/jpg', null), 'image/jpeg');
  assert.equal(slipFile.resolveSlipType('noext', '', Buffer.from('zz')), '');
});

test('storage paths stay in the tenant folder and carry a file fingerprint', () => {
  const p = slipFile.rentSlipStoragePath({ userId: 'tenant-user', sha256: 'ABCDEF0123456789'.toLowerCase() + 'f'.repeat(48), type: 'application/pdf', uniqueId: 'u-1', now: new Date(0) });
  assert.equal(p, 'tenant-user/rent-slips/monthly_rent-0-u-1-abcdef0123456789.pdf');
  assert.equal(slipFile.isOwnRentSlipPath('tenant-user', p), true);
  assert.equal(slipFile.isOwnRentSlipPath('other-user', p), false);
  assert.equal(slipFile.isOwnRentSlipPath('tenant-user', 'tenant-user/rent-slips/../x/monthly_rent-1.jpg'), false);
  assert.equal(slipFile.isOwnRentSlipPath('tenant-user', 'tenant-user/other/monthly_rent-1.jpg'), false);
  assert.equal(slipFile.slipFingerprintFromPath(p), 'abcdef0123456789');
  assert.equal(slipFile.slipFingerprintFromPath(slipFile.rentSlipStoragePath({ userId: 'u', sha256: null, type: 'image/jpeg', uniqueId: 'x' })), null);
  assert.equal(slipFile.slipFileName('IMG 2041.HEIC', 'image/jpeg'), 'IMG-2041.jpg');
  assert.equal(slipFile.slipProblem({ size: 12 * MB, type: 'image/jpeg' }), 'too_large');
  assert.equal(slipFile.slipProblem({ size: 1, type: 'image/heic' }), 'type');
  assert.equal(slipFile.slipProblem({ size: 0, type: 'image/jpeg' }), 'empty');
  assert.equal(slipFile.slipProblem({ size: 9.9 * MB, type: 'application/pdf' }), null);
});

test('duplicate rule: only a waiting slip on the same bill, or a closed bill, blocks', () => {
  const open = { id: 'b1', amount: 350, paid_amount: 0, status: 'unpaid' };
  assert.equal(plan.slipBillState(open, []), 'ok');
  assert.equal(plan.slipBillState(open, [{ rent_bill_id: 'b1', verification_status: 'pending_verification' }]), 'pending');
  assert.equal(plan.slipBillState(open, [{ rent_bill_id: 'b2', verification_status: 'pending_verification' }]), 'ok', 'other bills never block');
  assert.equal(plan.slipBillState(open, [{ rent_bill_id: 'b1', verification_status: 'rejected' }]), 'ok');
  assert.equal(plan.slipBillState({ ...open, paid_amount: 300, status: 'partially_paid' }, [{ rent_bill_id: 'b1', verification_status: 'verified' }]), 'ok', 'balance after a verified part payment');
  assert.equal(plan.slipBillState({ ...open, paid_amount: 350, status: 'paid' }, []), 'closed');
  assert.equal(plan.slipBillState({ ...open, status: 'payment_submitted' }, []), 'ok', 'stale status without a waiting slip does not block');
  assert.equal(plan.slipBillState({ ...open, status: 'cancelled' }, []), 'closed');
});

test('one slip split across bills oldest first; short amounts are refused', () => {
  assert.deepEqual(plan.splitSlipAmount(700, [{ id: 'nov', outstanding: 350 }, { id: 'dec', outstanding: 350 }]), [{ billId: 'nov', amount: 350 }, { billId: 'dec', amount: 350 }]);
  assert.deepEqual(plan.splitSlipAmount(650, [{ id: 'r2', outstanding: 350 }, { id: 'r3', outstanding: 300 }]), [{ billId: 'r2', amount: 350 }, { billId: 'r3', amount: 300 }]);
  assert.deepEqual(plan.splitSlipAmount(500, [{ id: 'nov', outstanding: 350 }, { id: 'dec', outstanding: 350 }]), [{ billId: 'nov', amount: 350 }, { billId: 'dec', amount: 150 }], 'last bill takes a part payment');
  assert.deepEqual(plan.splitSlipAmount(720, [{ id: 'nov', outstanding: 350 }, { id: 'dec', outstanding: 350 }]), [{ billId: 'nov', amount: 350 }, { billId: 'dec', amount: 370 }], 'overpayment stays visible on the last bill');
  assert.equal(plan.splitSlipAmount(350, [{ id: 'nov', outstanding: 350 }, { id: 'dec', outstanding: 350 }]), null);
  assert.deepEqual(plan.splitSlipAmount(300, [{ id: 'nov', outstanding: 350 }]), [{ billId: 'nov', amount: 300 }]);
  assert.deepEqual(plan.selectedBillIds(['a', 'b', 'a', '', null, 'c,d', 'bad id!']), ['a', 'b', 'c', 'd']);
});

// ---- browser preparation -----------------------------------------------------
test('a ~12 MB camera JPEG is shrunk to a JPG under 3 MB', async () => {
  const bytes = await bigCameraJpeg();
  assert.ok(bytes.length > 11 * MB && bytes.length < 14 * MB, `fixture is ${(bytes.length / MB).toFixed(1)} MB`);
  const prepared = await browser.prepareSlip(new File([bytes], 'IMG_20261208.jpg', { type: 'image/jpeg' }), { targetBytes: 3 * MB, maxBytes: 10 * MB });
  assert.equal(prepared.type, 'image/jpeg');
  assert.ok(prepared.file.size <= 3 * MB, `got ${prepared.file.size}`);
  assert.ok(prepared.steps.includes('shrunk'));
  const meta = await sharp(Buffer.from(await prepared.file.arrayBuffer())).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.ok(Math.max(meta.width, meta.height) <= 2560);
});

test('if shrinking fails, a storage-safe original up to 10 MB is still used', async () => {
  const saved = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async () => { throw Error('out of memory'); };
  try {
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(6 * MB, 1)]);
    const prepared = await browser.prepareSlip(new File([big], 'camera', { type: '' }), { targetBytes: 3 * MB, maxBytes: 10 * MB });
    assert.equal(prepared.type, 'image/jpeg');
    assert.equal(prepared.file.size, big.length);
    assert.equal(prepared.file.name, 'camera.jpg');
    assert.ok(prepared.steps.includes('shrink_failed'));
    const tooBig = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(11 * MB, 1)]);
    await assert.rejects(browser.prepareSlip(new File([tooBig], 'x.jpg', { type: 'image/jpeg' }), { targetBytes: 3 * MB, maxBytes: 10 * MB }), /10 MB[\s\S]*WhatsApp 016-8173911/);
  } finally {
    globalThis.createImageBitmap = saved;
  }
});

test('HEIC from a phone without a HEIC decoder is converted with the lazy HEIC decoder', async () => {
  const prepared = await browser.prepareSlip(new File([HEIC_HEAD], 'IMG_0042.HEIC', { type: '' }), { targetBytes: 3 * MB, maxBytes: 10 * MB });
  assert.equal(heicCalls, 1);
  assert.equal(prepared.type, 'image/jpeg');
  assert.equal(prepared.file.name, 'IMG_0042.jpg');
  assert.ok(prepared.steps.includes('converted_heic'));
  assert.equal((await sharp(Buffer.from(await prepared.file.arrayBuffer())).metadata()).format, 'jpeg');
});

test('PDF and empty-MIME files are relabelled from their bytes, not refused', async () => {
  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(4 * MB, 0x20)]);
  const preparedPdf = await browser.prepareSlip(new File([pdf], 'Maybank2u receipt', { type: 'application/octet-stream' }), { targetBytes: 3 * MB, maxBytes: 10 * MB });
  assert.equal(preparedPdf.type, 'application/pdf');
  assert.equal(preparedPdf.file.type, 'application/pdf');
  assert.equal(preparedPdf.file.name, 'Maybank2u-receipt.pdf');
  assert.equal(preparedPdf.file.size, pdf.length, 'PDFs are never re-encoded');
  const png = await sharp({ create: { width: 1080, height: 2400, channels: 3, background: '#fafafa' } }).png().toBuffer();
  const preparedPng = await browser.prepareSlip(new File([png], 'Screenshot_20261208', { type: '' }), { targetBytes: 3 * MB, maxBytes: 10 * MB });
  assert.equal(preparedPng.type, 'image/png');
  assert.equal(preparedPng.file.type, 'image/png');
  await assert.rejects(browser.prepareSlip(new File([Buffer.from('not a slip at all')], 'notes.txt', { type: 'text/plain' }), { targetBytes: 3 * MB, maxBytes: 10 * MB }), /WhatsApp 016-8173911/);
  await assert.rejects(browser.prepareSlip(new File([], 'empty.jpg', { type: 'image/jpeg' }), { targetBytes: 3 * MB, maxBytes: 10 * MB }), browser.SlipPrepareError);
});

// ---- server actions ------------------------------------------------------------
test('upload ticket: storage limits, tenant folder, and failures are logged', async () => {
  resetDb();
  const ok = await actions.createRentSlipUpload({ size: 2 * MB, type: 'image/jpeg', sha256: 'b'.repeat(64) });
  assert.equal(ok.ok, true);
  assert.ok(slipFile.isOwnRentSlipPath('tenant-user', ok.path));
  assert.match(ok.token, /^token-for-/);
  const big = await actions.createRentSlipUpload({ size: 12 * MB, type: 'image/jpeg' });
  assert.deepEqual(big, { ok: false, code: 'too_large' });
  const heic = await actions.createRentSlipUpload({ size: 1 * MB, type: 'image/heic' });
  assert.deepEqual(heic, { ok: false, code: 'type' });
  assert.equal(logs.length, 2);
  assert.equal(logs[0].reason, 'upload_ticket_too_large');
  assert.equal(logs[0].tenantUserId, 'tenant-user');
  assert.equal(logs[0].fileSize, 12 * MB);
  assert.equal(logs[0].fileType, 'image/jpeg');
  role = 'admin';
  await assert.rejects(actions.createRentSlipUpload({ size: 1, type: 'image/jpeg' }), /Forbidden/);
});

test('direct upload creates one pending submission for the ticked bill', async () => {
  resetDb();
  const receiptPath = await directUpload({ size: 9 * MB, type: 'application/pdf' });
  const url = await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath, receiptName: 'slip.pdf', receiptType: 'application/pdf', rentBillIds: ['nov-7'] })));
  assert.equal(url, '/payments?proof=1');
  assert.equal(tables.payment_submissions.length, 1);
  const row = tables.payment_submissions[0];
  assert.equal(row.rent_bill_id, 'nov-7');
  assert.equal(row.receipt_url, receiptPath);
  assert.equal(row.verification_status, 'pending_verification');
  assert.equal(row.amount, 350);
  assert.equal(tables.payment_attachments[0].content_type, 'application/pdf');
  assert.equal(tables.rent_bills.find((b) => b.id === 'nov-7').status, 'payment_submitted');
});

test('same bill twice: friendly duplicate message and the extra file is removed', async () => {
  resetDb();
  const first = await directUpload();
  await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath: first, rentBillIds: ['nov-7'] })));
  const second = await directUpload({ sha256: 'c'.repeat(64) });
  const url = await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath: second, rentBillIds: ['nov-7'] })));
  assert.equal(url, '/payments?error=proof_duplicate');
  assert.equal(tables.payment_submissions.length, 1);
  assert.deepEqual(removed, [second]);
  assert.ok(objects.has(first), 'the slip already waiting is never removed');
  assert.match(plan.slipMessages.duplicate, /^Slip untuk bil ini sudah dihantar dan sedang disemak\. Tidak perlu upload lagi\./);
});

test('double tap / retried request with the same uploaded file saves only once', async () => {
  resetDb();
  const receiptPath = await directUpload();
  const data = () => form({ receiptPath, rentBillIds: ['nov-7'] });
  assert.equal(await expectRedirect(actions.uploadMonthlyPaymentProof(data())), '/payments?proof=1');
  assert.equal(await expectRedirect(actions.uploadMonthlyPaymentProof(data())), '/payments?proof=1');
  assert.equal(tables.payment_submissions.length, 1);
  assert.deepEqual(removed, [], 'a repeat never deletes the saved slip');
});

test('the same slip file on two bills is allowed (2 months in one transfer, 2 rooms in one slip)', async () => {
  resetDb();
  const sameHash = 'd'.repeat(64);
  // Putatan R7: one transfer for November and December, ticked together.
  const twoMonths = await directUpload({ sha256: sameHash });
  await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath: twoMonths, amount: '700', rentBillIds: ['dec-7', 'nov-7'] })));
  const rows = tables.payment_submissions;
  assert.deepEqual(rows.map((r) => [r.rent_bill_id, r.amount, r.receipt_url]), [['nov-7', 350, twoMonths], ['dec-7', 350, twoMonths]]);
  // Putatan R2 + R3 style: the very same file again, uploaded separately for another room's bill.
  const sameFileOtherBill = await directUpload({ sha256: sameHash });
  assert.equal(await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath: sameFileOtherBill, amount: '300', rentBillIds: ['dec-3'], referenceNumber: 'MBB123' }))), '/payments?proof=1');
  assert.equal(tables.payment_submissions.length, 3);
  assert.equal(tables.payment_attachments.length, 3);
});

test('multi-bill amount that cannot cover every ticked bill is refused, nothing saved', async () => {
  resetDb();
  const receiptPath = await directUpload();
  assert.equal(await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath, amount: '350', rentBillIds: ['nov-7', 'dec-7'] }))), '/payments?error=proof_amount_split');
  assert.equal(tables.payment_submissions.length, 0);
});

test('bills of another tenant, paid bills and foreign paths are refused', async () => {
  resetDb();
  let receiptPath = await directUpload();
  assert.equal(await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath, rentBillIds: ['dec-x'] }))), '/payments?error=proof_missing');
  receiptPath = await directUpload();
  assert.equal(await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath, rentBillIds: ['oct-7'] }))), '/payments?error=proof_closed');
  assert.equal(await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath: 'someone-else/rent-slips/monthly_rent-1-x-nohash.jpg', rentBillIds: ['nov-7'] }))), '/payments?error=proof_failed');
  assert.equal(await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath: 'tenant-user/rent-slips/monthly_rent-1-never-uploaded.jpg', rentBillIds: ['nov-7'] }))), '/payments?error=proof_failed');
  assert.equal(tables.payment_submissions.length, 0);
  assert.ok(logs.some((l) => l.reason === 'receipt_path_not_owned'));
  assert.ok(logs.some((l) => l.reason === 'receipt_not_in_storage'));
});

test('fallback: an empty-MIME file sent with the form is sniffed and stored as JPG', async () => {
  resetDb();
  const jpeg = await sharp({ create: { width: 1200, height: 1600, channels: 3, background: '#eee' } }).jpeg().toBuffer();
  const url = await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receipt: new File([jpeg], 'IMG-20261208-WA0003', { type: '' }), rentBillIds: ['nov-7'] })));
  assert.equal(url, '/payments?proof=1');
  const [stored] = [...objects.entries()];
  assert.equal(stored[1].type, 'image/jpeg');
  assert.ok(slipFile.isOwnRentSlipPath('tenant-user', stored[0]));
  assert.equal(tables.payment_submissions[0].receipt_url, stored[0]);
  assert.equal(tables.payment_attachments[0].file_name, 'IMG-20261208-WA0003.jpg');
  // Fallback HEIC (browser could not convert): clear message, logged, nothing stored.
  resetDb();
  assert.equal(await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receipt: new File([HEIC_HEAD], 'IMG.HEIC', { type: '' }), rentBillIds: ['nov-7'] }))), '/payments?error=proof_file_type');
  assert.equal(objects.size, 0);
  assert.equal(logs.at(-1).reason, 'fallback_file_type');
  assert.equal(logs.at(-1).fileType, 'image/heic');
});

test('no bill ticked: oldest free bill first, then unassigned; same file twice unassigned is a duplicate', async () => {
  resetDb();
  tables.rent_bills = tables.rent_bills.filter((b) => b.tenancy_id !== 'ty-7' || b.id === 'nov-7');
  const a = await directUpload({ sha256: 'e'.repeat(64) });
  await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath: a, tenancyId: 'ty-7' })));
  assert.equal(tables.payment_submissions[0].rent_bill_id, 'nov-7');
  // November is waiting; December not issued yet: same transfer slip for the next month goes unassigned.
  const b = await directUpload({ sha256: 'e'.repeat(64) });
  assert.equal(await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath: b, tenancyId: 'ty-7' }))), '/payments?proof=1');
  assert.equal(tables.payment_submissions[1].rent_bill_id, null);
  // The same file again while that unassigned slip waits: duplicate.
  const c = await directUpload({ sha256: 'e'.repeat(64) });
  assert.equal(await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath: c, tenancyId: 'ty-7' }))), '/payments?error=proof_duplicate');
  // A different slip is fine.
  const d = await directUpload({ sha256: 'f'.repeat(64) });
  assert.equal(await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath: d, tenancyId: 'ty-7' }))), '/payments?proof=1');
  assert.equal(tables.payment_submissions.length, 3);
});

test('a database failure is logged with reason, tenant, size and type, and suggests WhatsApp', async () => {
  resetDb();
  const receiptPath = await directUpload({ size: 1234567, type: 'image/png' });
  failInsert = { code: '57014', message: 'statement timeout' };
  assert.equal(await expectRedirect(actions.uploadMonthlyPaymentProof(form({ receiptPath, rentBillIds: ['nov-7'] }))), '/payments?error=proof_failed');
  const entry = logs.at(-1);
  assert.match(entry.reason, /^insert_failed: 57014 statement timeout/);
  assert.equal(entry.tenantUserId, 'tenant-user');
  assert.equal(entry.fileSize, 1234567);
  assert.equal(entry.fileType, 'image/png');
  assert.deepEqual(removed, [receiptPath]);
  assert.match(plan.slipMessages.failed, /WhatsApp 016-8173911/);
});

test('portal wiring: direct upload form, checkboxes for several bills, Malay messages', () => {
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  const formSource = read('components/tenant/rent-slip-form.tsx');
  assert.match(formSource, /uploadToSignedUrl/);
  assert.match(formSource, /createRentSlipUpload/);
  assert.match(formSource, /busyRef\.current\) return/, 'double tap guard');
  assert.match(formSource, /formData\.delete\("receipt"\)/, 'the big file is not sent through the server action');
  assert.match(formSource, /SLIP_SERVER_ACTION_MAX_BYTES/);
  const fields = read('components/tenant/payment-amount-fields.tsx');
  assert.match(fields, /name="rentBillIds"/);
  assert.match(fields, /type="checkbox"/);
  const page = read('app/payments/page.tsx');
  for (const code of ['proof_duplicate', 'proof_failed', 'proof_amount_split']) assert.match(page, new RegExp(`${code}:`));
  // Storage settings are unchanged: no new migration touches the bucket.
  const migrations = fs.readdirSync(path.join(root, 'supabase/migrations')).filter((f) => f >= '20261208');
  assert.deepEqual(migrations, []);
});
