import { DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { type Href, Stack, usePathname, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { getTrackingPermissionsAsync, requestTrackingPermissionsAsync } from 'expo-tracking-transparency';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, InteractionManager, Linking, Platform } from 'react-native';
import 'react-native-get-random-values';
import 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { shouldWaitForHome } from '@/services/notification-response';
import { pendingStudentPath } from '@/services/student-links';
import { StudentLogin } from '@/components/student-login';
import { LOGIN_EVENT } from '@/constants/eventname';
import { LoginRequired } from '@/services/auth-token.service';
import { session } from '@/services/auth-token-storage';
import { trackLogin } from '@/utils/mixpanel';
import { BootstrapErrorDialog } from '@/components/bootstrap-error-dialog';
import { CustomSplashScreen } from '@/components/custom-splash-screen';
import { ForceUpdateDialog } from '@/components/force-update-dialog';
import {
  HomeWebViewPreloadProvider,
  useHomeWebViewPreloadContext,
} from '@/contexts/home-webview-preload-context';
import { MixpanelProvider } from '@/contexts/mixpanel-context';
import { SubscribedClubsProvider } from '@/contexts/subscribed-clubs-context';
import { useFcm } from '@/hooks/use-fcm';
import { BootstrapResult, runAppBootstrap } from '@/services/app-bootstrap.service';
import {
  getCachedForceUpdateRequired,
  refreshForceUpdateRequired,
} from '@/services/force-update.service';

// 네이티브 스플래시 화면을 자동으로 숨기지 않도록 설정
// 이것은 앱이 로드되자마자 실행되어야 합니다
SplashScreen.preventAutoHideAsync().catch(() => {
  /* 이미 숨겨진 경우 에러 무시 */
});

export const unstable_settings = {
  anchor: 'index',
};

type BootstrapStatus = 'idle' | 'running' | 'success' | 'login' | 'failed';

const EMPTY_SUBSCRIBED_CLUB_IDS: string[] = [];

export default function RootLayout() {
  return (
    <HomeWebViewPreloadProvider>
      <RootLayoutContent />
    </HomeWebViewPreloadProvider>
  );
}

function RootLayoutContent() {
  const pathname = usePathname();
  const router = useRouter();
  const needsProfile = useRef(false);
  const pendingRoute = useRef<string | null>(null);
  const bootstrapRun = useRef(0);
  const [showSplash, setShowSplash] = useState(true);
  const [forceUpdateRequired, setForceUpdateRequired] = useState(false);
  const [forceUpdateChecked, setForceUpdateChecked] = useState(false);
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatus>('idle');
  const [bootstrapErrorMessage, setBootstrapErrorMessage] = useState<string | undefined>(undefined);
  const [bootstrapResult, setBootstrapResult] = useState<BootstrapResult | null>(null);
  const bootstrapStatusRef = useRef<BootstrapStatus>('idle');
  const nativeSplashHiddenRef = useRef(false);
  const { isSettled: homeWebViewPreloadSettled } =
    useHomeWebViewPreloadContext();

  const showLogin = useCallback(() => {
    needsProfile.current = false;
    setBootstrapResult(null);
    bootstrapStatusRef.current = 'login';
    setBootstrapStatus('login');
    setShowSplash(false);
    void SplashScreen.hideAsync().catch(() => {});
  }, []);
  const initialPathnameRef = useRef(pathname);
  const [notificationPath, setNotificationPath] = useState<string | null>(null);
  const bootstrapSucceeded = bootstrapStatus === 'success';
  const shouldBlockSplash =
    forceUpdateRequired ||
    !bootstrapSucceeded ||
    (!homeWebViewPreloadSettled &&
      shouldWaitForHome(initialPathnameRef.current, pathname, notificationPath));

  // 강제 업데이트가 필요한 경우(또는 체크 전)에는 FCM 권한 프롬프트/핸들러 설정이 뜨지 않도록 비활성화
  useFcm(forceUpdateChecked && !forceUpdateRequired && bootstrapSucceeded, setNotificationPath);

  useEffect(() => {
    bootstrapStatusRef.current = bootstrapStatus;
  }, [bootstrapStatus]);

  useEffect(() => session.onLogout(() => {
    if (bootstrapStatusRef.current === 'success') pendingRoute.current = '/';
    showLogin();
  }), [showLogin]);

  // 로그인 중에는 Stack이 없어 도착한 공유 주소를 앱이 직접 한 번 보관한다.
  useEffect(() => {
    if (bootstrapSucceeded) return;
    const listener = Linking.addEventListener('url', ({ url }) => {
      const destination = pendingStudentPath(url);
      if (destination) pendingRoute.current = destination;
    });
    return () => listener.remove();
  }, [bootstrapSucceeded]);
  useEffect(() => { trackLogin(LOGIN_EVENT.OPEN); }, []);
  useEffect(() => {
    if (!bootstrapSucceeded) return;
    if (pendingRoute.current) {
      router.replace(pendingRoute.current as Href);
      pendingRoute.current = null;
    }
    if (needsProfile.current) {
      needsProfile.current = false;
      router.push({ pathname: '/webview/[slug]', params: { slug: 'profile', path: '/onboarding/profile', hideHeader: 'true' } });
    }
  }, [bootstrapSucceeded, router]);

  const runBootstrapSequence = useCallback(async () => {
    if (bootstrapStatusRef.current === 'running') {
      return;
    }

    bootstrapStatusRef.current = 'running';
    setBootstrapStatus('running');
    setBootstrapErrorMessage(undefined);

    const run = ++bootstrapRun.current;
    let result: BootstrapResult;
    try {
      result = await runAppBootstrap();
      if (!session.current()) throw new LoginRequired();
    } catch (error) {
      // 로그아웃 뒤 늦게 실패한 이전 실행이 새 로그인 상태를 덮지 않게 한다.
      if (run !== bootstrapRun.current) return;
      throw error;
    }
    setBootstrapResult(result);
    bootstrapStatusRef.current = 'success';
    setBootstrapStatus('success');
    console.log('✅ 부트스트랩 완료', {
      subscribedClubCount: result.subscribedClubIds.length,
      timings: result.timings,
    });
  }, []);

  const handleBootstrapFailure = useCallback((error: unknown) => {
    if (error instanceof LoginRequired || bootstrapStatusRef.current === 'login') {
      showLogin();
      return;
    }
    bootstrapStatusRef.current = 'failed';
    setBootstrapStatus('failed');
    setBootstrapErrorMessage(getUserFriendlyBootstrapMessage(error));
  }, [showLogin]);

  const refreshForceUpdateInBackground = useCallback(() => {
    refreshForceUpdateRequired()
      .then((required) => {
        setForceUpdateRequired(required);

        if (!required && bootstrapStatusRef.current === 'idle') {
          runBootstrapSequence().catch(handleBootstrapFailure);
        }
      })
      .catch((error) => {
        console.warn('⚠️ 강제 업데이트 백그라운드 갱신 실패:', error);
      });
  }, [handleBootstrapFailure, runBootstrapSequence]);

  useEffect(() => {
    let cancelled = false;

    async function prepare() {
      try {
        console.log('📱 앱 초기화 시작...');

        // 1) 강제 업데이트 캐시 판정 (Remote Config fetch는 백그라운드에서 갱신)
        const required = await getCachedForceUpdateRequired();
        if (cancelled) {
          return;
        }

        setForceUpdateRequired(required);
        setForceUpdateChecked(true);
        refreshForceUpdateInBackground();

        if (required) {
          console.log('⛔️ 캐시 기준 강제 업데이트 필요: 부트스트랩 대기');
          return;
        }

        // 로그인된 세션에서 기기를 등록한 뒤 구독 목록을 읽는다.
        await runBootstrapSequence();
        console.log('✅ 앱 초기화 완료');
      } catch (e) {
        if (!cancelled) {
          handleBootstrapFailure(e);
        }
      }
    }

    prepare();

    return () => {
      cancelled = true;
    };
  }, [handleBootstrapFailure, refreshForceUpdateInBackground, runBootstrapSequence]);

  // 커스텀 스플래시가 렌더된 다음 네이티브 스플래시를 바로 숨긴다.
  useEffect(() => {
    if (!showSplash || nativeSplashHiddenRef.current) {
      return;
    }

    const animationFrame = requestAnimationFrame(() => {
      nativeSplashHiddenRef.current = true;
      console.log('🎨 커스텀 스플래시 렌더 완료, 네이티브 스플래시 숨김', {
        nativeSplashHidden: Date.now(),
      });
      SplashScreen.hideAsync().catch(() => {
        console.warn('⚠️ 네이티브 스플래시가 이미 숨겨짐');
      });
    });

    return () => {
      cancelAnimationFrame(animationFrame);
    };
  }, [showSplash]);

  useEffect(() => {
    if (!bootstrapSucceeded || forceUpdateRequired || showSplash || Platform.OS !== 'ios') {
      return;
    }

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const interactionTask = InteractionManager.runAfterInteractions(() => {
      timeoutId = setTimeout(() => {
        requestTrackingPermissionAfterLaunch();
      }, 250);
    });

    return () => {
      interactionTask.cancel();
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    };
  }, [bootstrapSucceeded, forceUpdateRequired, showSplash]);

  const onFinishSplash = useCallback(() => {
    // 커스텀 스플래시 애니메이션이 완료되면
    console.log('🎭 커스텀 스플래시 종료, 메인 화면으로 전환', {
      customSplashDismissed: Date.now(),
    });
    if (shouldBlockSplash) {
      console.log('⛔️ 스플래시 유지:', {
        forceUpdateRequired,
        bootstrapStatus,
        pathname,
        homeWebViewPreloadSettled,
      });
      return;
    }
    setShowSplash(false);
  }, [
    forceUpdateRequired,
    bootstrapStatus,
    pathname,
    homeWebViewPreloadSettled,
    shouldBlockSplash,
  ]);

  const handleRetryBootstrap = useCallback(async () => {
    if (bootstrapStatus === 'running') {
      return;
    }

    try {
      await runBootstrapSequence();
    } catch (error) {
      console.warn('❌ 부트스트랩 재시도 실패:', error);
      handleBootstrapFailure(error);
    }
  }, [bootstrapStatus, handleBootstrapFailure, runBootstrapSequence]);

  if (__DEV__) {
    console.log('🔄 RootLayout 렌더링', {
      showSplash,
      bootstrapStatus,
      forceUpdateRequired,
      pathname,
      homeWebViewPreloadSettled,
    });
  }

  const initialSubscribedClubIds =
    bootstrapResult?.subscribedClubIds ?? EMPTY_SUBSCRIBED_CLUB_IDS;

  return (
    <SafeAreaProvider>
      <MixpanelProvider
        initialSessionId={bootstrapResult?.sessionId}
        initialReady={bootstrapSucceeded}
      >
        <SubscribedClubsProvider key={bootstrapResult?.subject} initialClubIds={initialSubscribedClubIds}>
          <ThemeProvider value={DefaultTheme}>
            {bootstrapSucceeded && !forceUpdateRequired && (
            <Stack>
              <Stack.Screen name="index" options={{ headerShown: false }} />
              <Stack.Screen name="club/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="clubDetail/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="webview/[slug]" options={{ headerShown: false }} />
              <Stack.Screen name="modal" options={{ presentation: 'modal', title: 'Modal' }} />
            </Stack>
            )}
            {bootstrapStatus === 'login' && !forceUpdateRequired && (
              <StudentLogin onSuccess={(isNewUser) => {
                needsProfile.current = isNewUser;
                runBootstrapSequence().catch(handleBootstrapFailure);
              }} />
            )}
            {!showSplash && bootstrapStatus === 'running' && <ActivityIndicator style={{ flex: 1 }} color="#FF5414" />}
            <StatusBar style="dark" />
            
            {/* 강제 업데이트 다이얼로그 (닫기 불가) */}
            <ForceUpdateDialog visible={forceUpdateRequired} />

            {/* 부트스트랩 오류 다이얼로그 (재시도 가능) */}
            <BootstrapErrorDialog
              visible={!forceUpdateRequired && bootstrapStatus === 'failed'}
              message={bootstrapErrorMessage}
              isRetrying={bootstrapStatus === 'running'}
              onRetry={handleRetryBootstrap}
            />

            {/* 커스텀 스플래시 스크린 */}
            {showSplash && (
              <CustomSplashScreen 
                isReady={bootstrapSucceeded} 
                onFinish={onFinishSplash}
                blockFinish={shouldBlockSplash}
              />
            )}
          </ThemeProvider>
        </SubscribedClubsProvider>
      </MixpanelProvider>
    </SafeAreaProvider>
  );
}

async function requestTrackingPermissionAfterLaunch() {
  if (Platform.OS !== 'ios') {
    return;
  }

  try {
    const { status } = await getTrackingPermissionsAsync();
    if (status === 'undetermined') {
      await requestTrackingPermissionsAsync();
    }
  } catch (error) {
    console.warn('⚠️ ATT 권한 요청 실패:', error);
  }
}

function getUserFriendlyBootstrapMessage(error: unknown): string {
  const rawMessage = error instanceof Error ? error.message.toLowerCase() : '';

  if (rawMessage.includes('권한') || rawMessage.includes('permission')) {
    return '알림 권한이 꺼져 있어요. 권한을 허용한 뒤 다시 시도해 주세요.';
  }

  if (
    rawMessage.includes('network') ||
    rawMessage.includes('timeout') ||
    rawMessage.includes('네트워크')
  ) {
    return '인터넷 연결이 불안정해요. 연결 상태를 확인한 뒤 다시 시도해 주세요.';
  }

  return '일시적인 오류가 발생했어요. 잠시 후 다시 시도해 주세요.';
}
