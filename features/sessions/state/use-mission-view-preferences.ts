import { useCallback } from 'react';
import { useAppCore, useAppStore } from '@/runtime/core';

export function useMissionViewPreferences() {
  const { store } = useAppCore();
  const view = useAppStore((state) => state.shell.missionView);
  const updateView = useCallback((update: (current: typeof view) => typeof view) => {
    store.getState().setShellValue('missionView', update);
  }, [store]);
  return { view, updateView };
}
