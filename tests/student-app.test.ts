import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import test, { beforeEach } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import React from 'react';
import ts from 'typescript';
import storage, { Alert, deleteToken, getAPNSToken, getToken, hasPermission, store, track } from './fixtures/withdrawal.ts';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server');
const fixture = new URL('./fixtures/withdrawal.ts', import.meta.url).href;
const hooks = registerHooks({
  resolve(id, context, next) {
    if (id === '@/constants/firebase-config' || id === 'mixpanel-react-native' ||
        /^(expo-|react-native$|@react-native)/.test(id)) return { url: fixture, shortCircuit: true };
    if (id.startsWith('@/')) return next(new URL('../' + id.slice(2) + '.ts', import.meta.url).href, context);
    if (id.startsWith('./') && context.parentURL?.includes('/services/') && !id.endsWith('.ts')) {
      return next(id + '.ts', context);
    }
    return next(id, context);
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext, jsx: ts.JsxEmit.React },
    });
    return { format: 'module', source: outputText, shortCircuit: true };
  },
});
process.env.EXPO_PUBLIC_BASE_URL = 'https://api.example';
Object.assign(globalThis, { __DEV__: false });
const { session } = await import('../services/auth-token-storage.ts');
const { getLoginNotice, acknowledgeLoginNotice } = await import('../services/login-notice.ts');
const { authApiClient, publicApiClient, StaleDeleteAcknowledgement } = await import('../services/api.ts');
const { runAppBootstrap } = await import('../services/app-bootstrap.service.ts');
const { resetDevice } = await import('../services/fcm.service.ts');
const { withdrawStudent } = await import('../services/student-withdrawal.ts');
const { getOrCreateMixpanelSessionId, trackLogin } = await import('../utils/mixpanel.ts');
const { SubscribedClubsProvider, useSubscribedClubsContext } = await import('../contexts/subscribed-clubs-context.tsx');
hooks.deregister();

const account = (sub: string) => ({ accessToken: 'jwt.' + btoa(JSON.stringify({ sub })) + '.sig', refreshToken: sub });
beforeEach(async () => {
  await resetDevice();
  store.clear();
  Alert.alert.mock.resetCalls();
  deleteToken.mock.resetCalls();
  await session.set(account('a'));
});

test('A fresh install gets the subscription hint without an upgrade notice', async () => {
  await session.set(null);
  assert.equal(await getLoginNotice(), 'hint');
});

test('Acknowledging the upgrade notice persists before login without claiming subscriptions', async () => {
  await session.set(null);
  store.set('@access_token', 'legacy');
  store.set('@subscribed_clubs', '["club"]');
  assert.equal(await getLoginNotice(), 'upgrade');
  assert.equal(await getLoginNotice(), 'upgrade');
  await acknowledgeLoginNotice();
  assert.equal(await getLoginNotice(), 'none');
  assert.equal(store.has('@migration_owner'), false);
  assert.equal(store.get('@access_token'), 'legacy');
  assert.equal(store.get('@subscribed_clubs'), '["club"]');

  await session.set(account('a'));
  await session.set(null);
  assert.equal(store.get('@migration_owner'), 'a');
  assert.equal(await getLoginNotice(), 'none');
});

test('Logout while device registration is pending never shows the upgrade notice again', async () => {
  store.set('@access_token', 'legacy');
  await session.set(account('a'));
  await session.set(null);
  assert.equal(await getLoginNotice(), 'none');
});

test('Notice storage failures do not block login or dismissal', async t => {
  t.mock.method(storage, 'getItem', async () => { throw new Error('unavailable'); });
  t.mock.method(storage, 'setItem', async () => { throw new Error('unavailable'); });
  assert.equal(await getLoginNotice(), 'none');
  await assert.doesNotReject(acknowledgeLoginNotice());
});

test('Concurrent first-login events and WebView use one persisted installation ID', async () => {
  const [open, view] = await Promise.all([getOrCreateMixpanelSessionId(), getOrCreateMixpanelSessionId()]);
  assert.ok(open);
  assert.equal(view, open);
  assert.equal(store.get('@moadong_session_id'), open);
  assert.equal(await getOrCreateMixpanelSessionId(), open);
});

test('Login success reports whether the account is new, and other login events omit it', async () => {
  process.env.EXPO_PUBLIC_MIXPANEL_TOKEN = 'token';
  trackLogin('success', 'kakao', true);
  trackLogin('success', 'kakao', false);
  trackLogin('cancel', 'kakao');
  await setImmediate();
  assert.deepEqual(track.mock.calls.map(call => call.arguments), [
    ['success', { install: 'new', provider: 'kakao', is_new_user: true }],
    ['success', { install: 'new', provider: 'kakao', is_new_user: false }],
    ['cancel', { install: 'new', provider: 'kakao' }],
  ]);
});

for (const result of ['ok', 'invalid']) {
  test('A stale DELETE response only clears the withdrawn cache on confirmed success: ' + result, async () => {
    store.set('@subscribed_clubs:a', '["A"]');
    store.set('@subscribed_clubs:b', '["B"]');
    store.set('@migration_owner', 'b');
    store.set('@access_token', 'legacy-b');
    publicApiClient.defaults.adapter = async config => ({
      config, status: 200, statusText: 'OK', headers: {}, data: { data: { state: 'expected' } },
    });
    authApiClient.defaults.adapter = async config => {
      const deleting = config.method === 'delete';
      if (deleting) await session.set(account('b'));
      const data = deleting ? result : { nickname: '학생', provider: 'apple' };
      return { config, status: 200, statusText: 'OK', headers: {}, data: { data } };
    };
    const request = withdrawStudent();
    await setImmediate();
    Alert.alert.mock.calls[0].arguments[2]?.find(button => button.style === 'destructive')?.onPress();
    await request;
    assert.equal(store.has('@subscribed_clubs:a'), result !== 'ok');
    assert.equal(store.get('@subscribed_clubs:b'), '["B"]');
    assert.deepEqual(session.current(), account('b'));
    assert.equal(store.get('@migration_owner'), 'b');
    assert.equal(store.get('@access_token'), 'legacy-b');
    assert.equal(deleteToken.mock.callCount(), 0);
    assert.equal(Alert.alert.mock.callCount(), 1);
  });
}

// Capture the real provider callback once, as with two taps before React re-renders.
function renderToggle(initialClubIds: string[]) {
  let toggle!: ReturnType<typeof useSubscribedClubsContext>['toggleSubscribe'];
  function Capture() {
    toggle = useSubscribedClubsContext().toggleSubscribe;
    return null;
  }
  const props = { initialClubIds, children: React.createElement(Capture) };
  renderToStaticMarkup(React.createElement(SubscribedClubsProvider, props));
  return toggle;
}

function subscriptionServer(initial: string[], conflict = false) {
  const registrations: string[] = [];
  const writes: { clubIds: string[] }[] = [];
  authApiClient.defaults.adapter = async config => {
    if (config.url === '/api/student/fcm-token') {
      registrations.push(JSON.parse(config.data).fcmToken);
      if (conflict && registrations.length === 1) {
        throw { config, response: { status: 409, data: { message: 'conflict' } } };
      }
    }
    if (config.url === '/api/v2/fcm/subscribe') writes.push(JSON.parse(config.data));
    return { config, status: 200, statusText: 'OK', headers: {}, data: { data: { clubIds: writes.at(-1)?.clubIds ?? initial } } };
  };
  hasPermission.mock.resetCalls();
  hasPermission.mock.restore();
  return { registrations, writes };
}

test('Queued taps undo the same selection, preserve other taps and only check permission to add', async () => {
  const { writes } = subscriptionServer(['B']);
  const toggle = renderToggle(['B']);
  const results = await Promise.all([toggle('A'), toggle('A'), toggle('C'), toggle('D')]);
  assert.deepEqual(writes.map(w => w.clubIds), [['B', 'A'], ['B'], ['B', 'C'], ['B', 'C', 'D']]);
  assert.deepEqual(results.map(r => r.subscribed), [true, false, true, true]);
  assert.equal(hasPermission.mock.callCount(), 3);
});

test('A denied second tap after removal cannot silently re-subscribe', async () => {
  const { writes } = subscriptionServer(['A']);
  hasPermission.mock.mockImplementation(async () => 0);
  const toggle = renderToggle(['A']);
  const [, result] = await Promise.all([toggle('A'), toggle('A')]);
  assert.equal(result.needsPermission, true);
  assert.equal(result.subscribed, false);
  assert.deepEqual(writes.map(w => w.clubIds), [[]]);
});

test('A 409 registers the replacement before editing account subscriptions without the discarded token', async () => {
  const { registrations, writes } = subscriptionServer([], true);
  getToken.mock.mockImplementationOnce(async () => 'new', getToken.mock.callCount() + 1);
  const result = await renderToggle([])('A');
  assert.equal(result.subscribed, true);
  assert.deepEqual(registrations, ['old', 'new']);
  assert.deepEqual(writes, [{ clubIds: ['A'] }]);
});

test('After a 409, a missing replacement token cannot lead to a subscription write', async () => {
  const { writes } = subscriptionServer([], true);
  getAPNSToken.mock.mockImplementationOnce(async () => null, getAPNSToken.mock.callCount() + 1);
  const result = await renderToggle([])('A');
  assert.equal(result.subscribed, false);
  assert.deepEqual(writes, []);
});

test('Explicit WebView subscribe and unsubscribe requests stay idempotent when repeated', async () => {
  const { writes } = subscriptionServer([]);
  const toggle = renderToggle([]);
  await Promise.all([toggle('A', true), toggle('A', true), toggle('A', false), toggle('A', false)]);
  assert.deepEqual(writes.map(w => w.clubIds), [['A'], []]);
});

test('Restoring legacy choices sends only club IDs to the account subscription endpoint', async () => {
  store.set('@access_token', 'legacy');
  store.set('@subscribed_clubs', '["B"]');
  const { writes } = subscriptionServer([]);
  await renderToggle([])('A');
  assert.deepEqual(writes, [{ clubIds: ['B'] }, { clubIds: ['B', 'A'] }]);
});

test('Waiting for APNs after a registration conflict does not block reading subscriptions at startup', async () => {
  publicApiClient.defaults.adapter = async config => ({
    config, status: 200, statusText: 'OK', headers: {}, data: { data: account('a') },
  });
  const { registrations, writes } = subscriptionServer(['B'], true);
  getAPNSToken.mock.mockImplementationOnce(async () => null, getAPNSToken.mock.callCount() + 1);
  const result = await runAppBootstrap();
  assert.deepEqual(registrations, ['old']);
  assert.deepEqual(result.subscribedClubIds, ['B']);
  assert.deepEqual(writes, []);
});

test('Without an initial APNs token a denied subscription still reports the missing permission', async () => {
  const { writes } = subscriptionServer([]);
  getAPNSToken.mock.mockImplementationOnce(async () => null);
  hasPermission.mock.mockImplementationOnce(async () => 0);
  const result = await renderToggle([])('A');
  assert.equal(result.needsPermission, true);
  assert.deepEqual(writes, []);
});

test('Granting permission can complete the first tap when APNs becomes available', async () => {
  const { writes } = subscriptionServer([]);
  getAPNSToken.mock.mockImplementationOnce(async () => null);
  hasPermission.mock.mockImplementationOnce(async () => -1);
  const result = await renderToggle([])('A');
  assert.equal(result.subscribed, true);
  assert.deepEqual(writes, [{ clubIds: ['A'] }]);
});

test('An unrelated stale DELETE cannot confirm an account withdrawal', async () => {
  authApiClient.defaults.adapter = async config => {
    await session.set(account('b'));
    return { config, status: 200, statusText: 'OK', headers: {}, data: { data: 'ok' } };
  };
  await assert.rejects(authApiClient.delete('/api/student/fcm-token'), error =>
    error instanceof Error && !(error instanceof StaleDeleteAcknowledgement));
});
