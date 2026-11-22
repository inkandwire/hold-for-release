# Hold for Release

**A writing desk that knows what you may not say yet.** Embargoed facts stay on this device until the lift time. Before the lift, the cloud only ever sees placeholders.

Built by Ink & Wire for #BuildHybridAI 2026. Web app for desktop Chrome. No account, no server of our own, nothing stored off the device.

![Desk with exact and meaning marks](docs/desk-meaning.png)

## Who it is for

Investor-relations and comms staff at small listed companies, and reporters who hold an embargoed release. They draft announcements, briefings and stories before the lift time, and they would like AI help with the wording.

## The problem

Pasting a draft into a cloud chatbot before the lift time puts material non-public information on a third-party server. Selective disclosure is a legal risk (for example SEC Regulation FD in the US, or EU MAR). A pattern match catches exact figures, but it does not catch "revenue grew by nearly a fifth". Hold for Release flags both. It flags; it does not give legal advice.

## How it works

You register an embargo: a title, a lift time (entered in US Eastern time, shown in your local time too), the embargoed text, names to protect and key phrases. The register lives in IndexedDB in this browser and is never synced.

You write a draft on the **Desk**. As you type, plain code marks what touches the embargo. The model is not involved in that step.

Then one **clock-gated router** decides where each kind of work may run. Plain code makes that decision from the register, the findings and the clock. **No model output is an input to the routing decision.**

## How Firebase AI Logic hybrid inference is used

We use the Firebase AI Logic Web SDK (`firebase/ai` 13.3.0) with its hybrid `mode` setting. The mode is chosen per task. The SDK reports where each call actually ran in `response.inferenceSource` (`ON_DEVICE` or `IN_CLOUD`), and the app shows that value as a chip on every result and in the outbound log.

| Task | When | Mode | Where it runs | Why |
|---|---|---|---|---|
| Exact figure, phrase, copied-run and name check | always | none (plain code, `scan.js`) | this device | fast, offline, no model |
| Meaning check ("said without the number") | always | `ONLY_ON_DEVICE`, JSON `responseConstraint` | Gemini Nano in Chrome | the embargoed facts must never reach a cloud model. If Nano is missing, the check does not run and nothing is sent |
| Rephrase a selected sentence | before the lift | `ONLY_ON_DEVICE` | Gemini Nano | free, fast, and no cloud fallback is allowed |
| Rephrase a selected sentence | after the lift | `PREFER_ON_DEVICE` | Nano first, cloud if Nano is missing | the facts are public now |
| Polish with AI / Headline variants | before the lift | `ONLY_IN_CLOUD` (`gemini-3.5-flash-lite`, one constant in `src/ai/hybrid.js`) | cloud, **placeholders only** | local `tokenize()` swaps every flagged span for `[FIG_1]`, `[CO_1]`, `[PARA_1]`. You read the exact outbound text and press Send. The reply is detokenized on the device. If a placeholder is missing or changed, the reply is rejected and the diff is shown |
| Polish with AI / Headline variants | after the lift | `PREFER_IN_CLOUD` | cloud, full text | the facts are public |

Notes that matter for judges:

- The meaning check runs the same prompt **twice** and keeps the union of the findings. On-device Nano is not deterministic even at temperature 0, and the second pass costs nothing and leaves nothing.
- With the SDK, `PREFER_ON_DEVICE` can silently go to the cloud when the model is not ready, and `ONLY_ON_DEVICE` throws instead. That is why every embargo-sensitive call uses an `ONLY_*` mode, and the code throws if a meaning check ever reports `IN_CLOUD`.
- A JSON answer from Nano needs `onDeviceParams.promptOptions.responseConstraint`; `responseSchema` alone is not applied on the device path.
- The outbound log lists every model call: when it ran, which mode, where it ran, the exact body that left (click a row to open it), and the byte count that left the device. On-device calls show 0 B.
- When the lift time passes, the badge flips from HOLD to CLEARED with no reload, and the same draft is sent as full text. Use **Demo: lift in 60 s** to see it.

## Judge quick start

Needs desktop **Chrome with the Prompt API and Gemini Nano**. Tested on Chrome 157.0.8103.78, no flags set; older versions were not tested. The on-device model is about 4.3 GB, so keep about twice that free while it downloads and unpacks. Chrome decides which machines qualify; `chrome://on-device-internals` shows the device performance class.

```bash
npm ci
npm test            # unit tests, no browser, no network
npm run build       # bundles src/ into dist/
npm run serve       # http://localhost:5273/
```

Open `http://localhost:5273/` in Chrome (the Prompt API needs a secure context, and `localhost` counts).

1. Open `chrome://on-device-internals`. If it says debugging pages are disabled, open `chrome://chrome-urls` and enable them. Check the device performance class. A screenshot from our test machine is in `docs/on-device-internals.png` (class: Very High).
2. In the app's top bar the pill says **On-device AI ready**, or **On-device model not downloaded** with a **Download** button. Press it once and wait. The download is a single file of about 4.3 GB, and Chrome's progress events can go quiet for a long time while it keeps downloading. You can confirm availability in the console with `await LanguageModel.availability()` (it must say `available`).
3. Press **Load the demo embargo**. The desk opens with a synthetic draft. Exact figure and name marks appear at once, with no model.
4. Press **Check meaning on this device**. After about 10 to 15 seconds three more marks appear (chip `ON DEVICE`).
5. Press **Polish with AI (placeholders only)**. The Outbound tab shows the exact text the cloud will get. Press **Send this**.
6. Use **Demo: lift in 60 s**, wait for the flip to CLEARED, and run **Headline variants**. The outbound log shows both bodies.
7. No-Nano path: open `http://localhost:5273/?nonano=1`. The exact marks still work, a banner says the meaning check needs on-device AI, and nothing is sent.

### Firebase config (cloud path)

On-device features work with no Firebase project at all. The cloud buttons need one.

1. Copy `firebase.local.example.json` to `firebase.local.json` (it is git-ignored) and fill in your project's web config and your reCAPTCHA Enterprise site key.
2. `npm run build` copies it to `dist/firebase.config.json`. A Firebase web config is public by design, but it is never committed.
3. Restrict the web API key to your own hosting domain and `localhost`, and enable the Firebase AI Logic API (Gemini Developer API) for the project.

### App Check

App Check is on for the AI Logic calls. The app uses `ReCaptchaEnterpriseProvider`. On `localhost` only, a debug token can be supplied: put `APPCHECK_DEBUG_TOKEN=<token>` in a git-ignored `.env.local`, register that token in the Firebase console's App Check page, and the dev server hands it to the page through `/appcheck-debug.json`. The token is never in `dist/` and never in git. On any other host the real reCAPTCHA Enterprise provider is used and the debug path is off (a unit test enforces this).

## Tests

`npm test` runs the suite with `node:test` (51 passing at the last run):

- the ported scanner suites (`scan.test.js`, `e3-scan.test.js`);
- `route()` for every row of the table above, including the bad case (a pre-lift full-text cloud route must fail);
- tokenize / detokenize round trip, and rejection of a missing or altered placeholder;
- clock maths across a daylight-saving date and ET to local display;
- a stubbed-SDK test that scans every cloud request body before the lift with the same scanner and finds no register fact;
- the meaning check is built `ONLY_ON_DEVICE` with a JSON constraint, and is refused if the SDK ever answers it from the cloud.

`npm run eval` and `npm run e2e` drive a real Chrome over the DevTools protocol (they need a Chrome started with `--remote-debugging-port` and the model installed; see the top of each file). `eval/paraphrase.json` holds 6 synthetic leaking drafts and 4 clean ones. Last run on Chrome 157, Nano on device, two passes per check: **6 of 6 leaks caught, 0 of 4 clean drafts flagged, every call `ON_DEVICE`, median 9.3 s and slowest 15.9 s per check** (`eval/last-run.json`). That is a small synthetic set, not a benchmark.

## Limits

- The meaning check is assisted, not a guarantee. Nano can miss a paraphrase, and the preview exists so you read what would leave. If the meaning check did not run, Send needs an extra tick box.
- The clock is the device clock. A wrong device clock gives a wrong HOLD or CLEARED. Both ET and local time are shown so a person can notice.
- Desktop Chrome only. No Android, no iOS, no extension in this version.
- The demo data is synthetic. Every company, person and figure is invented.

## Built during the submission period (11 to 30 November 2026)

Everything not listed under "Pre-existing code" below was written in this period: the browser app (register, desk, outbound views), the IndexedDB register, the Gemini Nano meaning check and its evaluation harness, the clock router `route()`, span mapping, tokenize / detokenize with the integrity check, the outbound log, all Firebase AI Logic and App Check code, the tests for those parts, the build, and the design.

## Pre-existing code

`src/core/scan.js`, `src/core/register.js`, `test/scan.test.js` and `test/e3-scan.test.js` are ported from Ink & Wire's own earlier project **Embargo Desk** (commit `45ea9f9`, MIT licence, same sole author and owner). In this period they were converted from CommonJS to ES modules, the Node `crypto` hash was replaced by a small synchronous hash so they run in the browser, and `figures()` now also returns each match length. They keep their MIT notice and licence text (`third_party/embargo-desk/LICENSE`). Everything else in this repository is new.

## AI assistance

Parts of this code and these docs were written with AI coding assistants, reviewed and tested by the authors.

## Licence

Apache-2.0 (`LICENSE`, `NOTICE`). The ported files above stay under MIT.
