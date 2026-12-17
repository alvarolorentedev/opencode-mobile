import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { Spinner } from '@/shared/ui/spinner';
import { usePalette } from '@/shared/ui/theme/use-palette';
import { styles } from './chat-view-styles';

export function ComposerPrimaryAction({ action, disabled, stopping, onPress, testID }: {
  action: 'send' | 'shell' | 'stop';
  disabled: boolean;
  stopping?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const busy = action === 'stop' && Boolean(stopping);
  return <Button testID={testID} hitSlop={4}
    accessibilityLabel={t(action === 'shell' ? 'chat:composer.runShell' : action === 'stop' ? 'chat:composer.stopTask' : 'chat:composer.sendTask')}
    accessibilityState={{ disabled, busy }}
    disabled={disabled} onPress={onPress} variant="ghost" size="icon" style={styles.composerActionTarget}>
    <View testID="chat-primary-glyph-container" style={[styles.composerPrimaryGlyph, { backgroundColor: palette.tint }]}>
      {busy ? <Spinner size="small" color={palette.onTint} />
        : <Icon name={action === 'shell' ? 'console-line' : action === 'stop' ? 'stop' : 'arrow-up'} size={20} color={palette.onTint} />}
    </View>
  </Button>;
}
