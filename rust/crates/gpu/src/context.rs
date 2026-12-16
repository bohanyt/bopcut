use wgpu::util::DeviceExt;

#[cfg(all(feature = "wasm", target_arch = "wasm32"))]
use std::{
    cell::Cell,
    sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}},
};

#[cfg(all(feature = "wasm", target_arch = "wasm32"))]
use wasm_bindgen::JsCast;

use crate::{FULLSCREEN_SHADER_SOURCE, GpuError, tables::TableStore, uniforms::Recycler};

/// The usage of textures made by `create_render_texture`: drawn into, sampled, and copied both ways.
const RENDER_TEXTURE_USAGE: wgpu::TextureUsages = wgpu::TextureUsages::TEXTURE_BINDING
    .union(wgpu::TextureUsages::COPY_DST)
    .union(wgpu::TextureUsages::COPY_SRC)
    .union(wgpu::TextureUsages::RENDER_ATTACHMENT);

/// Where `upload_offscreen_canvas_texture` put the picture.
pub enum CanvasUpload {
    /// A new texture: the previous one, if any, is no longer needed.
    New(wgpu::Texture),
    /// The previous texture, overwritten.
    Reused(wgpu::Texture),
}

#[cfg(all(feature = "wasm", target_arch = "wasm32"))]
#[derive(Debug)]
struct WebDisplay;

#[cfg(all(feature = "wasm", target_arch = "wasm32"))]
struct WebGlHealth {
    context: web_sys::WebGl2RenderingContext,
    error: Arc<Mutex<Option<String>>>,
    device_lost: Arc<AtomicBool>,
    configured_size: Cell<Option<(u32, u32)>>,
}

#[cfg(all(feature = "wasm", target_arch = "wasm32"))]
impl WebGlHealth {
    fn new(canvas: &web_sys::HtmlCanvasElement, device: &wgpu::Device) -> Result<Self, GpuError> {
        let context = canvas
            .get_context("webgl2")
            .ok()
            .flatten()
            .and_then(|context| context.dyn_into().ok())
            .ok_or(GpuError::AdapterUnavailable)?;
        let error = Arc::new(Mutex::new(None));
        let slot = Arc::clone(&error);
        // wgpu's WebGL backend delivers the error synchronously. Report it at the
        // operation boundary so validation cannot trap or look like successful rendering.
        device.on_uncaptured_error(Arc::new(move |error| {
            slot.lock().unwrap().get_or_insert_with(|| error.to_string());
        }));
        let device_lost = Arc::new(AtomicBool::new(false));
        let lost = Arc::clone(&device_lost);
        device.set_device_lost_callback(move |_, _| lost.store(true, Ordering::Relaxed));
        Ok(Self {
            context,
            error,
            device_lost,
            configured_size: Cell::new(None),
        })
    }

    fn check(&self) -> Result<(), GpuError> {
        let error = self.error.lock().unwrap().take();
        if self.device_lost.load(Ordering::Relaxed) || self.context.is_context_lost() {
            return Err(GpuError::SurfaceLost);
        }
        error.map_or(Ok(()), |error| Err(GpuError::WebGlOperation(error)))
    }

    fn check_result(&self, operation: &str) -> Result<(), GpuError> {
        use web_sys::WebGl2RenderingContext as Gl;

        let reported = self.check();
        if matches!(reported, Err(GpuError::SurfaceLost)) {
            return reported;
        }
        // The browser can set GL errors even when wgpu returns success.
        let error = self.context.get_error();
        if error == Gl::NO_ERROR {
            return reported;
        }
        if error == Gl::CONTEXT_LOST_WEBGL {
            return Err(GpuError::SurfaceLost);
        }
        // Clear any other error flags from this operation so they cannot affect a retry.
        for _ in 0..8 {
            match self.context.get_error() {
                Gl::NO_ERROR => break,
                Gl::CONTEXT_LOST_WEBGL => return Err(GpuError::SurfaceLost),
                _ => {}
            }
        }
        reported?;
        Err(GpuError::WebGlOperation(format!(
            "{operation} reported GL error {error:#06x}"
        )))
    }
}

#[cfg(all(feature = "wasm", target_arch = "wasm32"))]
impl wgpu::rwh::HasDisplayHandle for WebDisplay {
    fn display_handle(&self) -> Result<wgpu::rwh::DisplayHandle<'_>, wgpu::rwh::HandleError> {
        let raw = wgpu::rwh::WebDisplayHandle::new();
        Ok(unsafe { wgpu::rwh::DisplayHandle::borrow_raw(raw.into()) })
    }
}

const BLIT_SHADER_SOURCE: &str = include_str!("shaders/blit.wgsl");

const FULLSCREEN_QUAD_POSITIONS: [[f32; 2]; 6] = [
    [-1.0, -1.0],
    [1.0, -1.0],
    [-1.0, 1.0],
    [-1.0, 1.0],
    [1.0, -1.0],
    [1.0, 1.0],
];

pub struct GpuContext {
    instance: wgpu::Instance,
    adapter: wgpu::Adapter,
    device: wgpu::Device,
    max_texture_dimension_2d: u32,
    queue: wgpu::Queue,
    texture_format: wgpu::TextureFormat,
    fullscreen_quad: wgpu::Buffer,
    linear_sampler: wgpu::Sampler,
    nearest_sampler: wgpu::Sampler,
    texture_sampler_bind_group_layout: wgpu::BindGroupLayout,
    blit_pipeline: wgpu::RenderPipeline,
    supports_external_texture_copies: bool,
    /// The uniform buffers of `uniform_buffer`, reused from frame to frame.
    uniform_buffers: std::sync::Mutex<Recycler<wgpu::Buffer>>,
    /// The color tables of `set_table`, by id.
    tables: TableStore,
    /// The HTML canvas that the WebGL context is bound to. Only populated on the WebGL
    /// fallback path. Used by render_texture_via_gl_canvas to output frames on WebGL.
    #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
    gl_canvas: Option<web_sys::HtmlCanvasElement>,
    #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
    gl_surface: Option<wgpu::Surface<'static>>,
    #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
    gl_health: Option<WebGlHealth>,
}

impl GpuContext {
    pub async fn new() -> Result<Self, GpuError> {
        #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
        let (instance, adapter, device, queue, gl_canvas, gl_surface) = Self::acquire_device().await?;
        #[cfg(not(all(feature = "wasm", target_arch = "wasm32")))]
        let (instance, adapter, device, queue) = Self::acquire_device().await?;
        #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
        let gl_health = gl_canvas
            .as_ref()
            .map(|canvas| WebGlHealth::new(canvas, &device))
            .transpose()?;
        let texture_format = if adapter.get_info().backend == wgpu::Backend::Gl {
            wgpu::TextureFormat::Rgba8Unorm
        } else {
            wgpu::TextureFormat::Bgra8Unorm
        };
        let fullscreen_quad = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("gpu-fullscreen-quad-buffer"),
            contents: bytemuck::cast_slice(&FULLSCREEN_QUAD_POSITIONS),
            usage: wgpu::BufferUsages::VERTEX,
        });
        let linear_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("gpu-linear-sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            address_mode_w: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Nearest,
            ..Default::default()
        });
        let nearest_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("gpu-nearest-sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            address_mode_w: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Nearest,
            min_filter: wgpu::FilterMode::Nearest,
            mipmap_filter: wgpu::MipmapFilterMode::Nearest,
            ..Default::default()
        });
        let texture_sampler_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("gpu-texture-sampler-bind-group-layout"),
                entries: &[
                    wgpu::BindGroupLayoutEntry {
                        binding: 0,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Texture {
                            multisampled: false,
                            view_dimension: wgpu::TextureViewDimension::D2,
                            sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 1,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                        count: None,
                    },
                ],
            });
        let vertex_shader_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("gpu-fullscreen-shader"),
            source: wgpu::ShaderSource::Wgsl(FULLSCREEN_SHADER_SOURCE.into()),
        });
        let blit_shader_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("gpu-blit-shader"),
            source: wgpu::ShaderSource::Wgsl(BLIT_SHADER_SOURCE.into()),
        });
        let blit_pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("gpu-blit-pipeline-layout"),
            bind_group_layouts: &[Some(&texture_sampler_bind_group_layout)],
            immediate_size: 0,
        });
        let blit_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("gpu-blit-pipeline"),
            layout: Some(&blit_pipeline_layout),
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
                module: &blit_shader_module,
                entry_point: Some("fragment_main"),
                targets: &[Some(wgpu::ColorTargetState {
                    format: texture_format,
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

        let supports_external_texture_copies = adapter
            .get_downlevel_capabilities()
            .flags
            .contains(wgpu::DownlevelFlags::UNRESTRICTED_EXTERNAL_TEXTURE_COPIES);
        #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
        if let Some(health) = &gl_health {
            health.check()?;
        }

        Ok(Self {
            instance,
            adapter,
            max_texture_dimension_2d: device.limits().max_texture_dimension_2d,
            tables: TableStore::new(&device),
            device,
            queue,
            texture_format,
            fullscreen_quad,
            linear_sampler,
            nearest_sampler,
            texture_sampler_bind_group_layout,
            blit_pipeline,
            supports_external_texture_copies,
            uniform_buffers: Default::default(),
            #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
            gl_canvas,
            #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
            gl_surface,
            #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
            gl_health,
        })
    }

    #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
    async fn acquire_device() -> Result<
        (
            wgpu::Instance,
            wgpu::Adapter,
            wgpu::Device,
            wgpu::Queue,
            Option<web_sys::HtmlCanvasElement>,
            Option<wgpu::Surface<'static>>,
        ),
        GpuError,
    > {
        let mut descriptor = wgpu::InstanceDescriptor::new_without_display_handle();
        descriptor.backends = wgpu::Backends::BROWSER_WEBGPU;
        let instance = wgpu::Instance::new(descriptor);
        // wgpu 29's browser backend does not forward force_fallback_adapter.
        let webgpu_error = match Self::try_request_device(&instance, None).await {
            Ok((adapter, device, queue)) => return Ok((instance, adapter, device, queue, None, None)),
            Err(error) => error,
        };
        let (gl_instance, adapter, device, queue, canvas, surface) =
            Self::try_gl_fallback().await.map_err(|error| GpuError::BackendsUnavailable {
                webgpu: webgpu_error.to_string(),
                webgl: error.to_string(),
            })?;
        Ok((gl_instance, adapter, device, queue, Some(canvas), Some(surface)))
    }

    #[cfg(not(all(feature = "wasm", target_arch = "wasm32")))]
    async fn acquire_device()
    -> Result<(wgpu::Instance, wgpu::Adapter, wgpu::Device, wgpu::Queue), GpuError> {
        let instance = wgpu::util::new_instance_with_webgpu_detection(
            wgpu::InstanceDescriptor::new_without_display_handle(),
        )
        .await;

        match Self::try_request_device(&instance, None).await {
            Ok((adapter, device, queue)) => return Ok((instance, adapter, device, queue)),
            Err(_) => {}
        }

        Self::try_gl_fallback().await
    }

    #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
    async fn try_gl_fallback() -> Result<
        (
            wgpu::Instance,
            wgpu::Adapter,
            wgpu::Device,
            wgpu::Queue,
            web_sys::HtmlCanvasElement,
            wgpu::Surface<'static>,
        ),
        GpuError,
    > {
        let mut gl_desc = wgpu::InstanceDescriptor::new_without_display_handle();
        gl_desc.backends = wgpu::Backends::GL;
        gl_desc.display = Some(Box::new(WebDisplay));
        let gl_instance = wgpu::Instance::new(gl_desc);

        let document = web_sys::window()
            .and_then(|w| w.document())
            .ok_or(GpuError::AdapterUnavailable)?;
        let canvas: web_sys::HtmlCanvasElement = document
            .create_element("canvas")
            .map_err(|_| GpuError::AdapterUnavailable)?
            .unchecked_into();
        canvas.set_width(1);
        canvas.set_height(1);
        let surface = gl_instance.create_surface(wgpu::SurfaceTarget::Canvas(canvas.clone()))?;

        let (adapter, device, queue) =
            Self::try_request_device(&gl_instance, Some(&surface)).await?;
        Ok((gl_instance, adapter, device, queue, canvas, surface))
    }

    #[cfg(not(all(feature = "wasm", target_arch = "wasm32")))]
    async fn try_gl_fallback()
    -> Result<(wgpu::Instance, wgpu::Adapter, wgpu::Device, wgpu::Queue), GpuError> {
        Err(GpuError::AdapterUnavailable)
    }

    async fn try_request_device(
        instance: &wgpu::Instance,
        compatible_surface: Option<&wgpu::Surface<'_>>,
    ) -> Result<(wgpu::Adapter, wgpu::Device, wgpu::Queue), GpuError> {
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                compatible_surface,
                force_fallback_adapter: false,
            })
            .await
            .map_err(|_| GpuError::AdapterUnavailable)?;

        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor {
                label: Some("gpu-device"),
                required_features: wgpu::Features::empty(),
                required_limits: wgpu::Limits::downlevel_webgl2_defaults()
                    .using_resolution(adapter.limits()),
                memory_hints: wgpu::MemoryHints::Performance,
                experimental_features: wgpu::ExperimentalFeatures::disabled(),
                trace: wgpu::Trace::Off,
            })
            .await?;

        Ok((adapter, device, queue))
    }

    pub fn max_texture_dimension_2d(&self) -> u32 {
        self.max_texture_dimension_2d
    }

    pub fn validate_dimensions(&self, width: u32, height: u32) -> Result<(), GpuError> {
        let max = self.max_texture_dimension_2d();
        if width == 0 || height == 0 || width > max || height > max {
            return Err(GpuError::InvalidDimensions { width, height, max });
        }
        Ok(())
    }

    pub fn create_render_texture(
        &self,
        width: u32,
        height: u32,
        label: &'static str,
    ) -> Result<wgpu::Texture, GpuError> {
        self.validate_dimensions(width, height)?;
        Ok(self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some(label),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: self.texture_format,
            usage: RENDER_TEXTURE_USAGE,
            view_formats: &[],
        }))
    }

    pub fn instance(&self) -> &wgpu::Instance {
        &self.instance
    }

    pub fn adapter(&self) -> &wgpu::Adapter {
        &self.adapter
    }

    pub fn device(&self) -> &wgpu::Device {
        &self.device
    }

    pub fn queue(&self) -> &wgpu::Queue {
        &self.queue
    }

    /// A uniform buffer that holds `contents` for one pass of the frame being encoded. A pass used to
    /// make a new buffer of its own every frame; on the web a dropped buffer keeps its memory until the
    /// page's garbage collector runs. The buffers of earlier frames are written again instead, after
    /// `recycle_uniform_buffers` starts a frame. A write is ordered after the commands already
    /// submitted and before those of the next submit, and no two passes of a frame share a buffer.
    ///
    /// So the encoder that uses the buffer must be submitted before the next frame starts. The
    /// compositor's frames and the pipelines' own `apply`-style calls each start a frame and submit
    /// their encoder before they return; work encoded into a caller's encoder (`*_into`,
    /// `*_with_encoder`) is submitted by that caller before it starts another frame, that is before it
    /// calls one of those. A caller that holds an unsubmitted encoder across such a call lets that
    /// call's passes take the same buffers, and its own passes then read their values.
    pub fn uniform_buffer(&self, label: &'static str, contents: &[u8]) -> wgpu::Buffer {
        let size = (contents.len() as u64)
            .max(1)
            .next_multiple_of(wgpu::COPY_BUFFER_ALIGNMENT);
        let buffer = self
            .uniform_buffers
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take(size, || {
                self.device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some(label),
                    size,
                    usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                })
            });
        if contents.len() as u64 == size {
            self.queue.write_buffer(&buffer, 0, contents);
        } else {
            let mut padded = contents.to_vec();
            padded.resize(size as usize, 0);
            self.queue.write_buffer(&buffer, 0, &padded);
        }
        buffer
    }

    /// Starts a frame: the uniform buffers handed out for earlier frames can be written again. Called
    /// before the frame's first pass is encoded, after the earlier frames were submitted.
    pub fn recycle_uniform_buffers(&self) {
        self.uniform_buffers
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .recycle();
    }

    /// Submits, with no commands, the uniform writes of a frame whose encoding failed. On WebGL2 a
    /// write waits for the next submit, so a frame that kept failing before its submit would pile them
    /// up.
    pub fn flush_uniform_writes(&self) {
        self.queue.submit(std::iter::empty());
    }

    /// Stores a table of `width` x `height` x `depth` RGBA floats (red steps fastest) as `id`, for the
    /// passes that name it. It replaces the table that had the id.
    pub fn set_table(&self, id: String, size: [u32; 3], values: &[f32]) -> Result<(), GpuError> {
        self.tables.set(&self.device, &self.queue, id, size, values)?;
        self.check_error()
    }

    /// The table stored as `id`, ready to bind with `table_bind_group_layout`.
    pub fn table(&self, id: &str) -> Option<wgpu::BindGroup> {
        self.tables.get(id)
    }

    pub fn remove_table(&self, id: &str) {
        self.tables.remove(id);
    }

    pub fn table_bind_group_layout(&self) -> &wgpu::BindGroupLayout {
        self.tables.layout()
    }

    pub fn texture_format(&self) -> wgpu::TextureFormat {
        self.texture_format
    }

    pub fn fullscreen_quad(&self) -> &wgpu::Buffer {
        &self.fullscreen_quad
    }

    pub fn linear_sampler(&self) -> &wgpu::Sampler {
        &self.linear_sampler
    }

    pub fn nearest_sampler(&self) -> &wgpu::Sampler {
        &self.nearest_sampler
    }

    pub fn texture_sampler_bind_group_layout(&self) -> &wgpu::BindGroupLayout {
        &self.texture_sampler_bind_group_layout
    }

    pub fn blit_pipeline(&self) -> &wgpu::RenderPipeline {
        &self.blit_pipeline
    }

    /// Whether the GPU backend can render to arbitrary canvas surfaces.
    /// True for WebGPU, false for WebGL which can only surface-render to
    /// the specific canvas its GL context was originally created on.
    pub fn supports_surface_rendering(&self) -> bool {
        self.supports_external_texture_copies
    }

    pub fn check_error(&self) -> Result<(), GpuError> {
        #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
        if let Some(health) = &self.gl_health {
            return health.check();
        }
        Ok(())
    }

    pub fn check_render_result(&self, _operation: &str) -> Result<(), GpuError> {
        #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
        if let Some(health) = &self.gl_health {
            return health.check_result(_operation);
        }
        Ok(())
    }

    /// The HTML canvas that owns the backing WebGL context, if running on the
    /// WebGL fallback. Callers on that path can mount this canvas directly
    /// instead of copying pixels out of it every frame.
    #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
    pub fn gl_canvas(&self) -> Option<&web_sys::HtmlCanvasElement> {
        self.gl_canvas.as_ref()
    }

    pub fn render_texture_to_surface(
        &self,
        texture: &wgpu::Texture,
        surface: &wgpu::Surface<'_>,
        width: u32,
        height: u32,
    ) -> Result<(), GpuError> {
        self.configure_surface(surface, width, height)?;
        self.present_texture_to_surface(texture, surface)
    }

    pub fn present_texture_to_surface(
        &self,
        texture: &wgpu::Texture,
        surface: &wgpu::Surface<'_>,
    ) -> Result<(), GpuError> {
        let surface_texture = self.acquire_surface_texture(surface)?;
        let target_view = surface_texture
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());
        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("gpu-surface-blit-encoder"),
            });
        self.encode_texture_blit_to_view(&mut encoder, texture, &target_view, "gpu-surface-blit");
        self.queue.submit([encoder.finish()]);
        surface_texture.present();
        self.check_render_result("surface presentation")
    }

    pub fn configure_surface(
        &self,
        surface: &wgpu::Surface<'_>,
        width: u32,
        height: u32,
    ) -> Result<(), GpuError> {
        self.validate_dimensions(width, height)?;
        let config = self.build_surface_configuration(surface, width, height)?;
        #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
        if let Some(health) = &self.gl_health {
            health.configured_size.set(None);
        }
        self.check_error()?;
        surface.configure(&self.device, &config);
        self.check_render_result("surface configuration")?;
        #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
        if let Some(health) = &self.gl_health {
            health.configured_size.set(Some((width, height)));
        }
        Ok(())
    }

    fn build_surface_configuration(
        &self,
        surface: &wgpu::Surface<'_>,
        width: u32,
        height: u32,
    ) -> Result<wgpu::SurfaceConfiguration, GpuError> {
        let caps = surface.get_capabilities(&self.adapter);
        if !caps.formats.contains(&self.texture_format) {
            return Err(GpuError::UnsupportedSurfaceFormat);
        }

        Ok(wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format: self.texture_format,
            width,
            height,
            present_mode: wgpu::PresentMode::Fifo,
            alpha_mode: caps
                .alpha_modes
                .first()
                .copied()
                .unwrap_or(wgpu::CompositeAlphaMode::Auto),
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
        })
    }

    pub fn acquire_surface_texture(
        &self,
        surface: &wgpu::Surface<'_>,
    ) -> Result<wgpu::SurfaceTexture, GpuError> {
        let mut current = surface.get_current_texture();
        if matches!(current, wgpu::CurrentSurfaceTexture::Outdated)
            && let Some(config) = surface.get_configuration()
        {
            self.configure_surface(surface, config.width, config.height)?;
            current = surface.get_current_texture();
        }
        match current {
            wgpu::CurrentSurfaceTexture::Success(surface_texture)
            | wgpu::CurrentSurfaceTexture::Suboptimal(surface_texture) => Ok(surface_texture),
            wgpu::CurrentSurfaceTexture::Timeout
            | wgpu::CurrentSurfaceTexture::Occluded
            | wgpu::CurrentSurfaceTexture::Outdated => Err(GpuError::SurfaceUnavailable),
            wgpu::CurrentSurfaceTexture::Lost => Err(GpuError::SurfaceLost),
            wgpu::CurrentSurfaceTexture::Validation => Err(GpuError::SurfaceValidation),
        }
    }

    pub fn encode_texture_blit_to_view(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        texture: &wgpu::Texture,
        target_view: &wgpu::TextureView,
        label: &'static str,
    ) {
        let source_view = texture.create_view(&wgpu::TextureViewDescriptor::default());
        let bind_group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("gpu-blit-bind-group"),
            layout: &self.texture_sampler_bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&source_view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&self.linear_sampler),
                },
            ],
        });

        let mut render_pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some(label),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: target_view,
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
        render_pass.set_pipeline(&self.blit_pipeline);
        render_pass.set_vertex_buffer(0, self.fullscreen_quad.slice(..));
        render_pass.set_bind_group(0, &bind_group, &[]);
        render_pass.draw(0..6, 0..1);
    }

    #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
    pub fn import_offscreen_canvas_texture(
        &self,
        canvas: &wgpu::web_sys::OffscreenCanvas,
        width: u32,
        height: u32,
        premultiplied_alpha: bool,
        label: &'static str,
    ) -> Result<wgpu::Texture, GpuError> {
        self.upload_offscreen_canvas_texture(canvas, width, height, premultiplied_alpha, label, None)
            .map(|upload| match upload {
                CanvasUpload::New(texture) | CanvasUpload::Reused(texture) => texture,
            })
    }

    /// Copies the canvas into a texture. When `previous` has the size and format the copy needs, the
    /// copy overwrites it instead of making a new texture: video frames are uploaded many times a
    /// second, and on the web a texture that is only dropped keeps its GPU memory until the page's
    /// garbage collector runs. Overwriting is safe because the queue runs commands in order, so work
    /// already submitted still reads the old picture.
    #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
    pub fn upload_offscreen_canvas_texture(
        &self,
        canvas: &wgpu::web_sys::OffscreenCanvas,
        width: u32,
        height: u32,
        premultiplied_alpha: bool,
        label: &'static str,
        previous: Option<&wgpu::Texture>,
    ) -> Result<CanvasUpload, GpuError> {
        self.validate_dimensions(width, height)?;
        if width > canvas.width() || height > canvas.height() {
            return Err(GpuError::CanvasUploadSize);
        }
        let texture;
        let size = wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        };
        let reusable = |format: wgpu::TextureFormat, usage: wgpu::TextureUsages| {
            previous
                .filter(|texture| {
                    texture.size() == size
                        && texture.mip_level_count() == 1
                        && texture.sample_count() == 1
                        && texture.dimension() == wgpu::TextureDimension::D2
                        && texture.format() == format
                        && texture.usage() == usage
                })
                .cloned()
        };
        let reused;

        if self.supports_external_texture_copies {
            reused = reusable(self.texture_format, RENDER_TEXTURE_USAGE);
            texture = match &reused {
                Some(texture) => texture.clone(),
                None => self.create_render_texture(width, height, label)?,
            };
            self.check_render_result("upload texture allocation")?;
            self.queue.copy_external_image_to_texture(
                &wgpu::CopyExternalImageSourceInfo {
                    source: wgpu::ExternalImageSource::OffscreenCanvas(canvas.clone()),
                    origin: wgpu::Origin2d::ZERO,
                    flip_y: false,
                },
                wgpu::CopyExternalImageDestInfo {
                    texture: &texture,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                    color_space: wgpu::PredefinedColorSpace::Srgb,
                    premultiplied_alpha,
                },
                size,
            );
        } else {
            let ctx: web_sys::OffscreenCanvasRenderingContext2d = canvas
                .get_context("2d")
                .ok()
                .flatten()
                .ok_or(GpuError::CanvasRead)?
                .unchecked_into();
            let image_data = ctx
                .get_image_data(0.0, 0.0, width as f64, height as f64)
                .map_err(|_| GpuError::CanvasRead)?;
            let mut pixel_bytes = image_data.data().to_vec();
            let precise_pixels;
            let (bytes, stride) = if premultiplied_alpha
                && pixel_bytes.chunks_exact(4).any(|pixel| (1..255).contains(&pixel[3]))
            {
                // Canvas readback is straight RGBA8. A second 8-bit rounding would
                // lose edge colors even at exact pixels. Keep alpha on the byte
                // scale so every original alpha value is representable in FP16.
                precise_pixels = pixel_bytes
                    .chunks_exact(4)
                    .map(|pixel| {
                        let alpha = f32::from(pixel[3]);
                        let premultiply = |channel: u8| {
                            half::f16::from_f32(f32::from(channel) * alpha / 255.0).to_bits()
                        };
                        [
                            premultiply(pixel[0]),
                            premultiply(pixel[1]),
                            premultiply(pixel[2]),
                            half::f16::from_f32(alpha).to_bits(),
                        ]
                    })
                    .collect::<Vec<_>>();
                let usage = wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST;
                reused = reusable(wgpu::TextureFormat::Rgba16Float, usage);
                texture = match &reused {
                    Some(texture) => texture.clone(),
                    None => self.device.create_texture(&wgpu::TextureDescriptor {
                        label: Some(label),
                        size,
                        mip_level_count: 1,
                        sample_count: 1,
                        dimension: wgpu::TextureDimension::D2,
                        format: wgpu::TextureFormat::Rgba16Float,
                        usage,
                        view_formats: &[],
                    }),
                };
                (bytemuck::cast_slice(&precise_pixels), width * 8)
            } else {
                reused = reusable(self.texture_format, RENDER_TEXTURE_USAGE);
                texture = match &reused {
                    Some(texture) => texture.clone(),
                    None => self.create_render_texture(width, height, label)?,
                };
                if self.texture_format == wgpu::TextureFormat::Bgra8Unorm {
                    for pixel in pixel_bytes.chunks_exact_mut(4) {
                        pixel.swap(0, 2);
                    }
                }
                (&pixel_bytes[..], width * 4)
            };
            self.check_render_result("upload texture allocation")?;

            self.queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    texture: &texture,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                bytes,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(stride),
                    rows_per_image: Some(height),
                },
                size,
            );
        }

        self.check_render_result("texture upload")?;
        Ok(if reused.is_some() {
            CanvasUpload::Reused(texture)
        } else {
            CanvasUpload::New(texture)
        })
    }

    #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
    pub fn render_texture_to_offscreen_canvas(
        &self,
        texture: &wgpu::Texture,
        canvas: &wgpu::web_sys::OffscreenCanvas,
        width: u32,
        height: u32,
    ) -> Result<(), GpuError> {
        if self.supports_external_texture_copies {
            let surface = self
                .instance
                .create_surface(wgpu::SurfaceTarget::OffscreenCanvas(canvas.clone()))?;
            return self.render_texture_to_surface(texture, &surface, width, height);
        }

        self.render_texture_to_offscreen_canvas_via_gl_canvas(texture, canvas, width, height)
    }

    #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
    fn render_texture_to_offscreen_canvas_via_gl_canvas(
        &self,
        texture: &wgpu::Texture,
        canvas: &wgpu::web_sys::OffscreenCanvas,
        width: u32,
        height: u32,
    ) -> Result<(), GpuError> {
        let gl_canvas = self.render_texture_to_gl_canvas_surface(texture, width, height)?;

        let ctx: web_sys::OffscreenCanvasRenderingContext2d = canvas
            .get_context("2d")
            .ok()
            .flatten()
            .ok_or(GpuError::AdapterUnavailable)?
            .unchecked_into();
        ctx.clear_rect(0.0, 0.0, width as f64, height as f64);
        ctx.draw_image_with_html_canvas_element(gl_canvas, 0.0, 0.0)
            .map_err(|_| GpuError::AdapterUnavailable)?;

        Ok(())
    }

    #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
    pub fn render_texture_to_gl_canvas_surface(
        &self,
        texture: &wgpu::Texture,
        width: u32,
        height: u32,
    ) -> Result<&web_sys::HtmlCanvasElement, GpuError> {
        self.validate_dimensions(width, height)?;
        let gl_canvas = self
            .gl_canvas
            .as_ref()
            .ok_or(GpuError::AdapterUnavailable)?;

        let surface = self.gl_surface.as_ref().ok_or(GpuError::AdapterUnavailable)?;
        let health = self.gl_health.as_ref().ok_or(GpuError::AdapterUnavailable)?;
        if gl_canvas.width() != width {
            gl_canvas.set_width(width);
        }
        if gl_canvas.height() != height {
            gl_canvas.set_height(height);
        }
        if health.configured_size.get() != Some((width, height)) {
            self.configure_surface(surface, width, height)?;
        }

        health.check()?;
        self.present_texture_to_surface(texture, surface)?;

        Ok(gl_canvas)
    }

    /// Renders a texture to an arbitrary HTML canvas on the WebGL backend.
    ///
    /// WebGL can only surface-render to the canvas its GL context was originally created on.
    /// This method renders the texture to the GL canvas, then uses drawImage to copy the
    /// result to the target canvas — avoiding the async buffer readback issue entirely.
    ///
    /// The HTML canvas default color space is sRGB, so the surface may report
    /// `Rgba8UnormSrgb` as its preferred format even though our render textures use
    /// `Rgba8Unorm`. We explicitly select `Rgba8Unorm` from the surface's supported
    /// format list (WebGL2 supports both) to avoid the format mismatch.
    #[cfg(all(feature = "wasm", target_arch = "wasm32"))]
    pub fn render_texture_via_gl_canvas(
        &self,
        texture: &wgpu::Texture,
        target_canvas: &web_sys::HtmlCanvasElement,
        width: u32,
        height: u32,
    ) -> Result<(), GpuError> {
        let gl_canvas = self.render_texture_to_gl_canvas_surface(texture, width, height)?;

        let ctx: web_sys::CanvasRenderingContext2d = target_canvas
            .get_context("2d")
            .ok()
            .flatten()
            .ok_or(GpuError::AdapterUnavailable)?
            .unchecked_into();
        ctx.draw_image_with_html_canvas_element(gl_canvas, 0.0, 0.0)
            .map_err(|_| GpuError::AdapterUnavailable)?;

        Ok(())
    }
}
