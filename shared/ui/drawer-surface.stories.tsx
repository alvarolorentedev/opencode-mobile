import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { View } from 'react-native';

import { Button } from '@/shared/ui/button';
import { DrawerSurface } from '@/shared/ui/drawer-surface';
import { ListRow } from '@/shared/ui/list-row';
import { OverlaySheet } from '@/shared/ui/overlay-sheet';
import { Text } from '@/shared/ui/text';

function Surfaces() {
  const [drawer, setDrawer] = useState(false);
  const [sheet, setSheet] = useState(false);
  return <View className="p-4 gap-3">
    <Button onPress={() => setDrawer(true)}><Text>Open drawer</Text></Button>
    <Button onPress={() => setSheet(true)}><Text>Open actions</Text></Button>
    <DrawerSurface visible={drawer} title="Conversations" onClose={() => setDrawer(false)}>
      <ListRow title="Conversations" description="Current workspace" onPress={() => setDrawer(false)} />
    </DrawerSurface>
    <OverlaySheet visible={sheet} variant="actions" title="Release checks" subtitle="Server · mobile · main" onClose={() => setSheet(false)}>
      <ListRow title="Files changed" onPress={() => setSheet(false)} />
      <ListRow title="Session usage" onPress={() => setSheet(false)} />
    </OverlaySheet>
  </View>;
}
const meta = { title: 'Controls/Drawer and action sheet', component: Surfaces } satisfies Meta<typeof Surfaces>;
export default meta;
export const Default: StoryObj<typeof meta> = {};
