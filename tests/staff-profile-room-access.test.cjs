const test = require('node:test');
const assert = require('node:assert/strict');
const { read, loader } = require('./ttlock-test-helpers.cjs');

const profileId = '7eee78ee-2b62-4a41-bffc-b1ec55d81059';

function loadAccess({ user, rows = [], error = null }) {
  const filters = [];
  let queried = false;
  const client = {
    auth: { getUser: async () => ({ data: { user } }) },
    from(table) {
      queried = true;
      assert.equal(table, 'smart_lock_access_grants');
      const builder = {
        select() { return builder; },
        eq(column, value) { filters.push(['eq', column, value]); return builder; },
        in(column, value) { filters.push(['in', column, value]); return builder; },
        order() { return builder; },
        then(ok, fail) {
          return Promise.resolve({ data: rows, error }).then(ok, fail);
        },
      };
      return builder;
    },
  };
  const mod = loader({
    'server-only': {},
    '@/lib/supabase/server': { createClient: async () => client },
  })('lib/data/own-lock-access.ts');
  return { mod, filters, get queried() { return queried; } };
}

test('refuses to load another profile or an unsigned session, and never queries in those cases', async () => {
  const missing = loadAccess({ user: null });
  assert.deepEqual(await missing.mod.getOwnLockAccess(profileId), []);
  assert.equal(missing.queried, false);

  const other = loadAccess({ user: { id: 'someone-else' } });
  assert.deepEqual(await other.mod.getOwnLockAccess(profileId), []);
  assert.equal(other.queried, false);
});

test('loads only the signed-in user\'s grants through the user-scoped client', async () => {
  const loaded = loadAccess({
    user: { id: profileId },
    rows: [
      {
        id: 'main',
        tenancy_id: 'tenancy',
        access_scope: 'property_entry',
        keyboard_password: '000000',
        credential_state: 'active',
        valid_from: '2026-12-02T00:00:00+08:00',
        valid_until: '2027-12-01T23:59:59+08:00',
        smart_lock_devices: { provider_lock_name: 'BDS MAIN' },
        rooms: null,
      },
      {
        id: 'room',
        tenancy_id: 'tenancy',
        access_scope: 'room_entry',
        keyboard_password: '000001',
        credential_state: 'active',
        valid_from: '2026-12-02T00:00:00+08:00',
        valid_until: '2027-12-01T23:59:59+08:00',
        smart_lock_devices: { provider_lock_name: 'BDS R3' },
        rooms: { name: 'Room 3', room_number: 'Room 3' },
      },
    ],
  });
  const result = await loaded.mod.getOwnLockAccess(profileId);
  assert.equal(loaded.queried, true);
  assert.deepEqual(loaded.filters, [
    ['eq', 'tenant_profile_id', profileId],
    ['in', 'credential_state', ['active', 'pending_generation', 'revoke_pending']],
  ]);
  assert.equal(result.length, 2);
  assert.equal(result[0].accessScope, 'property_entry');
  assert.equal(result[0].lockName, 'BDS MAIN');
  assert.equal(result[1].accessScope, 'room_entry');
  assert.equal(result[1].roomName, 'Room 3');
  assert.equal(result[1].lockName, 'BDS R3');
  const source = read('lib/data/own-lock-access.ts');
  assert.match(source, /createClient/);
  assert.doesNotMatch(source, /createAdminClient/);
});

test('management profile shows My Room Access from the signed-in user only', () => {
  const page = read('app/staff/profile/page.tsx');
  assert.match(page, /getOwnLockAccess\(user\.id\)/);
  assert.match(page, /title="My Room Access"/);
  assert.match(page, /DoorAccessCard/);
  assert.doesNotMatch(page, /smart_lock_access_grants/);
  assert.doesNotMatch(page, /createAdminClient[\s\S]*keyboard_password/);
});

test('tenant portal and staff profile reuse the same door-access card and query', () => {
  const portal = read('lib/data/tenant-portal.ts');
  const ui = read('components/tenant/tenant-portal.tsx');
  const card = read('components/tenant/door-access-card.tsx');
  assert.match(portal, /getOwnLockAccess\(user\.id\)/);
  assert.match(ui, /DoorAccessCard/);
  assert.match(ui, /title="Your Door Access"/);
  assert.match(card, /Main entrance/);
  assert.match(card, /Room door/);
  assert.match(card, /access\.passcode/);
});
