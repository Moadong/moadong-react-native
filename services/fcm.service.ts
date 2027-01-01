import AsyncStorage from '@react-native-async-storage/async-storage';
import { readPushToken, recoverLocalChoices, shareInFlight } from './sync-device';
import { fetchSubscribedClubIdsByAccessToken } from './subscription.service';
/**
 * Firebase Cloud Messaging (FCM) 서비스
 * - Firebase 앱 초기화 보장
 * - FCM 토큰 발급 및 서버 전달
 * - 토큰 갱신 / 메시지 리스너 관리
 */

import { getApps, initializeApp } from '@react-native-firebase/app';
import {
  AuthorizationStatus,
  FirebaseMessagingTypes,
  getMessaging,
  deleteToken,
  getToken,
  getAPNSToken,
  hasPermission,
  onMessage,
  onTokenRefresh,
  requestPermission,
  setBackgroundMessageHandler,
} from '@react-native-firebase/messaging';
import * as Notifications from 'expo-notifications';
import { PermissionsAndroid, Platform } from 'react-native';

import { firebaseConfig } from '@/constants/firebase-config';
import { authApi } from './api';
import { finishMigration, legacyToken, session } from './auth-token-storage';
import { logout } from './auth-token.service';

// Firebase App 타입
type FirebaseApp = any;

// 알림 핸들러 설정
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

let firebaseAppPromise: Promise<FirebaseApp> | null = null;
let messagingModule: FirebaseMessagingTypes.Module | null = null;
let initializationPromise: Promise<(() => void) | undefined> | null = null;
let currentToken: string | null = null;
let lastSyncedToken: string | null = null;
let lastSyncedVersion = -1;
// null은 409 이후 대체 토큰 발급 대기 상태다. 조회만 허용하고 구독 변경은 보류한다.
type RegistrationResult = boolean | null;
const pendingRegistrations = new Map<string, Promise<RegistrationResult>>();
const registrationListeners = new Set<() => void>();
let recoveredVersion = -1;
let refreshedVersion = -1;

/**
 * Firebase 앱 초기화 (최초 1회)
 */
const ensureFirebaseApp = (): Promise<FirebaseApp> => {
  if (firebaseAppPromise) {
    return firebaseAppPromise;
  }

  firebaseAppPromise = (async () => {
    const existingApps = getApps();
    if (existingApps.length > 0) {
      return existingApps[0];
    }

    try {
      const app = await initializeApp(firebaseConfig);
      return app;
    } catch (error) {
      firebaseAppPromise = null;
      console.error('❌ Firebase 앱 초기화 실패:', error);
      throw error;
    }
  })();

  return firebaseAppPromise;
};

/**
 * Messaging 모듈 확보 (캐싱)
 */
const ensureMessagingModule = async (): Promise<FirebaseMessagingTypes.Module> => {
  if (messagingModule) {
    return messagingModule;
  }

  const app = await ensureFirebaseApp();
  messagingModule = getMessaging(app);
  return messagingModule;
};

/**
 * 알림 권한 상태 확인 (요청하지 않고 현재 상태만 확인)
 */
export const checkNotificationPermission = async (): Promise<{
  granted: boolean;
  canAskAgain: boolean;
}> => {
  try {
    const messaging = await ensureMessagingModule();

    if (Platform.OS === 'ios') {
      const status = await hasPermission(messaging);
      const granted =
        status === AuthorizationStatus.AUTHORIZED ||
        status === AuthorizationStatus.PROVISIONAL;
      
      // iOS에서는 DENIED 상태일 때 다시 물어볼 수 없음
      const canAskAgain = status === AuthorizationStatus.NOT_DETERMINED;
      
      return { granted, canAskAgain };
    } else if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.check(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
      );
      
      // Android에서는 권한이 없을 때 다시 요청 가능 여부를 확인하기 어려우므로
      // 일단 권한이 없으면 다시 물어볼 수 있다고 가정
      return { granted, canAskAgain: !granted };
    }
    return { granted: false, canAskAgain: false };
  } catch (error) {
    console.error('❌ 알림 권한 상태 확인 실패:', error);
    return { granted: false, canAskAgain: false };
  }
};

/**
 * 사용자 알림 권한 요청
 */
export const requestUserPermission = async (): Promise<boolean> => {
  try {
    const messaging = await ensureMessagingModule();

    if (Platform.OS === 'ios') {
      const status = await requestPermission(messaging, {
        sound: true,
        badge: true,
        announcement: true,
      });

      const enabled =
        status === AuthorizationStatus.AUTHORIZED ||
        status === AuthorizationStatus.PROVISIONAL;

      if (!enabled) {
        console.warn('❌ iOS 알림 권한이 거부되었습니다:', status);
      }

      return enabled;
    } else if (Platform.OS === 'android') {
      const enabled = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      return enabled === PermissionsAndroid.RESULTS.GRANTED;
    }
    return false;
  } catch (error) {
    console.error('❌ FCM 권한 요청 실패:', error);
    return false;
  }
};

/**
 * FCM 토큰 발급 및 메모리 캐싱(앱 실행 중)
 */
export const getFcmToken = async (): Promise<string | null> => {
  try {
    // 로컬 저장 없이 런타임 메모리에서만 캐싱
    if (currentToken) {
      return currentToken;
    }

    console.log('📱 새 FCM 토큰 발급 중...');
    const messaging = await ensureMessagingModule();
    const token = await readPushToken(
      () => getToken(messaging),
      Platform.OS === 'ios' ? () => getAPNSToken(messaging) : undefined,
    );
    if (!token) {
      if (__DEV__) console.log('알림 등록 대기 중. 토큰이 준비되면 기기를 연결합니다.');
      return null;
    }

    currentToken = token;
    console.log('✅ 새 FCM 토큰 발급 완료');
    return token;
  } catch (error) {
    console.error('❌ FCM 토큰 발급 실패:', error);
    return null;
  }
};

/**
 * 서버에 FCM 토큰 등록
 * 새 토큰은 발급 결과와 onTokenRefresh로 동시에 들어온다. 같은 요청이 겹치면 서버가 쓰기 충돌(409)을
 * 반환하고 앱이 토큰을 폐기하므로 진행 중인 등록을 공유한다.
 */
export const sendFcmTokenToServer = (token: string): Promise<RegistrationResult> =>
  shareInFlight(pendingRegistrations, `${session.generation()}:${token}`, () => registerDevice(token));

const registerDevice = async (token: string): Promise<RegistrationResult> => {
  const version = session.generation();
  if (!token || !session.current()) return false;
  if (version === lastSyncedVersion && token === lastSyncedToken) return true;
  try {
    const previousAccessToken = await legacyToken();
    if (version !== session.generation()) return false;
    const result = await authApi.put<{data: { previousDeviceMatched?: boolean }}>('/api/student/fcm-token', {
      fcmToken: token, previousAccessToken,
    });
    if (version !== session.generation()) return false;
    // 기기 토큰이 이미 바뀌었다면 등록 성공만으로 이전 구독이 연결됐다고 판단하지 않는다.
    if (previousAccessToken) {
      let restored = result.data.previousDeviceMatched;
      if (!restored) {
        const saved = await AsyncStorage.getItem('@subscribed_clubs');
        const current = await fetchSubscribedClubIdsByAccessToken();
        if (session.generation() !== version) return false;
        restored = await recoverLocalChoices(current, saved, async clubIds => {
          await authApi.put('/api/v2/fcm/subscribe', { clubIds });
        });
      }
      if (session.generation() !== version) return false;
      if (restored) await finishMigration();
    }
    lastSyncedToken = token;
    lastSyncedVersion = version;
    return true;
  } catch (error) {
    if ((error as { status?: number }).status !== 409 || version !== session.generation()) return false;
    return reconnectDevice(token, version);
  }
};

// 로그아웃 중 네트워크가 끊겼거나 이 설치가 다른 계정에 연결되어 있으면 새 토큰으로 다시 연결한다.
// 충돌이 계속될 때 토큰을 반복해서 폐기하지 않도록 로그인마다 한 번만 시도한다.
async function reconnectDevice(token: string, version: number): Promise<RegistrationResult> {
  // 요청하는 사이 토큰이 바뀌었다면 유효한 새 토큰을 지우지 않고 그 등록 결과를 따른다.
  if (currentToken && currentToken !== token) return sendFcmTokenToServer(currentToken);
  await discardToken();
  if (recoveredVersion === version) return false;
  recoveredVersion = version;
  const next = await getFcmToken();
  if (next === token || version !== session.generation()) return false;
  return next ? sendFcmTokenToServer(next) : null;
}

async function discardToken() {
  lastSyncedToken = currentToken = null;
  await deleteToken(await ensureMessagingModule());
}

export async function resetDevice() {
  const release = await initializationPromise;
  release?.();
  initializationPromise = null;
  await discardToken();
}

export function onDeviceRegistered(listener: () => void) {
  registrationListeners.add(listener);
  // 화면이 준비되기 전에 끝난 등록도 놓치지 않는다.
  if (refreshedVersion === session.generation()) listener();
  return () => {
    registrationListeners.delete(listener);
  };
}

export async function logoutDevice() {
  const previous = currentToken;
  await Promise.allSettled([logout(previous), resetDevice()]);
}

// 첫 토큰이 늦게 도착해도 수신하도록 발급 시도 전에 리스너를 연결한다.
// iOS 원격 알림 등록은 Firebase의 기본 자동 등록 설정을 사용한다.
export const initializeFcm = () => {
  initializationPromise ??= ensureMessagingModule()
    .then((messaging) =>
      onTokenRefresh(messaging, async (newToken) => {
        currentToken = newToken;
        if (!session.current()) return;
        const version = session.generation();
        const registered = await sendFcmTokenToServer(newToken).catch(() => false);
        if (!registered || version !== session.generation()) return;
        refreshedVersion = version;
        registrationListeners.forEach((listener) => listener());
      }),
    )
    .catch((error) => {
      initializationPromise = null;
      console.error('❌ FCM 초기화 실패:', error);
      return undefined;
    });
  return initializationPromise;
};

/**
 * 로컬 알림 표시
 */
const showLocalNotification = async (
  title: string,
  body: string,
  data?: any
): Promise<void> => {
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        data,
        sound: true,
      },
      trigger: null, // 즉시 표시
    });
    console.log('✅ 로컬 알림 표시 완료');
  } catch (error) {
    console.error('❌ 로컬 알림 표시 실패:', error);
  }
};

/**
 * 포그라운드 메시지 리스너 등록
 */
export const setupForegroundMessageHandler = async (): Promise<() => void> => {
  const messaging = await ensureMessagingModule();
  const unsubscribe = onMessage(messaging, async (remoteMessage) => {
    console.log('📩 포그라운드 메시지 수신:', remoteMessage);

    // 알림 표시
    const title = remoteMessage.notification?.title || '새 알림';
    const body = remoteMessage.notification?.body || '';
    await showLocalNotification(title, body, remoteMessage.data);
  });

  return unsubscribe;
};

/**
 * 백그라운드 메시지 핸들러 등록
 */
export const registerBackgroundMessageHandler = async (): Promise<void> => {
  const messaging = await ensureMessagingModule();
  setBackgroundMessageHandler(messaging, async (remoteMessage) => {
    console.log('📩 백그라운드 메시지 수신:', remoteMessage);
    
    // 백그라운드에서도 알림 표시
    const title = remoteMessage.notification?.title || '새 알림';
    const body = remoteMessage.notification?.body || '';
    await showLocalNotification(title, body, remoteMessage.data);
  });
};
