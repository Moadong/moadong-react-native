const content =
  /^\/(application|feedback|subscriptions|promotions|clubDetail|club|club-union|introduce|recruit|peace|game|runner|menu)(\/|$)/;
const host = 'https://www.moadong.com';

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
