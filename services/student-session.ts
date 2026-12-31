export type Credentials = { accessToken: string; refreshToken: string };

export function readTicket(url: string, expectedState: string) {
  if (!url.startsWith('moadongapp://auth?')) return null;
  const params = new URLSearchParams(url.slice(url.indexOf('?') + 1));
  if (params.get('state') !== expectedState) return null;
  if (params.get('error') === 'failed') throw new Error('로그인에 실패했습니다.');
  if (params.has('error')) return null;
  return params.get('ticket');
}

export function createSession(save: (value: Credentials | null) => Promise<void>) {
  let current: Credentials | null = null;
  let writes = Promise.resolve();
  let inFlight: { source: Credentials; promise: Promise<string>; rotated: Promise<Credentials> } | undefined;
  let generation = 0;
  const listeners = new Set<() => void>();

  async function set(value: Credentials | null, rotated = false) {
    if (!rotated) generation++;
    current = value;
    if (!value) listeners.forEach((listener) => listener());
    const write = writes.then(() => save(value));
    writes = write.catch(() => {});
    try {
      await write;
    } catch (error) {
      if (value && current === value) {
        current = null;
        generation++;
        listeners.forEach((listener) => listener());
      }
      throw error;
    }
  }

  async function refresh(previous: string, rotate: (refreshToken: string) => Promise<Credentials>) {
    const source = current;
    if (!source) throw new Error('로그인이 필요합니다.');
    if (source.accessToken !== previous) return source.accessToken;
    if (inFlight?.source === source) return inFlight.promise;
    const rotated = rotate(source.refreshToken);
    const promise = rotated
      .then(async (next) => {
        if (source !== current) throw new Error('세션이 변경되었습니다.');
        await set(next, true);
        if (current !== next) throw new Error('세션이 변경되었습니다.');
        return next.accessToken;
      })
      .finally(() => {
        if (inFlight?.source === source) inFlight = undefined;
      });
    inFlight = { source, promise, rotated };
    return promise;
  }

  return {
    current: () => current,
    generation: () => generation,
    set,
    refresh,
    async end() {
      const previous = current;
      const rotation = inFlight?.source === previous ? inFlight?.rotated : undefined;
      // 저장소 삭제가 실패해도 서버의 갱신 토큰은 폐기해야 한다. 남은 값은 다음 실행의 갱신에서 거절된다.
      await set(null).catch((error) => console.error('로그인 정보 삭제 실패:', error));
      return rotation ? rotation.catch(() => previous) : previous;
    },
    onLogout(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
