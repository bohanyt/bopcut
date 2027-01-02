# Copied packages

These come from the [Blood](https://github.com/anomalyco/blood) repository, version v0.0.25. They are not ours: don't edit them, copy a newer version instead.

| Package | Version | What it does here |
| --- | --- | --- |
| `abi` | v0.0.25, copied | Layouts of data that crosses to C and to shaders |
| `color` | v0.0.25, copied | Colours and conversions between colour spaces |
| `gpu` | v0.0.25, copied | Bookkeeping for buffers on the graphics card |
| `motion` | v0.0.25, copied | Springs and easing |
| `ui` | v0.0.25, copied | The interface toolkit, with `ui.web` for the browser |

`../web/toolkit/` is copied from the same version: `pkg/ui/web/js` without its tests, and `ui.wgsl`, which is `pkg/ui/linux/shaders.wgsl.inc` under the name the JavaScript asks for.

## What was left out

- Tests, examples, and the notes for contributors.
- The native hosts for Windows, macOS, iOS and Android. `ui/linux` stays, because native tests on Linux are linked against it, and it needs `ui/mac/ui_types.h`.
- `ui/web/js`, which is in `../web/toolkit/`.
- In `ui/package.blood`, the lines `test_deps` and `batches`, and in `abi/package.blood` the same kind of line: they name tests that are not here.

## What was changed

- In `ui/view.blood`, `View.col_rev` and `View.row_rev` ask for `Msg: std.Clone + std.Storable`, which compilers after 0.0.25 want. A newer copy of the toolkit takes the place of this change.
- `THIRD-PARTY-NOTICES.md` is the one of the compiler that builds the module, 0.0.30, as it also covers the standard library in it.

No other file is changed (`../check/origin/toolkit.txt` has the list).

Together this is 3.4 MB of source, of which the browser module uses a part.

## Licences

MIT, see [LICENSE](LICENSE) and, for the parts that come from others, [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and [UNICODE-LICENSE.txt](UNICODE-LICENSE.txt).
