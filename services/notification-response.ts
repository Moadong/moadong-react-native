export function firstNotification(seen: Set<string>, id: string) {
  if (seen.has(id)) return false;
  seen.add(id);
  return true;
}

// 홈 로딩 중 발생한 임의의 경로 변경은 기존처럼 스플래시를 해제하지 않는다.
// 알림으로 연 상세 화면에 도착했다면 뒤에 가려진 홈 웹뷰를 기다릴 필요가 없다.
export function shouldWaitForHome(
  initialPath: string,
  currentPath: string,
  notificationPath: string | null,
) {
  return initialPath === '/' && currentPath !== notificationPath;
}
