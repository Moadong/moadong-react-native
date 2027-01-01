import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { MoaText } from '@/components/moa-text';
import { LOGIN_EVENT } from '@/constants/eventname';
import { login, type Provider } from '@/services/auth-token.service';
import { trackLogin } from '@/utils/mixpanel';

const options = [
  { id: 'kakao', name: '카카오', backgroundColor: '#FEE500' },
  { id: 'google', name: 'Google', backgroundColor: '#FFFFFF' },
  { id: 'apple', name: 'Apple', backgroundColor: '#000000' },
] as const;

export function StudentLogin({ onSuccess }: { onSuccess: (isNewUser: boolean) => void }) {
  const [busy, setBusy] = useState<Provider | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    trackLogin(LOGIN_EVENT.VIEW);
  }, []);

  async function start(provider: Provider) {
    if (busy) return;
    setBusy(provider);
    setError(false);
    try {
      const result = await login(provider);
      trackLogin(result ? LOGIN_EVENT.SUCCESS : LOGIN_EVENT.CANCEL, provider);
      if (result) onSuccess(result.isNewUser);
    } catch {
      trackLogin(LOGIN_EVENT.FAILURE, provider);
      setError(true);
    } finally {
      setBusy(null);
    }
  }

  return (
    <View style={styles.page}>
      <Image source={require('@/assets/images/icon.png')} style={styles.logo} />
      <MoaText type="heading1" lightColor="#191919" darkColor="#191919">
        모아동
      </MoaText>
      <MoaText lightColor="#555" darkColor="#555">
        로그인하고 부경대학교 동아리를 만나보세요.
      </MoaText>
      <View style={styles.buttons}>
        {options.map(({ id, name, backgroundColor }) => (
          <Pressable
            key={id}
            accessibilityRole="button"
            disabled={busy !== null}
            onPress={() => start(id)}
            style={({ pressed }) => [
              styles.button,
              { backgroundColor, borderWidth: id === 'google' ? 1 : 0, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <MoaText type="body1SemiBold" style={{ color: id === 'apple' ? 'white' : 'black' }}>
              {busy === id ? '로그인 중…' : name + '로 계속하기'}
            </MoaText>
          </Pressable>
        ))}
        {error && (
          <MoaText accessibilityRole="alert" style={{ color: '#BD3224' }}>
            로그인하지 못했어요. 다시 시도해 주세요.
          </MoaText>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#fff',
    paddingHorizontal: 24,
    gap: 8,
  },
  logo: { width: 76, height: 76, borderRadius: 18, marginBottom: 12 },
  buttons: { marginTop: 42, width: '100%', maxWidth: 400, gap: 12 },
  button: { borderRadius: 12, paddingVertical: 16, alignItems: 'center', borderColor: '#dedede' },
});
