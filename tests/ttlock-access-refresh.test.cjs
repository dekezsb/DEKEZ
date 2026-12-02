const test = require('node:test');
const assert = require('node:assert/strict');
const { read, fakeAdmin, loader } = require('./ttlock-test-helpers.cjs');

const hour = 60 * 60 * 1000;

function loadRefresh({
  devices = [],
  tenancies = [],
  grants = [],
  configComplete = true,
  sync,
  provision,
  extras,
  fingerprints,
} = {}) {
  const admin = fakeAdmin({
    smart_lock_devices: devices,
    tenancies,
    smart_lock_access_grants: grants,
  });
  const calls = { sync: 0, provision: [], extras: [], fingerprints: 0 };
  const mod = loader({
    'server-only': {},
    '@/lib/supabase/admin': { createAdminClient: () => admin.client },
    '@/lib/ttlock/client': { getTTLockConfigStatus: () => ({ complete: configComplete }) },
    '@/lib/ttlock/device-sync': {
      syncTTLockDevicesAndMeters: async () => {
        calls.sync += 1;
        if (typeof sync === 'function') return sync();
        return sync ?? { matched: 1, discovered: 0, metersSynced: 0, metersDiscovered: 0, autoLinkedLocks: 0, autoLinkedMeters: 0, autoLinkSkipped: 0 };
      },
    },
    '@/lib/ttlock/access': {
      reconcileSmartLockAccessForTenancy: async (tenancyId, options) => {
        calls.provision.push({ tenancyId, deviceIds: options?.deviceIds ?? [] });
        if (typeof provision === 'function') return provision(tenancyId, options?.deviceIds ?? []);
        return { created: 1, updated: 0, unchanged: 0, skipped: 0, errors: [] };
      },
    },
    '@/lib/ttlock/tenancy-extras': {
      reconcileEKeyAndMeterForTenancy: async (tenancyId) => {
        calls.extras.push(tenancyId);
        if (typeof extras === 'function') return extras(tenancyId);
        return { ekey: { created: 0, updated: 0 }, errors: [] };
      },
    },
    '@/lib/ttlock/fingerprint': {
      syncFingerprintEnrollments: async () => {
        calls.fingerprints += 1;
        if (typeof fingerprints === 'function') return fingerprints();
        return { matched: 0, skipped: 0, errors: [] };
      },
    },
  })('lib/ttlock/access-refresh.ts');
  return { mod, calls };
}

const now = new Date('2026-12-02T16:00:00+08:00');

test('repeated failures in the same hour count as one attempt, then back off exponentially up to five tries', () => {
  const { collapseFailedAttempts, shouldRetryGrant, AUTO_PROVISION_MAX_RETRIES } = loader({
    'server-only': {},
    '@/lib/supabase/admin': { createAdminClient: () => ({}) },
    '@/lib/ttlock/client': { getTTLockConfigStatus: () => ({ complete: true }) },
    '@/lib/ttlock/device-sync': {},
    '@/lib/ttlock/access': {},
    '@/lib/ttlock/tenancy-extras': {},
    '@/lib/ttlock/fingerprint': {},
  })('lib/ttlock/access-refresh.ts');

  const burst = [
    new Date('2026-12-02T15:38:52+08:00'),
    new Date('2026-12-02T15:40:23+08:00'),
    new Date('2026-12-02T15:42:25+08:00'),
    new Date('2026-12-02T15:45:44+08:00'),
  ];
  assert.equal(collapseFailedAttempts(burst), 1);
  assert.equal(
    collapseFailedAttempts([
      new Date('2026-12-02T11:00:00+08:00'),
      new Date('2026-12-02T12:00:00+08:00'),
      new Date('2026-12-02T13:00:00+08:00'),
    ]),
    3,
  );

  assert.equal(shouldRetryGrant({ failedAttempts: 0 }).reason, 'first');
  const afterBurst = shouldRetryGrant({
    failedAttempts: 1,
    lastFailedAt: new Date('2026-12-02T15:45:44+08:00'),
    now,
  });
  assert.equal(afterBurst.retry, false);
  assert.equal(afterBurst.reason, 'backoff');
  const afterHour = shouldRetryGrant({
    failedAttempts: 1,
    lastFailedAt: new Date('2026-12-02T15:00:00+08:00'),
    now,
  });
  assert.equal(afterHour.retry, true);
  assert.equal(afterHour.reason, 'ready');
  const secondWindow = shouldRetryGrant({
    failedAttempts: 2,
    lastFailedAt: new Date('2026-12-02T15:00:00+08:00'),
    now,
  });
  assert.equal(secondWindow.retry, false);
  assert.equal(secondWindow.reason, 'backoff');
  assert.equal(shouldRetryGrant({ failedAttempts: AUTO_PROVISION_MAX_RETRIES, lastFailedAt: now, now }).reason, 'max_retries');
});

test('auth failures do not burn retry budget, and already-active grants are left alone', () => {
  const { devicesReadyToProvision, isTTLockAuthError } = loader({
    'server-only': {},
    '@/lib/supabase/admin': { createAdminClient: () => ({}) },
    '@/lib/ttlock/client': { getTTLockConfigStatus: () => ({ complete: true }) },
    '@/lib/ttlock/device-sync': {},
    '@/lib/ttlock/access': {},
    '@/lib/ttlock/tenancy-extras': {},
    '@/lib/ttlock/fingerprint': {},
  })('lib/ttlock/access-refresh.ts');

  assert.equal(isTTLockAuthError('invalid account or invalid password'), true);
  assert.equal(isTTLockAuthError('failed or means no'), false);

  const devices = [{ id: 'room' }, { id: 'main' }, { id: 'new' }];
  const grants = [
    {
      device_id: 'room',
      credential_state: 'error',
      last_error: 'invalid account or invalid password',
      created_at: '2026-11-28T06:44:56.000Z',
      updated_at: '2026-11-28T06:44:58.000Z',
    },
    {
      device_id: 'main',
      credential_state: 'active',
      last_error: null,
      created_at: '2026-12-02T07:38:45.000Z',
      updated_at: '2026-12-02T07:45:44.000Z',
    },
  ];
  const decision = devicesReadyToProvision({ devices, grants, now });
  assert.deepEqual(decision.readyDeviceIds.sort(), ['new', 'room']);
  assert.deepEqual(decision.alreadyActive, ['main']);
});

test('a fresh pending grant is left in flight, and a burst of lock failures waits for backoff', () => {
  const { devicesReadyToProvision } = loader({
    'server-only': {},
    '@/lib/supabase/admin': { createAdminClient: () => ({}) },
    '@/lib/ttlock/client': { getTTLockConfigStatus: () => ({ complete: true }) },
    '@/lib/ttlock/device-sync': {},
    '@/lib/ttlock/access': {},
    '@/lib/ttlock/tenancy-extras': {},
    '@/lib/ttlock/fingerprint': {},
  })('lib/ttlock/access-refresh.ts');

  const pending = devicesReadyToProvision({
    devices: [{ id: 'room' }],
    grants: [{
      device_id: 'room',
      credential_state: 'pending_generation',
      last_error: null,
      created_at: '2026-12-02T07:50:00.000Z',
      updated_at: '2026-12-02T07:50:00.000Z',
    }],
    now,
  });
  assert.deepEqual(pending.readyDeviceIds, []);
  assert.equal(pending.waiting[0].reason, 'in_flight');

  const burst = devicesReadyToProvision({
    devices: [{ id: 'room' }],
    grants: [52, 40, 42, 45].map((minute) => ({
      device_id: 'room',
      credential_state: 'error',
      last_error: 'failed or means no',
      created_at: `2026-12-02T07:${minute}:00.000Z`,
      updated_at: `2026-12-02T07:${minute}:20.000Z`,
    })),
    now,
  });
  assert.deepEqual(burst.readyDeviceIds, []);
  assert.equal(burst.waiting[0].reason, 'backoff');
});

test('missing credentials skip every TTLock call and log an auth alert', async () => {
  const { mod, calls } = loadRefresh({ configComplete: false });
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    const result = await mod.refreshTTLockAccess();
    assert.equal(result.authFailed, true);
    assert.equal(calls.sync, 0);
    assert.deepEqual(calls.provision, []);
    assert.equal(calls.fingerprints, 0);
    assert.match(errors.join('\n'), /TTLOCK_AUTH_ALERT/);
  } finally {
    console.error = original;
  }
});

test('a login failure during device sync stops provision and fingerprint work', async () => {
  const { mod, calls } = loadRefresh({
    sync: async () => {
      throw new Error('invalid account or invalid password');
    },
    devices: [{ id: 'd1', room_id: 'r1', property_id: 'p1', access_scope: 'room_entry' }],
    tenancies: [{ id: 't1', room_id: 'r1', property_id: 'p1' }],
    grants: [],
  });
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    const result = await mod.refreshTTLockAccess();
    assert.equal(result.authFailed, true);
    assert.equal(calls.sync, 1);
    assert.deepEqual(calls.provision, []);
    assert.equal(calls.fingerprints, 0);
    assert.match(errors.join('\n'), /TTLOCK_AUTH_ALERT/);
  } finally {
    console.error = original;
  }
});

test('hourly run provisions missing or retryable grants, skips backoff, and retries fingerprints', async () => {
  const { mod, calls } = loadRefresh({
    devices: [
      { id: 'room-new', room_id: 'r-new', property_id: 'p1', access_scope: 'room_entry' },
      { id: 'room-wait', room_id: 'r-wait', property_id: 'p1', access_scope: 'room_entry' },
      { id: 'main', room_id: null, property_id: 'p1', access_scope: 'property_entry' },
    ],
    tenancies: [
      { id: 't-wait', room_id: 'r-wait', property_id: 'p1' },
      { id: 't-new', room_id: 'r-new', property_id: 'p1' },
    ],
    grants: [
      {
        device_id: 'room-wait',
        tenancy_id: 't-wait',
        access_scope: 'room_entry',
        credential_state: 'error',
        last_error: 'failed or means no',
        created_at: '2026-12-02T07:45:44.000Z',
        updated_at: '2026-12-02T07:46:04.000Z',
      },
      {
        device_id: 'main',
        tenancy_id: 't-wait',
        access_scope: 'property_entry',
        credential_state: 'active',
        last_error: null,
        created_at: '2026-12-02T07:38:45.000Z',
        updated_at: '2026-12-02T07:45:44.000Z',
      },
      {
        device_id: 'main',
        tenancy_id: 't-new',
        access_scope: 'property_entry',
        credential_state: 'active',
        last_error: null,
        created_at: '2026-12-02T07:38:45.000Z',
        updated_at: '2026-12-02T07:45:44.000Z',
      },
    ],
    fingerprints: async () => ({ matched: 1, skipped: 0, errors: [] }),
  });
  const result = await mod.refreshTTLockAccess({ now: () => now.getTime(), delayMs: 0 });
  assert.equal(result.authFailed, false);
  assert.equal(result.tenanciesConsidered, 2);
  assert.equal(result.provisioned, 1);
  assert.equal(result.deferredBackoff, 1);
  assert.deepEqual(calls.provision, [{ tenancyId: 't-new', deviceIds: ['room-new'] }]);
  assert.deepEqual(calls.extras, ['t-new']);
  assert.equal(calls.fingerprints, 1);
  assert.equal(result.fingerprints.matched, 1);
  assert.equal(calls.sync, 1);
});

test('an auth error mid-provision aborts the remaining tenancies and still returns control to the cron', async () => {
  const { mod, calls } = loadRefresh({
    devices: [
      { id: 'd1', room_id: 'r1', property_id: 'p1', access_scope: 'room_entry' },
      { id: 'd2', room_id: 'r2', property_id: 'p1', access_scope: 'room_entry' },
    ],
    tenancies: [
      { id: 't1', room_id: 'r1', property_id: 'p1' },
      { id: 't2', room_id: 'r2', property_id: 'p1' },
    ],
    grants: [],
    provision: async (tenancyId) => {
      if (tenancyId === 't1') {
        return { created: 0, updated: 0, unchanged: 0, skipped: 0, errors: ['invalid account or invalid password'] };
      }
      return { created: 1, updated: 0, unchanged: 0, skipped: 0, errors: [] };
    },
  });
  const result = await mod.refreshTTLockAccess({ now: () => now.getTime(), delayMs: 0 });
  assert.equal(result.authFailed, true);
  assert.equal(calls.provision.length, 1);
  assert.equal(result.abortedRemaining, 1);
  assert.equal(calls.fingerprints, 0);
});

test('stops starting new provisions when the time budget is used', async () => {
  let clock = 0;
  const { mod, calls } = loadRefresh({
    devices: [
      { id: 'd1', room_id: 'r1', property_id: 'p1', access_scope: 'room_entry' },
      { id: 'd2', room_id: 'r2', property_id: 'p1', access_scope: 'room_entry' },
      { id: 'd3', room_id: 'r3', property_id: 'p1', access_scope: 'room_entry' },
    ],
    tenancies: [
      { id: 't1', room_id: 'r1', property_id: 'p1' },
      { id: 't2', room_id: 'r2', property_id: 'p1' },
      { id: 't3', room_id: 'r3', property_id: 'p1' },
    ],
    grants: [],
    provision: async () => {
      clock += 100;
      return { created: 1, updated: 0, unchanged: 0, skipped: 0, errors: [] };
    },
  });
  const result = await mod.refreshTTLockAccess({
    now: () => clock,
    budgetMs: 150,
    delayMs: 0,
  });
  assert.equal(result.provisioned, 2);
  assert.equal(result.deferredBudget, 1);
  assert.equal(calls.provision.length, 2);
  assert.equal(calls.fingerprints, 1);
});

test('cron route requires CRON_SECRET, stays 200 on auth failure, and is scheduled at minute 35', async () => {
  const previous = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  const called = [];
  const api = loader({
    '@/lib/ttlock/access-refresh': {
      refreshTTLockAccess: async () => {
        called.push('ran');
        return { authFailed: true, authError: 'invalid account or invalid password', provisioned: 0 };
      },
    },
  })('app/api/ttlock-access-refresh/route.ts');
  const request = (authorization) => new Request('https://example.invalid/api/ttlock-access-refresh', {
    headers: authorization ? { authorization } : {},
  });
  try {
    assert.equal((await api.GET(request())).status, 401);
    process.env.CRON_SECRET = 'fixture-access-cron';
    assert.equal((await api.GET(request('Bearer wrong'))).status, 401);
    assert.equal(called.length, 0);
    const ok = await api.GET(request('Bearer fixture-access-cron'));
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.authFailed, true);
    assert.equal(body.ok, false);
    assert.deepEqual(called, ['ran']);
  } finally {
    if (previous == null) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previous;
  }
  const crons = JSON.parse(read('vercel.json')).crons;
  assert.deepEqual(
    crons.filter((row) => row.path === '/api/ttlock-access-refresh'),
    [{ path: '/api/ttlock-access-refresh', schedule: '35 * * * *' }],
  );
});

test('hourly job reuses existing server functions instead of new TTLock API calls', () => {
  const source = read('lib/ttlock/access-refresh.ts');
  assert.match(source, /syncTTLockDevicesAndMeters/);
  assert.match(source, /reconcileSmartLockAccessForTenancy/);
  assert.match(source, /reconcileEKeyAndMeterForTenancy/);
  assert.match(source, /syncFingerprintEnrollments/);
  assert.doesNotMatch(source, /addTTLockPasscode|changeTTLockPasscode|deleteTTLockPasscode|listTTLockDevices/);
  assert.match(read('app/smart-devices/actions.ts'), /syncTTLockDevicesAndMeters/);
});
