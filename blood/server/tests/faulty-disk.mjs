// A disk for the checks that fills up, or at which the server stops: before a write, in the middle
// of it, or after it. It writes real files, so what is left behind is what a real stop leaves.

export class Died extends Error {
	constructor() {
		super("the server stopped here");
		this.code = "DIED";
	}
}

const full = () => Object.assign(Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
const busy = () => Object.assign(Error("EBUSY: resource busy or locked, rename"), { code: "EBUSY" });
const half = (bytes) => bytes.subarray(0, Math.floor(bytes.length / 2));
const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);

/**
 * `state.kill = { at, how }` stops the server at the write or rename number `at` (counted from 1):
 * "before" it, "half" way through it (half the bytes are written), or "after" it. From then on
 * every call fails. `state.full` makes writes fail half-way with "no space left"; `state.busy`
 * makes renames fail as when another program holds the file. `state.calls` counts every call,
 * also the reads.
 */
export function faultyDisk(real) {
	const state = { calls: 0, ops: 0, kill: null, dead: false, full: false, busy: false, done: [] };
	const alive = () => {
		state.calls += 1;
		if (state.dead) throw new Died();
	};
	async function op(name, path, run, runHalf) {
		alive();
		state.ops += 1;
		state.done.push(`${state.ops} ${name} ${nameOf(path)}`);
		if (state.kill?.at === state.ops) {
			const { how } = state.kill;
			try {
				if (how === "half" && runHalf) await runHalf();
				if (how === "after") await run();
			} finally {
				state.dead = true;
			}
			throw new Died();
		}
		return run();
	}
	return {
		state,
		async read(path) {
			alive();
			return real.read(path);
		},
		write(path, bytes) {
			return op(
				"write",
				path,
				async () => {
					if (!state.full) return real.write(path, bytes);
					await real.write(path, half(bytes));
					throw full();
				},
				() => real.write(path, half(bytes)),
			);
		},
		create(path, bytes) {
			return op(
				"create",
				path,
				async () => {
					if (!state.full) return real.create(path, bytes);
					await real.create(path, half(bytes));
					throw full();
				},
				() => real.create(path, half(bytes)),
			);
		},
		async list(path) {
			alive();
			return real.list(path);
		},
		writeAt(path, at, bytes) {
			return op(
				"add",
				path,
				async () => {
					if (!state.full) return real.writeAt(path, at, bytes);
					await real.writeAt(path, at, half(bytes));
					throw full();
				},
				() => real.writeAt(path, at, half(bytes)),
			);
		},
		rename(from, to) {
			return op("rename", to, async () => {
				if (state.busy) throw busy();
				return real.rename(from, to);
			});
		},
		keepAs(from, to) {
			return op("keep", to, () => real.keepAs(from, to));
		},
		async changed(path) {
			alive();
			return real.changed(path);
		},
		async isThere(path) {
			alive();
			return real.isThere(path);
		},
		async remove(path) {
			alive();
			return real.remove(path);
		},
		async syncFolder(path) {
			alive();
			return real.syncFolder(path);
		},
		async makeFolder(path) {
			alive();
			return real.makeFolder(path);
		},
	};
}
