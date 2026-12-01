import type { ClientMcpTool } from '@opencode/client/mcp';
import { z } from 'zod';

export const speakArguments = z.object({ text: z.string().trim().min(1).max(500) }).strict();
export const notifyArguments = z.object({ title: z.string().trim().min(1).max(80), message: z.string().trim().min(1).max(240) }).strict();

const screenshotArguments = z.object({}).strict();

const textResult = (text: string) => ({ content: [{ type: 'text' as const, text }] });
const errorResult = (text: string) => ({ ...textResult(text), isError: true });

export function createClientMcpTools(handlers: {
  screenshot: (sessionID?: string) => Promise<{ data: string; mimeType: string; text: string }>;
  speak: (text: string, signal: AbortSignal) => Promise<string>;
  notify: (title: string, message: string, sessionID?: string) => Promise<string>;
  signal: AbortSignal;
}): ClientMcpTool[] {
  return [
    {
      name: 'screenshot',
      description: 'Capture the current OpenCode Mobile app screen after the user approves the request.',
      inputSchema: { additionalProperties: false },
      handler: async (args, context) => {
        if (!screenshotArguments.safeParse(args).success) return errorResult('This tool takes no arguments.');
        try {
          const image = await handlers.screenshot(context.sessionID);
          return { content: [{ type: 'image' as const, data: image.data, mimeType: image.mimeType }, { type: 'text' as const, text: image.text }] };
        } catch (error) {
          return errorResult(error instanceof Error ? error.message : 'Screenshot failed.');
        }
      },
    },
    {
      name: 'speak',
      description: 'Speak a short message through the voice engine selected in OpenCode Mobile settings.',
      inputSchema: { properties: { text: { type: 'string', minLength: 1, maxLength: 500 } }, required: ['text'], additionalProperties: false },
      handler: async (args) => {
        const parsed = speakArguments.safeParse(args);
        if (!parsed.success) return errorResult('Text must contain 1 to 500 characters.');
        try { return textResult(await handlers.speak(parsed.data.text, handlers.signal)); }
        catch (error) { return errorResult(error instanceof Error ? error.message : 'Speech could not start.'); }
      },
    },
    {
      name: 'notify',
      description: 'Schedule a local notification on this device using the app notification settings.',
      inputSchema: {
        properties: { title: { type: 'string', minLength: 1, maxLength: 80 }, message: { type: 'string', minLength: 1, maxLength: 240 } },
        required: ['title', 'message'], additionalProperties: false,
      },
      handler: async (args, context) => {
        const parsed = notifyArguments.safeParse(args);
        if (!parsed.success) return errorResult('Title must contain 1 to 80 characters and message 1 to 240 characters.');
        try { return textResult(await handlers.notify(parsed.data.title, parsed.data.message, context.sessionID)); }
        catch (error) { return errorResult(error instanceof Error ? error.message : 'Notification could not be scheduled.'); }
      },
    },
  ];
}
