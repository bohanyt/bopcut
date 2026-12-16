#![cfg(target_arch = "wasm32")]

// Small pictures composited apart from the preview, such as the transition picker's tiles: a
// compositor of their own draws them, so the preview's surface and textures are never touched.

use std::cell::RefCell;

use compositor::{Compositor, CompositorError, FrameDescriptor};
use gpu::{CanvasUpload, wgpu};
use js_sys::{Array, Object};
use wasm_bindgen::{JsCast, JsValue, prelude::wasm_bindgen};

use crate::gpu::{
    gpu_error_to_js, read_offscreen_canvas_property, read_property, read_serde_property, read_u32_property,
    render_texture_to_canvas, upload_canvas_texture, with_gpu_runtime,
};

thread_local! {
    static PREVIEW_COMPOSITOR: RefCell<Option<Compositor>> = const { RefCell::new(None) };
}

pub(crate) fn reset_preview_compositor() {
    PREVIEW_COMPOSITOR.with(|compositor| compositor.replace(None));
}

/// Composites `frame` with the preview compositor and returns the picture as a new canvas.
/// `textures` (`{ id, source, width, height }`) are uploaded first; a texture stays stored under
/// its id, and is written again in place when a later call names that id with the same size.
#[wasm_bindgen(js_name = renderPreviewFrame)]
pub fn render_preview_frame(options: JsValue) -> Result<wgpu::web_sys::OffscreenCanvas, JsValue> {
    let object: Object = options
        .dyn_into()
        .map_err(|_| JsValue::from_str("renderPreviewFrame expects an options object"))?;
    let frame: FrameDescriptor = read_serde_property(&object, "frame")?;
    let textures: Array = read_property(&object, "textures")?
        .dyn_into()
        .map_err(|_| JsValue::from_str("renderPreviewFrame expects a textures array"))?;

    with_gpu_runtime(|gpu_runtime| {
        gpu_runtime.context.validate_dimensions(frame.width, frame.height).map_err(gpu_error_to_js)?;
        PREVIEW_COMPOSITOR.with(|cell| {
            let mut borrow = cell.borrow_mut();
            let compositor = borrow.get_or_insert_with(|| Compositor::new(&gpu_runtime.context));

            for texture in textures.iter() {
                let texture: Object = texture
                    .dyn_into()
                    .map_err(|_| JsValue::from_str("renderPreviewFrame expects texture objects"))?;
                let id: String = read_serde_property(&texture, "id")?;
                let source = read_offscreen_canvas_property(&texture, "source")?;
                let width = read_u32_property(&texture, "width")?;
                let height = read_u32_property(&texture, "height")?;
                let upload = upload_canvas_texture(
                    &gpu_runtime.context,
                    &source,
                    width,
                    height,
                    true,
                    "preview-upload-texture",
                    compositor.texture(&id),
                )?;
                match upload {
                    CanvasUpload::New(texture) => compositor.upsert_texture(id, texture),
                    CanvasUpload::Reused(_) => compositor.texture_rewritten(&id),
                }
            }

            let rendered = compositor
                .render_frame_to_texture(&gpu_runtime.context, &frame)
                .map_err(|error| match error {
                    CompositorError::Gpu(error) => gpu_error_to_js(error),
                    _ => JsValue::from_str(&error.to_string()),
                });
            if let Err(error) = gpu_runtime.context.check_render_result("preview compositing") {
                compositor.discard_temporary_textures();
                return Err(gpu_error_to_js(error));
            }
            render_texture_to_canvas(&gpu_runtime.context, &rendered?, frame.width, frame.height)
        })
    })
}
