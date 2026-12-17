import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { View } from 'react-native';
import { NewChatDock } from './new-chat-dock';

function Example({ offline = false, initialDraft = '' }: { offline?: boolean; initialDraft?: string }) {
  const [draft, setDraft] = useState(initialDraft);
  const noop = () => undefined;
  return <View style={{ width: '100%', maxWidth: 393, alignSelf: 'center' }}>
    <NewChatDock draft={draft} onChange={setDraft} onSend={noop} canSend={!offline && Boolean(draft.trim())} busy={false}
      status={offline ? { message: 'Build server disconnected.', tone: 'warning' } : undefined}
      controls={[
        { id: 'server', title: 'Server', value: 'Build server', onPress: noop },
        { id: 'project', title: 'Project', value: 'opencode-mobile', onPress: noop },
        { id: 'workspace', title: 'Worktree', value: 'Main', onPress: noop },
      ]} />
  </View>;
}

const meta = { title: 'Chat/New chat dock', component: Example } satisfies Meta<typeof Example>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Empty: Story = {};
export const ReadyToSend: Story = { args: { initialDraft: 'Review the latest changes.' } };
export const Disconnected: Story = { args: { offline: true, initialDraft: 'Review the latest changes.' } };
