import { firstNotification } from '@/services/notification-response';
import Constants from 'expo-constants';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';

import { USER_EVENT } from '@/constants/eventname';
import { initializeFcm, registerBackgroundMessageHandler, setupForegroundMessageHandler } from '@/services/fcm.service';
import { getMixpanel } from '@/utils/mixpanel';

/**
 * 알림 탭에서 FCM data를 꺼낸다.
 *
 * iOS의 expo-notifications는 원격 푸시일 때 userInfo["body"]만 data로 넘긴다
 * (EXNotificationSerializer.m serializedNotificationData). 그건 Expo 푸시 서비스
 * 포맷이고 FCM은 커스텀 키를 userInfo 최상위에 두므로 content.data가 null이 된다.
 * iOS는 trigger.payload에 userInfo 원본이 통째로 남아 있어 그쪽으로 폴백한다.
 *
 * Android는 FCM data를 content.data로 그대로 복사하므로(NotificationSerializer.java)
 * 첫 경로에서 끝난다. 폴백이 Android 동작을 바꾸지 않도록 순서를 지켜야 한다.
 */
/**
 * iOS의 trigger.payload는 FCM data뿐 아니라 aps 등 userInfo 전체다. 라우팅에 쓰는 값만
 * 문자열인지 확인한다. 단언만 하면 path가 문자열이 아닐 때 startsWith에서 던지는데,
 * 응답 리스너 경로에는 catch가 없다.
 */
const asString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const extractNotificationData = (
  request: Notifications.NotificationRequest,
): Record<string, any> | undefined =>
  (request.content.data as Record<string, any> | null | undefined) ??
  ((request.trigger as { payload?: Record<string, any> } | null)?.payload);

// 같은 알림 응답이 getLastNotificationResponseAsync와 응답 리스너 양쪽으로 오거나,
// effect가 다시 돌 때 getLastNotificationResponseAsync가 이미 처리한 응답을 또 돌려줄 수 있다.
const trackedNotificationIds = new Set<string>();

/**
 * 알림 탭으로 앱에 들어온 것을 기록한다.
 * useFcm은 MixpanelProvider 바깥(루트 레이아웃)에서 돌기 때문에 useMixpanelTrack 대신
 * getMixpanel을 직접 쓰고 app_version/platform을 직접 붙인다.
 * 기록 실패가 알림 라우팅을 막아선 안 되므로 예외를 밖으로 내보내지 않는다.
 */
const trackNotificationOpened = (
  request: Notifications.NotificationRequest,
  data?: Record<string, any>,
) => {

  const action = asString(data?.action);
  const clubId = asString(data?.clubId);

  getMixpanel()
    .then((mixpanel) =>
      mixpanel?.track(USER_EVENT.PUSH_NOTIFICATION_OPENED, {
        ...(action ? { notification_action: action } : {}),
        ...(clubId ? { club_id: clubId } : {}),
        app_version: Constants.expoConfig?.version || '1.0.0',
        platform: Platform.OS,
      }),
    )
    .catch((error) => console.error('[Mixpanel] 알림 열림 기록 실패:', error));
};

const handleNotificationResponse = (
  response: Notifications.NotificationResponse,
  handleNotificationData: (data?: Record<string, any>) => void,
) => {
  const { request } = response.notification;
  if (!firstNotification(trackedNotificationIds, request.identifier)) return;
  void Notifications.clearLastNotificationResponseAsync().catch(() => {});
  const data = extractNotificationData(request);
  trackNotificationOpened(request, data);
  handleNotificationData(data);
};

/**
 * 앱 시작 시 FCM 초기화를 1회 실행하는 커스텀 훅
 */
export const useFcm = (enabled: boolean, onNavigate: (path: string) => void) => {
  const router = useRouter();

  useEffect(() => {
    if (!enabled) {
      return;
    }
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
      return;
    }

    let cancelled = false;
    let messageUnsubscribe: (() => void) | undefined;
    let notificationUnsubscribe: Notifications.Subscription | undefined;

    const handleNotificationData = (data?: Record<string, any>) => {
      if (!data) return;

      const action = asString(data.action);
      const clubId = asString(data.clubId);
      const path = asString(data.path);

      // 서버에서 전달된 포맷: path=/webview/clubDetail/{clubId}, action=NAVIGATE_WEBVIEW, clubId={clubId}
      if (action === 'NAVIGATE_WEBVIEW') {
        const targetPath = path || (clubId ? `/webview/clubDetail/${clubId}` : undefined);
        if (targetPath) {
          if (targetPath.startsWith('/webview/clubDetail/')) {
            const derivedId = targetPath.replace('/webview/clubDetail/', '');
            if (derivedId) {
              router.push({
                pathname: '/clubDetail/[id]',
                params: { id: derivedId },
              });
              onNavigate(`/clubDetail/${derivedId}`);
            }
            return;
          }

          router.push({
            pathname: '/webview/[slug]',
            params: { slug: 'external', path: targetPath },
          });
          onNavigate('/webview/external');
        }
      }
    };

    // FCM 초기화
    initializeFcm()
      .catch((error) => {
        console.error('❌ FCM 초기화 중 오류 발생:', error);
      });

    // 포그라운드 메시지 핸들러 설정
    setupForegroundMessageHandler()
      .then((cleanup) => {
        messageUnsubscribe = cleanup;
      })
      .catch((error) => {
        console.error('❌ 포그라운드 메시지 핸들러 설정 실패:', error);
      });

    // 백그라운드 메시지 핸들러 등록
    registerBackgroundMessageHandler()
      .catch((error) => {
        console.error('❌ 백그라운드 메시지 핸들러 등록 실패:', error);
      });

    // 알림 클릭(앱 열림) 처리
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (!cancelled && response?.notification?.request) {
          handleNotificationResponse(response, handleNotificationData);
        }
      })
      .catch((error) => {
        console.error('❌ 알림 응답 처리 실패:', error);
      });

    notificationUnsubscribe = Notifications.addNotificationResponseReceivedListener((response) => {
      handleNotificationResponse(response, handleNotificationData);
    });

    return () => {
      cancelled = true;
      if (messageUnsubscribe) {
        messageUnsubscribe();
      }
      if (notificationUnsubscribe) {
        notificationUnsubscribe.remove();
      }
    };
  }, [enabled, onNavigate, router]);
};
