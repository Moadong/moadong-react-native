import { useEffect, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { openBrowserAsync } from 'expo-web-browser';
import AppleIcon from '@/assets/icons/login-apple.svg';
import GoogleIcon from '@/assets/icons/login-google.svg';
import KakaoIcon from '@/assets/icons/login-kakao.svg';
import Wordmark from '@/assets/icons/moadong-wordmark.svg';
import { LoginUpgradeDialog } from '@/components/login-upgrade-dialog';
import { MoaText } from '@/components/moa-text';
import { LOGIN_EVENT } from '@/constants/eventname';
import { BorderRadius, Spacing } from '@/constants/theme';
import { login, type Provider } from '@/services/auth-token.service';
import { acknowledgeLoginNotice, getLoginNotice, type LoginNotice } from '@/services/login-notice';
import { canonicalWebUrl } from '@/services/student-links';
import { trackLogin } from '@/utils/mixpanel';

const options = [
  { id: 'kakao', label: '카카오로 로그인하기', Icon: KakaoIcon, backgroundColor: '#FEE500', color: '#191919' },
  { id: 'google', label: '구글로 로그인하기', Icon: GoogleIcon, backgroundColor: '#FFFFFF', color: '#3A3A3A' },
  { id: 'apple', label: 'Apple로 로그인하기', Icon: AppleIcon, backgroundColor: '#111111', color: '#FFFFFF' },
] as const;

async function openPrivacyPolicy() {
  try {
    const origin = canonicalWebUrl(process.env.EXPO_PUBLIC_WEBVIEW_URL);
    await openBrowserAsync(new URL('/privacy-policy', origin).href);
  } catch {
    Alert.alert('개인정보 처리방침을 열지 못했어요', '잠시 후 다시 시도해 주세요.');
  }
}

export function StudentLogin({ onSuccess }: { onSuccess: (isNewUser: boolean) => void }) {
  const { width } = useWindowDimensions();
  const [busy, setBusy] = useState<Provider | null>(null);
  const [error, setError] = useState(false);
  const [notice, setNotice] = useState<LoginNotice | null>(null);

  useEffect(() => {
    trackLogin(LOGIN_EVENT.VIEW);
    void getLoginNotice().then(setNotice);
  }, []);

  function dismissNotice() {
    setNotice('none');
    void acknowledgeLoginNotice();
  }

  async function start(provider: Provider) {
    if (busy) return;
    setBusy(provider);
    setError(false);
    try {
      const result = await login(provider);
      trackLogin(result ? LOGIN_EVENT.SUCCESS : LOGIN_EVENT.CANCEL, provider, result?.isNewUser);
      if (result) onSuccess(result.isNewUser);
    } catch {
      trackLogin(LOGIN_EVENT.FAILURE, provider);
      setError(true);
    } finally {
      setBusy(null);
    }
  }

  const disabled = busy !== null || notice === null || notice === 'upgrade';

  return (
    <SafeAreaView style={styles.page}>
      <ScrollView contentContainerStyle={styles.content} bounces={false}>
        <View style={styles.brand}>
          <Wordmark width={Math.min(259, width - 40)} height={55} accessibilityLabel="모아동" accessible />
          <MoaText type="title3" style={styles.subtitle}>부경대학교의 모든 동아리를 한눈에</MoaText>
        </View>
        {error && (
          <MoaText accessibilityRole="alert" style={styles.error}>
            로그인하지 못했어요. 다시 시도해 주세요.
          </MoaText>
        )}
        {notice === 'hint' && (
          <View style={styles.bubble}>
            <MoaText
              type="caption1Medium"
              style={[styles.hint, { fontSize: Math.min(12, Math.max(9, width * 0.032)) }]}
            >
              관심 동아리를 구독하고 알림을 받아보세요
            </MoaText>
            <View style={styles.tail} />
          </View>
        )}
        <View style={styles.buttons}>
          {options.map(({ id, label, Icon, backgroundColor, color }) => (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityState={{ busy: busy === id, disabled }}
              disabled={disabled}
              onPress={() => start(id)}
              style={({ pressed }) => [
                styles.button,
                { backgroundColor, opacity: pressed ? 0.7 : 1 },
                id === 'google' && styles.googleBorder,
              ]}
            >
              <View style={styles.icon} accessible={false}>
                <Icon />
              </View>
              <MoaText type="body1SemiBold" style={[styles.label, { color }]}>
                {busy === id ? '로그인 중…' : label}
              </MoaText>
            </Pressable>
          ))}
        </View>
        <Pressable accessibilityRole="link" onPress={openPrivacyPolicy} disabled={busy !== null} style={styles.policy}>
          <MoaText type="caption1Medium" style={styles.policyLabel}>개인정보 처리방침</MoaText>
        </Pressable>
      </ScrollView>
      {notice === 'upgrade' && <LoginUpgradeDialog onDismiss={dismissNotice} />}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#FFFFFF' },
  content: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 20, paddingBottom: Spacing.xs },
  policy: { minHeight: 48, justifyContent: 'center', paddingHorizontal: Spacing.md },
  policyLabel: { color: '#595959', textDecorationLine: 'underline' },
  brand: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    marginBottom: Spacing.xxl,
  },
  subtitle: { color: '#3A3A3A', textAlign: 'center' },
  error: { color: '#B42318', marginBottom: Spacing.md, textAlign: 'center' },
  bubble: {
    width: '77%',
    maxWidth: 252,
    minHeight: 40,
    paddingHorizontal: Spacing.xs,
    paddingVertical: Spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
    backgroundColor: '#FFFFFF',
    borderRadius: BorderRadius.full,
    borderWidth: 1,
    borderColor: '#EBEBEB',
    boxShadow: '0 0 8px rgba(0, 0, 0, 0.1)',
  },
  hint: {
    color: '#111111',
    textAlign: 'center',
    letterSpacing: Platform.OS === 'android' ? -0.3 : 0,
  },
  tail: {
    position: 'absolute',
    bottom: -7,
    width: 13,
    height: 13,
    transform: [{ rotate: '45deg' }],
    backgroundColor: '#FFFFFF',
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#EBEBEB',
  },
  buttons: { width: '100%', maxWidth: 460, gap: 12 },
  button: {
    minHeight: 48,
    paddingHorizontal: 48,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleBorder: { borderWidth: 1, borderColor: '#DCDCDC' },
  icon: { position: 'absolute', left: 0, width: 48, alignItems: 'center' },
  label: { fontSize: 15, lineHeight: 18, textAlign: 'center' },
});
