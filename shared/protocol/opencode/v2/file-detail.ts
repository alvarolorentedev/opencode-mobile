import { stringField } from '@/shared/protocol/opencode/v2/fields';

export function toFileDetail(file: unknown) {
  const record = (file ?? {}) as Record<string, unknown>;
  const source = (record.source ?? {}) as Record<string, unknown>;
  const mime = stringField(record.mime, 'application/octet-stream');
  const bytes = optionalMediaInteger(record.bytes, 0);
  const width = optionalMediaInteger(record.width, 1);
  const height = optionalMediaInteger(record.height, 1);
  return {
    type: 'file' as const,
    mime,
    filename: stringField(record.name, 'Attachment'),
    url: typeof record.data === 'string'
      ? `data:${mime};base64,${record.data}`
      : stringField(record.uri, stringField(source.uri)),
    ...(bytes !== undefined ? { bytes } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
  };
}

function optionalMediaInteger(value: unknown, minimum: number) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum ? value : undefined;
}
