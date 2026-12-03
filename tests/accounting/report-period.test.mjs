import assert from "node:assert/strict";
import test from "node:test";
import { reportPeriod } from "../../lib/accounting/report-period.ts";

test("yearly period is the 1 July - 30 June financial year", () => {
  assert.deepEqual(reportPeriod("2026-09", "yearly"), { startDate: "2026-07-01", endDate: "2027-06-30", priorStartDate: "2025-07-01", priorEndDate: "2026-06-30" });
});
test("six months crosses year boundary with equal length comparison", () => {
  assert.deepEqual(reportPeriod("2026-03", "six-months"), { startDate: "2025-10-01", endDate: "2026-03-31", priorStartDate: "2025-04-01", priorEndDate: "2025-09-30" });
});
test("custom comparison respects leap years", () => {
  assert.deepEqual(reportPeriod("2024-09", "custom", "2024-01", "2024-02", "last-year"), { startDate: "2024-01-01", endDate: "2024-02-29", priorStartDate: "2023-01-01", priorEndDate: "2023-02-28" });
});
test("invalid and reversed ranges are rejected", () => {
  assert.throws(() => reportPeriod("2026-09", "custom", "2026-10", "2026-01"));
  assert.throws(() => reportPeriod("2026-09", "custom", "2026-13", "2026-01"));
});

test("financial year: Jan-Jun belongs to FY that started previous 1 July; year ended 30 June 2026", () => {
  assert.deepEqual(reportPeriod("2026-03", "yearly"), { startDate: "2025-07-01", endDate: "2026-06-30", priorStartDate: "2024-07-01", priorEndDate: "2025-06-30" });
  assert.deepEqual(reportPeriod("2026-06", "yearly"), { startDate: "2025-07-01", endDate: "2026-06-30", priorStartDate: "2024-07-01", priorEndDate: "2025-06-30" });
  assert.deepEqual(reportPeriod("2025-07", "yearly").startDate, "2025-07-01");
  assert.deepEqual(reportPeriod("2026-01", "monthly"), { startDate: "2026-01-01", endDate: "2026-01-31", priorStartDate: "2025-12-01", priorEndDate: "2025-12-31" });
});
