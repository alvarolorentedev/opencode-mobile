export function canToggleConversationMode(status: string, active: boolean, speechAvailable: boolean, wakeMode: string) {
  return active || (status === 'connected' && (speechAvailable || wakeMode === 'local'));
}
