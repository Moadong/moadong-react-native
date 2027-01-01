import { Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import Letter from '@/assets/icons/login-letter.svg';
import { MoaText } from '@/components/moa-text';
import { BorderRadius, MainColors, Spacing } from '@/constants/theme';

export function LoginUpgradeDialog({ onDismiss }: { onDismiss: () => void }) {
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 360;
  const lineBreak = fontScale > 1 ? ' ' : '\n';
  const bodyStyle = [styles.body, compact && styles.compactBody];

  return (
    <Modal transparent animationType="fade" onRequestClose={onDismiss} statusBarTranslucent>
      <SafeAreaView style={styles.overlay}>
        <View
          style={[styles.card, compact && styles.compactCard, fontScale > 1 && styles.largeTextCard]}
          accessibilityViewIsModal
        >
          <ScrollView contentContainerStyle={[styles.letter, compact && styles.compactLetter]} bounces={false}>
            <Letter style={styles.icon} height={compact ? 50 : 68} />
            <MoaText type={compact ? 'title3' : 'title2'} accessibilityRole="header" style={styles.title}>
              모아동이 새롭게 바뀌고 있어요
            </MoaText>
            <MoaText style={bodyStyle} lineBreakStrategyIOS="hangul-word" textBreakStrategy="balanced">그동안 모아동을 아껴 주셔서 감사해요.</MoaText>
            <MoaText style={bodyStyle} lineBreakStrategyIOS="hangul-word" textBreakStrategy="balanced">
              한 분 한 분의 관심사에 맞는 기능을{lineBreak}선보이려고 소셜 로그인을 도입했어요.
            </MoaText>
            <MoaText style={bodyStyle} lineBreakStrategyIOS="hangul-word" textBreakStrategy="balanced">
              학번, 학과, 실명 없이 로그인하고{lineBreak}닉네임으로 편하게 이용할 수 있어요.
            </MoaText>
            <MoaText style={bodyStyle} lineBreakStrategyIOS="hangul-word" textBreakStrategy="balanced">
              홈과 동아리 상세 화면도 다듬고 있어요.{lineBreak}더 편리한 모아동으로 보답할게요!
            </MoaText>
            <MoaText type="body1SemiBold" style={styles.signature}>모아동 팀 드림</MoaText>
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            onPress={onDismiss}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          >
            <MoaText type="body1SemiBold" style={styles.label}>확인했어요</MoaText>
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.md,
    backgroundColor: 'rgba(20, 16, 14, 0.48)',
  },
  card: {
    width: '100%',
    maxWidth: 368,
    maxHeight: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: BorderRadius.xl,
    padding: Spacing.lg,
  },
  compactCard: { padding: 20 },
  largeTextCard: { paddingHorizontal: Spacing.md },
  letter: { gap: 14, paddingBottom: Spacing.sm },
  compactLetter: { gap: 10 },
  icon: { alignSelf: 'center' },
  title: { textAlign: 'center', color: '#191919', marginBottom: Spacing.xs },
  body: { fontSize: 15, lineHeight: 23, color: '#414141', letterSpacing: -0.2 },
  compactBody: { fontSize: 14, lineHeight: 21 },
  signature: { fontSize: 15, color: '#333333', textAlign: 'right' },
  button: {
    marginTop: Spacing.md,
    minHeight: 50,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: BorderRadius.md,
    backgroundColor: MainColors.main,
  },
  pressed: { opacity: 0.8 },
  label: { color: '#FFFFFF' },
});
