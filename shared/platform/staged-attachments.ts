export type StagedAttachmentFile = {
  uri: string;
  delete: () => void;
};

type StagedAttachment = {
  delete: () => void;
  pins: number;
};

// Owns only cache copies created by inbound-share staging. Sharing hands a
// copy over once the composer accepts it; draft mutations and submission
// release it here. Ordinary attachments are never registered and are never
// deleted by this lifecycle.
const staged = new Map<string, StagedAttachment>();

export function registerStagedAttachments(files: readonly StagedAttachmentFile[]) {
  for (const file of files) {
    if (!staged.has(file.uri)) staged.set(file.uri, { delete: file.delete, pins: 0 });
  }
}

export function pinStagedAttachments(attachments: readonly { uri: string }[]) {
  const pinned = new Set<string>();
  for (const attachment of attachments) {
    const entry = staged.get(attachment.uri);
    if (!entry || pinned.has(attachment.uri)) continue;
    entry.pins += 1;
    pinned.add(attachment.uri);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const uri of pinned) {
      const entry = staged.get(uri);
      if (entry) entry.pins = Math.max(0, entry.pins - 1);
    }
  };
}

export function releaseUnusedStagedAttachments(referenced: ReadonlySet<string>) {
  for (const [uri, entry] of [...staged]) {
    if (entry.pins > 0 || referenced.has(uri)) continue;
    staged.delete(uri);
    try {
      entry.delete();
    } catch {
      // Cache cleanup is best-effort.
    }
  }
}
