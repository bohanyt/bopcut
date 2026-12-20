// Bun 1.2.18, which CI runs, does not wake up for an AbortSignal.timeout when nothing else is due: a test waiting
// for one hangs, unless a test before it left a timer behind. With this one, each file passes on its own too.
setInterval(() => {}, 50);
