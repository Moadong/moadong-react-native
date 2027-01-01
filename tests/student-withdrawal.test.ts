import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import test, { beforeEach } from 'node:test';
import { Alert, authApi, deleteToken, openAuthSessionAsync, publicApi, store } from './fixtures/withdrawal.ts';

// Run the actual bridge, OAuth, session and device services under Node with native modules and HTTP isolated.
const fixture = new URL('./fixtures/withdrawal.ts', import.meta.url).href;
const hooks = registerHooks({
  resolve(id, context, next) {
    if (id === './api' || id === '@/utils/mixpanel' || id === '@/constants/firebase-config' ||
        /^(expo-|react-native$|@react-native)/.test(id)) return { url: fixture, shortCircuit: true };
    if (id.startsWith('@/')) return next(new URL('../' + id.slice(2) + '.ts', import.meta.url).href, context);
    if (id.startsWith('./') && !id.endsWith('.ts')) return next(id + '.ts', context);
    return next(id, context);
  },
});
const { handleSessionMessage } = await import('../services/webview-session.ts');
const { session } = await import('../services/auth-token-storage.ts');
const { WEBVIEW_URL, getWebViewApplicationName } = await import('../utils/webview.ts');
hooks.deregister();

const account = { accessToken: 'jwt.' + btoa('{"sub":"student-a"}') + '.sig', refreshToken: 'first' };
const nextAccount = { accessToken: 'jwt.' + btoa('{"sub":"student-b"}') + '.sig', refreshToken: 'next' };
const trigger = (url = WEBVIEW_URL) => handleSessionMessage(url, { type: 'STUDENT_WITHDRAW' }, null);
async function choose(style: 'cancel' | 'destructive') {
  await setImmediate();
  const button = Alert.alert.mock.calls[0]?.arguments[2]?.find((button) => button.style === style);
  assert.ok(button, 'native ' + style + ' button');
  button.onPress();
  await setImmediate();
}
beforeEach(async () => {
  for (const fn of [Alert.alert, authApi.get, authApi.delete, publicApi.post, publicApi.delete, openAuthSessionAsync, deleteToken]) {
    fn.mock.resetCalls();
  }
  store.clear();
  await session.set(account);
});

test('Only the configured WebView origin with a session can request withdrawal', async () => {
  assert.match(getWebViewApplicationName(), /MoadongWithdrawal\/1/);
  assert.equal(trigger('https://other.example'), false);
  await session.set(null);
  trigger();
  await setImmediate();
  assert.equal(authApi.get.mock.callCount(), 0);
});

test('Repeated requests show one confirmation, cancellation starts no OAuth and allows retry', async () => {
  assert.equal(trigger(), true);
  trigger();
  await choose('cancel');
  assert.equal(Alert.alert.mock.callCount(), 1);
  assert.match(Alert.alert.mock.calls[0].arguments.slice(0, 2).join(' '), /학생A/);
  assert.equal(publicApi.post.mock.callCount(), 0);
  assert.equal(authApi.delete.mock.callCount(), 0);
  assert.equal(session.current(), account);
  trigger();
  await setImmediate();
  assert.equal(authApi.get.mock.callCount(), 2);
  Alert.alert.mock.calls[1].arguments[2]?.find((button) => button.style === 'cancel')?.onPress();
  await setImmediate();
});

test('A confirmed account uses the linked provider and ticket to delete without exchange or logout', async () => {
  store.set('@subscribed_clubs:student-a', '["a"]');
  store.set('@subscribed_clubs:student-b', '["b"]');
  store.set('@migration_owner', 'student-a');
  store.set('@access_token', 'legacy');
  trigger();
  await choose('destructive');
  assert.equal(authApi.get.mock.calls[0].arguments[0], '/api/student/account');
  assert.deepEqual(publicApi.post.mock.calls.map((call) => call.arguments), [
    ['/auth/student/oauth/app/start', { provider: 'apple', challenge: 'abc-_' }],
  ]);
  assert.deepEqual(openAuthSessionAsync.mock.calls[0].arguments, [
    WEBVIEW_URL + '/login/app?provider=apple&state=expected', 'moadongapp://auth',
  ]);
  assert.deepEqual(authApi.delete.mock.calls.map((call) => call.arguments), [
    ['/api/student/account', { data: { ticket: 'once', verifier: 'randomrandom' } }],
  ]);
  assert.equal(publicApi.delete.mock.callCount(), 0);
  assert.equal(session.current(), null);
  assert.equal(store.has('student.session.v1'), false);
  assert.equal(store.has('@subscribed_clubs:student-a'), false);
  assert.equal(store.has('@access_token'), false);
  assert.equal(store.has('@subscribed_clubs:student-b'), true);
  assert.equal(deleteToken.mock.callCount(), 1);
});

test('Browser cancellation discards the ticket request without deleting account or session', async () => {
  openAuthSessionAsync.mock.mockImplementationOnce(async () => ({ type: 'cancel', url: '' }));
  trigger();
  await choose('destructive');
  assert.equal(authApi.delete.mock.callCount(), 0);
  assert.equal(publicApi.post.mock.calls.at(-1)?.arguments[0], '/auth/student/oauth/app/cancel');
  assert.equal(session.current(), account);
});

test('Switching accounts during reauthentication cannot delete or log out the new account', async () => {
  openAuthSessionAsync.mock.mockImplementationOnce(async () => {
    await session.set(nextAccount);
    return { type: 'success', url: 'moadongapp://auth?ticket=once&state=expected' };
  });
  trigger();
  await choose('destructive');
  assert.equal(authApi.delete.mock.callCount(), 0);
  assert.equal(session.current(), nextAccount);
});

test('A rejected social account leaves the session and device intact and explains the mismatch', async () => {
  authApi.delete.mock.mockImplementationOnce(async () => { throw Object.assign(Error(), { status: 400 }); });
  trigger();
  await choose('destructive');
  assert.equal(session.current(), account);
  assert.equal(deleteToken.mock.callCount(), 0);
  assert.match(Alert.alert.mock.calls[1].arguments.join(' '), /계정/);
});

test('Switching accounts while starting OAuth cancels the old request before opening the browser', async () => {
  publicApi.post.mock.mockImplementationOnce(async () => {
    await session.set(nextAccount);
    return { data: { state: 'expected' } };
  });
  trigger();
  await choose('destructive');
  assert.equal(openAuthSessionAsync.mock.callCount(), 0);
  assert.equal(publicApi.post.mock.calls.at(-1)?.arguments[0], '/auth/student/oauth/app/cancel');
  assert.equal(session.current(), nextAccount);
});

test('A late successful deletion cannot clear the device of a new session', async () => {
  store.set('@subscribed_clubs:student-a', '["a"]');
  store.set('@subscribed_clubs:student-b', '["b"]');
  authApi.delete.mock.mockImplementationOnce(async () => {
    await session.set(nextAccount);
    return { data: 'ok' };
  });
  trigger();
  await choose('destructive');
  assert.equal(session.current(), nextAccount);
  assert.equal(deleteToken.mock.callCount(), 0);
  assert.equal(store.has('@subscribed_clubs:student-a'), false);
  assert.equal(store.get('@subscribed_clubs:student-b'), '["b"]');
});

test('A successful deletion keeps legacy subscriptions owned by another account', async () => {
  store.set('@migration_owner', 'student-b');
  store.set('@access_token', 'other');
  trigger();
  await choose('destructive');
  assert.equal(session.current(), null);
  assert.equal(store.get('@access_token'), 'other');
});

test('Ordinary login still exchanges the ticket for credentials', async () => {
  await session.set(null);
  const result = { ...account, isNewUser: false };
  publicApi.post.mock.mockImplementationOnce(async () => ({ data: result }), 1);
  const { login } = await import('../services/auth-token.service.ts');
  assert.deepEqual(await login('google'), result);
  assert.deepEqual(publicApi.post.mock.calls[1].arguments, [
    '/auth/student/oauth/app/exchange', { ticket: 'once', verifier: 'randomrandom' },
  ]);
  assert.equal(session.current(), result);
  assert.equal(authApi.delete.mock.callCount(), 0);
});
