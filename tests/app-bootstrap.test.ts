import test from 'node:test';
import assert from 'node:assert/strict';
import { redirectSystemPath } from '../app/+native-intent.ts';
import { createRequire } from 'node:module';
import { firstNotification, shouldWaitForHome } from '../services/notification-response.ts';
import { canonicalWebUrl, isReceivedLetterPath, pendingStudentPath } from '../services/student-links.ts';
import {
  syncDevice,
  applySelection,
  recoverLocalChoices,
  claimLegacyToken,
  readPushToken,
  shareInFlight,
  createQueue,
} from '../services/sync-device.ts';

test('Device registration must finish before loading subscriptions', async () => {
  const calls: string[] = [];
  await syncDevice(
    async () => {
      await Promise.resolve();
      calls.push('device');
      return true;
    },
    async () => {
      calls.push('load');
      return ['a'];
    },
    async (ids) => {
      calls.push(...ids);
    },
  );
  assert.deepEqual(calls, ['device', 'load', 'a']);
});
test('Failed registration or read cannot replace cached clubs with an empty array', async () => {
  let saved = false;
  for (const registered of [true, false]) {
    await assert.rejects(
      syncDevice(
        async () => registered,
        async () => {
          throw Error('offline');
        },
        async () => {
          saved = true;
        },
      ),
    );
  }
  assert.equal(saved, false);
});

test('Application and feedback links open their internal path after login', () => {
  for (const path of ['/application/club/form', '/feedback/letters/letter']) {
    assert.equal(
      redirectSystemPath({ path: 'https://www.moadong.com' + path, initial: true }),
      '/webview/internal?path=' + encodeURIComponent(path),
    );
  }
  assert.equal(redirectSystemPath({ path: 'moadongapp://auth?ticket=abc', initial: false }), '');
});

test('Recognize received letter detail paths from notifications and shared links', () => {
  for (const path of ['/feedback/letters/abc', '/feedback/letters/abc?from=push', '/feedback/letters/abc/#reply']) {
    assert.equal(isReceivedLetterPath(path), true);
  }
  for (const path of [
    undefined,
    '/feedback/letters/',
    '/feedback/letters/abc/more',
    '/introduce?next=/feedback/letters/abc',
  ]) {
    assert.equal(isReceivedLetterPath(path), false);
  }
});

test('Delayed device registration preserves the server list during edits', () => {
  assert.deepEqual(applySelection(['B', 'C'], 'A', true), ['B', 'C', 'A']);
  assert.deepEqual(applySelection(['B', 'C'], 'B', false), ['C']);
});
test('Cold start stops waiting for home only after reaching the notification destination', () => {
  for (const destination of ['/webview/external', '/clubDetail/qa']) {
    assert.equal(shouldWaitForHome('/', '/', destination), true);
    assert.equal(shouldWaitForHome('/', destination, destination), false);
    assert.equal(shouldWaitForHome('/', destination, null), true);
    assert.equal(shouldWaitForHome('/', '/webview/profile', destination), true);
  }
});

test('Regular startup waits for home and direct links do not', () => {
  assert.equal(shouldWaitForHome('/', '/', null), true);
  assert.equal(shouldWaitForHome('/webview/internal', '/webview/internal', null), false);
});

test('Do not reopen the last notification after logout', () => {
  const seen = new Set<string>();
  assert.equal(firstNotification(seen, 'one'), true);
  assert.equal(firstNotification(seen, 'one'), false);
});
test('Android app links must not capture the browser login callback', () => {
  const config = createRequire(import.meta.url)('../app.config.js')();
  const routes = config.android.intentFilters[0].data;
  assert.equal(
    routes.some((route: { pathPrefix?: string }) => '/login/callback'.startsWith(route.pathPrefix ?? '')),
    false,
  );
});

test('A rotated device can replay only this installation’s known club choices once', async () => {
  const writes: string[][] = [];
  const write = async (ids: string[]) => {
    writes.push(ids);
  };
  assert.equal(await recoverLocalChoices(['B', 'C'], '["A","B"]', write), true);
  assert.deepEqual(writes, [['B', 'C', 'A']]);
  assert.equal(await recoverLocalChoices(['B', 'C', 'A'], '["A","B"]', write), true);
  assert.equal(await recoverLocalChoices(['B', 'C'], null, write), false);
  assert.equal(await recoverLocalChoices(['B', 'C'], '[]', write), false);
  assert.equal(writes.length, 1);
});

test('Retain a shared destination while the navigator is locked, never a provider response or external site', () => {
  assert.equal(
    pendingStudentPath('moadongapp:///webview/internal?path=%2Fapplication%2F1%2F2'),
    '/webview/internal?path=%2Fapplication%2F1%2F2',
  );
  assert.equal(pendingStudentPath('https://www.moadong.com/clubDetail/test'), '/clubDetail/test');
  assert.equal(pendingStudentPath('moadongapp://auth?ticket=example'), null);
  assert.equal(pendingStudentPath('moadongapp:///webview/internal?path=%2F%2Fother.com'), null);
  assert.equal(pendingStudentPath('https://other.com/clubDetail/test'), null);
});

test('The first account retains the migration even when FCM is unavailable until another login', async () => {
  const values = new Map([['@access_token', 'legacy']]);
  const storage = {
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      values.set(key, value);
    },
  };
  assert.equal(await claimLegacyToken(storage, 'first'), 'legacy');
  assert.equal(await claimLegacyToken(storage, 'second'), null);
  assert.equal(await claimLegacyToken(storage, 'first'), 'legacy');
});

test('An iOS device waiting for APNs can load subscriptions and retry when registration finishes', async () => {
  let issued = 0;
  const issue = async () => {
    issued++;
    return 'device';
  };
  const unregistered = async () => {
    throw Object.assign(new Error(), { code: 'messaging/unregistered' });
  };
  assert.equal(await readPushToken(issue, async () => null), null);
  assert.equal(await readPushToken(issue, unregistered), null);
  assert.equal(issued, 0);
  assert.equal(await readPushToken(unregistered, async () => 'apns'), null);
  assert.equal(await readPushToken(issue, async () => 'apns'), 'device');
  assert.equal(issued, 1);
});

test('Android never waits for APNs and unexpected push errors remain observable', async () => {
  assert.equal(await readPushToken(async () => 'android'), 'android');
  const fail = async () => {
    throw new Error('firebase unavailable');
  };
  await assert.rejects(
    readPushToken(fail, async () => 'apns'),
    /firebase unavailable/,
  );
  await assert.rejects(readPushToken(fail), /firebase unavailable/);
});

test('A token refresh during registration shares the same request and can retry after it finishes', async () => {
  const pending = new Map<string, Promise<boolean>>();
  let requests = 0;
  const register = async () => {
    requests++;
    await Promise.resolve();
    return requests > 1;
  };
  const results = await Promise.all([
    shareInFlight(pending, '1:device', register),
    shareInFlight(pending, '1:device', register),
  ]);
  assert.deepEqual(results, [false, false]);
  assert.equal(requests, 1);
  assert.equal(await shareInFlight(pending, '1:device', register), true);
  await Promise.all([
    shareInFlight(pending, '1:device', register),
    shareInFlight(pending, '2:device', register),
  ]);
  assert.equal(requests, 4);
});

test('Overlapping subscription edits apply in order so neither choice is lost', async () => {
  const edit = createQueue();
  let server: string[] = [];
  const toggle = (clubId: string) =>
    edit(async () => {
      const latest = [...server];
      await Promise.resolve();
      server = applySelection(latest, clubId, true);
    });
  const failed = edit(async () => {
    throw new Error('offline');
  });
  await Promise.all([assert.rejects(failed), toggle('A'), toggle('B')]);
  assert.deepEqual(server, ['A', 'B']);
});

test('Shared content links keep their query and fragment', () => {
  for (const path of ['/subscriptions?source=share', '/subscriptions#saved']) {
    assert.equal(
      pendingStudentPath('https://www.moadong.com' + path),
      '/webview/internal?path=' + encodeURIComponent(path),
    );
  }
  assert.equal(pendingStudentPath('https://www.moadong.com/subscriptionsfake'), null);
});

test('The app compares origins against the address moadong.com redirects to', () => {
  assert.equal(canonicalWebUrl(undefined), 'https://www.moadong.com');
  assert.equal(canonicalWebUrl('https://moadong.com/'), 'https://www.moadong.com');
  assert.equal(canonicalWebUrl('https://www.moadong.com'), 'https://www.moadong.com');
  assert.equal(canonicalWebUrl('https://develop.moadong.com'), 'https://develop.moadong.com');
});
