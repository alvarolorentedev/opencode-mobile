import type { Meta, StoryObj } from '@storybook/react-vite';
import { View } from 'react-native';

import { BackgroundWorkBar } from '@/features/sessions/ui/background-work';

const meta = {
  title: 'Sessions/Background Work',
  component: BackgroundWorkBar,
  decorators: [(Story) => <View className="w-96 bg-background"><Story /></View>],
} satisfies Meta<typeof BackgroundWorkBar>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Running: Story = { args: { running: 2, canMove: false, moving: false, onOpen: () => undefined, onMove: () => undefined } };
export const BlockingShell: Story = { args: { running: 0, canMove: true, moving: false, onOpen: () => undefined, onMove: () => undefined } };
export const Moving: Story = { args: { running: 0, canMove: true, moving: true, onOpen: () => undefined, onMove: () => undefined } };
export const MoveFailed: Story = { args: { running: 0, canMove: true, moving: false, error: 'failed', onOpen: () => undefined, onMove: () => undefined } };
