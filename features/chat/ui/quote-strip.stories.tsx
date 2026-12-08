import type { Meta, StoryObj } from '@storybook/react-vite';
import { QuoteStrip } from './quote-strip';

const meta = {
  title: 'Chat/Quote strip',
  component: QuoteStrip,
  args: {
    quotes: [
      { id: 'q1', text: 'The server queues the move at the next delivery boundary.' },
      { id: 'q2', text: 'A repeated move can queue another move.', comment: 'Keep this in mind.' },
    ],
  },
} satisfies Meta<typeof QuoteStrip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Removable: Story = { args: { onRemove: () => undefined } };
