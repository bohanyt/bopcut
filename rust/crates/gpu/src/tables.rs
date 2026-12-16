//! Tables of RGBA floats that shaders read texel by texel, such as the colors of a LUT or of a curve.
//! They are stored by id, so a table that does not change is sent to the GPU once.

use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};

use crate::GpuError;

/// The floats and the bytes of one texel (RGBA, 32 bits a channel).
const TEXEL_FLOATS: u64 = 4;
const TEXEL_BYTES: u32 = 16;

pub(crate) struct TableStore {
    layout: wgpu::BindGroupLayout,
    tables: Mutex<HashMap<String, wgpu::BindGroup>>,
}

impl TableStore {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("gpu-table-bind-group-layout"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::FRAGMENT,
                // 32-bit floats cannot be filtered everywhere: shaders load the texels and mix them.
                ty: wgpu::BindingType::Texture {
                    multisampled: false,
                    view_dimension: wgpu::TextureViewDimension::D3,
                    sample_type: wgpu::TextureSampleType::Float { filterable: false },
                },
                count: None,
            }],
        });
        Self {
            layout,
            tables: Mutex::new(HashMap::new()),
        }
    }

    pub(crate) fn layout(&self) -> &wgpu::BindGroupLayout {
        &self.layout
    }

    pub(crate) fn get(&self, id: &str) -> Option<wgpu::BindGroup> {
        self.lock().get(id).cloned()
    }

    pub(crate) fn remove(&self, id: &str) {
        // Dropped, not destroyed: commands recorded but not yet submitted may still read it.
        self.lock().remove(id);
    }

    pub(crate) fn set(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        id: String,
        size: [u32; 3],
        values: &[f32],
    ) -> Result<(), GpuError> {
        check_table(size, values.len(), device.limits().max_texture_dimension_3d)?;
        let [width, height, depth] = size;
        let extent = wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: depth,
        };
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("gpu-table-texture"),
            size: extent,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D3,
            format: wgpu::TextureFormat::Rgba32Float,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        queue.write_texture(
            texture.as_image_copy(),
            bytemuck::cast_slice(values),
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(width * TEXEL_BYTES),
                rows_per_image: Some(height),
            },
            extent,
        );
        let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
        let table = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("gpu-table-bind-group"),
            layout: &self.layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(&view),
            }],
        });
        self.lock().insert(id, table);
        Ok(())
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, wgpu::BindGroup>> {
        self.tables.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Throws out a table the GPU cannot hold, or whose values are not one RGBA color per texel.
fn check_table(size: [u32; 3], floats: usize, max: u32) -> Result<(), GpuError> {
    let texels: u64 = size.iter().map(|side| u64::from(*side)).product();
    if size.iter().any(|side| *side == 0 || *side > max) || floats as u64 != texels * TEXEL_FLOATS {
        let [width, height, depth] = size;
        return Err(GpuError::InvalidTable {
            width,
            height,
            depth,
            floats,
            max,
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_table_holds_one_color_per_texel() {
        assert!(check_table([33, 33, 33], 33 * 33 * 33 * 4, 256).is_ok());
        assert!(check_table([256, 1, 1], 1024, 256).is_ok());
        assert!(check_table([33, 33, 33], 33 * 33 * 33 * 3, 256).is_err());
        assert!(check_table([0, 1, 1], 0, 256).is_err());
        assert!(check_table([257, 1, 1], 257 * 4, 256).is_err());
    }
}
