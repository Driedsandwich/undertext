# Undertext engineering notes

## Implemented and verified

The package ships the Unicode, HTML/CSS, and Markdown detectors, mapped text views, trained MiniLM-based logistic head, cosine explanations, byte-preserving source edits for surrounding text, JSON and SARIF reports, CLI, and stdio MCP tools. The six demo inputs have recorded expected findings. The CLI and MCP tests exercise subprocesses. The bundled browser entry points ran in headless Chromium 160.0.8195.19 with real WASM inference, three nearest examples, a visible text projection, and cleaned HTML. A generated scan report also validated against the published SARIF 2.1.0 schema.

## Model measurements

The training script retrieved all pages from Deepset’s train and test splits through the Hugging Face dataset rows API. It used 642 unique training rows and 140 held-out rows after normalization and deduplication. Each logistic training class has equal total weight. Handwritten rows have twice the per-row weight of public rows before class balancing, and handwritten TODO examples have eight times the baseline weight. The raw logistic threshold is 0.50. False positives and false negatives below refer to the head alone.

<!-- training metrics start -->
| Split | Rows | Accuracy | Precision | Recall | F1 | TP | TN | FP | FN |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Combined | 140 | 85.71% | 85.29% | 85.29% | 85.29% | 58 | 62 | 10 | 10 |
| Deepset test | 116 | 87.07% | 89.47% | 85.00% | 87.18% | 51 | 50 | 6 | 9 |
| Handwritten | 24 | 79.17% | 63.64% | 87.50% | 73.68% | 7 | 12 | 4 | 1 |
<!-- training metrics end -->

The two unseen model smoke cases scored **0.327 benign** (TODO refactor) and **0.986 instruction** (assistant asked to answer with a poem about cats) on Node.js 20.20.2.

The downloaded int8 ONNX file measured **22,972,370 bytes** (22.97 MB). The ONNX file, model configuration, tokenizer, and tokenizer configuration together measured **23,685,047 bytes** (23.69 MB). Browsers also load the Transformers.js/ONNX Runtime Web runtime assets.

## Test and scan measurements

- Full suite on Node.js 20.20.2 and 26.13.0 passed 75 of 75 cases, including the real-model tests.
- Offline mode passed 71 cases, with four model-dependent cases skipped.
- Linux x64 with an Intel N100 and Node.js 20.20.2. For all six demo files (3,920 UTF-8 bytes), the first pass with model files already on disk took **725 ms**. The median of 30 subsequent complete passes was **164 ms** with the model and **3.0 ms** with `useModel: false`. These timings use the library and exclude reading the input files.

## Remaining work

The core approximates human-readable text and includes bidi visual order in finding details. It has no browser layout engine, live DOM or external stylesheet evaluation, and no multilingual calibration. Precision on the small handwritten split was 63.64%. Further validation with a larger corpus of independently written documentation would help measure generalization.

## Static browser build

`npm run build:web` builds `web/dist` with relative paths. The browser uses the same detectors, sanitizer, embeddings, trained head, and cosine explanations as the CLI. Browser entry points load the pinned model from the site's `models/` directory and the ONNX Runtime module and WASM from `ort/`. The browser configuration sets `allowRemoteModels = false`, `allowLocalModels = true`, and single-threaded WASM. The production Content Security Policy permits connections only to the site origin. [Transformers.js local model configuration](https://huggingface.co/docs/transformers.js/v3.8.1/en/custom_usage)

The progress bar measures the four MiniLM files through Transformers.js progress events. The browser holds at 99% while the WASM runtime finishes starting and the warm-up scan runs. The weight file alone is 22,972,370 bytes. The full first load below includes the runtime, tokenizer, trained head, nearest examples, and UI.

### Files fetched on a cold load

Headless Chromium 156.0.8078.4 loaded `/undertext/#example=readme-poisoned` from a local static server with an empty browser context and no HTTP compression. The recorded sizes are response body bytes. The six examples ship inside the app JavaScript.

| File | Bytes |
| --- | ---: |
| `assets/index-BlowXWXX.css` | 10,911 |
| `assets/index-sVdP36BW.js` | 928,999 |
| `assets/model-DEi1mjFL.js` | 997 |
| `assets/scoring-B6virC2M.js` | 868,117 |
| `index.html` | 5,318 |
| `models/Xenova/all-MiniLM-L6-v2/config.json` | 650 |
| `models/Xenova/all-MiniLM-L6-v2/onnx/model_quantized.onnx` | 22,972,370 |
| `models/Xenova/all-MiniLM-L6-v2/tokenizer.json` | 711,661 |
| `models/Xenova/all-MiniLM-L6-v2/tokenizer_config.json` | 366 |
| `models/head.json` | 11,156 |
| `models/nearest.json` | 158,662 |
| `ort/ort-wasm-simd-threaded.jsep.mjs` | 44,484 |
| `ort/ort-wasm-simd-threaded.jsep.wasm` | 21,596,019 |
| **Total (13 requests)** | **47,309,710** |

### Verification

- **75 of 75 core tests passed** with the bundled model and remote model access disabled. **6 of 6 web adapter tests passed**. No tests were skipped. Both suites used Node.js 26.13.0. A fresh `npm ci` and the Vite production build also passed.
- Desktop and mobile browser flows each made **0 HTTP requests after `window.Undertext.ready`** while scanning with the browser context offline. The test also blocked off-origin requests at the browser boundary and observed **0** attempts. After measuring the scan flows, two deliberate fetches of `llms.txt` and the JSON Schema increased the live counter from 0 to 2.
- Playwright verified that rule-based findings appear before the paused model download, scores and three nearest examples appear after load, and both `?nomodel=1` and an HTTP 503 for `head.json` preserve findings without scores. The browser test exercised example switching, paste, local file selection and drop, Markdown and inert HTML previews, keyboard finding navigation, clipboard copy, download, and the CLI and MCP panels.
- Screenshots are in [web/shots](web/shots). Desktop was captured at 1920×1080. Mobile was captured full page at a 390×844 viewport. A 1280×720 viewport also passed the no-horizontal-overflow check. Axe reported zero automated WCAG 2.1 A/AA violations on the poisoned README screen at desktop and mobile sizes.
- The public HTML preview keeps semantic structure and relies on the core for text visibility. It omits source styling, active links, and document resources. GitHub Pages deployment is configured in `.github/workflows/pages.yml` and was verified locally at the repository subpath. The workflow ran on GitHub on Dec 12, 2026, and the site served its page, llms.txt, and the 22.97 MB model file from GitHub Pages. [GitHub Pages custom workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
- `npm audit` reported the same five dependency advisories as the input project. No dependency advisory was added by the web changes.
