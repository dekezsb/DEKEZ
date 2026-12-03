import test from "node:test";
import assert from "node:assert/strict";
import { financialYearStart, financialYearEnd, financialYearLabel, formatDayMonthYear } from "../../lib/accounting/financial-year.ts";
test("1 July to 30 June financial year", () => {
  assert.equal(financialYearStart("2026-12-03"), "2026-07-01");
  assert.equal(financialYearStart("2026-06-30"), "2025-07-01");
  assert.equal(financialYearStart("2026-07-01"), "2026-07-01");
  assert.equal(financialYearStart("2026-01-15"), "2025-07-01");
  assert.equal(financialYearEnd("2026-03-31"), "2026-06-30");
  assert.equal(financialYearLabel("2026-03-31"), "Year ended 30 June 2026");
});

test("criteria dates use day/month/year", () => {
  assert.equal(formatDayMonthYear("2025-07-01"), "01/07/2025");
  assert.equal(formatDayMonthYear("2026-06-30"), "30/06/2026");
});
