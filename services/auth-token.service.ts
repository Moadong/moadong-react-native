import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import { publicApi, refreshAccessToken } from './api';
import { getJwtSubject, restoreSession, session } from './auth-token-storage';
import { canonicalWebUrl } from './student-links';
import { readTicket, type Credentials } from './student-session';

export type Provider = 'kakao' | 'google' | 'apple';
export class LoginRequired extends Error {}
const BASE = '/auth/student/oauth/app/';
const RETURN_URL = 'moadongapp://auth';

export async function withAppTicket<T>(
  provider: Provider,
  consume: (proof: { ticket: string; verifier: string }) => Promise<T>,
) {
  const generation = session.generation();
  const verifier = Crypto.randomUUID() + Crypto.randomUUID();
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
    encoding: Crypto.CryptoEncoding.BASE64,
  });
  const challenge = digest.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const {
    data: { state },
  } = await publicApi.post<{ data: { state: string } }>(BASE + 'start', { provider, challenge });
  const origin = canonicalWebUrl(process.env.EXPO_PUBLIC_WEBVIEW_URL);
  const url = new URL('/login/app', origin);
  url.searchParams.set('provider', provider);
  url.searchParams.set('state', state);
  let completed = false;
  try {
    if (generation !== session.generation()) return null;
    const result = await WebBrowser.openAuthSessionAsync(url.toString(), RETURN_URL);
    if (generation !== session.generation() || result.type !== 'success') return null;
    const ticket = readTicket(result.url, state);
    if (!ticket) return null;
    const data = await consume({ ticket, verifier });
    completed = true;
    return data;
  } finally {
    if (!completed)
      await publicApi.post(BASE + 'cancel', { state, verifier }, { timeout: 2500 }).catch(() => {});
  }
}

export function login(provider: Provider) {
  return withAppTicket(provider, async (proof) => {
    const { data } = await publicApi.post<{ data: Credentials & { isNewUser: boolean } }>(BASE + 'exchange', proof);
    if (!data?.refreshToken || !getJwtSubject(data.accessToken)) throw new Error('로그인 응답 오류');
    await session.set(data);
    return data;
  });
}

export async function ensureAccessToken() {
  const current = session.current();
  if (!current) throw new LoginRequired();
  return current.accessToken;
}

export async function resumeLogin() {
  if (session.current()) return ensureAccessToken();
  await restoreSession();
  const previous = await ensureAccessToken();
  try {
    return await refreshAccessToken(previous);
  } catch (error) {
    if (!session.current()) throw new LoginRequired();
    throw error;
  }
}

export async function logout(fcmToken: string | null) {
  const previous = await session.end();
  if (!previous) return;
  await Promise.allSettled([
    publicApi.post(BASE + 'logout', { refreshToken: previous.refreshToken }),
    fcmToken &&
      publicApi.delete('/api/student/fcm-token', {
        data: { fcmToken },
        headers: { Authorization: 'Bearer ' + previous.accessToken },
      }),
  ]);
}
