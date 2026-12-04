use std::collections::HashMap;

/// Things handed out for the passes of one frame and taken back when the next frame starts, kept
/// by size: the uniform buffers of `GpuContext::uniform_buffer`.
pub(crate) struct Recycler<T> {
    available: HashMap<u64, Vec<T>>,
    in_use: Vec<(u64, T)>,
}

impl<T> Default for Recycler<T> {
    fn default() -> Self {
        Self {
            available: HashMap::new(),
            in_use: Vec::new(),
        }
    }
}

impl<T: Clone> Recycler<T> {
    /// One of size `size` that no pass of this frame uses yet: a spare from an earlier frame, or a
    /// new one from `create`.
    pub(crate) fn take(&mut self, size: u64, create: impl FnOnce() -> T) -> T {
        let item = self
            .available
            .get_mut(&size)
            .and_then(Vec::pop)
            .unwrap_or_else(create);
        self.in_use.push((size, item.clone()));
        item
    }

    /// Starts a frame: everything handed out before is a spare again.
    pub(crate) fn recycle(&mut self) {
        for (size, item) in self.in_use.drain(..) {
            self.available.entry(size).or_default().push(item);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn take(recycler: &mut Recycler<u32>, made: &mut u32, size: u64) -> u32 {
        recycler.take(size, || {
            *made += 1;
            *made
        })
    }

    #[test]
    fn a_frame_gets_one_per_pass_and_later_frames_reuse_them() {
        let mut recycler = Recycler::default();
        let mut made = 0;
        for _ in 0..3 {
            recycler.recycle();
            let frame: Vec<u32> = (0..5).map(|_| take(&mut recycler, &mut made, 32)).collect();
            let mut distinct = frame.clone();
            distinct.sort_unstable();
            distinct.dedup();
            assert_eq!(distinct.len(), 5, "two passes of one frame shared {frame:?}");
        }
        assert_eq!(made, 5);
    }

    #[test]
    fn sizes_are_kept_apart() {
        let mut recycler = Recycler::default();
        let mut made = 0;
        let small = take(&mut recycler, &mut made, 16);
        recycler.recycle();
        let large = take(&mut recycler, &mut made, 64);
        assert_ne!(small, large);
        assert_eq!(take(&mut recycler, &mut made, 16), small);
        assert_eq!(made, 2);
    }

    #[test]
    fn nothing_goes_back_before_the_next_frame() {
        let mut recycler = Recycler::default();
        let mut made = 0;
        take(&mut recycler, &mut made, 32);
        take(&mut recycler, &mut made, 32);
        assert_eq!(made, 2);
        recycler.recycle();
        recycler.recycle();
        take(&mut recycler, &mut made, 32);
        take(&mut recycler, &mut made, 32);
        take(&mut recycler, &mut made, 32);
        assert_eq!(made, 3);
    }
}
