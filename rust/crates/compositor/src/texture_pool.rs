use std::collections::HashMap;

use gpu::{GpuContext, GpuError, wgpu};

type TextureKey = (u32, u32);

/// Sizes whose spare textures are kept. The preview renders at a new size after each resize or zoom,
/// and snapshots, exports and compound clips render at their own sizes: spares of a size no longer
/// drawn at would otherwise stay for as long as the editor is open.
const KEPT_SIZES: usize = 6;

/// A texture the pool hands out: a GPU texture, or a stand-in in tests.
pub trait PooledTexture: Clone + PartialEq {
    fn destroy(&self);
}

impl PooledTexture for wgpu::Texture {
    fn destroy(&self) {
        wgpu::Texture::destroy(self);
    }
}

struct Spares<T> {
    textures: Vec<T>,
    /// `TexturePool::acquired` when a texture of this size was last acquired.
    last_acquired: u64,
}

impl<T> Default for Spares<T> {
    fn default() -> Self {
        Self {
            textures: Vec::new(),
            last_acquired: 0,
        }
    }
}

pub struct TexturePool<T: PooledTexture = wgpu::Texture> {
    available: HashMap<TextureKey, Spares<T>>,
    in_use: Vec<(TextureKey, T)>,
    acquired: u64,
}

impl<T: PooledTexture> Default for TexturePool<T> {
    fn default() -> Self {
        Self {
            available: HashMap::new(),
            in_use: Vec::new(),
            acquired: 0,
        }
    }
}

impl TexturePool<wgpu::Texture> {
    pub fn acquire(
        &mut self,
        context: &GpuContext,
        width: u32,
        height: u32,
        label: &'static str,
    ) -> Result<wgpu::Texture, GpuError> {
        self.acquire_with(width, height, || {
            context.create_render_texture(width, height, label)
        })
    }
}

impl<T: PooledTexture> TexturePool<T> {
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

    /// Hands back a texture acquired this frame once the last pass that reads it is encoded, so a
    /// later pass of the same frame can draw into it. Passes run in the order they are encoded, so
    /// that pass still reads what was there. A frame of many blended or masked layers then takes
    /// turns with a few textures instead of holding one or more per layer. A texture the pool did not
    /// hand out (a stored picture or a kept mask) is left alone. Hand a texture back once, after its
    /// last use, and drop the handle: the pool knows a texture by identity, so a handle kept past that
    /// names whatever pass gets the texture next.
    pub fn release(&mut self, texture: &T) {
        if let Some(index) = self.in_use.iter().position(|(_, used)| used == texture) {
            let (key, texture) = self.in_use.swap_remove(index);
            self.available.entry(key).or_default().textures.push(texture);
        }
    }

    fn acquire_with<E>(
        &mut self,
        width: u32,
        height: u32,
        create: impl FnOnce() -> Result<T, E>,
    ) -> Result<T, E> {
        let key = (width, height);
        self.acquired += 1;
        let spares = self.available.entry(key).or_default();
        spares.last_acquired = self.acquired;
        let texture = match spares.textures.pop() {
            Some(texture) => texture,
            None => create()?,
        };
        self.in_use.push((key, texture.clone()));
        Ok(texture)
    }
}

impl<T: PooledTexture> Drop for TexturePool<T> {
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

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::convert::Infallible;
    use std::rc::Rc;

    use super::*;

    /// A texture stand-in that notes when it is destroyed.
    #[derive(Clone)]
    struct Fake {
        id: u32,
        destroyed: Rc<RefCell<Vec<u32>>>,
    }

    impl PartialEq for Fake {
        fn eq(&self, other: &Self) -> bool {
            self.id == other.id
        }
    }

    impl PooledTexture for Fake {
        fn destroy(&self) {
            self.destroyed.borrow_mut().push(self.id);
        }
    }

    struct Maker {
        made: u32,
        destroyed: Rc<RefCell<Vec<u32>>>,
    }

    impl Maker {
        fn new() -> Self {
            Self {
                made: 0,
                destroyed: Rc::new(RefCell::new(Vec::new())),
            }
        }

        fn take(&mut self, pool: &mut TexturePool<Fake>, width: u32, height: u32) -> Fake {
            let made = &mut self.made;
            let destroyed = &self.destroyed;
            pool.acquire_with(width, height, || {
                *made += 1;
                Ok::<_, Infallible>(Fake {
                    id: *made,
                    destroyed: destroyed.clone(),
                })
            })
            .unwrap()
        }
    }

    /// The passes of one frame of `layers` blended layers, as `composite` encodes them: each layer
    /// is drawn into a texture and blended with the frame so far into a new one, after which both
    /// are handed back.
    fn blended_frame(pool: &mut TexturePool<Fake>, maker: &mut Maker, layers: usize) -> Fake {
        let mut scene = maker.take(pool, 1080, 1920);
        for _ in 0..layers {
            let layer = maker.take(pool, 1080, 1920);
            let blended = maker.take(pool, 1080, 1920);
            pool.release(&scene);
            pool.release(&layer);
            scene = blended;
        }
        scene
    }

    #[test]
    fn a_frame_of_many_blended_layers_takes_turns_with_three_textures() {
        let mut pool = TexturePool::default();
        let mut maker = Maker::new();
        for _ in 0..3 {
            pool.recycle_frame();
            blended_frame(&mut pool, &mut maker, 12);
        }
        assert_eq!(maker.made, 3);
        assert!(maker.destroyed.borrow().is_empty());
    }

    #[test]
    fn a_released_texture_is_not_handed_out_while_a_kept_one_is_in_use() {
        let mut pool = TexturePool::default();
        let mut maker = Maker::new();
        let kept = maker.take(&mut pool, 64, 64);
        let done = maker.take(&mut pool, 64, 64);
        pool.release(&done);
        // Handing back twice before the texture is handed out again, or a texture the pool never
        // handed out, changes nothing.
        pool.release(&done);
        let stranger = Fake {
            id: 99,
            destroyed: maker.destroyed.clone(),
        };
        pool.release(&stranger);
        let next = maker.take(&mut pool, 64, 64);
        assert!(next == done);
        let fresh = maker.take(&mut pool, 64, 64);
        assert!(fresh != kept && fresh != done && fresh != stranger);
        assert_eq!(maker.made, 3);
        assert!(maker.destroyed.borrow().is_empty());
    }

    #[test]
    fn spares_of_sizes_no_longer_drawn_are_destroyed() {
        let mut pool = TexturePool::default();
        let mut maker = Maker::new();
        for size in 1..=(KEPT_SIZES as u32 + 1) {
            pool.recycle_frame();
            maker.take(&mut pool, size, size);
        }
        pool.recycle_frame();
        assert_eq!(*maker.destroyed.borrow(), vec![1]);
        drop(pool);
        assert_eq!(maker.destroyed.borrow().len(), KEPT_SIZES + 1);
    }
}
