import type { Meta, StoryObj } from '@storybook/react-vite';

import { ApprovalModeSheet } from './approval-mode-sheet';

function Example(props: Partial<Parameters<typeof ApprovalModeSheet>[0]>) {
  return <ApprovalModeSheet
    mode="manual"
    unattendedAvailable
    onClose={() => {}}
    onChangeMode={async () => {}}
    {...props}
  />;
}

const meta = { title: 'Chat/Approval mode sheet', component: Example } satisfies Meta<typeof Example>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Manual: Story = {};
export const AutoApprove: Story = { args: { mode: 'auto' } };
export const Unattended: Story = { args: { mode: 'unattended' } };
export const Unavailable: Story = { args: { unattendedAvailable: false } };
