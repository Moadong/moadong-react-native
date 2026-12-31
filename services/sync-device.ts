export async function syncDevice(
  register: () => Promise<boolean>,
  load: () => Promise<string[]>,
  save: (clubs: string[]) => Promise<void>,
) {
  if (!(await register())) throw new Error('알림 설정을 복원하지 못했어요.');
  const clubs = await load();
  await save(clubs);
  return clubs;
}

export function applySelection(current: string[], clubId: string, enabled: boolean) {
  const next = new Set(current);
  if (enabled) next.add(clubId);
  else next.delete(clubId);
  return Array.from(next);
}

// 기기 토큰이 바뀌었다면 다른 사용자 레코드를 조회하지 않고, 이 설치에서 직접 선택한 항목만 다시 구독한다.
export async function recoverLocalChoices(
  current: string[],
  snapshot: string | null,
  write: (ids: string[]) => Promise<void>,
) {
  if (!snapshot) return false;
  let local: unknown;
  try {
    local = JSON.parse(snapshot);
  } catch {
    return false;
  }
  if (
    !Array.isArray(local) ||
    !local.length ||
    !local.every((id) => typeof id === 'string' && id.length > 0)
  ) {
    return false;
  }
  const merged = [...new Set([...current, ...local])];
  if (merged.length !== current.length) await write(merged);
  return true;
}

export async function claimLegacyToken(
  storage: {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
  },
  account: string | null,
) {
  if (!account) return null;
  const token = await storage.getItem('@access_token');
  if (!token) return null;
  const bound = await storage.getItem('@migration_owner');
  if (bound && bound !== account) return null;
  if (!bound) await storage.setItem('@migration_owner', account);
  return token;
}

export async function readPushToken(
  issue: () => Promise<string>,
  readApns?: () => Promise<string | null>,
): Promise<string | null> {
  // iOS에서는 APNs 등록과 FCM 발급 준비 시점이 다를 수 있다.
  try {
    if (readApns && !(await readApns())) return null;
    return await issue();
  } catch (error) {
    if (readApns && (error as { code?: string })?.code === 'messaging/unregistered') return null;
    throw error;
  }
}

export function shareInFlight<T>(pending: Map<string, Promise<T>>, key: string, run: () => Promise<T>) {
  const request = pending.get(key) ?? run().finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

export function createQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(run: () => Promise<T>): Promise<T> => {
    const result = tail.then(run);
    tail = result.catch(() => {});
    return result;
  };
}
