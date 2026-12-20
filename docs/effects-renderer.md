# Effects & GPU Renderer

## How to add a new effect

1. Create a new file in `apps/web/src/effects/definitions/` (e.g. `color-adjust.ts`)
2. Export an `EffectDefinition` — see `blur.ts` (several passes) or `color-adjust.ts` (one pass) as a reference
3. Register it in `apps/web/src/effects/definitions/index.ts`
4. Add its shader in Rust (see *Writing shaders*) and its name and labels to `apps/web/src/i18n/en.ts` and `id.ts`

An effect definition has:
- `type` — unique string identifier
- `name` — display name
- `keywords` — for search
- `params` — user-facing controls (sliders, toggles, etc.)
- `renderer` — GPU pass templates resolved into shader identifiers + uniforms
- `clipTypes` — only for an effect that needs a clip's own picture (`green-screen.ts`): the clip types it goes on. It is then never an adjustment layer
- `runsFirst` — only for an effect that must see the clip as it was shot: it stays before the clip's other effects

All effects use the shared GPU renderer. TypeScript decides which shader identifiers to run and which uniforms to pass. Rust/wgpu owns device creation, textures, and pass execution.

## Single-pass vs multi-pass

The renderer supports a `passes` array. Single-pass effects (e.g. color grading) just have one entry. Multi-pass is needed when an effect has to process its own output — blur (H then V), bloom (extract → blur → composite), glow, etc.

```typescript
renderer: {
  passes: [
    { shader: "my-effect-shader", uniforms: ({ effectParams }) => ({ ... }) },
  ],
}
```

### Dynamic pass counts with `buildPasses`

Some effects need a variable number of passes depending on their parameters (e.g. blur needs more iterations at high intensity to keep quality). For these, add a `buildPasses` function to the renderer:

```typescript
renderer: {
  passes: [ /* static fallback — used if buildPasses is absent */ ],
  buildPasses: ({ effectParams, width, height }) => {
    // return EffectPass[] with pre-computed uniforms
  },
}
```

When `buildPasses` is present, all rendering paths use it instead of the static `passes` array. The static array is kept as a structural reference and fallback for effects that don't need dynamic pass counts.

### Resolving passes — always use `resolveEffectPasses`

All code that consumes effect passes should go through the helper, never access `definition.renderer.passes` directly:

```typescript
import { resolveEffectPasses } from "@/effects";

const passes = resolveEffectPasses({ definition, effectParams, width, height });
```

This handles the `buildPasses` vs static `passes` dispatch automatically.

### Pipeline

Effect chains run in the compositor (`apply_effect_groups` in `rust/crates/compositor/src/compositor.rs`), which hands each effect's passes to `EffectPipeline` in `rust/crates/effects/src/pipeline.rs`. The chain runs on premultiplied color, and each effect's passes form one group.

TypeScript resolves `EffectPass[]` from effect definitions. Each pass contains:
- `shader` — a stable identifier such as `"gaussian-blur"`
- `uniforms` — resolved numeric values for that pass

A wide blur runs on a smaller copy: if the chain's last run of horizontal and vertical `gaussian-blur` passes spans enough texels, it runs on a copy shrunk up to 8 times per side, stretched back at the end. Passes before that run run at full size first, so a glow keeps a thin bright line before the copy is shrunk.

A glow (`glow.ts`) is `glow-threshold` (keeps the bright parts), the blur, and `glow-composite`, which lights the chain's source with the blurred bright parts as a screen blend. `glow-composite` reads the source as well as its input (bound at `@group(2)`), so it must be the chain's last pass, and it writes straight color itself.

An outline (`outline.ts`) is `outline-spread` along the rows and then the columns, which leaves each pixel's distance to the clip's shape (whole texels in red, the rest in green; a small map made first, `outline_near.wgsl`, keeps the search to where the shape is within reach), and `outline-composite`, which draws the source over a solid shape that reaches that far. It is bound and placed like `glow-composite`. A layer is drawn at its opacity before its effects run, and a faded clip has no clear edge to follow, so `compositor/outline-opacity.ts` gives the opacity to that last pass instead, as a frame leaves for the compositor.

### Tables of colors

A pass can look colors up in a table: `lut-3d` (a color for each mix of red, green and blue) and `lut-1d` (each channel by itself, in rows of at most 256). The pass has the table itself, an `EffectTable` (`apps/web/src/effects/table.ts`) with its colors and an `id` that stands for them: other colors must have another id.

- **In a frame,** `frame-descriptor.ts` sends each table once, as a texture of kind `table`, and the passes name its id. The compositor uploads an id it does not hold yet (`uploadEffectTable`) and lets one go when a frame no longer uses it, so a clip with a LUT uploads nothing while it plays.
- **LUTs** (`effects/lut/`): a `.cube` file is a media file of type `lut`, never a clip. `resolve.ts` reads it before the first frame that shows it, and `buildPasses` gets its colors as `lut`. The shader looks them up as FFmpeg's `lut3d` does (tetrahedral).
- **Curves** (`effects/curves/curve.ts`): the four curves are baked into one 256-step table in the browser.

`timeline/element-media.ts` lists the files an element uses, LUTs included. Use it wherever something asks whether a file is still in use.

Rust maps the shader identifier to a precompiled WGSL pipeline in `EffectPipeline::new`. Non-linear GPU work such as signed-distance-field generation and mask feathering lives in dedicated Rust pipeline modules, not in TypeScript orchestration.

## Writing shaders

Effect WGSL shaders live in `rust/crates/effects/src/shaders/`. Add the shader file there, then in `rust/crates/effects/src/pipeline.rs`:

- add it to `NUMBER_EFFECT_SHADERS`, which builds its pipeline in `EffectPipeline::new`;
- list its number uniforms in `number_uniforms`, in the order the shader reads them.

`buildPasses` and pass templates also get `time`, the seconds since the clip or adjustment layer started, for an effect that changes over time by itself (grain draws new grain 24 times a second from it). A setting that should change over time is a keyframe instead.

Every effect shader gets the input texture at `@group(0)` and this uniform block at `@group(1)`:

```wgsl
struct EffectUniforms {
    resolution: vec2f, // the chain's size in pixels
    direction: vec2f,  // the blur's `u_direction`; 0 for other shaders
    scalars: vec4f,    // the first 4 number uniforms
    extra: vec4f,      // the next 4
}
```

The input holds premultiplied color: an effect that works on straight color divides by alpha first and multiplies again at the end (see `color_adjust.wgsl`). A pass that reads only the texel under each pixel uses `textureLoad`.

The number uniforms come from the `uniforms()` function in the pass definition. A uniform the shader does not list, or a missing one, fails the frame.

**Sampling density and step scaling**

A fixed kernel (e.g. ±30 samples) can only cover ±30 texels at step=1. When the target sigma grows beyond ~10, the kernel can't cover enough of the Gaussian curve and the result degrades into a box filter.

The fix is a `u_step` uniform that spaces samples further apart. With step=4 the same 61-sample kernel covers ±120 texels. Bilinear texture filtering smooths the gaps between samples. For very large sigma, combine step scaling with **multi-iteration stacking** (multiple H+V pass pairs via `buildPasses`) — each iteration compounds the blur, and the effective sigma = per-pass sigma × √iterations.

Keep the step size moderate (≤4) to avoid visible banding. If you need more blur than step=4 allows in a single iteration, add iterations instead of increasing the step further.

```wgsl
// u_step scales the distance between samples
let position = f32(sample_index) * uniforms.step;
let weight = exp(-(position * position) / (2.0 * uniforms.sigma * uniforms.sigma));
color += textureSample(input_texture, input_sampler, uv + texel_size * uniforms.direction * position) * weight;
```

Do **not** use large step sizes (>6) in a single pass — it creates visible banding regardless of bilinear interpolation. Use multiple iterations instead.

## Coordinate systems

Source canvases are imported through `copy_external_image_to_texture()`, which is the boundary where browser canvas data enters the GPU pipeline. If a shader or import path changes, validate orientation explicitly — the renderer assumes a consistent top-left canvas origin by the time results come back to TypeScript.
