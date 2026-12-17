import type { Meta, StoryObj } from '@storybook/react-vite';
import { View } from 'react-native';
import { usePalette } from '@/shared/ui/theme/use-palette';
import { styles } from './chat-view-styles';
import { ComposerPrimaryAction } from './composer-primary-action';

function Example(props: Parameters<typeof ComposerPrimaryAction>[0]) {
  const palette = usePalette();
  return <View style={[styles.composerCard, {
    borderColor: palette.border, backgroundColor: palette.surface, alignItems: 'flex-end', width: 184,
  }]}>
    <ComposerPrimaryAction {...props} />
  </View>;
}

const meta = {
  title: 'Chat/Composer primary action',
  component: Example,
  args: { action: 'send', disabled: false, onPress: () => undefined },
} satisfies Meta<typeof Example>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Send: Story = {};
export const EmptyDraft: Story = { args: { disabled: true } };
export const Stop: Story = { args: { action: 'stop' } };
export const Stopping: Story = { args: { action: 'stop', disabled: true, stopping: true } };
