const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('tenant file uploads are shrunk in the browser before the server action', () => {
  const input = read('components/tenant/prepared-file-input.tsx');
  assert.match(input, /prepareSlipForUpload/);
  assert.match(input, /DataTransfer/);

  const portal = read('components/tenant/tenant-portal.tsx');
  // Rent slips upload straight to storage (see rent-slip-upload.test.cjs).
  assert.match(portal, /<RentSlipForm/);
  assert.match(portal, /<PreparedFileInput[\s\S]*?name="photo"/);
  assert.doesNotMatch(portal, /<input[^>]*name="receipt"/);

  const meter = read('components/smart-meter/electricity-top-up-pilot.tsx');
  assert.match(meter, /<PreparedFileInput[\s\S]*?name="paymentSlip"/);
});

test('rent slip action explains unusable files instead of a generic failure', () => {
  const actions = read('app/payments/actions.ts');
  assert.match(actions, /proof_file_type/);
  assert.match(actions, /proof_file_size/);
  const page = read('app/payments/page.tsx');
  assert.match(page, /proof_file_type:/);
  assert.match(page, /proof_file_size:/);
});

test('slip limit stays below the server action body limit', () => {
  const { OTHER_PAYMENT_MAX_FILE_BYTES } = { OTHER_PAYMENT_MAX_FILE_BYTES: Number(read('lib/payments/other-payment.ts').match(/OTHER_PAYMENT_MAX_FILE_BYTES = (\d+) \* 1024 \* 1024/)[1]) * 1024 * 1024 };
  const body = Number(read('next.config.ts').match(/bodySizeLimit: "(\d+)mb"/)[1]) * 1024 * 1024;
  assert.ok(OTHER_PAYMENT_MAX_FILE_BYTES < body);
});

test('tenant Other payment is request buttons with no slip; staff form still warns rent does not belong there', () => {
  const form = read('components/tenant/other-payment-form.tsx');
  assert.match(form, /mode === "tenant"/);
  assert.match(form, /paymentType="key_replacement"/);
  assert.match(form, /Do not upload a bank slip here/);
  assert.match(form, /Paying monthly rent\?/);
  const tenantBranch = form.slice(form.indexOf('if (mode === "tenant")'), form.indexOf('return (\n    <form'));
  assert.doesNotMatch(tenantBranch, /name="receipt"/);
  assert.doesNotMatch(tenantBranch, /type="file"/);
});

test('admin can move an unverified Other payment slip to a chosen rent invoice, audited, never auto-verified', () => {
  const actions = read('app/payment-verification/other-payment-actions.ts');
  assert.match(actions, /export async function listRentBillsForOtherPayment/);
  assert.match(actions, /export async function convertOtherPaymentToRent/);
  assert.match(actions, /textValue\(formData, "rentBillId"\)/);
  assert.match(actions, /action: "reassigned"/);
  const convert = actions.slice(actions.indexOf('export async function convertOtherPaymentToRent'));
  assert.match(convert, /verification_status: "pending_verification"/);
  assert.doesNotMatch(convert, /verification_status: "verified"/);
  assert.doesNotMatch(convert, /from\("payments"\)/);
  const review = read('app/payment-verification/other-payment-review.tsx');
  assert.match(review, /listRentBillsForOtherPayment/);
  assert.match(review, /name="rentBillId"/);
  assert.match(read('supabase/migrations/20261206140000_payment_audit_reassigned.sql'), /'reassigned'/);
});

test('tenant rent form always accepts a slip; Other payment is a request, not a second slip upload', () => {
  const portal = read('components/tenant/tenant-portal.tsx');
  assert.match(portal, /OtherPaymentForm/);
  assert.match(portal, /OtherPaymentCard/);
  assert.match(portal, /name="paymentDate"/);
  assert.match(portal, /Bank-in date/);
  const fields = read('components/tenant/payment-amount-fields.tsx');
  assert.match(fields, /name="paymentPurpose"/);
  assert.match(fields, /value="monthly_rent"/);
  assert.doesNotMatch(fields, /Other \/ Extra Charge/);
  const actions = read('app/payments/actions.ts');
  assert.match(actions, /rent_bill_id: bill\?\.id \?\? null/);
  assert.match(actions, /is\("rent_bill_id", null\)/);
  const tenantAction = read('app/other-payments/actions.ts');
  assert.match(tenantAction, /submitter.kind === "tenant"/);
  assert.match(tenantAction, /OTHER_PAYMENT_COLLECT_METHOD/);
  assert.match(tenantAction, /OTHER_PAYMENT_REQUEST_FEES/);
  assert.doesNotMatch(tenantAction, /code: "tenant_rent_only"/);
  assert.match(read('supabase/migrations/20261206143000_pending_rent_without_invoice.sql'), /payment_submissions_monthly_rent_invoice/);
});
