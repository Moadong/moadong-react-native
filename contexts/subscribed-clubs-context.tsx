/**
 * 구독 동아리 전역 상태 관리 Context
 */

import { session } from '@/services/auth-token-storage';
import { applySelection, createQueue } from '@/services/sync-device';
import { authApi } from '@/services/api';
import {
  checkNotificationPermission,
  getFcmToken,
  onDeviceRegistered,
  requestUserPermission,
  sendFcmTokenToServer,
} from '@/services/fcm.service';
import {
  fetchSubscribedClubIdsByAccessToken,
  loadSubscribedClubIdsFromStorage,
  saveSubscribedClubIdsToStorage,
} from '@/services/subscription.service';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

// 구독은 전체 목록을 읽고 교체하므로 겹치면 앞선 선택이 사라진다.
const editSubscriptions = createQueue();

/**
 * 구독 Context 타입
 */
interface SubscribedClubsContextType {
  subscribedClubIds: string[];
  isSubscribed: (clubId: string) => boolean;
  toggleSubscribe: (clubId: string, desired?: boolean) => Promise<{ needsPermission: boolean; subscribed?: boolean }>;
  syncWithServer: () => Promise<void>;
  loading: boolean;
}

/**
 * 구독 Context
 */
const SubscribedClubsContext = createContext<SubscribedClubsContextType | undefined>(undefined);

/**
 * 구독 Provider Props
 */
interface SubscribedClubsProviderProps {
  children: React.ReactNode;
  initialClubIds?: string[];
  refreshKey?: number;
}

/**
 * 구독 동아리 전역 상태 Provider
 */
export function SubscribedClubsProvider({
  children,
  initialClubIds,
  refreshKey = 0,
}: SubscribedClubsProviderProps) {
  const usesBootstrapState = initialClubIds !== undefined;
  const [subscribedClubIds, setSubscribedClubIds] = useState<string[]>(initialClubIds ?? []);
  const [loading, setLoading] = useState(false);

  /**
   * 로컬 스토리지에서 구독 목록 로드
   */
  const loadSubscribedClubs = useCallback(async () => {
    try {
      const clubIds = await loadSubscribedClubIdsFromStorage();
      setSubscribedClubIds(clubIds);
      console.log('✅ 구독 목록 로드:', clubIds.length, '개');
    } catch (error) {
      console.error('❌ 구독 목록 로드 실패:', error);
    }
  }, []);

  /**
   * 로컬 스토리지에 구독 목록 저장
   */
  const saveSubscribedClubs = useCallback(async (clubIds: string[]) => {
    try {
      await saveSubscribedClubIdsToStorage(clubIds);
      console.log('✅ 구독 목록 저장:', clubIds.length, '개');
    } catch (error) {
      console.error('❌ 구독 목록 저장 실패:', error);
    }
  }, []);

  /**
   * 서버와 구독 목록 동기화
   */
  const syncWithServer = useCallback(async () => {
    const generation = session.generation();
    setLoading(true);
    try {
      const fcmToken = await getFcmToken();
      if (!fcmToken) {
        console.warn('⚠️ FCM 토큰이 없어 동기화를 건너뜁니다.');
        return;
      }

      // subscribe 엔드포인트는 토큰이 사전 등록되어 있어야 함. 미등록 시 404를 막기 위한 가드.
      if (!(await sendFcmTokenToServer(fcmToken))) throw new Error('기기 등록 실패');

      await editSubscriptions(async () => {
        const ids = await fetchSubscribedClubIdsByAccessToken();
        if (generation !== session.generation()) return;
        await saveSubscribedClubs(ids);
        setSubscribedClubIds(ids);
      });
    } catch (error) {
      console.error('❌ 구독 목록 동기화 실패:', error);
    } finally {
      setLoading(false);
    }
  }, [saveSubscribedClubs]);

  // 늦게 발급된 토큰으로 기기를 연결하면 서버가 기존 구독을 복구하므로 목록을 다시 읽는다.
  useEffect(() => onDeviceRegistered(syncWithServer), [syncWithServer]);

  /**
   * 특정 동아리 구독 여부 확인
   */
  const isSubscribed = useCallback((clubId: string): boolean => {
    return subscribedClubIds.includes(clubId);
  }, [subscribedClubIds]);

  /**
   * 구독 토글
   */
  const toggleSubscribe = useCallback((clubId: string, desired?: boolean) => {
    const generation = session.generation();
    const assertCurrentSession = () => {
      if (generation !== session.generation()) throw new Error('계정 변경');
    };

    const loadLatest = async () => {
      assertCurrentSession();
      const token = await getFcmToken();
      assertCurrentSession();
      if (token && !(await sendFcmTokenToServer(token))) throw new Error('기기 등록 실패');
      // 기기 등록으로 복원된 구독과 직전 작업까지 반영한 목록을 읽는다.
      assertCurrentSession();
      const ids = await fetchSubscribedClubIdsByAccessToken();
      assertCurrentSession();
      return { ids, registered: !!token };
    };

    return editSubscriptions(async () => {
      let subscribed = subscribedClubIds.includes(clubId);
      try {
        let latest = await loadLatest();
        subscribed = latest.ids.includes(clubId);
        const enable = desired ?? !subscribed;
        if (enable === subscribed) return { needsPermission: false, subscribed };

        if (enable) {
          const permission = await checkNotificationPermission();
          assertCurrentSession();
          if (!permission.granted) {
            if (!permission.canAskAgain || !(await requestUserPermission())) {
              return { needsPermission: true, subscribed };
            }
            // iOS에서 첫 권한 허용 뒤에야 토큰이 준비될 수 있다.
            if (!latest.registered) latest = await loadLatest();
          }
        }

        assertCurrentSession();
        if (!latest.registered) throw new Error('기기 등록 실패');
        const clubIds = applySelection(latest.ids, clubId, enable);
        await authApi.put('/api/v2/fcm/subscribe', { clubIds });
        assertCurrentSession();
        setSubscribedClubIds(clubIds);
        await saveSubscribedClubs(clubIds);
        return { needsPermission: false, subscribed: enable };
      } catch {
        return { needsPermission: false, subscribed };
      }
    });
  }, [subscribedClubIds, saveSubscribedClubs]);

  /**
   * 초기 데이터 로드
   */
  useEffect(() => {
    if (usesBootstrapState) {
      setSubscribedClubIds(initialClubIds ?? []);
      return;
    }

    loadSubscribedClubs();
  }, [initialClubIds, loadSubscribedClubs, refreshKey, usesBootstrapState]);

  const value: SubscribedClubsContextType = {
    subscribedClubIds,
    isSubscribed,
    toggleSubscribe,
    syncWithServer,
    loading,
  };

  return (
    <SubscribedClubsContext.Provider value={value}>
      {children}
    </SubscribedClubsContext.Provider>
  );
}

/**
 * 구독 Context Hook
 */
export function useSubscribedClubsContext(): SubscribedClubsContextType {
  const context = useContext(SubscribedClubsContext);
  if (context === undefined) {
    throw new Error('useSubscribedClubsContext must be used within SubscribedClubsProvider');
  }
  return context;
}
