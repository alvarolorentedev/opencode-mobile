import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { View } from 'react-native';
import { usePalette } from '@/shared/ui/theme/use-palette';
import { ComposerCard, ComposerTextArea } from './composer-card';

function Example({ initial = '' }: { initial?: string }) {
  const palette = usePalette();
  const [draft, setDraft] = useState(initial);
  return <View style={{ width: '100%', maxWidth: 393, alignSelf: 'center', padding: 12 }}>
    <ComposerCard focused={Boolean(draft)} palette={palette}>
      <View style={{ paddingHorizontal: 9, minHeight: 48, justifyContent: 'center' }}>
        <ComposerTextArea editable focusRequest={0} onChangeText={setDraft}
          onSelectionChange={() => undefined} placeholder="Message OpenCode"
          placeholderTextColor={palette.muted} tint={palette.tint}
          style={{ color: palette.text }} value={draft} />
      </View>
    </ComposerCard>
  </View>;
}

const meta = { title: 'Chat/Composer card', component: Example } satisfies Meta<typeof Example>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {};
export const WithDraft: Story = { args: { initial: 'Review the latest changes.' } };
