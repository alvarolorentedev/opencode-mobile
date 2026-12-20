import { psychoscriptSandbox } from '@/features/extensions/ui/plugin-gui-sandbox';

export function createPsychoscriptDocument(config: unknown) {
  const json = JSON.stringify(config).replaceAll('<', '\\u003c');
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; img-src data: blob:; style-src 'unsafe-inline'"><style>html,body{margin:0;width:100%;height:100%}</style></head><body><script>(${psychoscriptSandbox.toString()})(${json});</script></body></html>`;
}
