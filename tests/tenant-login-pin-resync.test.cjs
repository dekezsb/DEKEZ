// A rotated SUPABASE_SERVICE_ROLE_KEY changes every derived PIN password; a current
// tenant with the right initial PIN gets the password re-stored, nobody else does.
const test = require('node:test');
const assert = require('node:assert/strict');
const { read, fakeAdmin, loader } = require('./ttlock-test-helpers.cjs');

function authFake({ role = 'tenant', profileRole = 'tenant', tenancies = [], bannedUntil = null }) {
  const { client, writes } = fakeAdmin({
    profiles: [{ role: profileRole }],
    tenants: [{ id: 'tenant-1' }],
    tenancies,
  });
  const authUpdates = [];
  const rpcCalls = [];
  client.rpc = async (name, args) => { rpcCalls.push({ name, args }); return { data: 1, error: null }; };
  client.auth = {
    admin: {
      getUserById: async (id) => ({ data: { user: { id, app_metadata: { role }, user_metadata: { full_name: 'X' }, banned_until: bannedUntil } }, error: null }),
      updateUserById: async (id, attrs) => { authUpdates.push({ id, attrs }); return { data: {}, error: null }; },
      deleteUser: async () => { throw new Error('must never hard-delete a tenant'); },
    },
  };
  return { client, writes, authUpdates, rpcCalls };
}

function loadAccess(client) {
  return loader({
    'server-only': {},
    '@/lib/supabase/admin': { createAdminClient: () => client },
  })('lib/auth/tenant-login-access.ts');
}


test('re-sync stores the derived PIN password for a current tenant only', async () => {
  for (const current of [{ status: 'active', checkout_date: null }, { status: 'draft', checkout_date: null }]) {
    const fake = authFake({ tenancies: [current] });
    assert.equal(await loadAccess(fake.client).resyncTenantPinPassword({ profileId: 'p1', pinPassword: 'Dk!x' }), true);
    assert.deepEqual(fake.authUpdates, [{ id: 'p1', attrs: { password: 'Dk!x' } }]);
  }
});

test('re-sync refuses checked-out, banned, no-tenancy and staff accounts', async () => {
  const cases = [
    authFake({ tenancies: [{ status: 'ended', checkout_date: '2026-09-11' }] }),
    authFake({ bannedUntil: '2126-01-01T00:00:00Z', tenancies: [{ status: 'active', checkout_date: null }] }),
    authFake({ tenancies: [] }),
    authFake({ role: 'admin', profileRole: 'admin', tenancies: [{ status: 'active', checkout_date: null }] }),
    authFake({ profileRole: 'admin', tenancies: [{ status: 'active', checkout_date: null }] }),
  ];
  for (const fake of cases) {
    assert.equal(await loadAccess(fake.client).resyncTenantPinPassword({ profileId: 'p1', pinPassword: 'Dk!x' }), false);
    assert.equal(fake.authUpdates.length, 0);
  }
});

test('sign-in route retries once after a re-sync, only for tenants and PIN logins', () => {
  const route = read('app/auth/sign-in/route.ts');
  assert.match(route, /signInResult\.error\?\.code === "invalid_credentials"/);
  assert.match(route, /resyncTenantPinPassword\(\{\s+profileId: profileLookup\.id,\s+pinPassword,/);
  assert.match(route, /pinPassword &&\s+signInResult\.error\?\.code === "invalid_credentials" &&\s+profileLookup\.role === "tenant"/);
  // The checkout guards after sign-in are untouched.
  assert.match(route, /decision === "tenancy_ended" && \/banned\/i/);
});
