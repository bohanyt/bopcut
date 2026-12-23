use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};

use bytemuck::{Pod, Zeroable};
use gpu::{FULLSCREEN_SHADER_SOURCE, GpuContext};
use thiserror::Error;

use crate::{EffectPass, UniformValue};

const GAUSSIAN_BLUR_SHADER_ID: &str = "gaussian-blur";
const GAUSSIAN_BLUR_SHADER_SOURCE: &str = include_str!("shaders/gaussian_blur.wgsl");
const COLOR_ADJUST_SHADER_ID: &str = "color-adjust";
const COLOR_ADJUST_SHADER_SOURCE: &str = include_str!("shaders/color_adjust.wgsl");
const SHARPEN_SHADER_ID: &str = "sharpen";
const SHARPEN_SHADER_SOURCE: &str = include_str!("shaders/sharpen.wgsl");
const GRAIN_SHADER_ID: &str = "grain";
const GRAIN_SHADER_SOURCE: &str = include_str!("shaders/grain.wgsl");
const GREEN_SCREEN_SHADER_ID: &str = "green-screen";
const GREEN_SCREEN_SHADER_SOURCE: &str = include_str!("shaders/green_screen.wgsl");
const VIGNETTE_SHADER_ID: &str = "vignette";
const VIGNETTE_SHADER_SOURCE: &str = include_str!("shaders/vignette.wgsl");
const RGB_SPLIT_SHADER_ID: &str = "rgb-split";
const RGB_SPLIT_SHADER_SOURCE: &str = include_str!("shaders/rgb_split.wgsl");
const PIXELATE_SHADER_ID: &str = "pixelate";
const PIXELATE_SHADER_SOURCE: &str = include_str!("shaders/pixelate.wgsl");
const MIRROR_SHADER_ID: &str = "mirror";
const MIRROR_SHADER_SOURCE: &str = include_str!("shaders/mirror.wgsl");
const ZOOM_SHADER_ID: &str = "zoom";
const ZOOM_SHADER_SOURCE: &str = include_str!("shaders/zoom.wgsl");
const OLD_FILM_SHADER_ID: &str = "old-film";
const OLD_FILM_SHADER_SOURCE: &str = include_str!("shaders/old_film.wgsl");
const GLOW_THRESHOLD_SHADER_ID: &str = "glow-threshold";
const GLOW_THRESHOLD_SHADER_SOURCE: &str = include_str!("shaders/glow_threshold.wgsl");
/// The last pass of a glow. It reads the chain's source next to its input, so it comes last and
/// writes the chain's output itself.
const GLOW_COMPOSITE_SHADER_ID: &str = "glow-composite";
const GLOW_COMPOSITE_SHADER_SOURCE: &str = include_str!("shaders/glow_composite.wgsl");
const OUTLINE_SPREAD_SHADER_ID: &str = "outline-spread";
const OUTLINE_SPREAD_SHADER_SOURCE: &str = include_str!("shaders/outline_spread.wgsl");
const OUTLINE_NEAR_SHADER_SOURCE: &str = include_str!("shaders/outline_near.wgsl");
/// The texels per side of a cell in the map of where an outline can be (`outline_near.wgsl`).
const OUTLINE_CELL: u32 = 8;
/// The last pass of an outline, over the chain's source like a glow's.
const OUTLINE_COMPOSITE_SHADER_ID: &str = "outline-composite";
const OUTLINE_COMPOSITE_SHADER_SOURCE: &str = include_str!("shaders/outline_composite.wgsl");
/// The passes that end a chain by drawing over its source. Same fields as `NUMBER_EFFECT_SHADERS`.
const COMPOSITE_SHADERS: [(&str, &str, &str, &str); 2] = [
    (
        GLOW_COMPOSITE_SHADER_ID,
        GLOW_COMPOSITE_SHADER_SOURCE,
        "effects-glow-composite-shader",
        "effects-glow-composite-pipeline",
    ),
    (
        OUTLINE_COMPOSITE_SHADER_ID,
        OUTLINE_COMPOSITE_SHADER_SOURCE,
        "effects-outline-composite-shader",
        "effects-outline-composite-pipeline",
    ),
];
/// The effects whose uniforms are plain numbers (see `number_uniforms`): id, WGSL, and the labels of
/// its shader module and pipeline.
const NUMBER_EFFECT_SHADERS: [(&str, &str, &str, &str); 11] = [
    (
        COLOR_ADJUST_SHADER_ID,
        COLOR_ADJUST_SHADER_SOURCE,
        "effects-color-adjust-shader",
        "effects-color-adjust-pipeline",
    ),
    (
        SHARPEN_SHADER_ID,
        SHARPEN_SHADER_SOURCE,
        "effects-sharpen-shader",
        "effects-sharpen-pipeline",
    ),
    (
        GRAIN_SHADER_ID,
        GRAIN_SHADER_SOURCE,
        "effects-grain-shader",
        "effects-grain-pipeline",
    ),
    (
        GREEN_SCREEN_SHADER_ID,
        GREEN_SCREEN_SHADER_SOURCE,
        "effects-green-screen-shader",
        "effects-green-screen-pipeline",
    ),
    (
        GLOW_THRESHOLD_SHADER_ID,
        GLOW_THRESHOLD_SHADER_SOURCE,
        "effects-glow-threshold-shader",
        "effects-glow-threshold-pipeline",
    ),
    (
        VIGNETTE_SHADER_ID,
        VIGNETTE_SHADER_SOURCE,
        "effects-vignette-shader",
        "effects-vignette-pipeline",
    ),
    (
        RGB_SPLIT_SHADER_ID,
        RGB_SPLIT_SHADER_SOURCE,
        "effects-rgb-split-shader",
        "effects-rgb-split-pipeline",
    ),
    (
        PIXELATE_SHADER_ID,
        PIXELATE_SHADER_SOURCE,
        "effects-pixelate-shader",
        "effects-pixelate-pipeline",
    ),
    (
        MIRROR_SHADER_ID,
        MIRROR_SHADER_SOURCE,
        "effects-mirror-shader",
        "effects-mirror-pipeline",
    ),
    (
        ZOOM_SHADER_ID,
        ZOOM_SHADER_SOURCE,
        "effects-zoom-shader",
        "effects-zoom-pipeline",
    ),
    (
        OLD_FILM_SHADER_ID,
        OLD_FILM_SHADER_SOURCE,
        "effects-old-film-shader",
        "effects-old-film-pipeline",
    ),
];
const LUT_3D_SHADER_ID: &str = "lut-3d";
const LUT_3D_SHADER_SOURCE: &str = include_str!("shaders/lut_3d.wgsl");
const LUT_1D_SHADER_ID: &str = "lut-1d";
const LUT_1D_SHADER_SOURCE: &str = include_str!("shaders/lut_1d.wgsl");
/// Number effects that also read a table of colors (`EffectPass::table`), as group 2. Same fields as
/// `NUMBER_EFFECT_SHADERS`.
const TABLE_EFFECT_SHADERS: [(&str, &str, &str, &str); 2] = [
    (
        LUT_3D_SHADER_ID,
        LUT_3D_SHADER_SOURCE,
        "effects-lut-3d-shader",
        "effects-lut-3d-pipeline",
    ),
    (
        LUT_1D_SHADER_ID,
        LUT_1D_SHADER_SOURCE,
        "effects-lut-1d-shader",
        "effects-lut-1d-pipeline",
    ),
];
const ALPHA_SHADER_SOURCE: &str = include_str!("shaders/alpha.wgsl");
const DOWNSAMPLE_SHADER_SOURCE: &str = include_str!("shaders/downsample.wgsl");

/// A wide blur runs on a copy of its source shrunk by up to this much per side, then is stretched
/// back. A heavy background blur used to run up to 16 passes of 61 taps over every full-size pixel.
const MAX_BLUR_DOWNSAMPLE: u32 = 8;
/// A side shrinks only while the chain's whole blur still spans this many texels of the copy.
/// Stretching the result back is then off by under half a level of 255, even at a hard edge.
const MIN_DOWNSAMPLED_SIGMA: f32 = 4.0;
/// Scratch textures are kept for this many chain sizes: one frame can mix full-size chains with
/// blurs that run on smaller copies.
const KEPT_SCRATCH_SIZES: usize = 4;

pub struct ApplyEffectsOptions<'a> {
    pub source: &'a wgpu::Texture,
    pub width: u32,
    pub height: u32,
    pub passes: &'a [EffectPass],
}

pub struct EffectPipeline {
    uniform_bind_group_layout: wgpu::BindGroupLayout,
    pipelines: HashMap<String, wgpu::RenderPipeline>,
    premultiply_pipeline: wgpu::RenderPipeline,
    unpremultiply_pipeline: wgpu::RenderPipeline,
    downsample_pipeline: wgpu::RenderPipeline,
    /// Shrinks passes that already ran at full size, in premultiplied color.
    downsample_premultiplied_pipeline: wgpu::RenderPipeline,
    upsample_unpremultiply_pipeline: wgpu::RenderPipeline,
    outline_near_pipeline: wgpu::RenderPipeline,
    /// By shader id (see `COMPOSITE_SHADERS`).
    composite_pipelines: HashMap<String, wgpu::RenderPipeline>,
    /// Most recently used first.
    scratch: Mutex<Vec<EffectScratch>>,
}

/// Two textures the steps of an effect chain take turns writing (the premultiplied source, then each
/// pass), kept for the next chain of the same size (a blur on a smaller copy runs at the copy's size). A chain used to make a new full-size texture
/// for each step on every frame, and they stayed in memory until the page's garbage collector ran.
/// Commands run in the order they are recorded, so the next chain writes them only after the passes
/// reading this one.
struct EffectScratch {
    width: u32,
    height: u32,
    textures: [wgpu::Texture; 2],
}

#[derive(Debug, Error)]
pub enum EffectsError {
    #[error(transparent)]
    Gpu(#[from] gpu::GpuError),
    #[error("At least one effect pass is required")]
    MissingEffectPasses,
    #[error("Unknown effect shader '{shader}'")]
    UnknownEffectShader { shader: String },
    #[error("Missing uniform '{uniform}' for shader '{shader}'")]
    MissingUniform { shader: String, uniform: String },
    #[error("Uniform '{uniform}' for shader '{shader}' must be a number")]
    InvalidNumberUniform { shader: String, uniform: String },
    #[error(
        "Uniform '{uniform}' for shader '{shader}' must be a vector of length {expected_length}"
    )]
    InvalidVectorUniform {
        shader: String,
        uniform: String,
        expected_length: usize,
    },
    #[error("Shader '{shader}' does not support uniform '{uniform}'")]
    UnsupportedUniform { shader: String, uniform: String },
    #[error("Shader '{shader}' needs a stored table of colors (asked for: {table})")]
    MissingTable { shader: String, table: String },
    #[error("Shader '{shader}' must be the last pass of its chain")]
    MisplacedPass { shader: String },
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct EffectUniformBuffer {
    resolution: [f32; 2],
    direction: [f32; 2],
    scalars: [f32; 4],
    extra: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct DownsampleUniformBuffer {
    output_size: [f32; 2],
    source_size: [f32; 2],
}

impl EffectPipeline {
    pub fn new(context: &GpuContext) -> Self {
        let uniform_bind_group_layout =
            context
                .device()
                .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                    label: Some("effects-uniform-bind-group-layout"),
                    entries: &[wgpu::BindGroupLayoutEntry {
                        binding: 0,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Buffer {
                            ty: wgpu::BufferBindingType::Uniform,
                            has_dynamic_offset: false,
                            min_binding_size: None,
                        },
                        count: None,
                    }],
                });
        let vertex_shader_module =
            context
                .device()
                .create_shader_module(wgpu::ShaderModuleDescriptor {
                    label: Some("effects-fullscreen-shader"),
                    source: wgpu::ShaderSource::Wgsl(FULLSCREEN_SHADER_SOURCE.into()),
                });
        let gaussian_blur_shader_module =
            context
                .device()
                .create_shader_module(wgpu::ShaderModuleDescriptor {
                    label: Some("effects-gaussian-blur-shader"),
                    source: wgpu::ShaderSource::Wgsl(GAUSSIAN_BLUR_SHADER_SOURCE.into()),
                });
        let pipeline_layout =
            context
                .device()
                .create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                    label: Some("effects-pipeline-layout"),
                    bind_group_layouts: &[
                        Some(context.texture_sampler_bind_group_layout()),
                        Some(&uniform_bind_group_layout),
                    ],
                    immediate_size: 0,
                });
        // A pass that composites over the chain's source also binds the source, as group 2.
        let source_pipeline_layout =
            context
                .device()
                .create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                    label: Some("effects-source-pipeline-layout"),
                    bind_group_layouts: &[
                        Some(context.texture_sampler_bind_group_layout()),
                        Some(&uniform_bind_group_layout),
                        Some(context.texture_sampler_bind_group_layout()),
                    ],
                    immediate_size: 0,
                });
        // A pass that looks colors up in a table binds it as group 2.
        let table_pipeline_layout =
            context
                .device()
                .create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                    label: Some("effects-table-pipeline-layout"),
                    bind_group_layouts: &[
                        Some(context.texture_sampler_bind_group_layout()),
                        Some(&uniform_bind_group_layout),
                        Some(context.table_bind_group_layout()),
                    ],
                    immediate_size: 0,
                });
        let pipeline_with_layout = |label: &'static str,
                                    layout: &wgpu::PipelineLayout,
                                    module: &wgpu::ShaderModule,
                                    entry_point: &'static str| {
            context
                .device()
                .create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some(label),
                    layout: Some(layout),
                    vertex: wgpu::VertexState {
                        module: &vertex_shader_module,
                        entry_point: Some("vertex_main"),
                        buffers: &[wgpu::VertexBufferLayout {
                            array_stride: std::mem::size_of::<[f32; 2]>() as u64,
                            step_mode: wgpu::VertexStepMode::Vertex,
                            attributes: &[wgpu::VertexAttribute {
                                format: wgpu::VertexFormat::Float32x2,
                                offset: 0,
                                shader_location: 0,
                            }],
                        }],
                        compilation_options: wgpu::PipelineCompilationOptions::default(),
                    },
                    fragment: Some(wgpu::FragmentState {
                        module,
                        entry_point: Some(entry_point),
                        targets: &[Some(wgpu::ColorTargetState {
                            format: context.texture_format(),
                            blend: None,
                            write_mask: wgpu::ColorWrites::ALL,
                        })],
                        compilation_options: wgpu::PipelineCompilationOptions::default(),
                    }),
                    primitive: wgpu::PrimitiveState::default(),
                    depth_stencil: None,
                    multisample: wgpu::MultisampleState::default(),
                    multiview_mask: None,
                    cache: None,
                })
        };
        let effect_pipeline =
            |label: &'static str, module: &wgpu::ShaderModule, entry_point: &'static str| {
                pipeline_with_layout(label, &pipeline_layout, module, entry_point)
            };
        let gaussian_blur_pipeline = effect_pipeline(
            "effects-gaussian-blur-pipeline",
            &gaussian_blur_shader_module,
            "fragment_main",
        );
        let downsample_shader_module =
            context
                .device()
                .create_shader_module(wgpu::ShaderModuleDescriptor {
                    label: Some("effects-downsample-shader"),
                    source: wgpu::ShaderSource::Wgsl(DOWNSAMPLE_SHADER_SOURCE.into()),
                });
        let downsample_pipeline = effect_pipeline(
            "effects-downsample-pipeline",
            &downsample_shader_module,
            "downsample_premultiply_main",
        );
        let downsample_premultiplied_pipeline = effect_pipeline(
            "effects-downsample-premultiplied-pipeline",
            &downsample_shader_module,
            "downsample_main",
        );
        let composite_pipelines = COMPOSITE_SHADERS
            .into_iter()
            .map(|(id, source, shader_label, pipeline_label)| {
                let module = context
                    .device()
                    .create_shader_module(wgpu::ShaderModuleDescriptor {
                        label: Some(shader_label),
                        source: wgpu::ShaderSource::Wgsl(source.into()),
                    });
                let pipeline = pipeline_with_layout(
                    pipeline_label,
                    &source_pipeline_layout,
                    &module,
                    "fragment_main",
                );
                (id.to_string(), pipeline)
            })
            .collect();
        let mut pipelines =
            HashMap::from([(GAUSSIAN_BLUR_SHADER_ID.to_string(), gaussian_blur_pipeline)]);
        for (id, source, shader_label, pipeline_label) in NUMBER_EFFECT_SHADERS {
            let module = context
                .device()
                .create_shader_module(wgpu::ShaderModuleDescriptor {
                    label: Some(shader_label),
                    source: wgpu::ShaderSource::Wgsl(source.into()),
                });
            pipelines.insert(
                id.to_string(),
                effect_pipeline(pipeline_label, &module, "fragment_main"),
            );
        }
        let outline_module = |label: &'static str, source: &'static str| {
            context
                .device()
                .create_shader_module(wgpu::ShaderModuleDescriptor {
                    label: Some(label),
                    source: wgpu::ShaderSource::Wgsl(source.into()),
                })
        };
        let outline_near_pipeline = effect_pipeline(
            "effects-outline-near-pipeline",
            &outline_module("effects-outline-near-shader", OUTLINE_NEAR_SHADER_SOURCE),
            "fragment_main",
        );
        // Reads the map of where the outline can be as group 2.
        pipelines.insert(
            OUTLINE_SPREAD_SHADER_ID.to_string(),
            pipeline_with_layout(
                "effects-outline-spread-pipeline",
                &source_pipeline_layout,
                &outline_module(
                    "effects-outline-spread-shader",
                    OUTLINE_SPREAD_SHADER_SOURCE,
                ),
                "fragment_main",
            ),
        );
        for (id, source, shader_label, pipeline_label) in TABLE_EFFECT_SHADERS {
            let module = context
                .device()
                .create_shader_module(wgpu::ShaderModuleDescriptor {
                    label: Some(shader_label),
                    source: wgpu::ShaderSource::Wgsl(source.into()),
                });
            pipelines.insert(
                id.to_string(),
                pipeline_with_layout(
                    pipeline_label,
                    &table_pipeline_layout,
                    &module,
                    "fragment_main",
                ),
            );
        }

        let alpha_shader_module =
            context
                .device()
                .create_shader_module(wgpu::ShaderModuleDescriptor {
                    label: Some("effects-alpha-shader"),
                    source: wgpu::ShaderSource::Wgsl(ALPHA_SHADER_SOURCE.into()),
                });
        let alpha_pipeline_layout =
            context
                .device()
                .create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                    label: Some("effects-alpha-pipeline-layout"),
                    bind_group_layouts: &[Some(context.texture_sampler_bind_group_layout())],
                    immediate_size: 0,
                });
        let alpha_pipeline = |label: &'static str, entry_point: &'static str| {
            context
                .device()
                .create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some(label),
                    layout: Some(&alpha_pipeline_layout),
                    vertex: wgpu::VertexState {
                        module: &vertex_shader_module,
                        entry_point: Some("vertex_main"),
                        buffers: &[wgpu::VertexBufferLayout {
                            array_stride: std::mem::size_of::<[f32; 2]>() as u64,
                            step_mode: wgpu::VertexStepMode::Vertex,
                            attributes: &[wgpu::VertexAttribute {
                                format: wgpu::VertexFormat::Float32x2,
                                offset: 0,
                                shader_location: 0,
                            }],
                        }],
                        compilation_options: wgpu::PipelineCompilationOptions::default(),
                    },
                    fragment: Some(wgpu::FragmentState {
                        module: &alpha_shader_module,
                        entry_point: Some(entry_point),
                        targets: &[Some(wgpu::ColorTargetState {
                            format: context.texture_format(),
                            blend: None,
                            write_mask: wgpu::ColorWrites::ALL,
                        })],
                        compilation_options: wgpu::PipelineCompilationOptions::default(),
                    }),
                    primitive: wgpu::PrimitiveState::default(),
                    depth_stencil: None,
                    multisample: wgpu::MultisampleState::default(),
                    multiview_mask: None,
                    cache: None,
                })
        };
        let premultiply_pipeline =
            alpha_pipeline("effects-premultiply-pipeline", "premultiply_main");
        let unpremultiply_pipeline =
            alpha_pipeline("effects-unpremultiply-pipeline", "unpremultiply_main");
        let upsample_unpremultiply_pipeline = alpha_pipeline(
            "effects-upsample-unpremultiply-pipeline",
            "upsample_unpremultiply_main",
        );

        Self {
            uniform_bind_group_layout,
            pipelines,
            premultiply_pipeline,
            unpremultiply_pipeline,
            downsample_pipeline,
            downsample_premultiplied_pipeline,
            upsample_unpremultiply_pipeline,
            outline_near_pipeline,
            composite_pipelines,
            scratch: Mutex::new(Vec::new()),
        }
    }

    /// Lets go of the textures kept for the next chain (after a failed frame, they may be invalid).
    pub fn discard_temporary_textures(&self) {
        self.scratch
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clear();
    }

    fn scratch_textures(
        &self,
        context: &GpuContext,
        width: u32,
        height: u32,
    ) -> Result<[wgpu::Texture; 2], gpu::GpuError> {
        let mut scratch = self.scratch.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(index) = scratch
            .iter()
            .position(|kept| kept.width == width && kept.height == height)
        {
            let kept = scratch.remove(index);
            let textures = kept.textures.clone();
            scratch.insert(0, kept);
            return Ok(textures);
        }
        let textures = [
            context.create_render_texture(width, height, "effects-scratch-texture")?,
            context.create_render_texture(width, height, "effects-scratch-texture")?,
        ];
        scratch.insert(
            0,
            EffectScratch {
                width,
                height,
                textures: textures.clone(),
            },
        );
        // Dropped, not destroyed: commands recorded but not yet submitted may still use them.
        scratch.truncate(KEPT_SCRATCH_SIZES);
        Ok(textures)
    }

    pub fn apply(
        &self,
        context: &GpuContext,
        ApplyEffectsOptions {
            source,
            width,
            height,
            passes,
        }: ApplyEffectsOptions<'_>,
    ) -> Result<wgpu::Texture, EffectsError> {
        // A frame of its own: it submits its encoder before returning. Submit any encoder holding this
        // context's work (`*_with_encoder`, `*_into`) before calling it (see `GpuContext::uniform_buffer`).
        context.recycle_uniform_buffers();
        let mut encoder =
            context
                .device()
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("effects-command-encoder"),
                });
        let output = self
            .apply_with_encoder(
                context,
                &mut encoder,
                ApplyEffectsOptions {
                    source,
                    width,
                    height,
                    passes,
                },
            )
            .inspect_err(|_| context.flush_uniform_writes())?;
        context.queue().submit([encoder.finish()]);
        Ok(output)
    }

    pub fn apply_with_encoder(
        &self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        options: ApplyEffectsOptions<'_>,
    ) -> Result<wgpu::Texture, EffectsError> {
        if options.passes.is_empty() {
            return Err(EffectsError::MissingEffectPasses);
        }
        let output_texture =
            context.create_render_texture(options.width, options.height, "effects-output")?;
        self.apply_into(context, encoder, options, &output_texture)?;
        Ok(output_texture)
    }

    /// Writes the effect chain's result into `output_texture` (`width` x `height`, not the source),
    /// for a caller that keeps its own textures from frame to frame.
    pub fn apply_into(
        &self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        ApplyEffectsOptions {
            source,
            width,
            height,
            passes,
        }: ApplyEffectsOptions<'_>,
        output_texture: &wgpu::Texture,
    ) -> Result<(), EffectsError> {
        if passes.is_empty() {
            return Err(EffectsError::MissingEffectPasses);
        }
        // A glow or an outline ends with a pass that draws the source with the chain's result.
        let (body, composite) = match passes.split_last() {
            Some((last, rest)) => match self.composite_pipelines.get(&last.shader) {
                Some(pipeline) => (rest, Some((last, pipeline))),
                None => (passes, None),
            },
            None => (passes, None),
        };
        if let Some(misplaced) = body
            .iter()
            .find(|pass| self.composite_pipelines.contains_key(&pass.shader))
        {
            return Err(EffectsError::MisplacedPass {
                shader: misplaced.shader.clone(),
            });
        }
        // The passes before the chain's last run of blur passes run at full size (a glow keeps its
        // bright parts before it is shrunk, so a thin bright line still glows); that run may use a
        // smaller copy.
        let (full_size_passes, blur_passes) = body.split_at(trailing_blur_start(body));
        let downsample = blur_downsample(blur_passes);
        let full_size = [width, height];

        // The source holds straight color, and a transparent texel is (0, 0, 0, 0). Filtering
        // straight color pulls edges towards black (a dark halo around blurred text, graphics and
        // scaled-down clips), so the passes run on premultiplied color, made straight again after.
        let result = match downsample {
            None => {
                let full = self.scratch_textures(context, width, height)?;
                self.run_pass(
                    context,
                    encoder,
                    PassOptions::new(&self.premultiply_pipeline, source, &full[0]),
                );
                let at = self.run_passes(context, encoder, body, &full, full_size, None)?;
                full[at].clone()
            }
            Some(factors) => {
                let small_size = [width.div_ceil(factors[0]), height.div_ceil(factors[1])];
                let uniforms = DownsampleUniformBuffer {
                    output_size: small_size.map(|side| side as f32),
                    source_size: [width as f32, height as f32],
                };
                let small = self.scratch_textures(context, small_size[0], small_size[1])?;
                if full_size_passes.is_empty() {
                    self.run_pass(
                        context,
                        encoder,
                        PassOptions {
                            uniforms: Some(bytemuck::bytes_of(&uniforms)),
                            ..PassOptions::new(&self.downsample_pipeline, source, &small[0])
                        },
                    );
                } else {
                    let full = self.scratch_textures(context, width, height)?;
                    self.run_pass(
                        context,
                        encoder,
                        PassOptions::new(&self.premultiply_pipeline, source, &full[0]),
                    );
                    let at = self.run_passes(
                        context,
                        encoder,
                        full_size_passes,
                        &full,
                        full_size,
                        None,
                    )?;
                    self.run_pass(
                        context,
                        encoder,
                        PassOptions {
                            uniforms: Some(bytemuck::bytes_of(&uniforms)),
                            ..PassOptions::new(
                                &self.downsample_premultiplied_pipeline,
                                &full[at],
                                &small[0],
                            )
                        },
                    );
                }
                let at = self.run_passes(
                    context,
                    encoder,
                    blur_passes,
                    &small,
                    small_size,
                    Some(factors),
                )?;
                small[at].clone()
            }
        };

        if let Some((composite, pipeline)) = composite {
            // Reads the result (stretched back if it ran smaller) and the source, and writes
            // straight color itself.
            let uniforms = pack_effect_uniforms(composite, width, height)?;
            self.run_pass(
                context,
                encoder,
                PassOptions {
                    uniforms: Some(bytemuck::bytes_of(&uniforms)),
                    source: Some(source),
                    ..PassOptions::new(pipeline, &result, output_texture)
                },
            );
            return Ok(());
        }
        let finish = if downsample.is_some() {
            &self.upsample_unpremultiply_pipeline
        } else {
            &self.unpremultiply_pipeline
        };
        self.run_pass(
            context,
            encoder,
            PassOptions::new(finish, &result, output_texture),
        );
        Ok(())
    }

    /// Runs `passes` in turn on `pair`, starting from what `pair[0]` holds, at `size`. A blur pass is
    /// measured in texels of a copy shrunk by `downsample`. Returns which texture holds the result.
    fn run_passes(
        &self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        passes: &[EffectPass],
        pair: &[wgpu::Texture; 2],
        [width, height]: [u32; 2],
        downsample: Option<[u32; 2]>,
    ) -> Result<usize, EffectsError> {
        let mut current = 0;
        let mut near_outline = None;
        for pass in passes {
            let pipeline = self.pipelines.get(&pass.shader).ok_or_else(|| {
                EffectsError::UnknownEffectShader {
                    shader: pass.shader.clone(),
                }
            })?;
            let mut uniforms = pack_effect_uniforms(pass, width, height)?;
            if let Some(factors) = downsample {
                scale_blur_uniforms(&mut uniforms, factors);
            }
            let spreads = pass.shader == OUTLINE_SPREAD_SHADER_ID;
            if spreads && near_outline.is_none() {
                near_outline =
                    Some(self.near_outline(context, encoder, &pair[current], uniforms)?);
            }
            let table = if reads_table(&pass.shader) {
                let id = pass.table.as_deref().unwrap_or_default();
                Some(
                    context
                        .table(id)
                        .ok_or_else(|| EffectsError::MissingTable {
                            shader: pass.shader.clone(),
                            table: id.to_string(),
                        })?,
                )
            } else {
                None
            };
            self.run_pass(
                context,
                encoder,
                PassOptions {
                    uniforms: Some(bytemuck::bytes_of(&uniforms)),
                    source: near_outline.as_ref().filter(|_| spreads),
                    table: table.as_ref(),
                    ..PassOptions::new(pipeline, &pair[current], &pair[1 - current])
                },
            );
            current = 1 - current;
        }
        Ok(current)
    }

    /// The map of where an outline can be, for its spread passes: `clip` (premultiplied) in cells of
    /// `OUTLINE_CELL` texels, widened by the outline's reach. `spread` is the first pass's uniforms.
    fn near_outline(
        &self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        clip: &wgpu::Texture,
        spread: EffectUniformBuffer,
    ) -> Result<wgpu::Texture, gpu::GpuError> {
        let [width, height] = spread.resolution.map(|side| side as u32);
        let map = self.scratch_textures(
            context,
            width.div_ceil(OUTLINE_CELL),
            height.div_ceil(OUTLINE_CELL),
        )?;
        let cells = (spread.scalars[1] / OUTLINE_CELL as f32).ceil();
        for (step, input, output) in [
            (0.0, clip, &map[0]),
            (1.0, &map[0], &map[1]),
            (2.0, &map[1], &map[0]),
        ] {
            let uniforms = EffectUniformBuffer {
                scalars: [step, cells, 0.0, 0.0],
                ..spread
            };
            self.run_pass(
                context,
                encoder,
                PassOptions {
                    uniforms: Some(bytemuck::bytes_of(&uniforms)),
                    ..PassOptions::new(&self.outline_near_pipeline, input, output)
                },
            );
        }
        Ok(map[0].clone())
    }

    /// Draws one full-screen pass from `input` into `output`, cleared first.
    fn run_pass(
        &self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        PassOptions {
            pipeline,
            input,
            output,
            uniforms,
            source,
            table,
        }: PassOptions<'_>,
    ) {
        let texture_bind_group = |texture: &wgpu::Texture| {
            let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
            context
                .device()
                .create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("effects-texture-bind-group"),
                    layout: context.texture_sampler_bind_group_layout(),
                    entries: &[
                        wgpu::BindGroupEntry {
                            binding: 0,
                            resource: wgpu::BindingResource::TextureView(&view),
                        },
                        wgpu::BindGroupEntry {
                            binding: 1,
                            resource: wgpu::BindingResource::Sampler(context.linear_sampler()),
                        },
                    ],
                })
        };
        let input_bind_group = texture_bind_group(input);
        let source_bind_group = source.map(texture_bind_group);
        let output_view = output.create_view(&wgpu::TextureViewDescriptor::default());
        let uniform_bind_group = uniforms.map(|contents| {
            let uniform_buffer =
                context.uniform_buffer("effects-uniform-buffer", contents);
            context
                .device()
                .create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("effects-uniform-bind-group"),
                    layout: &self.uniform_bind_group_layout,
                    entries: &[wgpu::BindGroupEntry {
                        binding: 0,
                        resource: uniform_buffer.as_entire_binding(),
                    }],
                })
        });
        let mut render_pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("effects-render-pass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &output_view,
                resolve_target: None,
                depth_slice: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            occlusion_query_set: None,
            timestamp_writes: None,
            multiview_mask: None,
        });
        render_pass.set_pipeline(pipeline);
        render_pass.set_vertex_buffer(0, context.fullscreen_quad().slice(..));
        render_pass.set_bind_group(0, &input_bind_group, &[]);
        if let Some(uniform_bind_group) = &uniform_bind_group {
            render_pass.set_bind_group(1, uniform_bind_group, &[]);
        }
        if let Some(group) = source_bind_group.as_ref().or(table) {
            render_pass.set_bind_group(2, group, &[]);
        }
        render_pass.draw(0..6, 0..1);
    }
}

/// One full-screen pass of an effect chain.
struct PassOptions<'a> {
    pipeline: &'a wgpu::RenderPipeline,
    input: &'a wgpu::Texture,
    output: &'a wgpu::Texture,
    /// Group 1, for a pipeline that has uniforms.
    uniforms: Option<&'a [u8]>,
    /// The chain's source, as group 2, for a pass that composites over it, or the map an outline's
    /// spread reads.
    source: Option<&'a wgpu::Texture>,
    /// A table of colors, as group 2, for a pass that looks colors up (it has no `source`).
    table: Option<&'a wgpu::BindGroup>,
}

impl<'a> PassOptions<'a> {
    fn new(
        pipeline: &'a wgpu::RenderPipeline,
        input: &'a wgpu::Texture,
        output: &'a wgpu::Texture,
    ) -> Self {
        Self {
            pipeline,
            input,
            output,
            uniforms: None,
            source: None,
            table: None,
        }
    }
}

/// Where the chain's last run of blur passes starts.
fn trailing_blur_start(passes: &[EffectPass]) -> usize {
    passes
        .iter()
        .rposition(|pass| pass.shader != GAUSSIAN_BLUR_SHADER_ID)
        .map_or(0, |index| index + 1)
}

/// How much smaller, per side, a chain of horizontal and vertical Gaussian blur passes can run.
/// The passes add up to one blur per direction (their variances add); a side halves while that
/// blur still spans `MIN_DOWNSAMPLED_SIGMA` texels of the copy, up to `MAX_BLUR_DOWNSAMPLE`. `None`
/// keeps the full size: a blur too narrow to shrink, or a pass that is not a plain horizontal or
/// vertical Gaussian blur.
fn blur_downsample(passes: &[EffectPass]) -> Option<[u32; 2]> {
    let mut variance = [0.0_f32; 2];
    for pass in passes {
        if pass.shader != GAUSSIAN_BLUR_SHADER_ID {
            return None;
        }
        let sigma = read_number_uniform(pass, "u_sigma").ok()?;
        let axis = match read_vec2_uniform(pass, "u_direction").ok()? {
            [x, y] if x == 1.0 && y == 0.0 => 0,
            [x, y] if x == 0.0 && y == 1.0 => 1,
            _ => return None,
        };
        if !sigma.is_finite() {
            return None;
        }
        variance[axis] += sigma * sigma;
    }
    let factors = variance.map(|variance| {
        let sigma = variance.sqrt();
        let mut factor = 1;
        while factor < MAX_BLUR_DOWNSAMPLE && sigma / (factor * 2) as f32 >= MIN_DOWNSAMPLED_SIGMA {
            factor *= 2;
        }
        factor
    });
    (factors != [1, 1]).then_some(factors)
}

/// Measures a blur pass in texels of a copy shrunk by `factors`: its sigma and its tap spacing
/// shrink with the side it blurs along. Taps stay at least one texel apart, as at full size.
fn scale_blur_uniforms(uniforms: &mut EffectUniformBuffer, factors: [u32; 2]) {
    let factor = (if uniforms.direction[0] != 0.0 {
        factors[0]
    } else {
        factors[1]
    }) as f32;
    uniforms.scalars[0] /= factor;
    uniforms.scalars[1] = (uniforms.scalars[1] / factor).max(1.0);
}

fn pack_effect_uniforms(
    pass: &EffectPass,
    width: u32,
    height: u32,
) -> Result<EffectUniformBuffer, EffectsError> {
    let shader = pass.shader.as_str();
    let mut uniforms = EffectUniformBuffer {
        resolution: [width as f32, height as f32],
        direction: [0.0, 0.0],
        scalars: [0.0; 4],
        extra: [0.0; 4],
    };
    let unsupported = |uniform: &String| EffectsError::UnsupportedUniform {
        shader: shader.to_string(),
        uniform: uniform.clone(),
    };

    if shader == GAUSSIAN_BLUR_SHADER_ID {
        let sigma = read_number_uniform(pass, "u_sigma")?;
        let step = read_number_uniform(pass, "u_step")?;
        let direction = read_vec2_uniform(pass, "u_direction")?;
        if let Some(uniform) = pass
            .uniforms
            .keys()
            .find(|uniform| !["u_sigma", "u_step", "u_direction"].contains(&uniform.as_str()))
        {
            return Err(unsupported(uniform));
        }
        uniforms.direction = direction;
        uniforms.scalars = [sigma, step, 0.0, 0.0];
        return Ok(uniforms);
    }

    let names = number_uniforms(shader).ok_or_else(|| EffectsError::UnknownEffectShader {
        shader: shader.to_string(),
    })?;
    if let Some(uniform) = pass
        .uniforms
        .keys()
        .find(|uniform| !names.contains(&uniform.as_str()))
    {
        return Err(unsupported(uniform));
    }
    for (slot, name) in names.iter().enumerate() {
        let value = read_number_uniform(pass, name)?;
        if slot < 4 {
            uniforms.scalars[slot] = value;
        } else {
            uniforms.extra[slot - 4] = value;
        }
    }
    Ok(uniforms)
}

/// Whether a shader's passes name a table of colors.
fn reads_table(shader: &str) -> bool {
    TABLE_EFFECT_SHADERS.iter().any(|(id, ..)| *id == shader)
}

/// The number uniforms of a shader other than the blur, in the order its `scalars` and then its
/// `extra` hold them (at most 8).
fn number_uniforms(shader: &str) -> Option<&'static [&'static str]> {
    match shader {
        COLOR_ADJUST_SHADER_ID => Some(&[
            "u_brightness",
            "u_contrast",
            "u_saturation",
            "u_temperature",
            "u_tint",
        ]),
        SHARPEN_SHADER_ID => Some(&["u_amount", "u_sigma"]),
        GRAIN_SHADER_ID => Some(&["u_amount", "u_size", "u_seed", "u_color"]),
        GREEN_SCREEN_SHADER_ID => Some(&[
            "u_key_red",
            "u_key_green",
            "u_key_blue",
            "u_similarity",
            "u_softness",
            "u_spill",
            "u_show_mask",
        ]),
        VIGNETTE_SHADER_ID => Some(&["u_amount", "u_start"]),
        RGB_SPLIT_SHADER_ID => Some(&["u_across", "u_down"]),
        PIXELATE_SHADER_ID => Some(&["u_size"]),
        MIRROR_SHADER_ID => Some(&["u_side", "u_position"]),
        ZOOM_SHADER_ID => Some(&["u_times", "u_across", "u_down"]),
        OLD_FILM_SHADER_ID => Some(&["u_faded", "u_wear", "u_seed", "u_unit"]),
        GLOW_THRESHOLD_SHADER_ID => Some(&["u_threshold"]),
        GLOW_COMPOSITE_SHADER_ID => Some(&["u_amount"]),
        OUTLINE_SPREAD_SHADER_ID => Some(&["u_columns", "u_reach"]),
        OUTLINE_COMPOSITE_SHADER_ID => Some(&[
            "u_red",
            "u_green",
            "u_blue",
            "u_width",
            "u_fade",
            "u_opacity",
        ]),
        LUT_3D_SHADER_ID => Some(&[
            "u_strength",
            "u_start_red",
            "u_start_green",
            "u_start_blue",
            "u_end_red",
            "u_end_green",
            "u_end_blue",
        ]),
        LUT_1D_SHADER_ID => Some(&[
            "u_strength",
            "u_start_red",
            "u_start_green",
            "u_start_blue",
            "u_end_red",
            "u_end_green",
            "u_end_blue",
            "u_steps",
        ]),
        _ => None,
    }
}

fn read_number_uniform(pass: &EffectPass, uniform: &str) -> Result<f32, EffectsError> {
    let Some(value) = pass.uniforms.get(uniform) else {
        return Err(EffectsError::MissingUniform {
            shader: pass.shader.clone(),
            uniform: uniform.to_string(),
        });
    };
    match value {
        UniformValue::Number(value) => Ok(*value),
        UniformValue::Vector(_) => Err(EffectsError::InvalidNumberUniform {
            shader: pass.shader.clone(),
            uniform: uniform.to_string(),
        }),
    }
}

fn read_vec2_uniform(pass: &EffectPass, uniform: &str) -> Result<[f32; 2], EffectsError> {
    let Some(value) = pass.uniforms.get(uniform) else {
        return Err(EffectsError::MissingUniform {
            shader: pass.shader.clone(),
            uniform: uniform.to_string(),
        });
    };
    let UniformValue::Vector(values) = value else {
        return Err(EffectsError::InvalidVectorUniform {
            shader: pass.shader.clone(),
            uniform: uniform.to_string(),
            expected_length: 2,
        });
    };
    if values.len() != 2 {
        return Err(EffectsError::InvalidVectorUniform {
            shader: pass.shader.clone(),
            uniform: uniform.to_string(),
            expected_length: 2,
        });
    }
    Ok([values[0], values[1]])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blur(sigma: f32, step: f32, direction: [f32; 2]) -> EffectPass {
        EffectPass {
            shader: GAUSSIAN_BLUR_SHADER_ID.to_string(),
            uniforms: HashMap::from([
                ("u_sigma".to_string(), UniformValue::Number(sigma)),
                ("u_step".to_string(), UniformValue::Number(step)),
                (
                    "u_direction".to_string(),
                    UniformValue::Vector(direction.to_vec()),
                ),
            ]),
            table: None,
        }
    }

    #[test]
    fn a_narrow_blur_runs_at_full_size() {
        let passes = [blur(5.0, 1.0, [1.0, 0.0]), blur(7.5, 1.0, [0.0, 1.0])];
        assert_eq!(blur_downsample(&passes), None);
    }

    #[test]
    fn a_wide_blur_runs_on_a_smaller_copy_per_side() {
        // A heavy background blur on a 1080x1920 canvas: sigma 56 across and 178 down, in 8 pairs.
        let passes: Vec<EffectPass> = (0..8)
            .flat_map(|_| {
                [
                    blur(56.25 / 8f32.sqrt(), 1.99, [1.0, 0.0]),
                    blur(177.8 / 8f32.sqrt(), 6.29, [0.0, 1.0]),
                ]
            })
            .collect();
        assert_eq!(blur_downsample(&passes), Some([8, 8]));
        // Sigma 9 across: halving twice would leave 2.25 texels, so it halves once.
        let passes = [blur(9.0, 1.0, [1.0, 0.0]), blur(40.0, 4.0, [0.0, 1.0])];
        assert_eq!(blur_downsample(&passes), Some([2, 8]));
        let passes = [blur(40.0, 4.0, [0.0, 1.0])];
        assert_eq!(blur_downsample(&passes), Some([1, 8]));
    }

    #[test]
    fn other_passes_keep_the_full_size() {
        assert_eq!(blur_downsample(&[blur(40.0, 4.0, [0.6, 0.8])]), None);
        let mut other = blur(40.0, 4.0, [1.0, 0.0]);
        other.shader = "other".to_string();
        assert_eq!(blur_downsample(&[other]), None);
    }

    #[test]
    fn a_color_adjustment_fills_its_slots_in_order() {
        let pass = EffectPass {
            shader: COLOR_ADJUST_SHADER_ID.to_string(),
            uniforms: HashMap::from(
                [
                    ("u_brightness", 0.1),
                    ("u_contrast", 0.2),
                    ("u_saturation", 0.3),
                    ("u_temperature", 0.4),
                    ("u_tint", 0.5),
                ]
                .map(|(name, value)| (name.to_string(), UniformValue::Number(value))),
            ),
            table: None,
        };
        let uniforms = pack_effect_uniforms(&pass, 1920, 1080).unwrap();
        assert_eq!(uniforms.scalars, [0.1, 0.2, 0.3, 0.4]);
        assert_eq!(uniforms.extra, [0.5, 0.0, 0.0, 0.0]);
        assert_eq!(blur_downsample(&[pass.clone()]), None);

        let mut missing = pass.clone();
        missing.uniforms.remove("u_tint");
        assert!(matches!(
            pack_effect_uniforms(&missing, 1920, 1080),
            Err(EffectsError::MissingUniform { .. })
        ));
        let mut extra = pass;
        extra
            .uniforms
            .insert("u_hue".to_string(), UniformValue::Number(0.0));
        assert!(matches!(
            pack_effect_uniforms(&extra, 1920, 1080),
            Err(EffectsError::UnsupportedUniform { .. })
        ));
    }

    #[test]
    fn every_number_effect_lists_its_uniforms() {
        for (id, _, _, _) in NUMBER_EFFECT_SHADERS.into_iter().chain(COMPOSITE_SHADERS) {
            assert!(number_uniforms(id).is_some(), "{id} has no uniforms listed");
        }
        assert!(number_uniforms(OUTLINE_SPREAD_SHADER_ID).is_some());
        let grain = EffectPass {
            shader: GRAIN_SHADER_ID.to_string(),
            uniforms: HashMap::from(
                [
                    ("u_amount", 0.3),
                    ("u_size", 1.5),
                    ("u_seed", 24.0),
                    ("u_color", 1.0),
                ]
                .map(|(name, value)| (name.to_string(), UniformValue::Number(value))),
            ),
            table: None,
        };
        let uniforms = pack_effect_uniforms(&grain, 1920, 1080).unwrap();
        assert_eq!(uniforms.scalars, [0.3, 1.5, 24.0, 1.0]);
        let sharpen = EffectPass {
            shader: SHARPEN_SHADER_ID.to_string(),
            uniforms: HashMap::from(
                [("u_amount", 1.0), ("u_sigma", 2.0)]
                    .map(|(name, value)| (name.to_string(), UniformValue::Number(value))),
            ),
            table: None,
        };
        assert_eq!(
            pack_effect_uniforms(&sharpen, 1920, 1080).unwrap().scalars,
            [1.0, 2.0, 0.0, 0.0]
        );
        let green_screen = EffectPass {
            shader: GREEN_SCREEN_SHADER_ID.to_string(),
            uniforms: HashMap::from(
                [
                    ("u_key_red", 0.1),
                    ("u_key_green", 0.7),
                    ("u_key_blue", 0.2),
                    ("u_similarity", 0.4),
                    ("u_softness", 0.6),
                    ("u_spill", 1.0),
                    ("u_show_mask", 0.0),
                ]
                .map(|(name, value)| (name.to_string(), UniformValue::Number(value))),
            ),
            table: None,
        };
        let uniforms = pack_effect_uniforms(&green_screen, 1920, 1080).unwrap();
        assert_eq!(uniforms.scalars, [0.1, 0.7, 0.2, 0.4]);
        assert_eq!(uniforms.extra, [0.6, 1.0, 0.0, 0.0]);
        // A chain with anything but the blur keeps its full size.
        assert_eq!(blur_downsample(&[blur(40.0, 4.0, [1.0, 0.0]), sharpen]), None);
    }

    fn number_pass(shader: &str, uniforms: &[(&str, f32)]) -> EffectPass {
        EffectPass {
            shader: shader.to_string(),
            uniforms: uniforms
                .iter()
                .map(|(name, value)| (name.to_string(), UniformValue::Number(*value)))
                .collect(),
            table: None,
        }
    }

    #[test]
    fn a_lookup_fills_its_slots_and_names_a_table() {
        let domain = [
            ("u_strength", 0.6),
            ("u_start_red", 0.0),
            ("u_start_green", 0.1),
            ("u_start_blue", 0.2),
            ("u_end_red", 1.0),
            ("u_end_green", 1.1),
            ("u_end_blue", 1.2),
        ];
        let cube = number_pass(LUT_3D_SHADER_ID, &domain);
        let uniforms = pack_effect_uniforms(&cube, 1920, 1080).unwrap();
        assert_eq!(uniforms.scalars, [0.6, 0.0, 0.1, 0.2]);
        assert_eq!(uniforms.extra, [1.0, 1.1, 1.2, 0.0]);
        // A list of steps per channel also says how many there are.
        let mut steps = number_pass(LUT_1D_SHADER_ID, &domain);
        assert!(pack_effect_uniforms(&steps, 1920, 1080).is_err());
        steps
            .uniforms
            .insert("u_steps".to_string(), UniformValue::Number(256.0));
        assert_eq!(
            pack_effect_uniforms(&steps, 1920, 1080).unwrap().extra,
            [1.0, 1.1, 1.2, 256.0]
        );
        assert!(reads_table(LUT_3D_SHADER_ID) && reads_table(LUT_1D_SHADER_ID));
        assert!(!reads_table(GRAIN_SHADER_ID));
        // It runs at full size, before a blur that may run on a smaller copy.
        assert_eq!(trailing_blur_start(&[cube, blur(40.0, 4.0, [1.0, 0.0])]), 1);
    }

    #[test]
    fn a_glow_keeps_its_bright_parts_at_full_size_and_blurs_a_smaller_copy() {
        let threshold = number_pass(GLOW_THRESHOLD_SHADER_ID, &[("u_threshold", 0.6)]);
        let composite = number_pass(GLOW_COMPOSITE_SHADER_ID, &[("u_amount", 1.0)]);
        let body = [
            threshold.clone(),
            blur(40.0, 4.0, [1.0, 0.0]),
            blur(40.0, 4.0, [0.0, 1.0]),
        ];
        let start = trailing_blur_start(&body);
        assert_eq!(start, 1);
        assert_eq!(blur_downsample(&body[start..]), Some([8, 8]));
        // A blur alone, or a pass after the blur, as before.
        assert_eq!(trailing_blur_start(&body[1..]), 0);
        assert_eq!(trailing_blur_start(&[blur(40.0, 4.0, [1.0, 0.0]), threshold]), 2);
        assert_eq!(
            pack_effect_uniforms(&body[0], 1920, 1080).unwrap().scalars,
            [0.6, 0.0, 0.0, 0.0]
        );
        assert_eq!(
            pack_effect_uniforms(&composite, 1920, 1080).unwrap().scalars,
            [1.0, 0.0, 0.0, 0.0]
        );
    }

    #[test]
    fn an_outline_measures_at_full_size_and_ends_over_its_source() {
        let spread = |columns: f32| {
            number_pass(
                OUTLINE_SPREAD_SHADER_ID,
                &[("u_columns", columns), ("u_reach", 14.0)],
            )
        };
        let body = [spread(0.0), spread(1.0)];
        assert_eq!(trailing_blur_start(&body), 2);
        assert_eq!(blur_downsample(&body[2..]), None);
        assert_eq!(
            pack_effect_uniforms(&body[1], 1920, 1080).unwrap().scalars,
            [1.0, 14.0, 0.0, 0.0]
        );
        let composite = number_pass(
            OUTLINE_COMPOSITE_SHADER_ID,
            &[
                ("u_red", 1.0),
                ("u_green", 0.9),
                ("u_blue", 0.8),
                ("u_width", 12.0),
                ("u_fade", 0.25),
                ("u_opacity", 0.5),
            ],
        );
        let uniforms = pack_effect_uniforms(&composite, 1920, 1080).unwrap();
        assert_eq!(uniforms.scalars, [1.0, 0.9, 0.8, 12.0]);
        assert_eq!(uniforms.extra, [0.25, 0.5, 0.0, 0.0]);
    }

    #[test]
    fn a_pass_on_a_smaller_copy_is_measured_in_its_texels() {
        let mut down = pack_effect_uniforms(&blur(40.0, 4.0, [0.0, 1.0]), 540, 240).unwrap();
        scale_blur_uniforms(&mut down, [2, 8]);
        assert_eq!([down.scalars[0], down.scalars[1]], [5.0, 1.0]);
        let mut across = pack_effect_uniforms(&blur(9.0, 1.0, [1.0, 0.0]), 540, 240).unwrap();
        scale_blur_uniforms(&mut across, [2, 8]);
        assert_eq!([across.scalars[0], across.scalars[1]], [4.5, 1.0]);
    }
}
