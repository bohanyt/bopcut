use std::collections::HashMap;

use gpu::{GpuContext, GpuError, wgpu};

type TextureKey = (u32, u32);

/// Sizes whose spare textures are kept. The preview renders at a new size after each resize or zoom,
/// and snapshots, exports and compound clips render at their own sizes: spares of a size no longer
/// drawn at would otherwise stay for as long as the editor is open.
const KEPT_SIZES: usize = 8;

#[derive(Default)]
struct Spares {
    textures: Vec<wgpu::Texture>,
    /// `TexturePool::acquired` when a texture of this size was last acquired.
    last_acquired: u64,
}

#[derive(Default)]
pub struct TexturePool {
    available: HashMap<TextureKey, Spares>,
    in_use: Vec<(TextureKey, wgpu::Texture)>,
    acquired: u64,
}

impl TexturePool {
    pub fn recycle_frame(&mut self) {
        for (key, texture) in self.in_use.drain(..) {
            self.available.entry(key).or_default().textures.push(texture);
        }
        // Destroyed rather than dropped: on the web a dropped texture keeps its GPU memory until the
        // page's garbage collector runs. Frames already submitted that read them still finish first.
        while self.available.len() > KEPT_SIZES {
            let Some(oldest) = self
                .available
                .iter()
                .min_by_key(|(_, spares)| spares.last_acquired)
                .map(|(key, _)| *key)
            else {
                break;
            };
            if let Some(spares) = self.available.remove(&oldest) {
                for texture in spares.textures {
                    texture.destroy();
                }
            }
        }
    }

    pub fn acquire(
        &mut self,
        context: &GpuContext,
        width: u32,
        height: u32,
        label: &'static str,
    ) -> Result<wgpu::Texture, GpuError> {
        let key = (width, height);
        self.acquired += 1;
        let spares = self.available.entry(key).or_default();
        spares.last_acquired = self.acquired;
        let texture = match spares.textures.pop() {
            Some(texture) => texture,
            None => context.create_render_texture(width, height, label)?,
        };
        self.in_use.push((key, texture.clone()));
        Ok(texture)
    }
}

impl Drop for TexturePool {
    fn drop(&mut self) {
        for spares in self.available.values() {
            for texture in &spares.textures {
                texture.destroy();
            }
        }
        for (_, texture) in &self.in_use {
            texture.destroy();
        }
    }
}
