import type { Meta, StoryObj } from '@storybook/react-vite';

import { ApprovalModeSheet } from './approval-mode-sheet';

function Example(props: Partial<Parameters<typeof ApprovalModeSheet>[0]>) {
  return <ApprovalModeSheet
    autoApprove={false}
    hasSession
    unattendedState={{ active: false, modified: false }}
    unattendedAvailable
    onClose={() => {}}
    onSetAutoApprove={() => {}}
    onPrepareUnattended={() => new Promise(() => {})}
    onApplyUnattended={() => new Promise(() => {})}
    {...props}
  />;
}

const meta = { title: 'Chat/Approval mode sheet', component: Example } satisfies Meta<typeof Example>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Manual: Story = {};
export const AutoApprove: Story = { args: { autoApprove: true } };
export const Unattended: Story = { args: { unattendedState: { active: true, modified: false } } };
export const ChangedRules: Story = { args: { unattendedState: { active: false, modified: true, baseline: [] } } };
export const Unavailable: Story = { args: { unattendedAvailable: false, unavailableReason: 'unsupported' } };
