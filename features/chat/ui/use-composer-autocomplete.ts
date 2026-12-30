import { useCallback, useState } from 'react';

import { replaceComposerTrigger } from '@/features/chat/model/composer';
import { useComposerSuggestions } from '@/features/chat/ui/use-composer-suggestions';
import type { ComposerSuggestion } from '@/features/chat/ui/composer-suggestion-types';
import type { AgentOption } from '@/shared/contracts/model-options';
import type { PromptContextItem } from '@/shared/protocol/opencode/prompt-inbox';
import type { Command, Reference, Session, Skill } from '@/shared/protocol/opencode/types';

export type ComposerSelection = { start: number; end: number };

export function useComposerAutocomplete({
  draft, enabled, commands, builtinCommands, agents, skills, references, sessions, currentSessionId, searchFiles,
  setDraft, onDraftEdit, onContextChange,
}: {
  draft: string;
  enabled: boolean;
  commands: Command[];
  builtinCommands?: Command[];
  agents: AgentOption[];
  skills: Skill[];
  references: Reference[];
  sessions?: Session[];
  currentSessionId?: string;
  searchFiles: (query: string) => Promise<string[]>;
  setDraft: (value: string) => void;
  onDraftEdit?: () => void;
  onContextChange?: (updater: (current: PromptContextItem[]) => PromptContextItem[]) => void;
}) {
  const [selection, setSelection] = useState<ComposerSelection>({ start: 0, end: 0 });
  const [focusRequest, setFocusRequest] = useState(0);
  const { trigger, sessionTrigger, groups, searching, error } = useComposerSuggestions({
    draft, selection, enabled, commands, builtinCommands, agents, skills, references, sessions, currentSessionId, searchFiles,
  });
  const suggestionsActive = Boolean((trigger || sessionTrigger) && (groups.length > 0 || searching || error));

  const handleDraftChange = useCallback((value: string) => {
    onDraftEdit?.();
    setDraft(value);
    onContextChange?.((current) => current.filter((item) => value.includes(item.token)));
    setSelection((current) => {
      // Programmatic fills and pastes do not always emit a selection event on
      // web. Collapse the caret to the end when the text jumped by more than a
      // single keystroke; ordinary typing keeps its native selection.
      if (!value) return { start: 0, end: 0 };
      if (current.end === 0 || current.end > value.length || Math.abs(value.length - current.end) > 1) {
        return { start: value.length, end: value.length };
      }
      return current;
    });
  }, [onContextChange, onDraftEdit, setDraft]);

  const requestFocus = useCallback(() => setFocusRequest((current) => current + 1), []);

  const handleSuggestionSelect = useCallback((suggestion: ComposerSuggestion) => {
    if (!trigger && !suggestion.replace) return;
    const next = suggestion.replace
      ? {
          text: `${draft.slice(0, suggestion.replace.start)}${suggestion.insert}${draft.slice(suggestion.replace.end)}`,
          cursor: suggestion.replace.start + suggestion.insert.length,
        }
      : replaceComposerTrigger(draft, trigger!, suggestion.insert);
    setDraft(next.text);
    setSelection({ start: next.cursor, end: next.cursor });
    if (suggestion.context) {
      onContextChange?.((current) => {
        const item = suggestion.context as PromptContextItem;
        return current.some((entry) => entry.kind === item.kind && entry.token === item.token)
          ? current
          : [...current, item];
      });
    }
    requestFocus();
  }, [draft, onContextChange, requestFocus, setDraft, trigger]);

  return {
    suggestions: groups,
    suggestionsActive,
    suggestionsSearching: searching,
    suggestionsError: error,
    focusRequest,
    requestFocus,
    onDraftChange: handleDraftChange,
    onSelectionChange: setSelection,
    onSuggestionSelect: handleSuggestionSelect,
  };
}
