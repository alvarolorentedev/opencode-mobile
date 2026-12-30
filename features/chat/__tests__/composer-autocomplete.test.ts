// @vitest-environment happy-dom

import { act, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { AgentOption } from '@/shared/contracts/model-options';
import type { PromptContextItem } from '@/shared/protocol/opencode/prompt-inbox';
import type { Command } from '@/shared/protocol/opencode/types';
import { renderHook } from '../../../tests/helpers/render-hook';
import { useComposerAutocomplete } from '../ui/use-composer-autocomplete';

const commands: Command[] = [
  { name: 'review', description: 'Review code' },
  { name: 'release', description: 'Prepare a release' },
];
const otherCommands: Command[] = [{ name: 'deploy', description: 'Deploy the app' }];
const agents: AgentOption[] = [
  { id: 'general', label: 'General', mode: 'subagent', description: 'Delegate a focused task.' },
  { id: 'hidden', label: 'Hidden', mode: 'subagent', hidden: true },
];

type Props = {
  initialDraft?: string;
  enabled?: boolean;
  commands?: Command[];
  builtinCommands?: Command[];
  agents?: AgentOption[];
  onDraftEdit?: () => void;
};

function mount(overrides: Props = {}) {
  const changes: string[] = [];
  const runtime = renderHook((props: Props) => {
    const [draft, setDraft] = useState(props.initialDraft ?? '');
    const [context, setContext] = useState<PromptContextItem[]>([]);
    const autocomplete = useComposerAutocomplete({
      draft,
      enabled: props.enabled ?? true,
      commands: props.commands ?? commands,
      builtinCommands: props.builtinCommands,
      agents: props.agents ?? agents,
      skills: [],
      references: [],
      sessions: [],
      searchFiles: async () => [],
      setDraft: (value) => { changes.push(value); setDraft(value); },
      onDraftEdit: props.onDraftEdit,
      onContextChange: (updater) => setContext(updater),
    });
    return { ...autocomplete, draft, context };
  }, overrides);
  return { runtime, changes };
}

describe('composer autocomplete controller', () => {
  it('filters slash commands as the user types and inserts the selected command', () => {
    const h = mount();
    act(() => { h.runtime.result.current.onDraftChange('/re'); });
    expect(h.runtime.result.current.suggestions).toEqual([{
      kind: 'command',
      items: [
        expect.objectContaining({ label: '/review' }),
        expect.objectContaining({ label: '/release' }),
      ],
    }]);
    act(() => { h.runtime.result.current.onSuggestionSelect(h.runtime.result.current.suggestions[0].items[0]); });
    expect(h.runtime.result.current.draft).toBe('/review ');
    expect(h.runtime.result.current.focusRequest).toBe(1);
    expect(h.runtime.result.current.suggestionsActive).toBe(false);
    h.runtime.unmount();
  });

  it('keeps session-only built-ins out of New Chat while preserving them for existing sessions', () => {
    const builtins: Command[] = [{ name: 'compact', description: 'Compact this conversation' }];
    const draft = mount();
    act(() => { draft.runtime.result.current.onDraftChange('/com'); });
    expect(draft.runtime.result.current.suggestions).toEqual([]);
    const existing = mount({ builtinCommands: builtins });
    act(() => { existing.runtime.result.current.onDraftChange('/com'); });
    expect(existing.runtime.result.current.suggestions[0].items).toEqual([
      expect.objectContaining({ label: '/compact' }),
    ]);
    draft.runtime.unmount();
    existing.runtime.unmount();
  });

  it('tracks selected @ mentions and drops them when edited out of the draft', () => {
    const h = mount();
    act(() => { h.runtime.result.current.onDraftChange('@gen'); });
    expect(h.runtime.result.current.suggestions[0].items[0]).toMatchObject({
      label: '@general', context: { kind: 'agent', name: 'general', token: '@general' },
    });
    act(() => { h.runtime.result.current.onSuggestionSelect(h.runtime.result.current.suggestions[0].items[0]); });
    expect(h.runtime.result.current.draft).toBe('@general ');
    expect(h.runtime.result.current.context).toEqual([{ kind: 'agent', name: 'general', token: '@general' }]);
    act(() => { h.runtime.result.current.onDraftChange('plain prompt'); });
    expect(h.runtime.result.current.context).toEqual([]);
    h.runtime.unmount();
  });

  it('replaces suggestions immediately when switching to another destination', () => {
    const h = mount();
    act(() => { h.runtime.result.current.onDraftChange('/re'); });
    expect(h.runtime.result.current.suggestions[0].items.every((item) => item.label.startsWith('/re'))).toBe(true);
    h.runtime.rerender({
      commands: otherCommands,
      builtinCommands: undefined,
      agents,
      onDraftEdit: undefined,
    });
    expect(h.runtime.result.current.suggestions).toEqual([]);
    act(() => { h.runtime.result.current.onDraftChange('/de'); });
    expect(h.runtime.result.current.suggestions[0].items).toEqual([
      expect.objectContaining({ label: '/deploy' }),
    ]);
    h.runtime.unmount();
  });

  it('runs the edit hook only for draft edits, not suggestion insertion', () => {
    const onDraftEdit = vi.fn();
    const h = mount({ onDraftEdit });
    act(() => { h.runtime.result.current.onDraftChange('/re'); });
    expect(onDraftEdit).toHaveBeenCalledOnce();
    act(() => { h.runtime.result.current.onSuggestionSelect(h.runtime.result.current.suggestions[0].items[0]); });
    expect(onDraftEdit).toHaveBeenCalledOnce();
    h.runtime.unmount();
  });
});
