use std::collections::HashMap;

use bytemuck::{Pod, Zeroable};
use effects::{ApplyEffectsOptions, EffectPass, EffectPipeline, UniformValue};
use gpu::{FULLSCREEN_SHADER_SOURCE, GpuContext, wgpu};
use masks::{ApplyMaskFeatherOptions, MaskFeatherPipeline};
use thiserror::Error;

use crate::{
    BlendMode,
    feathered_masks::{FeatheredMask, FeatheredMasks},
    frame::{
        EffectPassDescriptor, EffectUniformValueDescriptor, FrameDescriptor, FrameItemDescriptor,
        LayerDescriptor, LayerMaskDescriptor, MaskMode, QuadTransformDescriptor,
        TransitionDescriptor,
    },
    motion::{MotionUniformBuffer, same_picture},
    texture_pool::TexturePool,
    texture_store::{StoredTexture, TextureStore},
    transitions::{
        TransitionKind, clamp_progress, pack_transition_params, transition_kind,
        transition_shader_source,
    },
};

const LAYER_SHADER_SOURCE: &str = include_str!("shaders/layer.wgsl");
const BLEND_SHADER_SOURCE: &str = include_str!("shaders/blend.wgsl");
const MASK_SHADER_SOURCE: &str = include_str!("shaders/mask.wgsl");
const MATTE_SHADER_SOURCE: &str = include_str!("shaders/matte.wgsl");
const MOTION_SHADER_SOURCE: &str = include_str!("shaders/motion.wgsl");
const AVERAGE_SHADER_SOURCE: &str = include_str!("shaders/average.wgsl");

/// `blend.wgsl` in normal mode, done by the blend unit: color `a * layer + (1 - a) * frame` and alpha
/// `a + (1 - a) * frame`, where `a` is the layer's alpha.
const NORMAL_BLEND: wgpu::BlendState = wgpu::BlendState {
    color: wgpu::BlendComponent {
        src_factor: wgpu::BlendFactor::SrcAlpha,
        dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
        operation: wgpu::BlendOperation::Add,
    },
    alpha: wgpu::BlendComponent {
        src_factor: wgpu::BlendFactor::One,
        dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
        operation: wgpu::BlendOperation::Add,
    },
};

pub struct RenderFrameOptions<'a, 'surface> {
    pub frame: &'a FrameDescriptor,
    pub surface: &'a wgpu::Surface<'surface>,
}

pub struct Compositor {
    textures: TextureStore,
    texture_pool: TexturePool,
    feathered_masks: FeatheredMasks,
    effects: EffectPipeline,
    masks: MaskFeatherPipeline,
    layer_uniform_bind_group_layout: wgpu::BindGroupLayout,
    layer_pipeline: wgpu::RenderPipeline,
    /// The layer pass drawing over the frame with the blend unit, for `draw_layer_over`.
    layer_over_pipeline: wgpu::RenderPipeline,
    blend_uniform_bind_group_layout: wgpu::BindGroupLayout,
    blend_pipeline: wgpu::RenderPipeline,
    mask_uniform_bind_group_layout: wgpu::BindGroupLayout,
    mask_pipeline: wgpu::RenderPipeline,
    mask_combine_pipeline: wgpu::RenderPipeline,
    matte_pipeline: wgpu::RenderPipeline,
    blend_pipeline_layout: wgpu::PipelineLayout,
    layer_pipeline_layout: wgpu::PipelineLayout,
    /// Made the first time a frame has a moving layer with motion blur.
    motion_pipelines: Option<MotionPipelines>,
    /// The vertex shader of every full-frame pass, kept for transition pipelines made on first use.
    fullscreen_shader: wgpu::ShaderModule,
    transition_uniform_bind_group_layout: wgpu::BindGroupLayout,
    transition_pipeline_layout: wgpu::PipelineLayout,
    /// One per transition kind, made the first time a frame uses that kind.
    transition_pipelines: HashMap<&'static str, wgpu::RenderPipeline>,
}

#[derive(Debug, Error)]
pub enum CompositorError {
    #[error("Texture '{texture_id}' is not available")]
    MissingTexture { texture_id: String },
    #[error("Failed to apply effects: {0}")]
    Effects(#[from] effects::EffectsError),
    #[error("Failed to present frame: {0}")]
    Gpu(#[from] gpu::GpuError),
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct LayerUniformBuffer {
    resolution: [f32; 2],
    center: [f32; 2],
    size: [f32; 2],
    rotation_radians: f32,
    opacity: f32,
    flip_x: f32,
    flip_y: f32,
    alpha_scale: f32,
    _padding: f32, // WebGL requires uniform buffer sizes to be multiples of 16 bytes.
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct BlendUniformBuffer {
    blend_mode: u32,
    _padding: [u32; 3],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct MaskUniformBuffer {
    inverted: f32,
    base_inverted: f32,
    adds: f32,
    _padding: f32,
}

/// The passes of motion blur (motion.rs).
#[derive(Clone)]
struct MotionPipelines {
    /// All moments of one picture into a layer texture, or over the frame with the blend unit.
    layer: wgpu::RenderPipeline,
    layer_over: wgpu::RenderPipeline,
    /// Two layers into one.
    average: wgpu::RenderPipeline,
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct AverageUniformBuffer {
    share: f32,
    _padding: [f32; 3],
}

/// What a pass that reads a mask makes (`shaders/mask.wgsl`).
#[derive(Clone, Copy)]
enum MaskPass {
    /// The layer, cut by the mask.
    Cut,
    /// One mask of two.
    Combine,
}

/// `TransitionUniforms` in `shaders/transitions/common.wgsl`.
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct TransitionUniformBuffer {
    resolution: [f32; 2],
    progress: f32,
    _padding: f32,
    params: [[f32; 4]; 2],
}

impl Compositor {
    pub fn new(context: &GpuContext) -> Self {
        let device = context.device();
        let fullscreen_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("compositor-fullscreen-shader"),
            source: wgpu::ShaderSource::Wgsl(FULLSCREEN_SHADER_SOURCE.into()),
        });
        let layer_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("compositor-layer-shader"),
            source: wgpu::ShaderSource::Wgsl(LAYER_SHADER_SOURCE.into()),
        });
        let blend_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("compositor-blend-shader"),
            source: wgpu::ShaderSource::Wgsl(BLEND_SHADER_SOURCE.into()),
        });
        let mask_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("compositor-mask-shader"),
            source: wgpu::ShaderSource::Wgsl(MASK_SHADER_SOURCE.into()),
        });
        let matte_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("compositor-matte-shader"),
            source: wgpu::ShaderSource::Wgsl(MATTE_SHADER_SOURCE.into()),
        });

        let layer_uniform_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("compositor-layer-uniform-layout"),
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
        let blend_uniform_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("compositor-blend-uniform-layout"),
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
        let mask_uniform_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("compositor-mask-uniform-layout"),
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

        let layer_pipeline_layout =
            device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("compositor-layer-pipeline-layout"),
                bind_group_layouts: &[
                    Some(context.texture_sampler_bind_group_layout()),
                    Some(&layer_uniform_bind_group_layout),
                ],
                immediate_size: 0,
            });
        let blend_pipeline_layout =
            device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("compositor-blend-pipeline-layout"),
                bind_group_layouts: &[
                    Some(context.texture_sampler_bind_group_layout()),
                    Some(context.texture_sampler_bind_group_layout()),
                    Some(&blend_uniform_bind_group_layout),
                ],
                immediate_size: 0,
            });
        let matte_pipeline_layout =
            device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("compositor-matte-pipeline-layout"),
                bind_group_layouts: &[
                    Some(context.texture_sampler_bind_group_layout()),
                    Some(context.texture_sampler_bind_group_layout()),
                ],
                immediate_size: 0,
            });
        let transition_uniform_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("compositor-transition-uniform-layout"),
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
        let transition_pipeline_layout =
            device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("compositor-transition-pipeline-layout"),
                bind_group_layouts: &[
                    Some(context.texture_sampler_bind_group_layout()),
                    Some(context.texture_sampler_bind_group_layout()),
                    Some(&transition_uniform_bind_group_layout),
                ],
                immediate_size: 0,
            });
        let mask_pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("compositor-mask-pipeline-layout"),
            bind_group_layouts: &[
                Some(context.texture_sampler_bind_group_layout()),
                Some(context.texture_sampler_bind_group_layout()),
                Some(&mask_uniform_bind_group_layout),
            ],
            immediate_size: 0,
        });

        let layer_pipeline_with = |label: &'static str, blend: Option<wgpu::BlendState>| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(&layer_pipeline_layout),
                vertex: wgpu::VertexState {
                    module: &fullscreen_shader,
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
                    module: &layer_shader,
                    entry_point: Some("fragment_main"),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: context.texture_format(),
                        blend,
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
        let layer_pipeline = layer_pipeline_with("compositor-layer-pipeline", None);
        let layer_over_pipeline =
            layer_pipeline_with("compositor-layer-over-pipeline", Some(NORMAL_BLEND));
        let blend_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("compositor-blend-pipeline"),
            layout: Some(&blend_pipeline_layout),
            vertex: wgpu::VertexState {
                module: &fullscreen_shader,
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
                module: &blend_shader,
                entry_point: Some("fragment_main"),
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
        });
        let create_mask_pipeline = |label, entry_point| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(&mask_pipeline_layout),
                vertex: wgpu::VertexState {
                    module: &fullscreen_shader,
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
                    module: &mask_shader,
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
        let mask_pipeline = create_mask_pipeline("compositor-mask-pipeline", "fragment_main");
        let mask_combine_pipeline =
            create_mask_pipeline("compositor-mask-combine-pipeline", "combine_main");

        let matte_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("compositor-matte-pipeline"),
            layout: Some(&matte_pipeline_layout),
            vertex: wgpu::VertexState {
                module: &fullscreen_shader,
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
                module: &matte_shader,
                entry_point: Some("fragment_main"),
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
        });

        Self {
            textures: TextureStore::default(),
            texture_pool: TexturePool::default(),
            feathered_masks: FeatheredMasks::default(),
            effects: EffectPipeline::new(context),
            masks: MaskFeatherPipeline::new(context),
            layer_uniform_bind_group_layout,
            layer_pipeline,
            layer_over_pipeline,
            blend_uniform_bind_group_layout,
            blend_pipeline,
            mask_uniform_bind_group_layout,
            mask_pipeline,
            mask_combine_pipeline,
            matte_pipeline,
            blend_pipeline_layout,
            layer_pipeline_layout,
            motion_pipelines: None,
            fullscreen_shader,
            transition_uniform_bind_group_layout,
            transition_pipeline_layout,
            transition_pipelines: HashMap::new(),
        }
    }

    pub fn upsert_texture(&mut self, id: String, texture: wgpu::Texture) {
        self.textures.upsert(id, texture);
    }

    pub fn texture(&self, id: &str) -> Option<&wgpu::Texture> {
        self.textures.get(id).map(StoredTexture::texture)
    }

    /// Notes that the texture stored for `id` was written again in place.
    pub fn texture_rewritten(&mut self, id: &str) {
        self.textures.rewritten(id);
    }

    pub fn release_texture(&mut self, id: &str) {
        self.textures.remove(id);
        self.feathered_masks.remove(id);
    }

    pub fn discard_temporary_textures(&mut self) {
        self.texture_pool = TexturePool::default();
        self.feathered_masks.clear();
        self.masks.discard_temporary_textures();
        self.effects.discard_temporary_textures();
    }

    /// Composites the frame's items over `clear_color` into a texture of the frame's size.
    fn composite(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        frame: &FrameDescriptor,
        clear_color: [f32; 4],
    ) -> Result<wgpu::Texture, CompositorError> {
        let mut scene =
            self.create_cleared_texture(context, encoder, frame.width, frame.height, clear_color)?;

        for item in &frame.items {
            match item {
                FrameItemDescriptor::Layer(layer) if draws_over_frame(layer) => {
                    self.draw_layer_over(context, encoder, frame, &scene, layer)?;
                }
                FrameItemDescriptor::Layer(layer) => {
                    let layer_texture = self.render_layer(context, encoder, frame, layer)?;
                    let blended = self.blend_texture(
                        context,
                        encoder,
                        &scene,
                        &layer_texture,
                        layer.blend_mode,
                        frame.width,
                        frame.height,
                    )?;
                    self.texture_pool.release(&scene);
                    self.texture_pool.release(&layer_texture);
                    scene = blended;
                }
                FrameItemDescriptor::Transition(transition) => {
                    let mixed = self.render_transition(context, encoder, frame, transition)?;
                    let blended = self.blend_texture(
                        context,
                        encoder,
                        &scene,
                        &mixed,
                        transition.to.blend_mode,
                        frame.width,
                        frame.height,
                    )?;
                    self.texture_pool.release(&scene);
                    self.texture_pool.release(&mixed);
                    scene = blended;
                }
                FrameItemDescriptor::SceneEffect { effect_pass_groups } => {
                    let applied = self.apply_effect_groups(
                        context,
                        encoder,
                        &scene,
                        frame.width,
                        frame.height,
                        effect_pass_groups,
                    )?;
                    self.texture_pool.release(&scene);
                    scene = applied;
                }
            }
        }
        Ok(scene)
    }

    /// Composites `frame` into the texture stored as `id`, premultiplied like an uploaded picture,
    /// for an outer frame to draw as a layer: the picture of a compound clip. The items are
    /// composited over black and over white and alpha comes from the difference (`matte.wgsl`), so
    /// nothing is read back to the CPU.
    pub fn render_frame_into_texture(
        &mut self,
        context: &GpuContext,
        frame: &FrameDescriptor,
        id: &str,
    ) -> Result<(), CompositorError> {
        self.texture_pool.recycle_frame();
        context.recycle_uniform_buffers();
        self.feathered_masks.destroy_retired();
        let mut encoder =
            context
                .device()
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("compositor-picture-encoder"),
                });
        let over_black = self
            .composite(context, &mut encoder, frame, [0.0, 0.0, 0.0, 1.0])
            .inspect_err(|_| context.flush_uniform_writes())?;
        let over_white = self
            .composite(context, &mut encoder, frame, [1.0, 1.0, 1.0, 1.0])
            .inspect_err(|_| context.flush_uniform_writes())?;
        // The picture of the previous frame is drawn over when it has the size: commands run in the
        // order they are submitted, so an earlier frame read it before.
        let kept = self
            .textures
            .get(id)
            .map(StoredTexture::texture)
            .filter(|texture| {
                texture.width() == frame.width
                    && texture.height() == frame.height
                    && texture.format() == context.texture_format()
                    && texture.usage().contains(
                        wgpu::TextureUsages::RENDER_ATTACHMENT
                            | wgpu::TextureUsages::TEXTURE_BINDING,
                    )
            })
            .cloned();
        let target = match &kept {
            Some(texture) => texture.clone(),
            None => context
                .create_render_texture(frame.width, frame.height, "compositor-picture-texture")
                .inspect_err(|_| context.flush_uniform_writes())?,
        };
        self.encode_matte(context, &mut encoder, &over_black, &over_white, &target);
        context.queue().submit([encoder.finish()]);
        if kept.is_some() {
            self.textures.rewritten(id);
        } else {
            self.textures.upsert(id.to_string(), target);
        }
        Ok(())
    }

    /// One pass of `matte.wgsl` into `target`.
    fn encode_matte(
        &self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        over_black: &wgpu::Texture,
        over_white: &wgpu::Texture,
        target: &wgpu::Texture,
    ) {
        let bind = |texture: &wgpu::Texture| {
            let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
            context
                .device()
                .create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("compositor-matte-bind-group"),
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
        let black_bind_group = bind(over_black);
        let white_bind_group = bind(over_white);
        let target_view = target.create_view(&wgpu::TextureViewDescriptor::default());
        let mut render_pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("compositor-matte-pass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &target_view,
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
        render_pass.set_pipeline(&self.matte_pipeline);
        render_pass.set_vertex_buffer(0, context.fullscreen_quad().slice(..));
        render_pass.set_bind_group(0, &black_bind_group, &[]);
        render_pass.set_bind_group(1, &white_bind_group, &[]);
        render_pass.draw(0..6, 0..1);
    }

    /// Composites all frame items into a texture and returns it.
    /// Used on backends that cannot surface-render to an arbitrary canvas (e.g. WebGL).
    pub fn render_frame_to_texture(
        &mut self,
        context: &GpuContext,
        frame: &FrameDescriptor,
    ) -> Result<wgpu::Texture, CompositorError> {
        self.texture_pool.recycle_frame();
        context.recycle_uniform_buffers();
        self.feathered_masks.destroy_retired();
        let mut encoder =
            context
                .device()
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("compositor-frame-encoder"),
                });
        let scene = self
            .composite(context, &mut encoder, frame, frame.clear.color)
            .inspect_err(|_| context.flush_uniform_writes())?;

        context.queue().submit([encoder.finish()]);
        Ok(scene)
    }

    pub fn render_frame(
        &mut self,
        context: &GpuContext,
        options: RenderFrameOptions<'_, '_>,
    ) -> Result<(), CompositorError> {
        let frame = options.frame;
        self.texture_pool.recycle_frame();
        context.recycle_uniform_buffers();
        self.feathered_masks.destroy_retired();
        let surface_texture = context.acquire_surface_texture(options.surface)?;
        let surface_view = surface_texture
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());
        let mut encoder =
            context
                .device()
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("compositor-frame-encoder"),
                });
        let scene = self
            .composite(context, &mut encoder, frame, frame.clear.color)
            .inspect_err(|_| context.flush_uniform_writes())?;

        context.encode_texture_blit_to_view(
            &mut encoder,
            &scene,
            &surface_view,
            "compositor-present-pass",
        );
        context.queue().submit([encoder.finish()]);
        surface_texture.present();
        Ok(())
    }

    fn render_layer(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        frame: &FrameDescriptor,
        layer: &LayerDescriptor,
    ) -> Result<wgpu::Texture, CompositorError> {
        if !layer.motion.is_empty() {
            return self.render_moments(context, encoder, frame, layer);
        }
        let source = self.textures.get(&layer.texture_id).ok_or_else(|| {
            CompositorError::MissingTexture {
                texture_id: layer.texture_id.clone(),
            }
        })?;

        let mut current =
            self.texture_pool
                .acquire(context, frame.width, frame.height, "compositor-layer")?;
        self.render_source_to_texture(
            context,
            encoder,
            source.texture(),
            &current,
            frame.width,
            frame.height,
            &layer.transform,
            layer.opacity,
            None,
        );

        if !layer.effect_pass_groups.is_empty() {
            let applied = self.apply_effect_groups(
                context,
                encoder,
                &current,
                frame.width,
                frame.height,
                &layer.effect_pass_groups,
            )?;
            self.texture_pool.release(&current);
            current = applied;
        }

        if let Some((mask_texture, inverted)) =
            self.mask_coverage(context, encoder, &layer.masks, frame)?
        {
            let masked = self.mask_pass(
                context,
                encoder,
                MaskPass::Cut,
                &current,
                &mask_texture,
                MaskUniformBuffer {
                    inverted: if inverted { 1.0 } else { 0.0 },
                    base_inverted: 0.0,
                    adds: 0.0,
                    _padding: 0.0,
                },
                frame,
            )?;
            self.texture_pool.release(&current);
            self.texture_pool.release(&mask_texture);
            current = masked;
        }

        Ok(current)
    }

    /// The layer at each of its moments, averaged, as a layer texture.
    fn render_moments(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        frame: &FrameDescriptor,
        layer: &LayerDescriptor,
    ) -> Result<wgpu::Texture, CompositorError> {
        let pipelines = self.motion_pipelines(context);
        if same_picture(layer) && layer.effect_pass_groups.is_empty() && layer.masks.is_empty() {
            let source = self.textures.get(&layer.texture_id).ok_or_else(|| {
                CompositorError::MissingTexture {
                    texture_id: layer.texture_id.clone(),
                }
            })?;
            let target =
                self.texture_pool
                    .acquire(context, frame.width, frame.height, "compositor-layer")?;
            self.draw_source(
                context,
                encoder,
                source.texture(),
                &target,
                &pipelines.layer,
                "compositor-motion-uniform-buffer",
                bytemuck::bytes_of(&MotionUniformBuffer::new(
                    &layer.motion,
                    frame.width,
                    frame.height,
                    alpha_scale(source.texture()),
                )),
                None,
            );
            return Ok(target);
        }
        // Neighbours of the same weight are averaged first: only a few textures are held at a time, and
        // a moment is rounded to 8 bits once per doubling instead of once per moment.
        let mut averaged: Vec<(u32, wgpu::Texture)> = Vec::new();
        for moment in &layer.motion {
            // A moment has no moments of its own.
            if !moment.motion.is_empty() {
                continue;
            }
            let drawn = self.render_layer(context, encoder, frame, moment)?;
            let mut next = (1, drawn);
            while let Some((weight, earlier)) = averaged.pop_if(|(weight, _)| *weight == next.0) {
                next = self.average(context, encoder, frame, (weight, earlier), next, &pipelines)?;
            }
            averaged.push(next);
        }
        let Some(mut whole) = averaged.pop() else {
            return Ok(self.create_cleared_texture(
                context,
                encoder,
                frame.width,
                frame.height,
                [0.0; 4],
            )?);
        };
        while let Some(earlier) = averaged.pop() {
            whole = self.average(context, encoder, frame, earlier, whole, &pipelines)?;
        }
        Ok(whole.1)
    }

    /// Two layers, each the average of so many moments, as one; both are handed back to the pool.
    fn average(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        frame: &FrameDescriptor,
        (first_weight, first): (u32, wgpu::Texture),
        (second_weight, second): (u32, wgpu::Texture),
        pipelines: &MotionPipelines,
    ) -> Result<(u32, wgpu::Texture), CompositorError> {
        let weight = first_weight + second_weight;
        let target = self.two_layer_pass(
            context,
            encoder,
            &pipelines.average,
            &first,
            &second,
            bytemuck::bytes_of(&AverageUniformBuffer {
                share: second_weight as f32 / weight as f32,
                _padding: [0.0; 3],
            }),
            frame.width,
            frame.height,
        )?;
        self.texture_pool.release(&first);
        self.texture_pool.release(&second);
        Ok((weight, target))
    }

    /// What `masks` leave of a layer, as a frame-sized mask, and whether it stands for what lies
    /// outside its shape. One mask takes no pass more than placing it; each further one takes one.
    fn mask_coverage(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        masks: &[LayerMaskDescriptor],
        frame: &FrameDescriptor,
    ) -> Result<Option<(wgpu::Texture, bool)>, CompositorError> {
        let mut coverage: Option<(wgpu::Texture, bool)> = None;
        for mask in masks {
            let shape = self.mask_on_frame(context, encoder, mask, frame)?;
            coverage = Some(match coverage {
                None => (shape, mask.outside()),
                Some((base, base_outside)) => {
                    let combined = self.mask_pass(
                        context,
                        encoder,
                        MaskPass::Combine,
                        &base,
                        &shape,
                        MaskUniformBuffer {
                            inverted: if mask.outside() { 1.0 } else { 0.0 },
                            base_inverted: if base_outside { 1.0 } else { 0.0 },
                            adds: if mask.mode == MaskMode::Add { 1.0 } else { 0.0 },
                            _padding: 0.0,
                        },
                        frame,
                    )?;
                    self.texture_pool.release(&base);
                    self.texture_pool.release(&shape);
                    (combined, false)
                }
            });
        }
        Ok(coverage)
    }

    /// One mask as a frame-sized texture: placed on the frame and feathered.
    fn mask_on_frame(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        mask: &LayerMaskDescriptor,
        frame: &FrameDescriptor,
    ) -> Result<wgpu::Texture, CompositorError> {
        let mask_source = self.textures.get(&mask.texture_id).ok_or_else(|| {
            CompositorError::MissingTexture {
                texture_id: mask.texture_id.clone(),
            }
        })?;
        let mask_source_texture = mask_source.texture().clone();
        let mask_version = mask_source.version();
        // A mask drawn in the clip's own frame is placed on the frame with the clip's transform;
        // moving or turning the clip then only changes that pass, not the mask texture.
        Ok(match &mask.transform {
            Some(transform) if mask.feather > 0.0 => {
                let kept = self.feathered_mask(
                    context,
                    encoder,
                    &mask.texture_id,
                    &mask_source_texture,
                    mask_version,
                    transform,
                    frame,
                    mask.feather,
                )?;
                match kept {
                    Some((feathered, placement)) => {
                        self.place_mask(context, encoder, &feathered, frame, &placement)?
                    }
                    None => {
                        let placed = self.place_mask(
                            context,
                            encoder,
                            &mask_source_texture,
                            frame,
                            transform,
                        )?;
                        let feathered = self
                            .feather_on_frame(context, encoder, &placed, frame, mask.feather)?;
                        self.texture_pool.release(&placed);
                        feathered
                    }
                }
            }
            Some(transform) => {
                self.place_mask(context, encoder, &mask_source_texture, frame, transform)?
            }
            None if mask.feather > 0.0 => self.feather_on_frame(
                context,
                encoder,
                &mask_source_texture,
                frame,
                mask.feather,
            )?,
            None => self.copy_texture(
                context,
                encoder,
                &mask_source_texture,
                frame.width,
                frame.height,
            )?,
        })
    }

    /// Draws a mask texture onto a frame-sized texture with `transform`.
    fn place_mask(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        mask: &wgpu::Texture,
        frame: &FrameDescriptor,
        transform: &QuadTransformDescriptor,
    ) -> Result<wgpu::Texture, CompositorError> {
        let placed = self.texture_pool.acquire(
            context,
            frame.width,
            frame.height,
            "compositor-placed-mask",
        )?;
        self.render_source_to_texture(
            context,
            encoder,
            mask,
            &placed,
            frame.width,
            frame.height,
            transform,
            1.0,
            None,
        );
        Ok(placed)
    }

    /// Feathers a frame-sized mask, for this frame only.
    fn feather_on_frame(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        mask: &wgpu::Texture,
        frame: &FrameDescriptor,
        feather: f32,
    ) -> Result<wgpu::Texture, CompositorError> {
        let output = self.texture_pool.acquire(
            context,
            frame.width,
            frame.height,
            "masks-feather-output",
        )?;
        self.masks.apply_mask_feather_into(
            context,
            encoder,
            ApplyMaskFeatherOptions {
                mask,
                width: frame.width,
                height: frame.height,
                feather,
            },
            &output,
        )?;
        Ok(output)
    }

    /// The clip's mask feathered in the clip's own frame, inside a transparent margin, and the
    /// transform that places it. It is made again only when the mask texture or the feather changes.
    ///
    /// On the frame, the distance field finds the mask's outside just past the clip's edge, but not
    /// past the frame's edge. Feathered in the clip's own frame, the margin stands for the frame
    /// around the clip, so this is only used while the clip and its margin lie inside the frame;
    /// `None` otherwise (for example a clip that fills the frame).
    #[allow(clippy::too_many_arguments)]
    fn feathered_mask(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        id: &str,
        source: &wgpu::Texture,
        version: u64,
        transform: &QuadTransformDescriptor,
        frame: &FrameDescriptor,
        feather: f32,
    ) -> Result<Option<(wgpu::Texture, QuadTransformDescriptor)>, CompositorError> {
        let (width, height) = (source.width(), source.height());
        let (clip_width, clip_height) = (transform.width.abs(), transform.height.abs());
        if clip_width < 1.0 || clip_height < 1.0 {
            return Ok(None);
        }
        // Texture pixels per frame pixel: the mask is drawn at the clip's size on the frame unless
        // that was too large for a texture.
        let texels_per_pixel = ((width as f32 / clip_width) * (height as f32 / clip_height)).sqrt();
        let texture_feather = feather * texels_per_pixel;
        // The distance field reads up to half the feather; one more pixel for rounding.
        let padding = (texture_feather / 2.0).ceil() as u32 + 1;
        let padded_width = width.saturating_add(padding.saturating_mul(2));
        let padded_height = height.saturating_add(padding.saturating_mul(2));
        let placement = QuadTransformDescriptor {
            width: transform.width * padded_width as f32 / width as f32,
            height: transform.height * padded_height as f32 / height as f32,
            ..transform.clone()
        };
        if !quad_inside_frame(&placement, frame) || context.validate_dimensions(padded_width, padded_height).is_err() {
            return Ok(None);
        }

        let feather_bits = texture_feather.to_bits();
        if let Some(kept) = self.feathered_masks.get(id)
            && kept.version == version
            && kept.feather_bits == feather_bits
            && kept.feathered.width() == padded_width
            && kept.feathered.height() == padded_height
        {
            return Ok(Some((kept.feathered.clone(), placement)));
        }

        let (padded, feathered) = match self.feathered_masks.take(id) {
            Some(kept)
                if kept.padded.width() == padded_width && kept.padded.height() == padded_height =>
            {
                (kept.padded, kept.feathered)
            }
            kept => {
                if let Some(kept) = kept {
                    self.feathered_masks.retire(kept);
                }
                (
                    context.create_render_texture(padded_width, padded_height, "compositor-feather-mask-input")?,
                    context.create_render_texture(padded_width, padded_height, "compositor-feathered-mask")?,
                )
            }
        };
        self.render_source_to_texture(
            context,
            encoder,
            source,
            &padded,
            padded_width,
            padded_height,
            &QuadTransformDescriptor {
                center_x: padded_width as f32 / 2.0,
                center_y: padded_height as f32 / 2.0,
                width: width as f32,
                height: height as f32,
                rotation_degrees: 0.0,
                flip_x: false,
                flip_y: false,
            },
            1.0,
            None,
        );
        self.masks.apply_mask_feather_into(
            context,
            encoder,
            ApplyMaskFeatherOptions {
                mask: &padded,
                width: padded_width,
                height: padded_height,
                feather: texture_feather,
            },
            &feathered,
        )?;
        self.feathered_masks.insert(
            id.to_string(),
            FeatheredMask {
                version,
                feather_bits,
                padded,
                feathered: feathered.clone(),
            },
        );
        Ok(Some((feathered, placement)))
    }

    fn apply_effect_groups(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        source: &wgpu::Texture,
        width: u32,
        height: u32,
        effect_pass_groups: &[Vec<EffectPassDescriptor>],
    ) -> Result<wgpu::Texture, CompositorError> {
        let mut current = self.copy_texture(context, encoder, source, width, height)?;
        for group in effect_pass_groups {
            let passes = map_effect_passes(group);
            let output = self
                .texture_pool
                .acquire(context, width, height, "effects-output")?;
            self.effects.apply_into(
                context,
                encoder,
                ApplyEffectsOptions {
                    source: &current,
                    width,
                    height,
                    passes: &passes,
                },
                &output,
            )?;
            self.texture_pool.release(&current);
            current = output;
        }
        Ok(current)
    }

    fn create_cleared_texture(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        width: u32,
        height: u32,
        clear_color: [f32; 4],
    ) -> Result<wgpu::Texture, gpu::GpuError> {
        let texture =
            self.texture_pool
                .acquire(context, width, height, "compositor-cleared-texture")?;
        let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
        {
            let _pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("compositor-clear-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &view,
                    resolve_target: None,
                    depth_slice: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            r: clear_color[0] as f64,
                            g: clear_color[1] as f64,
                            b: clear_color[2] as f64,
                            a: clear_color[3] as f64,
                        }),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                occlusion_query_set: None,
                timestamp_writes: None,
                multiview_mask: None,
            });
        }
        Ok(texture)
    }

    fn copy_texture(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        source: &wgpu::Texture,
        width: u32,
        height: u32,
    ) -> Result<wgpu::Texture, gpu::GpuError> {
        let texture = self
            .texture_pool
            .acquire(context, width, height, "compositor-copy-texture")?;
        self.blit_texture(context, encoder, source, &texture);
        Ok(texture)
    }

    /// Draws a layer straight onto the frame with the blend unit, only inside its bounding box: the
    /// result of `blend.wgsl` in normal mode, without a frame-sized layer texture, and without a
    /// layer pass and a blend pass over every pixel of the frame.
    fn draw_layer_over(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        frame: &FrameDescriptor,
        scene: &wgpu::Texture,
        layer: &LayerDescriptor,
    ) -> Result<(), CompositorError> {
        if !layer.motion.is_empty() {
            let scissor = layer
                .motion
                .iter()
                .filter_map(|moment| quad_scissor(&moment.transform, frame.width, frame.height))
                .reduce(Scissor::around);
            let Some(scissor) = scissor else {
                return Ok(());
            };
            let pipelines = self.motion_pipelines(context);
            let source = self.textures.get(&layer.texture_id).ok_or_else(|| {
                CompositorError::MissingTexture {
                    texture_id: layer.texture_id.clone(),
                }
            })?;
            self.draw_source(
                context,
                encoder,
                source.texture(),
                scene,
                &pipelines.layer_over,
                "compositor-motion-uniform-buffer",
                bytemuck::bytes_of(&MotionUniformBuffer::new(
                    &layer.motion,
                    frame.width,
                    frame.height,
                    alpha_scale(source.texture()),
                )),
                Some(scissor),
            );
            return Ok(());
        }
        let Some(scissor) = quad_scissor(&layer.transform, frame.width, frame.height) else {
            return Ok(());
        };
        let source = self.textures.get(&layer.texture_id).ok_or_else(|| {
            CompositorError::MissingTexture {
                texture_id: layer.texture_id.clone(),
            }
        })?;
        self.render_source_to_texture(
            context,
            encoder,
            source.texture(),
            scene,
            frame.width,
            frame.height,
            &layer.transform,
            layer.opacity,
            Some(scissor),
        );
        Ok(())
    }

    /// Draws `source` placed with `transform` into `target`. `blend_into: None` clears `target`
    /// first; `Some(scissor)` draws over what `target` holds, inside that rectangle only.
    #[allow(clippy::too_many_arguments)]
    fn render_source_to_texture(
        &self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        source: &wgpu::Texture,
        target: &wgpu::Texture,
        width: u32,
        height: u32,
        transform: &QuadTransformDescriptor,
        opacity: f32,
        blend_into: Option<Scissor>,
    ) {
        let pipeline = match blend_into {
            Some(_) => &self.layer_over_pipeline,
            None => &self.layer_pipeline,
        };
        self.draw_source(
            context,
            encoder,
            source,
            target,
            pipeline,
            "compositor-layer-uniform-buffer",
            bytemuck::bytes_of(&LayerUniformBuffer {
                resolution: [width as f32, height as f32],
                center: [transform.center_x, transform.center_y],
                size: [transform.width, transform.height],
                rotation_radians: transform.rotation_degrees.to_radians(),
                opacity,
                flip_x: if transform.flip_x { 1.0 } else { 0.0 },
                flip_y: if transform.flip_y { 1.0 } else { 0.0 },
                alpha_scale: alpha_scale(source),
                _padding: 0.0,
            }),
            blend_into,
        );
    }

    /// One pass that reads `source` as `pipeline` and `uniforms` say, into `target` (see
    /// `render_source_to_texture`).
    #[allow(clippy::too_many_arguments)]
    fn draw_source(
        &self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        source: &wgpu::Texture,
        target: &wgpu::Texture,
        pipeline: &wgpu::RenderPipeline,
        uniform_label: &'static str,
        uniforms: &[u8],
        blend_into: Option<Scissor>,
    ) {
        let source_view = source.create_view(&wgpu::TextureViewDescriptor::default());
        let target_view = target.create_view(&wgpu::TextureViewDescriptor::default());
        let source_bind_group = context
            .device()
            .create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("compositor-layer-source-bind-group"),
                layout: context.texture_sampler_bind_group_layout(),
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&source_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(context.linear_sampler()),
                    },
                ],
            });
        let uniform_buffer = context.uniform_buffer(uniform_label, uniforms);
        let uniform_bind_group = context
            .device()
            .create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("compositor-layer-uniform-bind-group"),
                layout: &self.layer_uniform_bind_group_layout,
                entries: &[wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniform_buffer.as_entire_binding(),
                }],
            });

        {
            let mut render_pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("compositor-layer-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &target_view,
                    resolve_target: None,
                    depth_slice: None,
                    ops: wgpu::Operations {
                        load: if blend_into.is_some() {
                            wgpu::LoadOp::Load
                        } else {
                            wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT)
                        },
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                occlusion_query_set: None,
                timestamp_writes: None,
                multiview_mask: None,
            });
            render_pass.set_pipeline(pipeline);
            if let Some(Scissor {
                x,
                y,
                width,
                height,
            }) = blend_into
            {
                render_pass.set_scissor_rect(x, y, width, height);
            }
            render_pass.set_vertex_buffer(0, context.fullscreen_quad().slice(..));
            render_pass.set_bind_group(0, &source_bind_group, &[]);
            render_pass.set_bind_group(1, &uniform_bind_group, &[]);
            render_pass.draw(0..6, 0..1);
        }
    }

    /// Draws `base` (a layer, or the masks before this one) with a mask, into a frame-sized texture.
    #[allow(clippy::too_many_arguments)]
    fn mask_pass(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        pass: MaskPass,
        base: &wgpu::Texture,
        mask_texture: &wgpu::Texture,
        uniforms: MaskUniformBuffer,
        frame: &FrameDescriptor,
    ) -> Result<wgpu::Texture, gpu::GpuError> {
        let target = self.texture_pool.acquire(
            context,
            frame.width,
            frame.height,
            "compositor-masked-texture",
        )?;
        let pipeline = match pass {
            MaskPass::Cut => &self.mask_pipeline,
            MaskPass::Combine => &self.mask_combine_pipeline,
        };
        let layer_view = base.create_view(&wgpu::TextureViewDescriptor::default());
        let mask_view = mask_texture.create_view(&wgpu::TextureViewDescriptor::default());
        let target_view = target.create_view(&wgpu::TextureViewDescriptor::default());

        let layer_bind_group = context
            .device()
            .create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("compositor-mask-layer-bind-group"),
                layout: context.texture_sampler_bind_group_layout(),
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&layer_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(context.linear_sampler()),
                    },
                ],
            });
        let mask_bind_group = context
            .device()
            .create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("compositor-mask-mask-bind-group"),
                layout: context.texture_sampler_bind_group_layout(),
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&mask_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(context.linear_sampler()),
                    },
                ],
            });
        let uniform_buffer =
            context.uniform_buffer(
                "compositor-mask-uniform-buffer",
                bytemuck::bytes_of(&uniforms),
            );
        let uniform_bind_group = context
            .device()
            .create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("compositor-mask-uniform-bind-group"),
                layout: &self.mask_uniform_bind_group_layout,
                entries: &[wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniform_buffer.as_entire_binding(),
                }],
            });

        {
            let mut render_pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("compositor-mask-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &target_view,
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
            render_pass.set_bind_group(0, &layer_bind_group, &[]);
            render_pass.set_bind_group(1, &mask_bind_group, &[]);
            render_pass.set_bind_group(2, &uniform_bind_group, &[]);
            render_pass.draw(0..6, 0..1);
        }
        Ok(target)
    }

    /// The two clips of `transition`, each drawn alone as a layer would be (effects and mask included),
    /// mixed by its kind's shader into a frame-sized texture in straight color.
    fn render_transition(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        frame: &FrameDescriptor,
        transition: &TransitionDescriptor,
    ) -> Result<wgpu::Texture, CompositorError> {
        let from = self.render_layer(context, encoder, frame, &transition.from)?;
        let to = match self.render_layer(context, encoder, frame, &transition.to) {
            Ok(to) => to,
            Err(error) => {
                self.texture_pool.release(&from);
                return Err(error);
            }
        };
        let kind = transition_kind(&transition.kind);
        let mixed = self.mix_transition(
            context,
            encoder,
            &from,
            &to,
            kind,
            &TransitionUniformBuffer {
                resolution: [frame.width as f32, frame.height as f32],
                progress: clamp_progress(transition.progress),
                _padding: 0.0,
                params: pack_transition_params(kind, &transition.params),
            },
            frame.width,
            frame.height,
        );
        self.texture_pool.release(&from);
        self.texture_pool.release(&to);
        Ok(mixed?)
    }

    fn transition_pipeline(
        &self,
        context: &GpuContext,
        kind: &TransitionKind,
    ) -> wgpu::RenderPipeline {
        self.full_frame_pipeline(
            context,
            "compositor-transition-pipeline",
            &self.transition_pipeline_layout,
            transition_shader_source(kind).into(),
            None,
        )
    }

    /// The pipelines of motion blur; made once, the first time they are needed.
    fn motion_pipelines(&mut self, context: &GpuContext) -> MotionPipelines {
        if let Some(pipelines) = &self.motion_pipelines {
            return pipelines.clone();
        }
        let moments = |label: &'static str, blend: Option<wgpu::BlendState>| {
            self.full_frame_pipeline(
                context,
                label,
                &self.layer_pipeline_layout,
                MOTION_SHADER_SOURCE.into(),
                blend,
            )
        };
        let pipelines = MotionPipelines {
            layer: moments("compositor-motion-pipeline", None),
            layer_over: moments("compositor-motion-over-pipeline", Some(NORMAL_BLEND)),
            average: self.full_frame_pipeline(
                context,
                "compositor-average-pipeline",
                &self.blend_pipeline_layout,
                AVERAGE_SHADER_SOURCE.into(),
                None,
            ),
        };
        self.motion_pipelines = Some(pipelines.clone());
        pipelines
    }

    /// A pipeline that runs `source` over the whole frame, for one made on first use.
    fn full_frame_pipeline(
        &self,
        context: &GpuContext,
        label: &'static str,
        layout: &wgpu::PipelineLayout,
        source: std::borrow::Cow<'_, str>,
        blend: Option<wgpu::BlendState>,
    ) -> wgpu::RenderPipeline {
        let device = context.device();
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some(label),
            source: wgpu::ShaderSource::Wgsl(source),
        });
        device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(label),
            layout: Some(layout),
            vertex: wgpu::VertexState {
                module: &self.fullscreen_shader,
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
                module: &shader,
                entry_point: Some("fragment_main"),
                targets: &[Some(wgpu::ColorTargetState {
                    format: context.texture_format(),
                    blend,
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
    }

    #[allow(clippy::too_many_arguments)]
    fn mix_transition(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        from: &wgpu::Texture,
        to: &wgpu::Texture,
        kind: &'static TransitionKind,
        uniforms: &TransitionUniformBuffer,
        width: u32,
        height: u32,
    ) -> Result<wgpu::Texture, gpu::GpuError> {
        if !self.transition_pipelines.contains_key(kind.id) {
            let pipeline = self.transition_pipeline(context, kind);
            self.transition_pipelines.insert(kind.id, pipeline);
        }
        let target = self
            .texture_pool
            .acquire(context, width, height, "compositor-transition-texture")?;
        let from_view = from.create_view(&wgpu::TextureViewDescriptor::default());
        let to_view = to.create_view(&wgpu::TextureViewDescriptor::default());
        let target_view = target.create_view(&wgpu::TextureViewDescriptor::default());
        let texture_bind_group = |label: &'static str, view: &wgpu::TextureView| {
            context
                .device()
                .create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some(label),
                    layout: context.texture_sampler_bind_group_layout(),
                    entries: &[
                        wgpu::BindGroupEntry {
                            binding: 0,
                            resource: wgpu::BindingResource::TextureView(view),
                        },
                        wgpu::BindGroupEntry {
                            binding: 1,
                            resource: wgpu::BindingResource::Sampler(context.linear_sampler()),
                        },
                    ],
                })
        };
        let from_bind_group = texture_bind_group("compositor-transition-from-bind-group", &from_view);
        let to_bind_group = texture_bind_group("compositor-transition-to-bind-group", &to_view);
        let uniform_buffer = context.uniform_buffer(
            "compositor-transition-uniform-buffer",
            bytemuck::bytes_of(uniforms),
        );
        let uniform_bind_group = context
            .device()
            .create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("compositor-transition-uniform-bind-group"),
                layout: &self.transition_uniform_bind_group_layout,
                entries: &[wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniform_buffer.as_entire_binding(),
                }],
            });
        let pipeline = &self.transition_pipelines[kind.id];
        {
            let mut render_pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("compositor-transition-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &target_view,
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
            render_pass.set_bind_group(0, &from_bind_group, &[]);
            render_pass.set_bind_group(1, &to_bind_group, &[]);
            render_pass.set_bind_group(2, &uniform_bind_group, &[]);
            render_pass.draw(0..6, 0..1);
        }
        Ok(target)
    }

    fn blend_texture(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        base: &wgpu::Texture,
        layer: &wgpu::Texture,
        blend_mode: BlendMode,
        width: u32,
        height: u32,
    ) -> Result<wgpu::Texture, CompositorError> {
        let pipeline = self.blend_pipeline.clone();
        self.two_layer_pass(
            context,
            encoder,
            &pipeline,
            base,
            layer,
            bytemuck::bytes_of(&BlendUniformBuffer {
                blend_mode: blend_mode.shader_code(),
                _padding: [0; 3],
            }),
            width,
            height,
        )
    }

    /// A pass over the frame that makes one texture of two (`blend_pipeline_layout`).
    #[allow(clippy::too_many_arguments)]
    fn two_layer_pass(
        &mut self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        pipeline: &wgpu::RenderPipeline,
        base: &wgpu::Texture,
        layer: &wgpu::Texture,
        uniforms: &[u8],
        width: u32,
        height: u32,
    ) -> Result<wgpu::Texture, CompositorError> {
        let target =
            self.texture_pool
                .acquire(context, width, height, "compositor-blended-texture")?;
        let base_view = base.create_view(&wgpu::TextureViewDescriptor::default());
        let layer_view = layer.create_view(&wgpu::TextureViewDescriptor::default());
        let target_view = target.create_view(&wgpu::TextureViewDescriptor::default());
        let base_bind_group = context
            .device()
            .create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("compositor-base-bind-group"),
                layout: context.texture_sampler_bind_group_layout(),
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&base_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(context.linear_sampler()),
                    },
                ],
            });
        let layer_bind_group = context
            .device()
            .create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("compositor-layer-bind-group"),
                layout: context.texture_sampler_bind_group_layout(),
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&layer_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(context.linear_sampler()),
                    },
                ],
            });
        let uniform_buffer = context.uniform_buffer("compositor-blend-uniform-buffer", uniforms);
        let uniform_bind_group = context
            .device()
            .create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("compositor-blend-uniform-bind-group"),
                layout: &self.blend_uniform_bind_group_layout,
                entries: &[wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniform_buffer.as_entire_binding(),
                }],
            });

        {
            let mut render_pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("compositor-blend-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &target_view,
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
            render_pass.set_bind_group(0, &base_bind_group, &[]);
            render_pass.set_bind_group(1, &layer_bind_group, &[]);
            render_pass.set_bind_group(2, &uniform_bind_group, &[]);
            render_pass.draw(0..6, 0..1);
        }
        Ok(target)
    }

    fn blit_texture(
        &self,
        context: &GpuContext,
        encoder: &mut wgpu::CommandEncoder,
        source: &wgpu::Texture,
        target: &wgpu::Texture,
    ) {
        let target_view = target.create_view(&wgpu::TextureViewDescriptor::default());
        context.encode_texture_blit_to_view(encoder, source, &target_view, "compositor-blit-pass");
    }
}

fn map_effect_passes(passes: &[EffectPassDescriptor]) -> Vec<EffectPass> {
    passes
        .iter()
        .map(|pass| EffectPass {
            shader: pass.shader.clone(),
            uniforms: pass
                .uniforms
                .iter()
                .map(|(name, value)| {
                    let uniform_value = match value {
                        EffectUniformValueDescriptor::Number(n) => UniformValue::Number(*n),
                        EffectUniformValueDescriptor::Vector(v) => UniformValue::Vector(v.clone()),
                    };
                    (name.clone(), uniform_value)
                })
                .collect(),
            table: pass.table.clone(),
        })
        .collect()
}

/// Whether all four corners of `quad` lie inside the frame.
/// A layer drawn straight onto the frame: normal blending, no effects and no mask. The others need
/// the layer alone in a texture first.
fn draws_over_frame(layer: &LayerDescriptor) -> bool {
    layer.blend_mode == BlendMode::Normal
        && layer.effect_pass_groups.is_empty()
        && layer.masks.is_empty()
        && same_picture(layer)
}

/// What a texture's alpha is multiplied with to lie between 0 and 1.
fn alpha_scale(texture: &wgpu::Texture) -> f32 {
    if texture.format() == wgpu::TextureFormat::Rgba16Float {
        1.0 / 255.0
    } else {
        1.0
    }
}

/// A rectangle of frame pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Scissor {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

impl Scissor {
    /// The smallest one around both.
    fn around(self, other: Self) -> Self {
        let (x, y) = (self.x.min(other.x), self.y.min(other.y));
        Self {
            x,
            y,
            width: (self.x + self.width).max(other.x + other.width) - x,
            height: (self.y + self.height).max(other.y + other.height) - y,
        }
    }
}

/// The frame pixels a quad can cover, with a pixel to spare on each side, or `None` when it covers
/// none (or its placement is not a finite number).
fn quad_scissor(quad: &QuadTransformDescriptor, width: u32, height: u32) -> Option<Scissor> {
    let placement = [
        quad.center_x,
        quad.center_y,
        quad.width,
        quad.height,
        quad.rotation_degrees,
    ];
    if !placement.iter().all(|value| value.is_finite()) {
        return None;
    }
    let (sin, cos) = quad.rotation_degrees.to_radians().sin_cos();
    let (half_width, half_height) = (quad.width.abs() / 2.0, quad.height.abs() / 2.0);
    let extent_x = half_width * cos.abs() + half_height * sin.abs();
    let extent_y = half_width * sin.abs() + half_height * cos.abs();
    let left = ((quad.center_x - extent_x).floor() - 1.0).max(0.0);
    let top = ((quad.center_y - extent_y).floor() - 1.0).max(0.0);
    let right = ((quad.center_x + extent_x).ceil() + 1.0).min(width as f32);
    let bottom = ((quad.center_y + extent_y).ceil() + 1.0).min(height as f32);
    if left >= right || top >= bottom {
        return None;
    }
    Some(Scissor {
        x: left as u32,
        y: top as u32,
        width: (right - left) as u32,
        height: (bottom - top) as u32,
    })
}

fn quad_inside_frame(quad: &QuadTransformDescriptor, frame: &FrameDescriptor) -> bool {
    let (sin, cos) = quad.rotation_degrees.to_radians().sin_cos();
    let (half_width, half_height) = (quad.width.abs() / 2.0, quad.height.abs() / 2.0);
    [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)]
        .iter()
        .all(|(sign_x, sign_y): &(f32, f32)| {
            let (x, y) = (sign_x * half_width, sign_y * half_height);
            let corner_x = quad.center_x + x * cos - y * sin;
            let corner_y = quad.center_y + x * sin + y * cos;
            corner_x >= 0.0
                && corner_y >= 0.0
                && corner_x <= frame.width as f32
                && corner_y <= frame.height as f32
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn quad(center: (f32, f32), size: (f32, f32), rotation_degrees: f32) -> QuadTransformDescriptor {
        QuadTransformDescriptor {
            center_x: center.0,
            center_y: center.1,
            width: size.0,
            height: size.1,
            rotation_degrees,
            flip_x: false,
            flip_y: false,
        }
    }

    #[test]
    fn a_quad_covers_its_box_with_a_pixel_to_spare() {
        let scissor = quad_scissor(&quad((960.0, 540.0), (420.0, 300.0), 0.0), 1920, 1080);
        assert_eq!(
            scissor,
            Some(Scissor {
                x: 749,
                y: 389,
                width: 422,
                height: 302
            })
        );
    }

    #[test]
    fn a_turned_quad_covers_its_turned_corners() {
        let Scissor { width, height, .. } =
            quad_scissor(&quad((960.0, 540.0), (200.0, 100.0), 90.0), 1920, 1080).unwrap();
        assert_eq!((width, height), (102, 202));
        let Scissor { width, height, .. } =
            quad_scissor(&quad((960.0, 540.0), (100.0, 100.0), 45.0), 1920, 1080).unwrap();
        assert_eq!((width, height), (144, 144));
    }

    #[test]
    fn two_boxes_are_taken_as_one_around_both() {
        let (left, right) = (
            Scissor { x: 2, y: 10, width: 5, height: 5 },
            Scissor { x: 20, y: 4, width: 10, height: 7 },
        );
        let both = Scissor { x: 2, y: 4, width: 28, height: 11 };
        assert_eq!(left.around(right), both);
        assert_eq!(right.around(left), both);
    }

    #[test]
    fn the_box_stays_inside_the_frame() {
        let scissor = quad_scissor(&quad((0.0, 1080.0), (400.0, 400.0), 0.0), 1920, 1080);
        assert_eq!(
            scissor,
            Some(Scissor {
                x: 0,
                y: 879,
                width: 201,
                height: 201
            })
        );
        assert_eq!(quad_scissor(&quad((-500.0, 540.0), (400.0, 400.0), 0.0), 1920, 1080), None);
        assert_eq!(quad_scissor(&quad((f32::NAN, 540.0), (400.0, 400.0), 0.0), 1920, 1080), None);
    }
}
