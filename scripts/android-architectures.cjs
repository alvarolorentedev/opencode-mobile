// Android ABI selection shared by the local emulator build.
//
// Release artifacts stay arm64-v8a only (ADR 0019); this module exists so the
// development-only emulator build can select the ABI its emulator runs.
const ANDROID_ARCHITECTURES = Object.freeze([
  'arm64-v8a',
  'x86_64',
  'armeabi-v7a',
  'x86',
]);

const HOST_ARCH_TO_ANDROID_ARCH = Object.freeze({
  arm64: 'arm64-v8a',
  x64: 'x86_64',
});

function defaultEmulatorArchitecture(hostArch = process.arch) {
  return HOST_ARCH_TO_ANDROID_ARCH[hostArch] ?? 'x86_64';
}

function parseArchitectures(value, options = {}) {
  const fallback = options.fallback ?? ['arm64-v8a'];
  const raw = (value ?? '').trim();
  if (!raw) return [...fallback];

  const requested = raw.split(/[,\s]+/).filter(Boolean);
  if (requested.length === 0) {
    throw new Error(
      `No Android architecture specified. Supported: ${ANDROID_ARCHITECTURES.join(', ')}`,
    );
  }
  const unsupported = requested.filter((abi) => !ANDROID_ARCHITECTURES.includes(abi));
  if (unsupported.length > 0) {
    throw new Error(
      `Unsupported Android architecture(s): ${unsupported.join(', ')}. Supported: ${ANDROID_ARCHITECTURES.join(', ')}`,
    );
  }

  return [...new Set(requested)];
}

function formatArchitectures(architectures) {
  return architectures.join(',');
}

module.exports = {
  defaultEmulatorArchitecture,
  formatArchitectures,
  parseArchitectures,
};
