import { buildEmbargo } from '../src/core/embargo.js';
import { DEMO_EMBARGO, DEMO_DRAFT } from '../src/demo.js';

export const LIFT = '2026-11-20T21:00:00.000Z'; // 16:00 ET (EST)
export const BEFORE = Date.parse('2026-11-20T20:00:00Z');
export const AFTER = Date.parse('2026-11-20T21:00:01Z');
export const emb = () => buildEmbargo({ id: 'E1', liftAt: LIFT, ...DEMO_EMBARGO });
export { DEMO_DRAFT, DEMO_EMBARGO };

// A stub of firebase/ai that records every request instead of sending it.
export function stubSdk(replyFor = () => 'ok', sourceFor = (mode) => (/ON_DEVICE|on_device/i.test(mode) ? 'on_device' : 'in_cloud')) {
  const calls = [];
  const InferenceMode = { PREFER_ON_DEVICE: 'PREFER_ON_DEVICE', ONLY_ON_DEVICE: 'ONLY_ON_DEVICE', ONLY_IN_CLOUD: 'ONLY_IN_CLOUD', PREFER_IN_CLOUD: 'PREFER_IN_CLOUD' };
  const sdk = {
    InferenceMode,
    initializeApp: (c) => ({ c }),
    getAI: (app) => ({ app }),
    GoogleAIBackend: class {},
    ReCaptchaEnterpriseProvider: class { constructor(k) { this.k = k; } },
    initializeAppCheck: () => ({}),
    getGenerativeModel: (ai, params) => ({
      initializeDeviceModel: async () => {},
      generateContent: async (prompt) => {
        calls.push({ mode: params.mode, params, prompt });
        return { response: { text: () => replyFor(prompt, params), inferenceSource: sourceFor(params.mode) } };
      },
    }),
  };
  return { sdk, calls };
}
