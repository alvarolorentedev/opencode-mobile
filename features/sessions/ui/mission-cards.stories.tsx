import type { Meta, StoryObj } from '@storybook/react-vite';
import { View } from 'react-native';
import { MissionSessionRow, MissionSummary } from '@/features/sessions/ui/mission-cards';
import { MissionActivityChart } from '@/features/sessions/ui/mission-activity-chart';
import { MissionUsageCard } from '@/features/sessions/ui/mission-usage';
import { MissionContributionChart } from '@/features/sessions/ui/mission-contribution-chart';
import type { MissionRow } from '@/features/sessions/model/mission-control';
import { MissionReviewSheet } from '@/features/sessions/ui/mission-review-sheet';
import { missionStatsBuckets } from '@/features/sessions/model/mission-stats';

const row: MissionRow = {
  key: 'billing', target: { connectionId: 'studio', projectPath: '/billing/fix-sync', sessionId: 'billing' },
  title: 'Fix billing sync', server: 'Studio', project: 'Billing', projectKey: 'studio/billing', worktree: 'fix-sync',
  updatedAt: Date.now() - 120_000, status: 'attention', permission: true, question: true, retrying: false, stale: false,
  unread: true, archived: false,
};

const meta = { title: 'Sessions/Mission Control', component: MissionSessionRow, args: { row, onOpen: () => undefined },
  decorators: [(Story) => <View className="w-80 bg-background p-3"><Story /></View>] } satisfies Meta<typeof MissionSessionRow>;
export default meta;
type Story = StoryObj<typeof meta>;

export const NeedsAttention: Story = {};
export const LastKnown: Story = { args: { row: { ...row, status: 'unknown', stale: true, permission: false, question: false }, error: true } };
const counts = { attention: 2, running: 3, failed: 1, completed: 4, automations: 2 };
const summaryActions = { onOpen: () => undefined, onOpenAutomations: () => undefined };
export const Counts: Story = { render: () => <View style={{ width: 361 }}><MissionSummary counts={counts} {...summaryActions} /></View> };
export const CompactCounts: Story = { render: () => <View style={{ width: 288 }}><MissionSummary
  counts={{ ...counts, running: '—', completed: 2400, automations: 0 }} {...summaryActions} /></View> };
const chart = { hours: 24 as const, buckets: missionStatsBuckets(24, Date.now()), total: 4, loading: false, onRangeChange: () => undefined };
export const Activity: Story = { render: () => <MissionActivityChart {...chart} checked={4} series={{
  total: { conversations: 12, tokens: 128_400, cost: 0.12 },
  buckets: [8_400, 18_000, 12_000, 24_000, 36_000, 30_000].map((tokens) => ({ conversations: 4, tokens, cost: 0.02 })),
}} /> };
export const ActivityLoading: Story = { render: () => <MissionActivityChart {...chart} checked={0} loading /> };
export const ActivityUnavailable: Story = { render: () => <MissionActivityChart {...chart} checked={0} /> };
export const FailedReview: Story = { render: () => <MissionReviewSheet visible title="Failed" rows={[{
  ...row, status: 'failed', permission: false, question: false, idle: Date.now() - 8 * 60_000,
}]} servers={[{
  id: 'studio', name: 'Studio', revision: 1, phase: 'ready', requests: 0, markViewed: async () => true,
} as never]} incomplete={false} onOpen={async () => true} onClose={() => undefined} /> };
const end = Date.now();
const contributions = Array.from({ length: 30 }, (_, index) => ({
  date: new Date(end - (29 - index) * 86_400_000).toISOString().slice(0, 10),
  steps: index % 4 === 0 ? 0 : (index * 7) % 18,
}));
const contributionProps = { days: contributions, endDate: end, loading: false, unavailable: false, partial: false };
export const Contributions: Story = { render: () => <MissionContributionChart {...contributionProps} /> };
export const UsageLimits: Story = { render: () => <MissionUsageCard onOpen={() => undefined} go={{
  rolling: { percent: 42, limited: false, resetsAt: end },
  weekly: { percent: 100, limited: true, resetsAt: end },
  monthly: { percent: 44, limited: false, resetsAt: end },
}} /> };
export const ContributionsLoading: Story = { render: () => <MissionContributionChart {...contributionProps} loading /> };
export const ContributionsUnavailable: Story = { render: () => <MissionContributionChart {...contributionProps} unavailable /> };
