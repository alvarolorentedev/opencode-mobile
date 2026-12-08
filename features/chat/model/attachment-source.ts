// Composer attachment sources. FOSS builds drop the camera permission in
// app.config.ts, so offering capture there would only produce a denied request.
export type AttachmentSource = 'camera' | 'photos' | 'files';

export const ATTACHMENT_SOURCE_LABEL: Record<AttachmentSource, string> = {
  camera: 'chat:composer.takePhoto',
  photos: 'chat:composer.photoLibrary',
  files: 'chat:composer.chooseFiles',
};

export function attachmentSources(input: { platform: string; foss: boolean }): AttachmentSource[] {
  if (input.platform !== 'ios' && input.platform !== 'android') return ['files'];
  return input.foss ? ['photos', 'files'] : ['camera', 'photos', 'files'];
}
