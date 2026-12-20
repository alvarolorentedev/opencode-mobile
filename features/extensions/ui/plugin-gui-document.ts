import { psychoscriptSandbox } from '@/features/extensions/ui/plugin-gui-sandbox';
import { psychoscriptSandboxPlatform } from '@/features/extensions/ui/plugin-gui-sandbox-platform';

export function createPsychoscriptDocument(config: unknown) {
  const json = JSON.stringify(config).replaceAll('<', '\\u003c');
  const bootError = (event: string) => `window.addEventListener('${event}',function(e){var r=e&&(e.error||e.reason)||e;parent.postMessage({type:'error',code:'runtime-initialization-failed',message:String(r&&r.message||r||'Plugin sandbox failed to start.')},'*')});`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; img-src data: blob:; style-src 'unsafe-inline'"><style>html,body{margin:0;width:100%;height:100%}</style></head><body><script>${bootError('error')}${bootError('unhandledrejection')}</script><script>try{(${psychoscriptSandbox.toString()})(${json},${psychoscriptSandboxPlatform.toString()});}catch(error){parent.postMessage({type:'error',code:'runtime-initialization-failed',message:String(error&&error.message||error||'Plugin sandbox failed to start.')},'*');}</script></body></html>`;
}
