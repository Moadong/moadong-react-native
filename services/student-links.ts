const content =
  /^\/(application|feedback|subscriptions|promotions|clubDetail|club|club-union|introduce|recruit|peace|game|runner|menu)([/?#]|$)/;
const host = 'https://www.moadong.com';

// moadong.com은 www로 리다이렉트된다. 최종 주소를 기준으로 삼아야 오리진 검사가 웹뷰 메시지를 막지 않는다.
export const canonicalWebUrl = (url: string | undefined) =>
  (url || host).replace(/\/$/, '').replace(/^https:\/\/moadong\.com$/, host);

export const isReceivedLetterPath = (path?: string) =>
  typeof path === 'string' && /^\/feedback\/letters\/[^/?#]+\/?(?:[?#].*)?$/.test(path);

export function pendingStudentPath(url: string) {
  const prefix = [host + '/', 'moadongapp:///', 'moadongapp://'].find((candidate) =>
    url.startsWith(candidate),
  );
  if (!prefix) return null;
  const path = '/' + url.slice(prefix.length);
  if (path.includes('\\') || path.includes('..')) return null;
  if (/^\/(club|clubDetail)\/[^/?#]+([?#].*)?$/.test(path)) return path;
  if (path.startsWith('/webview/')) {
    const params = new URLSearchParams(path.split('?')[1] ?? '');
    const target = params.get('path');
    if (target !== null && (!content.test(target) || target.includes('\\') || target.includes('..')))
      return null;
    return path;
  }
  if (!content.test(path)) return null;
  return '/webview/internal?path=' + encodeURIComponent(path);
}
