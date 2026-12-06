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
  assert.match(portal, /<PreparedFileInput[\s\S]*?name="receipt"/);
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

test('Other payment form has no default type and warns that rent does not belong there', () => {
  const form = read('components/tenant/other-payment-form.tsx');
  assert.match(form, /useState<OtherPaymentType \| "">\(""\)/);
  assert.match(form, /name="paymentType"[\s\S]*?required/);
  assert.match(form, /Paying monthly rent\?/);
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

test('tenant portal has no Other payment type choice and rent form always accepts a slip', () => {
  const portal = read('components/tenant/tenant-portal.tsx');
  assert.doesNotMatch(portal, /OtherPaymentForm/);
  assert.doesNotMatch(portal, /OtherPaymentCard/);
  assert.match(portal, /name="paymentDate"/);
  assert.match(portal, /Bank-in date/);
  const fields = read('components/tenant/payment-amount-fields.tsx');
  assert.match(fields, /name="paymentPurpose"/);
  assert.match(fields, /value="monthly_rent"/);
  assert.doesNotMatch(fields, /Other \/ Extra Charge/);
  const actions = read('app/payments/actions.ts');
  assert.match(actions, /bill\?\.id \?\? "unassigned"/);
  assert.match(actions, /is\("rent_bill_id", null\)/);
  const tenantAction = read('app/other-payments/actions.ts');
  assert.match(tenantAction, /tenant_rent_only/);
  assert.match(read('supabase/migrations/20261206143000_pending_rent_without_invoice.sql'), /payment_submissions_monthly_rent_invoice/);
});
