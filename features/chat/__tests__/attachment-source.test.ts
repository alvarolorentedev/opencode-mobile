import { describe, expect, it } from 'vitest';

import { ATTACHMENT_SOURCE_LABEL, attachmentSources } from '@/features/chat/model/attachment-source';

describe('composer attachment sources', () => {
  it('offers capture only on native builds that keep the camera permission', () => {
    expect(attachmentSources({ platform: 'ios', foss: false })).toEqual(['camera', 'photos', 'files']);
    expect(attachmentSources({ platform: 'android', foss: false })).toEqual(['camera', 'photos', 'files']);
    expect(attachmentSources({ platform: 'ios', foss: true })).toEqual(['photos', 'files']);
    expect(attachmentSources({ platform: 'android', foss: true })).toEqual(['photos', 'files']);
  });

  it('keeps the web picker on files only', () => {
    expect(attachmentSources({ platform: 'web', foss: false })).toEqual(['files']);
    expect(attachmentSources({ platform: 'web', foss: true })).toEqual(['files']);
  });

  it('labels every source', () => {
    expect(Object.values(ATTACHMENT_SOURCE_LABEL)).toEqual([
      'chat:composer.takePhoto',
      'chat:composer.photoLibrary',
      'chat:composer.chooseFiles',
    ]);
  });
});
