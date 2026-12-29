import { useMemo, useState, type SetStateAction } from 'react';
import { useWorkspacePresentation } from '@/runtime/workspace/workspace-context';
import { setPresentationValue } from '@/runtime/presentation/workspace-presentation';

// Unsaved UI state survives workspace navigation without becoming persisted domain data.
export function useRetainedState<T>(key: string, initial: T) {
  const presentation = useWorkspacePresentation();
  // The retained map is the source of truth so a value written for this key
  // while it was inactive is visible when the key becomes active again.
  const [, setRevision] = useState(0);
  const value = presentation.has(key) ? presentation.get(key) as T : initial;
  const setValue = useMemo(() => (next: SetStateAction<T>) => {
    const previous = presentation.has(key) ? presentation.get(key) as T : initial;
    const current = typeof next === 'function' ? (next as (value: T) => T)(previous) : next;
    setPresentationValue(presentation, key, current); setRevision((revision) => revision + 1);
  }, [initial, key, presentation]);
  return [value, setValue] as const;
}
