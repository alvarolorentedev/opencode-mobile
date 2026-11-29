import type { PromptContextItem } from '@/shared/protocol/opencode/prompt-inbox';

export type ComposerSuggestionKind = 'command' | 'agent' | 'skill' | 'file' | 'reference' | 'session';

export type ComposerSuggestion = {
  key: string;
  kind: ComposerSuggestionKind;
  label: string;
  description?: string;
  // Text inserted over the active trigger, including the trailing space that
  // closes the autocomplete.
  insert: string;
  // Session titles can contain spaces, so their replacement span differs from
  // the short `@` trigger used by the other groups.
  replace?: { start: number; end: number };
  context?: PromptContextItem;
};

export type ComposerSuggestionGroup = {
  kind: ComposerSuggestionKind;
  items: ComposerSuggestion[];
};
