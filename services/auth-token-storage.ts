import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { createSession, type Credentials } from './student-session';
import { claimLegacyToken } from './sync-device';

const KEY = 'student.session.v1';
export const session = createSession(async (value) => {
  if (!value) return SecureStore.deleteItemAsync(KEY);
  // 알림 권한이나 FCM 발급이 늦어져도 최초 계정만 기존 설치의 구독을 이어받는다.
  await claimLegacyToken(AsyncStorage, getJwtSubject(value.accessToken));
  await SecureStore.setItemAsync(KEY, JSON.stringify(value), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
});

export async function restoreSession() {
  if (session.current()) return;
  const version = session.generation();
  const raw = await SecureStore.getItemAsync(KEY);
  if (!raw || version !== session.generation()) return;
  const saved: Credentials = JSON.parse(raw);
  if (saved?.refreshToken && getJwtSubject(saved.accessToken)) await session.set(saved);
}

// 로그인 전 안내용이다. 첫 계정이 정해지면 기기 등록이 늦어져도 다시 안내하지 않는다.
export async function isFirstLoginAfterUpgrade(): Promise<boolean> {
  try {
    const token = await AsyncStorage.getItem('@access_token');
    return Boolean(token) && !(await AsyncStorage.getItem('@migration_owner'));
  } catch {
    return false;
  }
}

// 구버전 앱의 익명 자격 증명은 첫 기기 등록이 확인될 때까지 보관한다.
export async function legacyToken() {
  return claimLegacyToken(AsyncStorage, getJwtSubject(session.current()?.accessToken ?? ''));
}
export const finishMigration = () =>
  AsyncStorage.multiRemove(['@access_token', '@auth_subject', '@subscribed_clubs', '@migration_owner']);

export function getJwtSubject(accessToken: string): string | null {
  try {
    const atobFn = typeof globalThis.atob === 'function' ? globalThis.atob : null;
    if (!atobFn) {
      return null;
    }

    const payloadPart = accessToken.split('.')[1];
    if (!payloadPart) {
      return null;
    }

    const base64 = payloadPart.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const payloadJson = atobFn(padded);
    const payload = JSON.parse(payloadJson) as Record<string, unknown>;

    return (
      (typeof payload.sub === 'string' && payload.sub) ||
      (typeof payload.userId === 'string' && payload.userId) ||
      (typeof payload.user_id === 'string' && payload.user_id) ||
      (typeof payload.id === 'string' && payload.id) ||
      null
    );
  } catch (error) {
    console.warn('⚠️ JWT payload 파싱 실패:', error);
    return null;
  }
}
