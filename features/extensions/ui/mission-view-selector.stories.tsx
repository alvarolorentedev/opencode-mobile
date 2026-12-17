import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { View } from 'react-native';

import { MissionViewSelector } from '@/features/extensions/ui/mission-view-selector';

const plugins = [
  { id: 'tasks', label: 'Task queue' },
  { id: 'workflow', label: 'Workflow' },
  { id: 'builds', label: 'Build history and deployments' },
];
const meta = { title: 'Controls/Mission Views', component: MissionViewSelector,
  args: { plugins, onSelect: () => undefined } } satisfies Meta<typeof MissionViewSelector>;
export default meta;
type Story = StoryObj<typeof meta>;

function DiscoveredViewsExample({ initial }: { initial?: string }) {
  const [selected, select] = useState(initial);
  return <View className="w-80 bg-background">
    <MissionViewSelector plugins={plugins} selected={selected} onSelect={select} />
  </View>;
}

export const OverviewSelected: Story = { render: () => <DiscoveredViewsExample /> };
export const RestoredSelection: Story = { render: () => <DiscoveredViewsExample initial="builds" /> };
