import type { Meta, StoryObj } from '@storybook/react-vite';
import { getColors } from '@/shared/ui/theme/theme';
import { ClientMcpSection } from '@/features/client-mcp/ui/client-mcp-section';

const meta = {
  title: 'Settings/Client MCP',
  component: ClientMcpSection,
  args: {
    settings: { enabled: true, capabilities: { screenshot: true, speak: true, notify: false } },
    status: 'available',
    onChange: () => {},
    palette: getColors('light'),
  },
} satisfies Meta<typeof ClientMcpSection>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Available: Story = {};
export const Disabled: Story = { args: { settings: { enabled: false, capabilities: { screenshot: false, speak: false, notify: false } }, status: 'off' } };
export const Connecting: Story = { args: { status: 'connecting' } };
export const UnsupportedServer: Story = { args: { status: 'unsupported' } };
