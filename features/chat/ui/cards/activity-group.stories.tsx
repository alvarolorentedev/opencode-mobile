import type { Meta, StoryObj } from '@storybook/react-vite';
import { View } from 'react-native';

import { ActivityGroupRow } from '@/features/chat/ui/cards/activity-group';
import { Colors } from '@/shared/ui/theme/theme';
import type { ActivityGroup } from '@/shared/presentation/transcript';

const group: ActivityGroup = {
  key: 'current-shell',
  kind: 'activity',
  items: [{
    id: 'message-1-0',
    kind: 'tool',
    tool: 'bash',
    command: 'pnpm test',
    label: 'Shell',
    body: '',
    status: 'running',
    shellID: 'shell-1',
  }],
  tools: [{ name: 'bash', count: 1 }],
  callCount: 1,
  status: 'running',
};

const meta = {
  title: 'Chat/Activity group',
  component: ActivityGroupRow,
  decorators: [(Story) => <View className="w-96 bg-background px-3"><Story /></View>],
} satisfies Meta<typeof ActivityGroupRow>;
export default meta;
type Story = StoryObj<typeof meta>;

const baseArgs = {
  expanded: false,
  fontSize: 16,
  group,
  onExpandedChange: () => undefined,
  palette: Colors.light,
};

export const BlockingShell: Story = {
  args: { ...baseArgs, backgroundAction: { busy: false, onPress: () => undefined } },
};

export const MovingToBackground: Story = {
  args: { ...baseArgs, backgroundAction: { busy: true, onPress: () => undefined } },
};

export const MoveFailed: Story = {
  args: { ...baseArgs, backgroundAction: { busy: false, error: 'failed', onPress: () => undefined } },
};
