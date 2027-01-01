import { Alert } from 'react-native';
import { authApi, StaleDeleteAcknowledgement } from './api';
import { getJwtSubject, session } from './auth-token-storage';
import { withAppTicket, type Provider } from './auth-token.service';
import { resetDevice } from './fcm.service';
import { clearWithdrawnSubscriptions } from './subscription.service';

const accountPath = '/api/student/account';
const providers = { apple: 'Apple', kakao: '카카오', google: 'Google' };
let withdrawing = false;

function confirmWithdrawal(nickname: string, provider: Provider) {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      `${nickname}님, 모아동을 탈퇴할까요?`,
      `가입한 ${providers[provider]} 계정으로 본인 확인을 마치면 계정과 알림 구독, 피드백이 즉시 삭제되고 복구할 수 없어요. 동아리에 제출한 지원서는 남아요.`,
      [
        { text: '취소', style: 'cancel', onPress: () => resolve(false) },
        { text: '인증 후 탈퇴', style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

export async function withdrawStudent() {
  const subject = getJwtSubject(session.current()?.accessToken ?? '');
  if (!subject || withdrawing) return;
  withdrawing = true;
  const generation = session.generation();
  try {
    const { data } = await authApi.get<{ data: { provider: Provider; nickname: string } }>(accountPath);
    if (generation !== session.generation()) return;
    if (!Object.prototype.hasOwnProperty.call(providers, data.provider) || !data.nickname?.trim()) {
      throw new Error('계정 정보 오류');
    }
    if (!(await confirmWithdrawal(data.nickname, data.provider)) || generation !== session.generation()) return;

    const deleted = await withAppTicket(data.provider, async (proof) => {
      try {
        const response = await authApi.delete<{ data: string }>(accountPath, { data: proof });
        if (response.data !== 'ok') throw new Error('탈퇴 응답 오류');
      } catch (error) {
        if (!(error instanceof StaleDeleteAcknowledgement)) throw error;
      }
      return true;
    });
    if (!deleted) return;

    const cleanup = [clearWithdrawnSubscriptions(subject)];
    if (generation === session.generation()) {
      // 서버가 세션과 기기 연결을 이미 삭제했으므로 로그아웃 요청은 보내지 않는다.
      cleanup.push(session.set(null), resetDevice());
      Alert.alert('회원 탈퇴가 완료됐어요.');
    }
    if ((await Promise.allSettled(cleanup)).some((result) => result.status === 'rejected')) {
      console.warn('회원 탈퇴 후 기기 정보 일부를 정리하지 못했습니다.');
    }
  } catch (error) {
    if (generation !== session.generation()) return;
    Alert.alert(
      '회원 탈퇴를 완료하지 못했어요.',
      (error as { status?: number } | null)?.status === 400
        ? '가입할 때 사용한 소셜 계정으로 다시 인증해 주세요.'
        : '잠시 후 다시 시도해 주세요.',
    );
  } finally {
    withdrawing = false;
  }
}
