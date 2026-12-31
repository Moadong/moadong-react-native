import { resumeLogin } from './auth-token.service';
import { syncDevice } from './sync-device';
import { session, getJwtSubject } from './auth-token-storage';
import { getFcmToken, initializeFcm, sendFcmTokenToServer } from './fcm.service';
import { fetchSubscribedClubIdsByAccessToken, saveSubscribedClubIdsToStorage } from './subscription.service';
import { getOrCreateMixpanelSessionId } from '@/utils/mixpanel';

export type BootstrapTimings = Record<string, number>;

export interface BootstrapResult {
  accessToken: string;
  subject: string;
  sessionId: string;
  subscribedClubIds: string[];
  timings: BootstrapTimings;
}

async function registerFcmToken(): Promise<boolean> {
  await initializeFcm({ strict: false, promptForPermission: false });
  const fcmToken = await getFcmToken();
  // 알림 권한이 없거나 APNs를 사용할 수 없어도 계정의 기존 목록은 조회한다.
  return !fcmToken || sendFcmTokenToServer(fcmToken);
}

export async function runAppBootstrap(): Promise<BootstrapResult> {
  const timings: BootstrapTimings = {
    bootstrapStart: Date.now(),
  };

  const accessToken = await resumeLogin();
  timings.accessTokenReady = Date.now();

  const subject = getJwtSubject(accessToken);
  if (!subject) {
    throw new Error('JWT에서 식별 가능한 사용자 ID를 찾을 수 없습니다.');
  }

  const generation = session.generation();
  const subscribedClubIds = await syncDevice(
    registerFcmToken,
    fetchSubscribedClubIdsByAccessToken,
    async (ids) => {
      if (generation !== session.generation()) throw new Error('계정이 변경되었습니다.');
      await saveSubscribedClubIdsToStorage(ids);
    },
  );
  timings.subscriptionsReady = Date.now();
  const sessionId = await getOrCreateMixpanelSessionId();
  if (generation !== session.generation()) throw new Error('계정이 변경되었습니다.');
  timings.bootstrapEnd = Date.now();

  return {
    accessToken,
    subject,
    sessionId,
    subscribedClubIds,
    timings,
  };
}
