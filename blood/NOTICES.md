# Notices for the new editor

What a build of `blood/` contains today, whose it is and under which licence. The old editor in `apps/` and `rust/` has its own dependencies and is not covered here.

`node blood/check/origin/check.mjs` fails when a copied package, a script from another address, or a font or picture file in `blood/` has no entry here.

## OpenCut

This repository began as a fork of [OpenCut](https://github.com/opencut-app/opencut-classic) (MIT). The `LICENSE` at the root of the repository is OpenCut's, with its line "Copyright 2025-2026 OpenCut".

- **While the old editor ships:** it still contains OpenCut's code, so every release that has it keeps that file with that line.
- **`blood/`:** written new. The check in `check/origin/` compares every file here with OpenCut's last tree on each push, and fails on a shared file, run of code, text or sentence.
- **Kept on purpose:** the project file format (version 31), which OpenCut started: its field names, and the values the old editor writes into a file or takes for a missing field. `check/origin/allowed.txt` lists the ones that are texts. The credit to OpenCut for the format stays after the old editor is gone.

## In the module (`web/editor.wasm`)

Checked: the packages named here are what `editor/package.blood` and its dependencies ask for, and the three licence files in `pkg/` have the bytes of the ones in the archive of the compiler that builds the module, 0.0.30. Two of them are the same at v0.0.25, where the toolkit is from; `THIRD-PARTY-NOTICES.md` names more since.

| Part | From | Licence | Text of the licence |
| --- | --- | --- | --- |
| `tempo`, `project`, `timeline`, `editor` | this repository | MIT | `LICENSE` at the root |
| `pkg/abi`, `pkg/color`, `pkg/gpu`, `pkg/motion`, `pkg/ui` with `ui.authority`, `ui.doc`, `ui.handoff`, `ui.render_plan`, `ui.tokens`, `ui.web` | [Blood](https://github.com/anomalyco/blood) v0.0.25, copied | MIT, Copyright (c) 2026 Anomaly | `pkg/LICENSE` |
| Blood's standard library and runtime, linked by the compiler (0.0.30) | Blood | MIT, Copyright (c) 2026 Anomaly | `pkg/LICENSE` |

Works by others inside those, as Blood's own notices list them. "Called" means our sources or the copied packages name the function; the module has no table of function names, so what the linker really kept could not be read from it.

| Work | Where | Licence | In the module |
| --- | --- | --- | --- |
| Unicode character tables, Copyright © 1991-2026 Unicode, Inc. | standard library, `std/unicode` | Unicode License V3, `pkg/UNICODE-LICENSE.txt` | Called (`std.text.is_whitespace`). Blood says they are in every build |
| Żmij, Copyright (c) 2025 Victor Zverovich | standard library, numbers to text (`std/text/f32`, `f64`) | MIT | Called: the project file writes numbers |
| Dragonbox, Copyright 2020-2025 Junekey Jeon | the same two files | Apache-2.0 with LLVM exceptions | Called, as above |
| musl, Copyright © 2005-2020 Rich Felker, et al. | the runtime's `fma` and remainder for wasm | MIT | Not checked |
| FDLIBM, Copyright (C) 1993 by Sun Microsystems, Inc. | constants of `expm1`, `log2` and `log10` in the standard library's maths; `erf` | Sun's notice, printed in the notices file | `log2` is called (`pkg/color`). `erf` is not |
| Ghostty, Copyright (c) Mitchell Hashimoto and Ghostty contributors | one table in `pkg/ui/tokens/kitty.blood` | MIT | The package is linked. Whether the table is kept: not checked |

The full notice and licence text of each is in `pkg/THIRD-PARTY-NOTICES.md`.

## Loaded by the page (`web/`)

Checked by reading every `import`, `src`, `href` and `url()` in `web/`: nothing comes from another address, and three installed packages are asked for, `mediabunny`, `three` and `@lottiefiles/dotlottie-web`.

| Part | From | Licence | Text of the licence |
| --- | --- | --- | --- |
| `web/*.js`, `web/draw/`, `web/index.html` | this repository | MIT | `LICENSE` at the root |
| `web/ui/*.js`, `web/ui/ui.wgsl` | Blood v0.0.25, the browser host of `pkg/ui`, taken over and changed: `web/ui/ORIGIN.md` | MIT, Copyright (c) 2026 Anomaly | `web/ui/LICENSE` |
| `mediabunny` 1.41.0, asked for by `web/sources/` to read and write media files | [mediabunny](https://github.com/Vanilagy/mediabunny), installed as it is, not changed, pinned in `web/sources/package.json` | MPL-2.0, Copyright (c) 2026-present, Vanilagy and contributors | `LICENSE` in the package; each of its files keeps its header |
| `three` 0.186.1, asked for by `web/space/` when a project has a 3D model, with `three/addons/loaders/GLTFLoader.js`, for a model of another kind `three/addons/loaders/FBXLoader.js`, `three/addons/loaders/OBJLoader.js`, `three/addons/loaders/ColladaLoader.js`, `three/addons/loaders/STLLoader.js`, `three/addons/loaders/PLYLoader.js`, `three/addons/loaders/TGALoader.js` and `three/addons/exporters/GLTFExporter.js`, for a packed one `three/addons/loaders/DRACOLoader.js` with the decoder of Draco (`examples/jsm/libs/draco/gltf`) and `three/addons/loaders/KTX2Loader.js` with the transcoder of Basis Universal (`examples/jsm/libs/basis`), each with what it asks for beside it, `three/addons/objects/Sky.js`, `three/addons/environments/RoomEnvironment.js`, `three/addons/utils/SkeletonUtils.js` and the decoder of meshoptimizer, `three/addons/libs/meshopt_decoder.module.js`, from the same package. The camera that sees what a wet floor mirrors is worked out as in its `Reflector` (`examples/jsm/objects/Reflector.js`): that part of `web/space` follows it | [three.js](https://github.com/mrdoob/three.js), installed as it is, not changed, pinned in `web/space/package.json` | MIT, Copyright © 2010-2026 three.js authors; the decoder of meshoptimizer: MIT, Copyright (C) 2016-2026, by Arseny Kapoulkine; [Draco](https://github.com/google/draco) by Google and [Basis Universal](https://github.com/BinomialLLC/basis_universal) by Binomial: Apache-2.0; inside the readers, fflate and ktx-parse: MIT | `LICENSE` in the package; the decoder keeps its header; `README.md` beside the other two names their licence, whose words are in `web/fonts/luckiest-guy-LICENSE.txt` |
| `@lottiefiles/dotlottie-web` 0.83.2, asked for by `web/sources/` when a Lottie animation shows, with its `dotlottie-player.wasm`, which has [ThorVG](https://github.com/thorvg/thorvg) (MIT) in it | [dotlottie-web](https://github.com/LottieFiles/dotlottie-web), installed as it is, not changed, pinned in `web/sources/package.json` | MIT | `LICENSE` in the package |

- **Fonts:** the ten families below for texts, and [Inter](https://github.com/rsms/inter) 4.001 for the interface: `web/letters/inter-latin.woff2`, its Latin part as Google Fonts gives it, not changed, SIL Open Font License 1.1, Copyright 2016 The Inter Project Authors, `web/letters/inter-OFL.txt`. A project can bring files of its own, which are the person's; for the rest the page asks the system.
- **Icons:** `web/icons.js` holds the lines of some free icons of [Hugeicons](https://hugeicons.com), `@hugeicons/core-free-icons` 3.3.0, MIT, and of [Lucide](https://lucide.dev), `lucide-react` 0.562.0, ISC, not changed but written shorter; the texts of both licences are in `web/icons-LICENSE.txt`. The other signs are drawn by `editor/icons.blood`.
- **3D characters:** the seven in `web/characters/` were made for this editor, and anybody may use them in anything. Their pictures, `web/characters/streamer.webp`, `web/characters/plain.webp`, `web/characters/casual.webp`, `web/characters/cap.webp`, `web/characters/long-hair.webp`, `web/characters/hijab.webp` and `web/characters/suit.webp`, are drawn by `check/space/characters-run.mjs`.
- **Pictures, sounds:** none.

The fonts in `web/fonts/`, each a part of the family for some scripts, as WOFF2, not changed here. They were in this repository before, in `apps/web/public/fonts/text/`. Each licence text travels beside its files.

| Family | From | Licence | Text of the licence | Files |
| --- | --- | --- | --- | --- |
| Anton | [Anton](https://github.com/googlefonts/AntonFont) | SIL Open Font License 1.1, Copyright 2020 The Anton Project Authors | `web/fonts/anton-OFL.txt` | `web/fonts/anton-400-latin-ext.woff2`, `web/fonts/anton-400-latin.woff2`, `web/fonts/anton-400-vietnamese.woff2` |
| Archivo Narrow | [Archivo Narrow](https://github.com/Omnibus-Type/ArchivoNarrow) | SIL Open Font License 1.1, Copyright 2019 The Archivo Narrow Project Authors | `web/fonts/archivo-narrow-OFL.txt` | `web/fonts/archivo-narrow-700-latin-ext.woff2`, `web/fonts/archivo-narrow-700-latin.woff2`, `web/fonts/archivo-narrow-700-vietnamese.woff2` |
| Barlow Condensed | [Barlow](https://github.com/jpt/barlow) | SIL Open Font License 1.1, Copyright 2017 The Barlow Project Authors | `web/fonts/barlow-condensed-OFL.txt` | `web/fonts/barlow-condensed-700-latin-ext.woff2`, `web/fonts/barlow-condensed-700-latin.woff2`, `web/fonts/barlow-condensed-700-vietnamese.woff2` |
| Bebas Neue | [Bebas Neue](https://github.com/dharmatype/Bebas-Neue) | SIL Open Font License 1.1, Copyright © 2010 by Dharma Type. | `web/fonts/bebas-neue-OFL.txt` | `web/fonts/bebas-neue-400-latin-ext.woff2`, `web/fonts/bebas-neue-400-latin.woff2` |
| Chivo Mono | [Chivo](https://github.com/Omnibus-Type/Chivo) | SIL Open Font License 1.1, Copyright 2019 The Chivo Project Authors | `web/fonts/chivo-mono-OFL.txt` | `web/fonts/chivo-mono-700-latin-ext.woff2`, `web/fonts/chivo-mono-700-latin.woff2`, `web/fonts/chivo-mono-700-vietnamese.woff2` |
| Hanken Grotesk | [Hanken Grotesk](https://github.com/marcologous/hanken-grotesk) | SIL Open Font License 1.1, Copyright 2021 The Hanken Grotesk Project Authors | `web/fonts/hanken-grotesk-OFL.txt` | `web/fonts/hanken-grotesk-700-cyrillic-ext.woff2`, `web/fonts/hanken-grotesk-700-latin-ext.woff2`, `web/fonts/hanken-grotesk-700-latin.woff2`, `web/fonts/hanken-grotesk-700-vietnamese.woff2` |
| Luckiest Guy | Luckiest Guy, by Astigmatic | Apache-2.0, Copyright (c) 2010 by Brian J. Bonislawsky DBA Astigmatic (AOETI) | `web/fonts/luckiest-guy-LICENSE.txt` | `web/fonts/luckiest-guy-400-latin-ext.woff2`, `web/fonts/luckiest-guy-400-latin.woff2` |
| Montserrat | [Montserrat](https://github.com/JulietaUla/Montserrat) | SIL Open Font License 1.1, Copyright 2024 The Montserrat.Git Project Authors | `web/fonts/montserrat-OFL.txt` | `web/fonts/montserrat-700-cyrillic-ext.woff2`, `web/fonts/montserrat-700-cyrillic.woff2`, `web/fonts/montserrat-700-latin-ext.woff2`, `web/fonts/montserrat-700-latin.woff2`, `web/fonts/montserrat-700-vietnamese.woff2` |
| Newsreader | [Newsreader](https://github.com/productiontype/Newsreader) | SIL Open Font License 1.1, Copyright 2020 The Newsreader Project Authors | `web/fonts/newsreader-OFL.txt` | `web/fonts/newsreader-400-latin-ext.woff2`, `web/fonts/newsreader-400-latin.woff2`, `web/fonts/newsreader-400-vietnamese.woff2`, `web/fonts/newsreader-400i-latin-ext.woff2`, `web/fonts/newsreader-400i-latin.woff2`, `web/fonts/newsreader-400i-vietnamese.woff2` |
| Poppins | [Poppins](https://github.com/itfoundry/Poppins) | SIL Open Font License 1.1, Copyright 2020 The Poppins Project Authors | `web/fonts/poppins-OFL.txt` | `web/fonts/poppins-700-devanagari.woff2`, `web/fonts/poppins-700-latin-ext.woff2`, `web/fonts/poppins-700-latin.woff2` |

The model for captions from speech runs with a library that `web/speech/get.mjs` puts into `web/speech/lib/`, each file by its SHA-256. It is not in the repository.

| Part | From | Licence | Text of the licence |
| --- | --- | --- | --- |
| `transformers.min.js` 4.3.2 | [transformers.js](https://github.com/huggingface/transformers.js), by Hugging Face, not changed | Apache-2.0 | `web/speech/lib/transformers.LICENSE` |
| `ort-wasm-simd-threaded.mjs` and `.wasm` 1.31.0-dev.20260914-8d85527a0 | [onnxruntime](https://github.com/microsoft/onnxruntime), not changed | MIT, Copyright (c) Microsoft Corporation | `app/onnxruntime-LICENSE.txt`, the one of its repository: its package has none |

For the cutouts:

| Part | From | Licence | Text of the licence |
| --- | --- | --- | --- |
| The two tables in `web/cutout/numbers.js`, and the order in which a followed thing is remembered (`web/cutout/follow.js`) | numbers out of the weights of [EdgeTAM](https://github.com/facebookresearch/EdgeTAM), as the page of its export gives them; the order as in the description of the model in [transformers](https://github.com/huggingface/transformers), written anew | Apache-2.0, Meta Platforms, Inc. and affiliates, and The HuggingFace Inc. team | https://www.apache.org/licenses/LICENSE-2.0 |

## Fetched when a person asks for it

Nothing of this is in the repository or in a build. The server fetches it after a person has pressed the button that says how much it is and from where (`server/models.js`), at one commit, each file by its SHA-256.

| Part | From | Licence |
| --- | --- | --- |
| The speech model "small", 252 MB | [whisper-small_timestamped](https://huggingface.co/onnx-community/whisper-small_timestamped/tree/65caa70f294b46e1c33ff820aae6b16d048ab818) by onnx-community: the weights as ONNX, rounded to 8 bits | Apache-2.0, as the page of the original weights says. The page of the export names no licence, only the original |
| The speech model "base", 80 MB | [whisper-base_timestamped](https://huggingface.co/onnx-community/whisper-base_timestamped/tree/608c49e61301901684bc36cac8f74b95ff6b5a8e) by onnx-community, made the same way | the same |
| What runs the cutout models on the graphics card, 27 MB: `ort.webgpu.min.mjs`, `ort-wasm-simd-threaded.asyncify.mjs` and `.wasm` 1.31.0-dev.20260914-8d85527a0 | [onnxruntime-web](https://www.npmjs.com/package/onnxruntime-web/v/1.31.0-dev.20260914-8d85527a0) by Microsoft, from cdn.jsdelivr.net, not changed | MIT, Copyright (c) Microsoft Corporation: `app/onnxruntime-LICENSE.txt` |
| The cutout model for drawn characters, 176 MB | [anime-seg](https://huggingface.co/skytnt/anime-seg/tree/493cb60893f47441b26ec4fb9a306bce9e342982) by SkyTNT, `isnetis.onnx` | Apache-2.0, as its page says |
| The cutout model that follows what is in a box, 65 MB | [edgetam-video-onnx](https://huggingface.co/jax-image-tools/edgetam-video-onnx/tree/8ca3d3e4169938e65b552cdf14542fde25e8badb) by jax-image-tools: EdgeTAM by Meta as ONNX | Apache-2.0, as its page and that of the original say |

The original weights of both ([small](https://huggingface.co/openai/whisper-small), [base](https://huggingface.co/openai/whisper-base), Apache-2.0) are from OpenAI, as their pages say, by Alec Radford, Jong Wook Kim, Tao Xu, Greg Brockman, Christine McLeavey and Ilya Sutskever ("Robust Speech Recognition via Large-Scale Weak Supervision", 2022). The code they were published with is MIT, "Copyright (c) 2022 OpenAI" ([its licence](https://github.com/openai/whisper/blob/main/LICENSE)); none of it is used here.

## In the repository, not in the build

- `pkg/ui/linux/` and `pkg/ui/mac/ui_types.h`: Blood's native host for Linux, MIT. Only native tests on Linux compile it. It has generated Wayland files that keep their own headers: `linux/third_party/` from wayland-protocols (MIT) and `linux/protocols/` from wlr-protocols (HPND-sell-variant, Copyright © 2017 Drew DeVault).
- The other entries of `pkg/THIRD-PARTY-NOTICES.md` are about packages and benchmarks of Blood that are not copied here (terminal, TLS, Brotli, images, diff, tree-sitter and others), and about compression in the standard library, which nothing here names.
- `app/bopcut.ico`, `web/icon.webp`, `app/setup-corner.png`, `app/setup-side.png`: the sign of bopcut, drawn for this project.
- `check/app/space.png`: a picture of the editor itself, drawn by `check/app/space.mjs` from shapes that `check/space/made-up.mjs` makes.
- Tools for building and checking, not handed on: the Blood compiler (MIT, fetched by `check/install-compiler.sh` with its checksum), Node.js, and in CI `playwright-core` 1.57.0 with Chrome (its licence was not looked up here).

## Not checked

- Which functions and tables of the standard library are left in the module after linking.
- That Blood's own notices are complete. They are taken as they are.
- The fonts a system gives the page.
- The built page (`blood-page` in CI) does not carry this file or the licence texts in `pkg/` yet, only `web/ui/LICENSE`. A page that is handed on needs them beside it, or shown in the editor.
