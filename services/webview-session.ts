import type WebView from 'react-native-webview';
import { isWebViewOrigin } from '@/utils/webview';
import { refreshAccessToken } from './api';
import { session } from './auth-token-storage';
import { logoutDevice } from './fcm.service';
import { withdrawStudent } from './student-withdrawal';

export function handleSessionMessage(
  url: string,
  message: { type: string; requestId?: string; refresh?: boolean },
  webView: WebView | null,
) {
  if (!isWebViewOrigin(url)) return false;
  if (message.type === 'STUDENT_WITHDRAW') {
    void withdrawStudent();
    return true;
  }
  if (message.type === 'STUDENT_LOGOUT') {
    void logoutDevice();
    return true;
  }
  if (message.type !== 'STUDENT_SESSION') return false;
  const { requestId } = message;
  const previous = session.current();
  if (!previous || !webView || typeof requestId !== 'string' || requestId.length > 64) return true;
  const generation = session.generation();
  const respond = (token: string | null) => {
    if (generation !== session.generation()) return;
    // 응답 대기 중 외부 페이지로 이동할 수 있어 실제 주입 시점에도 오리진을 확인한다.
    webView.injectJavaScript(`(function(){
      if (location.origin !== new URL(${JSON.stringify(url)}).origin) return;
      window.dispatchEvent(new CustomEvent('moadong:session', {
        detail: ${JSON.stringify({ requestId, token })}
      }));
    })(); true;`);
  };
  if (message.refresh) void refreshAccessToken(previous.accessToken).then(respond, () => respond(null));
  else respond(previous.accessToken);
  return true;
}
