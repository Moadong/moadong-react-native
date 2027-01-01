import AsyncStorage from '@react-native-async-storage/async-storage';

import { authApi } from './api';

import { finishMigration, getJwtSubject, session } from './auth-token-storage';

function storageKey(subject = getJwtSubject(session.current()?.accessToken ?? '')) {
  if (!subject) throw new Error('로그인이 필요합니다.');
  return '@subscribed_clubs:' + subject;
}

export async function clearWithdrawnSubscriptions(subject: string) {
  await AsyncStorage.removeItem(storageKey(subject));
  if ((await AsyncStorage.getItem('@migration_owner')) === subject) await finishMigration();
}

type SubscribedClubsResponse =
  | string[]
  | { clubIds?: string[]; subscribedClubIds?: string[] }
  | { data?: { clubIds?: string[]; subscribedClubIds?: string[] } };

function normalizeClubIds(payload: SubscribedClubsResponse): string[] {
  if (Array.isArray(payload)) {
    return payload.filter((clubId): clubId is string => typeof clubId === 'string');
  }

  if (!payload || typeof payload !== 'object') {
    throw new Error('구독 응답이 올바르지 않습니다.');
  }

  const directClubIds = 'clubIds' in payload && Array.isArray(payload.clubIds) ? payload.clubIds : null;
  if (directClubIds) {
    return directClubIds.filter((clubId): clubId is string => typeof clubId === 'string');
  }

  const directSubscribedIds =
    'subscribedClubIds' in payload && Array.isArray(payload.subscribedClubIds)
      ? payload.subscribedClubIds
      : null;
  if (directSubscribedIds) {
    return directSubscribedIds.filter((clubId): clubId is string => typeof clubId === 'string');
  }

  if ('data' in payload && payload.data && typeof payload.data === 'object') {
    if (Array.isArray(payload.data.clubIds)) {
      return payload.data.clubIds.filter((clubId): clubId is string => typeof clubId === 'string');
    }
    if (Array.isArray(payload.data.subscribedClubIds)) {
      return payload.data.subscribedClubIds.filter((clubId): clubId is string => typeof clubId === 'string');
    }
  }

  throw new Error('구독 목록이 누락되었습니다.');
}

export async function loadSubscribedClubIdsFromStorage(): Promise<string[]> {
  try {
    const stored = await AsyncStorage.getItem(storageKey());
    if (!stored) {
      return [];
    }

    const parsed = JSON.parse(stored);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter((clubId): clubId is string => typeof clubId === 'string');
  } catch (error) {
    console.error('❌ 구독 목록 로드 실패:', error);
    return [];
  }
}

export async function saveSubscribedClubIdsToStorage(clubIds: string[]): Promise<void> {
  await AsyncStorage.setItem(storageKey(), JSON.stringify(clubIds));
}

export async function fetchSubscribedClubIdsByAccessToken(): Promise<string[]> {
  const response = await authApi.get<SubscribedClubsResponse>('/api/student/subscriptions');
  return normalizeClubIds(response);
}

