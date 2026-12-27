export const checkForUpdate = async () => ({ updateAvailable: false, immediateAllowed: false, updateInProgress: false, readyToInstall: false, storeVersion: undefined });
export const startUpdate = async (_immediate?: boolean, _options?: { autoComplete?: boolean }) => false;
export const completeUpdate = async () => false;
export const addUpdateListener = (_event: string, _callback: unknown) => () => {};
