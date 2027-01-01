import { pendingStudentPath } from '../services/student-links.ts';

// OAuth 응답은 시스템 브라우저가 처리한다. 라우터가 기존 진입 목적지를 덮어쓰지 않게 한다.
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  if (path.startsWith('moadongapp://auth?')) return initial ? '/' : '';
  if (path.startsWith('https://www.moadong.com/')) return pendingStudentPath(path) ?? '/';
  return path;
}
