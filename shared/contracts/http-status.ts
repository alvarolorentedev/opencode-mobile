// Pure HTTP error classification shared by state and presentation. Keeping it
// out of the transport module lets screens branch on a status without importing
// protocol IO.
export function requestStatus(error: unknown) {
  const failure = error as { status?: unknown; cause?: { status?: unknown } } | undefined;
  const status = failure?.status ?? failure?.cause?.status;
  return typeof status === 'number' ? status : undefined;
}
