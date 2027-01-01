import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, readTicket } from '../services/student-session.ts';

const old = { accessToken: 'old', refreshToken: 'first' };
const next = { accessToken: 'new', refreshToken: 'second' };
test('Concurrent 401s rotate once. A late response cannot undo logout.', async () => {
  const saves: unknown[] = [];
  const session = createSession(async (value) => {
    saves.push(value);
  });
  await session.set(old);
  let calls = 0;
  const rotate = async () => {
    calls++;
    return next;
  };
  const results = await Promise.all([session.refresh('old', rotate), session.refresh('old', rotate)]);
  assert.deepEqual(results, ['new', 'new']);
  assert.equal(calls, 1);
  let release!: (v: typeof old) => void;
  const pending = session.refresh(
    'new',
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  await session.set(null);
  release(old);
  await assert.rejects(pending);
  assert.equal(session.current(), null);
  assert.equal(saves.at(-1), null);
});

test('Cancel or unrelated app callback never yields a login', () => {
  assert.equal(readTicket('moadongapp://auth?error=cancelled&state=one', 'one'), null);
  assert.equal(readTicket('moadongapp://auth?ticket=t&state=other', 'one'), null);
  assert.equal(readTicket('https://example.org?ticket=t&state=one', 'one'), null);
  assert.equal(readTicket('moadongapp://auth?ticket=t&state=one', 'one'), 't');
});

test('Logout revokes the latest credential even if rotation was already in flight', async () => {
  const session = createSession(async () => {});
  await session.set(old);
  let release!: (v: typeof next) => void;
  const refresh = session.refresh(
    'old',
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const ended = session.end();
  assert.equal(session.current(), null);
  release(next);
  await assert.rejects(refresh);
  assert.equal((await ended)?.refreshToken, 'second');
});

test('A failed secure storage write cannot leave a usable login in memory', async () => {
  const session = createSession(async () => {
    throw Error('keychain unavailable');
  });
  await assert.rejects(session.set(old));
  assert.equal(session.current(), null);
});

test('A failed login exchange is reported separately from a user cancellation', () => {
  assert.throws(() => readTicket('moadongapp://auth?state=one&error=failed', 'one'));
});

test('Logout still returns the credential to revoke when secure storage cannot be cleared', async () => {
  const session = createSession(async (value) => {
    if (!value) throw Error('keychain unavailable');
  });
  await session.set(old);
  assert.equal((await session.end())?.refreshToken, 'first');
  assert.equal(session.current(), null);
});
