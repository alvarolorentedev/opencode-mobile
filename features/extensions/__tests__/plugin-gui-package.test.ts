import { describe, expect, it } from 'vitest';

import { compilePluginModules, parsePluginTranslations } from '@/features/extensions/ui/plugin-gui-runtime';
import { pluginGuiDiagnostics } from '@/features/extensions/model/plugin-gui-diagnostics';
import {
  MAX_GUI_FILES,
  MAX_GUI_FILE_BYTES,
  parsePluginGuiFiles,
  parsePluginGuiManifest,
  validatePluginGuiPath,
} from '@/features/extensions/model/plugin-gui-package';

function manifest(extra = '') {
  return {
    path: 'plugin.toml',
    content: `id = "demo"\nname = "Demo"\nversion = "1.0.0"\ncontract = "1.22"\nentry = "init.js"\n${extra}`,
  };
}

describe('Psychoscript plugin package validation', () => {
  it('accepts a valid manifest and entry module', () => {
    const files = parsePluginGuiFiles([manifest('capabilities = ["server-rpc"]\n'), { path: 'init.js', content: '' }]);
    expect(parsePluginGuiManifest(files)).toMatchObject({
      id: 'demo',
      contract: '1.22',
      entry: 'init.js',
      capabilities: ['server-rpc'],
    });
  });

  it('compiles arbitrary multi-module packages and parses their locales', () => {
    const files = parsePluginGuiFiles([
      manifest('app = "app.ts"\n'),
      { path: 'init.ts', content: "import { label } from './ui/parts'; export default label;" },
      { path: 'ui/parts.ts', content: "export const label = 'example';" },
      { path: 'app.ts', content: "export default {};" },
      { path: 'locales/en.json', content: '{"greeting":"Hello"}' },
    ]);
    expect(Object.keys(compilePluginModules(files)).sort()).toEqual(['app.ts', 'init.ts', 'ui/parts.ts']);
    expect(parsePluginTranslations(files)).toEqual({ en: { greeting: 'Hello' } });
  });

  it('accepts CommonJS and ESM module files used by shipped plugins', () => {
    const files = parsePluginGuiFiles([
      manifest(''),
      { path: 'init.js', content: "const observer = require('./observe.cjs');" },
      { path: 'observe.cjs', content: 'module.exports = {};' },
      { path: 'helper.mjs', content: 'export const value = 1;' },
    ]);
    expect(parsePluginGuiManifest(files).entry).toBe('init.js');
    expect(Object.keys(compilePluginModules(files))).toEqual(expect.arrayContaining(['init.js', 'observe.cjs', 'helper.mjs']));
  });

  it('accepts earlier 1.x contracts and rejects newer or other contracts', () => {
    const files = [{
      path: 'plugin.toml',
      content: 'id = "demo"\nname = "Demo"\nversion = "1.0.0"\ncontract = "1.2"\nentry = "init.js"\n',
    }, { path: 'init.js', content: '' }];
    expect(parsePluginGuiManifest(files).contract).toBe('1.2');

    files[0].content = files[0].content.replace('1.2', '1.23');
    expect(() => parsePluginGuiManifest(files)).toThrowError(expect.objectContaining({ code: 'unsupported-contract' }));
    files[0].content = files[0].content.replace('1.23', '2.0');
    expect(() => parsePluginGuiManifest(files)).toThrowError(expect.objectContaining({ code: 'unsupported-contract' }));
  });

  it('rejects traversal, absolute and duplicate paths', () => {
    for (const path of ['../secret.js', 'a/../b.js', '/etc/passwd', 'a\\b.js', 'a//b.js', 'C:/x.js']) {
      expect(() => validatePluginGuiPath(path)).toThrowError(expect.objectContaining({ code: 'manifest-invalid' }));
    }
    expect(() => parsePluginGuiFiles([
      { path: 'init.js', content: '' },
      { path: 'init.js', content: '' },
    ])).toThrowError(expect.objectContaining({ code: 'file-transfer-failed' }));
  });

  it('allows only documented source, asset and icon paths', () => {
    expect(() => validatePluginGuiPath('locales/en.json')).not.toThrow();
    expect(() => validatePluginGuiPath('icons/a/b/c/logo.svg')).not.toThrow();
    expect(() => validatePluginGuiPath('run.sh')).toThrow();
    expect(() => validatePluginGuiPath('icons/a/b/c/d/logo.svg')).toThrow();
    expect(() => validatePluginGuiPath('lib/logo.svg')).toThrow();
  });

  it('enforces file count and byte limits', () => {
    const tooMany = Array.from({ length: MAX_GUI_FILES + 1 }, (_, index) => ({
      path: `file-${index}.js`,
      content: '',
    }));
    expect(() => parsePluginGuiFiles(tooMany)).toThrowError(expect.objectContaining({ code: 'file-transfer-failed' }));
    expect(() => parsePluginGuiFiles([
      { path: 'large.js', content: 'x'.repeat(MAX_GUI_FILE_BYTES + 1) },
    ])).toThrowError(expect.objectContaining({ code: 'file-transfer-failed' }));

    const total = Array.from({ length: 9 }, (_, index) => ({
      path: `part-${index}.js`,
      content: 'x'.repeat(MAX_GUI_FILE_BYTES),
    }));
    expect(() => parsePluginGuiFiles(total)).toThrowError(expect.objectContaining({ code: 'file-transfer-failed' }));
  });

  it('counts UTF-8 bytes rather than JavaScript code units', () => {
    expect(() => parsePluginGuiFiles([
      { path: 'unicode.js', content: '😀'.repeat(MAX_GUI_FILE_BYTES / 4) },
    ])).not.toThrow();
    expect(() => parsePluginGuiFiles([
      { path: 'unicode.js', content: '😀'.repeat(MAX_GUI_FILE_BYTES / 4 + 1) },
    ])).toThrowError(expect.objectContaining({ code: 'file-transfer-failed' }));
  });

  it('reports missing manifests, entries, desktop-only plugins and validates app halves', () => {
    expect(() => parsePluginGuiManifest([{ path: 'init.js', content: '' }]))
      .toThrowError(expect.objectContaining({ code: 'manifest-missing' }));
    expect(() => parsePluginGuiManifest([manifest()]))
      .toThrowError(expect.objectContaining({ code: 'manifest-missing' }));
    expect(() => parsePluginGuiManifest([
      { ...manifest('os = ["macos"]\n'), path: 'plugin.toml' },
      { path: 'init.js', content: '' },
    ])).toThrowError(expect.objectContaining({ code: 'unsupported-platform' }));
    expect(parsePluginGuiManifest([
      { ...manifest('app = "app.js"\n'), path: 'plugin.toml' },
      { path: 'init.js', content: '' },
      { path: 'app.js', content: '' },
    ])).toMatchObject({ entry: 'init.js', app: 'app.js' });
    expect(() => parsePluginGuiManifest([
      { ...manifest('app = "app.js"\n'), path: 'plugin.toml' },
      { path: 'init.js', content: '' },
    ])).toThrowError(expect.objectContaining({ code: 'manifest-missing' }));
    expect(() => parsePluginGuiManifest([
      { ...manifest('app = "../escape.js"\n'), path: 'plugin.toml' },
      { path: 'init.js', content: '' },
    ])).toThrowError(expect.objectContaining({ code: 'manifest-invalid' }));
    expect(() => parsePluginGuiManifest([
      { ...manifest('app = 42\n'), path: 'plugin.toml' },
      { path: 'init.js', content: '' },
    ])).toThrowError(expect.objectContaining({ code: 'manifest-invalid' }));
    expect(parsePluginGuiManifest([
      { ...manifest('app = "app.tsx"\n'), path: 'plugin.toml' },
      { path: 'init.js', content: '' },
      { path: 'app.tsx', content: '' },
    ])).toMatchObject({ app: 'app.tsx' });
  });
});

describe('Psychoscript module compilation cache', () => {
  it('reuses compiled modules for the same package revision without recompiling', () => {
    const files = [
      manifest(),
      { path: 'init.js', content: "import ui from '@opencode/ui'; export default ui.text('cached');" },
    ];
    pluginGuiDiagnostics.reset();
    const first = compilePluginModules(files, 'demo:r1');
    const second = compilePluginModules(files, 'demo:r1');
    expect(second).toBe(first);
    expect(pluginGuiDiagnostics.snapshot().moduleCompilations).toBe(1);
    expect(pluginGuiDiagnostics.snapshot().moduleCacheHits).toBeGreaterThanOrEqual(1);

    compilePluginModules(files, 'demo:r2');
    expect(pluginGuiDiagnostics.snapshot().moduleCompilations).toBe(2);
  });
});
