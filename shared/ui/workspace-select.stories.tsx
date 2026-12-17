import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { View } from 'react-native';

import { WorkspaceSelect } from '@/shared/ui/workspace-select';

const options = [
  { value: 'all', label: 'All projects' },
  { value: 'mobile', label: 'OpenCode mobile and shared desktop tools' },
];
const meta = { title: 'Controls/Workspace Select', component: WorkspaceSelect,
  args: { title: 'All projects', options, onChange: () => undefined } } satisfies Meta<typeof WorkspaceSelect>;
export default meta;
type Story = StoryObj<typeof meta>;

function CompactExample() {
  const [project, selectProject] = useState('all');
  return <View className="w-72 flex-row gap-2 bg-background">
    <View className="min-w-0 flex-1">
      <WorkspaceSelect title="All servers" options={[{ value: 'build', label: 'Build server' }]}
        value="build" onChange={() => undefined} compact leadingIcon="server" />
    </View>
    <View className="min-w-0 flex-1">
      <WorkspaceSelect title="All projects" options={options} value={project} onChange={selectProject}
        compact leadingIcon="folder-outline" />
    </View>
  </View>;
}

export const CompactScope: Story = { render: () => <CompactExample /> };
