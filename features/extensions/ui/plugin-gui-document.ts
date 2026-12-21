import {
  PSYCHOSCRIPT_SANDBOX_BOOTSTRAP_GLOBAL,
  PSYCHOSCRIPT_SANDBOX_SOURCE,
} from '@/features/extensions/ui/plugin-gui-sandbox-artifact';

export type PsychoscriptDocumentConfig = {
  pluginId?: string;
  revision?: string;
  half?: 'app' | 'window';
  appVersion?: string;
  [key: string]: unknown;
};

/**
 * Builds the isolated iframe document. The sandbox is a generated, self-contained
 * artifact (see scripts/gen-plugin-sandbox.mjs), never a function serialized from
 * the application bundle.
 */
export function createPsychoscriptDocument(config: PsychoscriptDocumentConfig) {
  const json = JSON.stringify(config).replaceAll('<', '\\u003c');
  const meta = JSON.stringify({
    pluginId: config.pluginId,
    revision: config.revision,
    half: config.half,
    appVersion: config.appVersion,
  }).replaceAll('<', '\\u003c');
  const bootError = (event: string) => `window.addEventListener('${event}',function(e){var r=e&&(e.error||e.reason)||e,meta=${meta};parent.postMessage({type:'error',code:'runtime-initialization-failed',stage:window.__opencodePsychoscriptStage||'sandbox-bootstrap',name:r&&r.name,message:String(r&&r.message||r||'Plugin sandbox failed to start.'),stack:r&&typeof r.stack==='string'?r.stack:undefined,half:meta.half,pluginId:meta.pluginId,revision:meta.revision,appVersion:meta.appVersion},'*')});`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; img-src data: blob:; style-src 'unsafe-inline'"><style>html,body{margin:0;width:100%;height:100%}</style></head><body><script>${bootError('error')}${bootError('unhandledrejection')}</script><script>${PSYCHOSCRIPT_SANDBOX_SOURCE}</script><script>try{window[${JSON.stringify(PSYCHOSCRIPT_SANDBOX_BOOTSTRAP_GLOBAL)}](${json});}catch(error){parent.postMessage({type:'error',code:'runtime-initialization-failed',stage:window.__opencodePsychoscriptStage||'sandbox-bootstrap',name:error&&error.name,message:String(error&&error.message||error||'Plugin sandbox failed to start.'),stack:error&&typeof error.stack==='string'?error.stack:undefined,half:${JSON.stringify(config.half)},pluginId:${JSON.stringify(config.pluginId)}},'*');}</script></body></html>`;
}
