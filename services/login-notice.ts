import AsyncStorage from '@react-native-async-storage/async-storage';

const ACKNOWLEDGED_KEY = '@student_login_notice_acknowledged';
export type LoginNotice = 'upgrade' | 'hint' | 'none';

export async function getLoginNotice(): Promise<LoginNotice> {
  try {
    // 첫 계정이 정해진 뒤에도 기기 등록이 늦어지면 구버전 토큰이 남아 있을 수 있다.
    const [acknowledged, owner, legacyToken] = await Promise.all([
      AsyncStorage.getItem(ACKNOWLEDGED_KEY),
      AsyncStorage.getItem('@migration_owner'),
      AsyncStorage.getItem('@access_token'),
    ]);
    if (acknowledged || owner) return 'none';
    return legacyToken ? 'upgrade' : 'hint';
  } catch {
    return 'none';
  }
}

export async function acknowledgeLoginNotice() {
  try {
    await AsyncStorage.setItem(ACKNOWLEDGED_KEY, '1');
  } catch {
    // 확인 기록을 저장할 수 없어도 안내는 닫고 로그인을 계속한다.
  }
}
