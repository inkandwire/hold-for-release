// The only file that imports the real Firebase SDK, so everything else is testable with a stub.
import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from 'firebase/ai';

export const sdk = { initializeApp, initializeAppCheck, ReCaptchaEnterpriseProvider, getAI, getGenerativeModel, GoogleAIBackend, InferenceMode };
