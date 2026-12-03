import { DIAGNOSTIC_EVENT } from '@/constants/eventname';
import { useHomeWebViewPreloadContext } from '@/contexts/home-webview-preload-context';
import { useMixpanelTrack } from '@/hooks/use-mixpanel-track';
import { HomeWebViewLoadError, HomeWebViewScreen } from '@/ui/home/home-webview-screen';
import React, { Suspense, lazy, useCallback, useRef, useState } from 'react';

const LazyHomeScreen = lazy(() => import('@/ui/home/home-screen'));

const toFallbackProperties = (error: HomeWebViewLoadError) =>
  error.type === 'http'
    ? {
        error_type: error.type,
        http_status_code: error.statusCode,
        error_description: error.description,
      }
    : {
        error_type: error.type,
        error_code: error.code,
        // domain은 iOS에서만 온다. 없을 때 빈 값 세그먼트를 만들지 않도록 키째 뺀다.
        ...(error.domain ? { error_domain: error.domain } : {}),
        error_description: error.description,
      };

export default function Home() {
  const [webViewFailed, setWebViewFailed] = useState(false);
  const fallbackTrackedRef = useRef(false);
  const { markFailed } = useHomeWebViewPreloadContext();
  const trackEvent = useMixpanelTrack();

  const handleWebViewError = useCallback(
    (error: HomeWebViewLoadError) => {
      markFailed();
      setWebViewFailed(true);

      // 같은 로드 실패에 onHttpError·onError가 웹뷰가 내려가기 전에 연달아 올 수 있다.
      // 대체 화면 전환은 한 번이므로 첫 오류만 기록한다.
      if (fallbackTrackedRef.current) return;
      fallbackTrackedRef.current = true;
      trackEvent(DIAGNOSTIC_EVENT.HOME_WEBVIEW_FALLBACK_SHOWN, toFallbackProperties(error));
    },
    [markFailed, trackEvent],
  );

  if (webViewFailed) {
    return (
      <Suspense fallback={null}>
        <LazyHomeScreen />
      </Suspense>
    );
  }

  return <HomeWebViewScreen onError={handleWebViewError} />;
}
