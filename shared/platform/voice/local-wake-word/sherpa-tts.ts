import type { SherpaOnnxInterface } from '@siteed/sherpa-onnx.rn';

// Keep the native SDK's public TTS type in the Sherpa-owned platform module.
export type SherpaTtsService = SherpaOnnxInterface['TTS'];
