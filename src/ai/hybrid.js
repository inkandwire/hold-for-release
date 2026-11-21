// Firebase AI Logic hybrid inference. The SDK is injected so tests can run with a stub and
// the browser bundle can pass the real `firebase/ai`.
//
//   kind         mode                 where it runs
//   device-json  ONLY_ON_DEVICE       Nano, JSON via onDeviceParams.promptOptions.responseConstraint
//   device-only  ONLY_ON_DEVICE       Nano
//   device-pref  PREFER_ON_DEVICE     Nano first, cloud only if Nano is missing (after the lift only)
//   cloud-only   ONLY_IN_CLOUD        Gemini in the cloud, never falls back to the device
//   cloud-pref   PREFER_IN_CLOUD      cloud first, Nano if the cloud is unreachable (after the lift only)
import { LEAK_SCHEMA } from '../core/paraphrase.js';

// The ONE place the cloud model is named. The spec asked for gemini-3.8-flash; on 17 Nov its calls hung or returned 500
// from this project, while gemini-3.5-flash-lite answered in about 2 s, so this is the working choice. A switch is this line.
export const CLOUD_MODEL = 'gemini-3.5-flash-lite';
export const CLOUD_TIMEOUT_MS = 45000;
const PLACEHOLDER = { apiKey: 'placeholder', projectId: 'placeholder', appId: '1:0:web:0' };

export const isRealConfig = (c) => !!(c && c.apiKey && c.projectId && c.appId && !/^(placeholder|YOUR_|REPLACE)/i.test(c.apiKey));

export function createHybrid({ sdk, config = null, probe, host = globalThis.location?.hostname || '', env = globalThis, cloudTimeoutMs = CLOUD_TIMEOUT_MS }) {
  const cloudReady = isRealConfig(config);
  let ai = null;
  let appCheck = 'off';
  const models = new Map();

  function init() {
    if (ai) return ai;
    const { apiKey, authDomain, projectId, appId, storageBucket, messagingSenderId } = cloudReady ? config : PLACEHOLDER;
    const app = sdk.initializeApp({ apiKey, authDomain, projectId, appId, storageBucket, messagingSenderId });
    if (cloudReady && config.recaptchaSiteKey && sdk.initializeAppCheck) {
      const local = host === 'localhost' || host === '127.0.0.1';
      // Debug provider only on localhost, and only with a token the developer registered in the console.
      // The token comes from the untracked .env.local through the dev server; it is never in the repo or in dist/.
      const debug = local && config.appCheckDebugToken;
      if (debug) env.FIREBASE_APPCHECK_DEBUG_TOKEN = config.appCheckDebugToken;
      sdk.initializeAppCheck(app, { provider: new sdk.ReCaptchaEnterpriseProvider(config.recaptchaSiteKey), isTokenAutoRefreshEnabled: true });
      appCheck = debug ? 'debug token (localhost)' : 'reCAPTCHA Enterprise';
    }
    ai = sdk.getAI(app, { backend: new sdk.GoogleAIBackend() });
    return ai;
  }

  function model(kind) {
    if (models.has(kind)) return models.get(kind);
    const M = sdk.InferenceMode;
    const cloud = { model: CLOUD_MODEL };
    const params = {
      'device-json': { mode: M.ONLY_ON_DEVICE, onDeviceParams: { createOptions: { temperature: 0, topK: 1 }, promptOptions: { responseConstraint: LEAK_SCHEMA } } },
      'device-only': { mode: M.ONLY_ON_DEVICE },
      'device-pref': { mode: M.PREFER_ON_DEVICE, inCloudParams: cloud },
      'cloud-only': { mode: M.ONLY_IN_CLOUD, inCloudParams: cloud },
      'cloud-pref': { mode: M.PREFER_IN_CLOUD, inCloudParams: cloud },
    }[kind];
    if (!params) throw new Error(`unknown model kind ${kind}`);
    const m = sdk.getGenerativeModel(init(), params);
    models.set(kind, m);
    return m;
  }

  // One call. `prompt` is the exact string that is sent; the caller logs it.
  async function run(kind, prompt) {
    if (kind.startsWith('cloud') && !cloudReady && !env.__hfrCloudStub) {
      const e = new Error('Cloud is not configured in this build (no firebase config).');
      e.code = 'no-cloud-config';
      throw e;
    }
    const t0 = performance.now();
    // A cloud call that never answers (App Check or network stuck) must not leave the UI waiting forever.
    // On-device calls are not capped: the first one can take long while the model loads.
    const call = model(kind).generateContent(prompt);
    const r = kind.startsWith('cloud')
      ? await Promise.race([call, new Promise((_, rej) => setTimeout(() => { const e = new Error(`The cloud did not answer within ${cloudTimeoutMs / 1000} s. Nothing was changed.`); e.code = 'cloud-timeout'; rej(e); }, cloudTimeoutMs))])
      : await call;
    const res = r.response;
    return { text: res.text(), source: String(res.inferenceSource || 'unknown').toUpperCase(), ms: Math.round(performance.now() - t0) };
  }

  return {
    cloudReady,
    get appCheck() { return appCheck; },
    kinds: ['device-json', 'device-only', 'device-pref', 'cloud-only', 'cloud-pref'],
    // 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'no-api'
    async nanoStatus() {
      try { return await probe(); } catch { return 'no-api'; }
    },
    // Must run from a click (Chrome requires a user gesture to start the model download).
    async prepareDevice(onProgress) {
      await model('device-only').initializeDeviceModel?.(onProgress);
    },
    run,
    model,
    init, // creates the app and starts App Check; no network call, no model call
  };
}

export const probePromptApi = async () => {
  const LM = globalThis.LanguageModel;
  if (!LM || /[?&]nonano=1\b/.test(globalThis.location?.search || '')) return 'no-api';
  return LM.availability();
};
