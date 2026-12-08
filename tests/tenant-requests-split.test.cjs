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
const load = Module._load;
Module._load = function (request, ...args) {
  if (request === 'next/navigation') return { useRouter: () => ({ refresh() {} }), redirect(url) { throw Error(url); } };
  if (request === 'next/cache') return { revalidatePath() {} };
  return load.call(this, request, ...args);
};

const { isTenantRequestSubmission } = require('../lib/payments/other-payment.ts');

test('only a no-slip collect-on-site Other payment is a tenant request', () => {
  const request = { bill_type: 'other_payment', payment_method: 'collect_on_site', receipt_url: null };
  assert.equal(isTenantRequestSubmission(request), true);
  assert.equal(isTenantRequestSubmission({ ...request, receipt_url: 'x/y.png' }), false, 'a slip is reviewed as a slip');
  assert.equal(isTenantRequestSubmission({ ...request, payment_method: 'bank_transfer' }), false);
  assert.equal(isTenantRequestSubmission({ ...request, bill_type: 'monthly_rent' }), false);
  assert.equal(isTenantRequestSubmission(null), false);
});

test('tenant Home leads with Bayar Sewa and has no request buttons or electricity box', () => {
  const portal = read('components/tenant/tenant-portal.tsx');
  const home = portal.slice(portal.indexOf('export function TenantHome'), portal.indexOf('function OtherRequestsLink'));
  assert.ok(home.indexOf('<PaymentForm data={data} />') > 0, 'rent card is on Home');
  assert.ok(home.indexOf('<PaymentForm data={data} />') < home.indexOf('Rental Terms'), 'rent card comes first');
  assert.doesNotMatch(home, /OtherPaymentCard|OtherPaymentForm|ElectricityTopUpPilot/);
  assert.match(home, /<OtherRequestsLink \/>/);
  assert.match(portal, /Bayar Sewa/);
  assert.match(portal, /Jumlah perlu dibayar/);
  assert.match(portal, /id="bayar-sewa"/);
  assert.match(portal, /href="\/dashboard\/requests"/);
  assert.match(portal, /Permintaan lain \(kunci hilang, elektrik\) \/ Other requests/);
  const requests = portal.slice(portal.indexOf('export function TenantRequests'), portal.indexOf('function OtherPaymentCard'));
  assert.match(requests, /ElectricityTopUpPilot/);
  assert.match(requests, /id="electricity-top-up"/);
  assert.match(requests, /<OtherPaymentCard data=\{data\} \/>/);
  assert.match(requests, /href="\/dashboard#bayar-sewa"/);
});

test('tenant Other requests page exists, is tenant only and top-up results return to it', () => {
  const page = read('app/dashboard/requests/page.tsx');
  assert.match(page, /requireRole\(\["tenant"\]\)/);
  assert.match(page, /TenantRequests/);
  const actions = read('app/smart-meter-top-up/actions.ts');
  assert.match(actions, /\/dashboard\/requests\?/);
  assert.match(actions, /requireElectricityTopUpMeter\(supabase, tenancy, tenantTopUpResult\)/);
});

test('every request button asks first, in Malay and English, with a big Bayar Sewa way out', () => {
  const form = read('components/tenant/other-payment-form.tsx');
  assert.match(form, /ConfirmRequestDialog/);
  assert.match(form, /Hantar permintaan kunci hilang\? Pasukan penyelenggaraan akan datang dan kutip RM50\./);
  assert.match(form, /Send a lost key request\? The maintenance team will come and collect RM50\./);
  assert.match(form, /Jika anda mahu bayar sewa, tekan Bayar Sewa\./);
  assert.match(form, /If you want to pay rent, press Pay Rent\./);
  assert.match(form, /Ya, hantar/);
  assert.match(form, /href="\/dashboard#bayar-sewa"/);
  const requestButton = form.slice(form.indexOf('function RequestButton'), form.indexOf('function OtherRequestButton'));
  assert.doesNotMatch(requestButton, /type="submit"/, 'pressing a request button never submits directly');
  assert.match(requestButton, /requestSubmit\(\)/);
  const other = form.slice(form.indexOf('function OtherRequestButton'));
  assert.doesNotMatch(other, /type="submit"/);
  assert.match(other, /reportValidity\(\)/);
  assert.equal((form.match(/confirmMs="/g) || []).length, 4, 'lost key, electricity, deposit and other each carry their own confirm text');
});

test('admin: pending no-slip requests leave Rental payment verification for a Tenant requests list', () => {
  const page = read('app/payment-verification/page.tsx');
  assert.match(page, /const isPendingTenantRequest/);
  assert.match(page, /!isPendingTenantRequest\(submission\) && paymentMatchesFilters/);
  assert.match(page, /<TenantRequestsSection/);
  assert.match(page, /id="tenant-requests"/);
  assert.match(page, /variant="request"/);
  assert.match(page, /isRequest: isTenantRequestSubmission\(submission\)/);
  assert.match(page, /request_not_rent/);
  assert.ok(page.indexOf('<TenantRequestsSection') < page.indexOf('Rental payment verification</h2>'));
  const actions = read('app/payment-verification/other-payment-actions.ts');
  assert.match(actions, /isTenantRequestSubmission\(current\)\) return \{ error: "request_not_rent" \}/);
  assert.match(read('app/payment-verification/payment-slip-row.tsx'), /variant=\{row\.otherPayment\.isRequest \? "request" : "other"\}/);
});

test('request rows show Done and Cancel request, never This is monthly rent', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { OtherPaymentReview } = require('../app/payment-verification/other-payment-review.tsx');
  const props = {
    submissionId: 's1', status: 'pending_verification', tenantName: 'Fixture Tenant', propertyName: 'MGT', roomName: 'Room 13',
    amountSubmitted: 'RM 50.00', amountSubmittedValue: 50, typeLabel: 'Lost key / key replacement',
    paymentMethod: 'collect_on_site', referenceNumber: '', errorMessages: {},
  };
  const request = renderToStaticMarkup(React.createElement(OtherPaymentReview, { ...props, variant: 'request' }));
  assert.match(request, /Done \(fee collected\)/);
  assert.match(request, /Cancel request/);
  assert.doesNotMatch(request, /This is monthly rent/);
  const slip = renderToStaticMarkup(React.createElement(OtherPaymentReview, { ...props, paymentMethod: 'bank_transfer', referenceNumber: 'REF123456' }));
  assert.match(slip, /This is monthly rent/, 'a real Other payment slip can still be moved to rent');
  assert.match(slip, />Verify</);
});
