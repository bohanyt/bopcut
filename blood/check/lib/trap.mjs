/**
 * Runs in a page before anything else. From `window.trapNext = true` on, the next move of the
 * pointer makes the module trap for real: the move is handled, and then the frame is written
 * outside the module's memory. What the move changed is lost with the module, as after a mistake
 * in its code.
 */
export function trapOnAMove() {
	const MOVE = 3;
	const { instantiate } = WebAssembly;
	WebAssembly.instantiate = async (...args) => {
		const made = await instantiate.apply(WebAssembly, args);
		const instance = made.instance ?? made;
		const step_surface = (handle, now, kind, mods, a, b, header, words) => {
			if (window.trapNext && kind === MOVE) {
				window.trapNext = false;
				header = 0xfffffff0;
			}
			return instance.exports.step_surface(
				handle,
				now,
				kind,
				mods,
				a,
				b,
				header,
				words,
			);
		};
		const stand = { exports: { ...instance.exports, step_surface } };
		return made.instance ? { module: made.module, instance: stand } : stand;
	};
}
