import { handleSessionMessage } from '@/services/webview-session';
import { useHomeWebViewPreloadContext } from '@/contexts/home-webview-preload-context';
import { useMixpanelContext } from '@/contexts/mixpanel-context';
import { useSubscribedClubsContext } from '@/contexts/subscribed-clubs-context';
import { ensureAccessToken } from '@/services/auth-token.service';
import { appendSessionId, buildStudentTokenInjection, getWebViewApplicationName, isWebViewOrigin, reportUnknownBridgeMessage } from '@/utils/webview';
import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, Platform, Share, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  WebView,
  WebViewMessageEvent,
  WebViewNavigation,
} from 'react-native-webview';
import type {
  ShouldStartLoadRequest,
  WebViewErrorEvent,
  WebViewHttpErrorEvent,
} from 'react-native-webview/lib/WebViewTypes';
import styled from 'styled-components/native';

const BASE_URL = `${(process.env.EXPO_PUBLIC_WEBVIEW_URL || 'https://moadong.com').replace(/\/$/, '')}/webview/main`;
const APPLICATION_NAME = getWebViewApplicationName();

// 네이티브 이벤트의 url·title은 세션 ID 쿼리가 붙은 주소라 넘기지 않는다.
export type HomeWebViewLoadError =
  | { type: 'load'; code: number; domain?: string; description: string }
  | { type: 'http'; statusCode: number; description: string };

interface HomeWebViewScreenProps {
  onError: (error: HomeWebViewLoadError) => void;
}

export function HomeWebViewScreen({ onError }: HomeWebViewScreenProps) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const webViewRef = useRef<WebView>(null);
  const canGoBackRef = useRef(false);
  const loadFailedRef = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [studentToken, setStudentToken] = useState<string | null>(null);
  const [tokenResolved, setTokenResolved] = useState(false);

  const { markLoading, markReady, markFailed } = useHomeWebViewPreloadContext();
  const { sessionId, isLoading: sessionLoading } = useMixpanelContext();
  const { subscribedClubIds, toggleSubscribe } = useSubscribedClubsContext();

  // 웹의 첫 API 호출 전에 토큰이 준비돼 있어야 하므로, 조회가 끝난 뒤에 웹뷰를 렌더한다.
  // 주입이 늦어지면 웹은 앱 브리지로 같은 세션을 요청한다.
  useEffect(() => {
    let cancelled = false;
    ensureAccessToken()
      .then((token) => {
        if (!cancelled) setStudentToken(token);
      })
      .catch(() => {
        if (!cancelled) setStudentToken(null);
      })
      .finally(() => {
        if (!cancelled) setTokenResolved(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const url =
    sessionLoading || !tokenResolved ? null : appendSessionId(BASE_URL, sessionId);

  const injectedToken = buildStudentTokenInjection(BASE_URL, studentToken);

  useEffect(() => {
    if (url) {
      loadFailedRef.current = false;
      markLoading();
      console.log('[StartupTiming] homeWebViewSourceReady', Date.now());
    }
  }, [markLoading, url]);

  const sendMessage = useCallback((data: object) => {
    webViewRef.current?.injectJavaScript(
      `window.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(JSON.stringify(data))} })); true;`,
    );
  }, []);

  const sendSubscribeState = useCallback(() => {
    sendMessage({ type: 'SUBSCRIBE_STATE', payload: { subscribedClubIds } });
  }, [sendMessage, subscribedClubIds]);

  // 구독 목록 변경 시 자동으로 웹에 동기화
  useEffect(() => {
    if (loaded) sendSubscribeState();
  }, [subscribedClubIds, loaded, sendSubscribeState]);

  const handleMessage = useCallback(
    async (event: WebViewMessageEvent) => {
      try {
        if (!isWebViewOrigin(event.nativeEvent.url)) return;
        const message = JSON.parse(event.nativeEvent.data);
        if (handleSessionMessage(event.nativeEvent.url, message, webViewRef.current)) return;
        const { type, payload } = message;

        switch (type) {
          case 'REQUEST_SUBSCRIBE_STATE':
            sendSubscribeState();
            break;

          case 'SUBSCRIBE_TOGGLE': {
            const wasSubscribed = subscribedClubIds.includes(payload.clubId);
            const result = await toggleSubscribe(payload.clubId);
            sendMessage({
              type: 'SUBSCRIBE_RESULT',
              payload: {
                clubId: payload.clubId,
                subscribed: result.subscribed ?? wasSubscribed,
                needsPermission: result.needsPermission,
              },
            });
            break;
          }

          case 'NAVIGATE_BACK':
            webViewRef.current?.goBack();
            break;

          case 'NAVIGATE_WEBVIEW':
            if (!loaded) break;
            if (payload.slug?.startsWith('club/')) {
              const slugId = payload.slug.slice('club/'.length);
              if (!slugId) break;
              router.push({ pathname: '/club/[id]', params: { id: slugId, clubId: payload.clubId } });
            } else if (payload.slug?.startsWith('promotions/')) {
              router.push({ pathname: '/webview/[slug]', params: { slug: 'promotions', path: `/${payload.slug}`, hideHeader: 'true' } });
            } else {
              router.push({ pathname: '/webview/[slug]', params: { slug: payload.slug } });
            }
            break;

          case 'OPEN_EXTERNAL_URL':
            await WebBrowser.openBrowserAsync(payload.url);
            break;

          case 'OPEN_APP_SETTINGS':
            await Linking.openSettings();
            break;

          case 'SHARE':
            await Share.share({ title: payload.title, message: payload.text, url: payload.url });
            break;

          case 'REQUEST_APP_VERSION':
            sendMessage({
              type: 'APP_VERSION',
              payload: { version: Constants.expoConfig?.version ?? 'unknown' },
            });
            break;

          default:
            reportUnknownBridgeMessage(type, 'home');
        }
      } catch {
        // 파싱 실패 무시
      }
    },
    [subscribedClubIds, toggleSubscribe, sendMessage, sendSubscribeState, router],
  );

  const handleLoadEnd = useCallback(() => {
    console.log('[StartupTiming] homeWebViewLoadEnd', Date.now());
    if (loadFailedRef.current) {
      return;
    }

    markReady();
    setLoaded(true);
  }, [markReady]);

  const failLoad = useCallback(
    (error: HomeWebViewLoadError) => {
      loadFailedRef.current = true;
      markFailed();
      onError(error);
    },
    [markFailed, onError],
  );

  const handleError = useCallback(
    ({ nativeEvent }: WebViewErrorEvent) => {
      failLoad({
        type: 'load',
        code: nativeEvent.code,
        domain: nativeEvent.domain,
        description: nativeEvent.description,
      });
    },
    [failLoad],
  );

  const handleHttpError = useCallback(
    ({ nativeEvent }: WebViewHttpErrorEvent) => {
      failLoad({
        type: 'http',
        statusCode: nativeEvent.statusCode,
        description: nativeEvent.description,
      });
    },
    [failLoad],
  );

  const handleNavigationStateChange = useCallback(
    (navState: WebViewNavigation) => {
      canGoBackRef.current = navState.canGoBack;
    },
    [],
  );

  const handleShouldStartLoadWithRequest = useCallback(
    (request: ShouldStartLoadRequest) => {
      // origin 을 문자열 prefix 로 판정하면 moadong.com.evil.com 이 내부로 통과한다.
      // 그 페이지가 이 웹뷰에 뜨면 window.ReactNativeWebView.postMessage 로 브리지를
      // 그대로 쓸 수 있다(SUBSCRIBE_TOGGLE, OPEN_EXTERNAL_URL 등). 파싱해서 비교한다.
      if (request.url.startsWith('http') && !isWebViewOrigin(request.url)) {
        // iOS: navigationType === 'click' 은 사용자가 직접 링크를 탭한 경우만 해당
        //      초기 로드·서버 리다이렉트는 'other' 이므로 인터셉트하지 않음
        // Android: navigationType이 항상 'other'이므로 loaded 상태로 구분
        const isUserInitiated = Platform.OS === 'ios'
          ? request.navigationType === 'click'
          : loaded;
        if (isUserInitiated) {
          // 외부 사이트는 OS 브라우저로 넘긴다. 앱 화면(WebView)에 띄우면 모아동 헤더가
          // 붙어 어디인지 구분이 안 되고, 앱 프로세스 안이라 그 페이지가
          // window.ReactNativeWebView 로 브리지를 쓸 수 있다.
          // 배너·동아리 SNS·OPEN_EXTERNAL_URL 이 이미 같은 방식이다.
          WebBrowser.openBrowserAsync(request.url, {
            presentationStyle: WebBrowser.WebBrowserPresentationStyle.AUTOMATIC,
          }).catch((error) => {
            console.warn('[HomeWebView] 외부 링크 열기 실패:', request.url, error);
          });
          return false;
        }
        return true;
      }
      return true;
    },
    [loaded],
  );

  // Android 하드웨어 뒤로가기: 웹뷰 히스토리가 있으면 웹뷰 back, 없으면 기본 동작(종료)
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (canGoBackRef.current) {
          webViewRef.current?.goBack();
          return true;
        }
        return false;
      },
    );
    return () => subscription.remove();
  }, []);

  return (
    <Container style={{ paddingTop: insets.top }}>
      {!loaded && (
        <LoadingOverlay>
          <ActivityIndicator size='large' color='#FF5414' />
        </LoadingOverlay>
      )}
      {url && (
        <WebView
          ref={webViewRef}
          style={{ flex: 1 }}
          source={{ uri: url }}
          applicationNameForUserAgent={APPLICATION_NAME}
          injectedJavaScriptBeforeContentLoaded={injectedToken}
          onMessage={handleMessage}
          onLoadEnd={handleLoadEnd}
          onNavigationStateChange={handleNavigationStateChange}
          onShouldStartLoadWithRequest={handleShouldStartLoadWithRequest}
          onError={handleError}
          onHttpError={handleHttpError}
          javaScriptEnabled
          domStorageEnabled
          // Android 기본값(true)이면 target=_blank 가 onCreateWindow 로 가는데,
          // onOpenWindow 핸들러가 없으면 화면에 붙지 않는 WebView 로 빨려들어가 링크가 죽는다.
          // false 로 두면 같은 요청이 onShouldStartLoadWithRequest 를 타 iOS 와 같은 경로가 된다.
          setSupportMultipleWindows={false}
          pullToRefreshEnabled
          allowsBackForwardNavigationGestures
        />
      )}
    </Container>
  );
}

const Container = styled(View)`
  flex: 1;
  background-color: #fff;
`;

const LoadingOverlay = styled(View)`
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  justify-content: center;
  align-items: center;
  background-color: #fff;
  z-index: 10;
`;
