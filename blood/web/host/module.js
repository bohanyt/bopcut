// One running module and its memory. Everything that touches wasm memory is here: the host above it
// only sees bytes going in and bytes coming out.
//
// A trap ends the module: after one, every later call on the same project traps too. So a call that
// throws marks the module dead and throws `Trap` with the module's own record of what went wrong.

/**
 * The module takes 14 to 16 times a file's size while it opens it: the more clips in a megabyte,
 * the more.
 */
export const OPEN_FACTOR = 16;
/** Memory is grown ahead by at least this much, so that the module seldom has to grow it itself. */
export const STEP_BYTES = 16 * 1024 * 1024;
const PAGE = 65536;
/** 32-bit wasm ends at 4 GB. */
const LIMIT = 65536 * PAGE;

const CORE_NAMES = {
	open: "core_open",
	close: "core_close",
	call: "core_call",
	answer: "core_answer",
};

const decoder = new TextDecoder();

export class Trap extends Error {
	constructor(record, cause) {
		super(describeTrap(record, cause), { cause });
		this.name = "Trap";
		this.record = record;
	}
}

export function describeTrap(record, cause) {
	const said = cause instanceof Error ? cause.message : String(cause ?? "");
	if (!record) return said || "the module stopped";
	const where = record.fn ? ` in ${record.fn}` : "";
	return `trap kind ${record.kind}, expression ${record.expr}${where}${said ? ` (${said})` : ""}`;
}

/**
 * Compiles the bytes of a module once. `hash` names the build: two sides that exchange steps have to
 * run the same one.
 */
export async function compile(bytes) {
	const module = await WebAssembly.compile(bytes);
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	const hash = Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
	return { module, hash };
}

export class Module {
	dead = false;
	/** How often the module had to grow its memory itself, and how often this host did it ahead. */
	grownByModule = 0;
	grownAhead = 0;

	/**
	 * `instance` is a WebAssembly.Instance, or anything with the same `exports`. With `handle`, the
	 * session was opened by somebody else (an interface module holds it in its window): who opened
	 * it started the module too, so what a module runs once at its start is not run again.
	 */
	constructor(instance, { names = CORE_NAMES, handle } = {}) {
		this.exports = instance.exports;
		this.names = names;
		this.ownsHandle = handle === undefined;
		if (this.ownsHandle) this.exports.__wasm_call_ctors?.();
		this.handle = this.ownsHandle
			? this.#guard(() => this.exports[names.open]())
			: handle;
		this.emptyBytes = this.memoryBytes;
		this.reservedBytes = this.memoryBytes;
	}

	/** Starts a module at once. A page's main thread may refuse this for a large module: use `startLater`. */
	static start(compiled, options) {
		return new Module(new WebAssembly.Instance(compiled.module, {}), options);
	}

	static async startLater(compiled, options) {
		return new Module(
			await WebAssembly.instantiate(compiled.module, {}),
			options,
		);
	}

	get memoryBytes() {
		return this.exports.memory.buffer.byteLength;
	}

	/** The largest file this module can open. */
	get largestFile() {
		return Math.floor((LIMIT - this.emptyBytes - STEP_BYTES) / OPEN_FACTOR);
	}

	/**
	 * Grows memory before a file of `fileBytes` is opened. The module would grow it in many small
	 * steps, and the browser pays for each: a 16 MB file opens ten times faster this way.
	 */
	reserveForOpen(fileBytes) {
		return this.#growTo(this.emptyBytes + fileBytes * OPEN_FACTOR);
	}

	#growTo(bytes) {
		const want = Math.min(bytes, LIMIT);
		const pages = Math.ceil((want - this.memoryBytes) / PAGE);
		if (pages <= 0) return 0;
		try {
			this.exports.memory.grow(pages);
		} catch {
			// The computer has no room for it now. The module grows what it needs, or traps.
			return 0;
		}
		this.grownAhead += 1;
		this.reservedBytes = this.memoryBytes;
		return pages * PAGE;
	}

	/** When the module had to grow its memory itself, what was reserved is used up: reserve again. */
	#afterCall() {
		if (this.memoryBytes <= this.reservedBytes) return;
		this.grownByModule += 1;
		this.#growTo(this.memoryBytes + STEP_BYTES);
		this.reservedBytes = this.memoryBytes;
	}

	#guard(run) {
		if (this.dead) throw new Trap(null, "this module stopped before");
		try {
			return run();
		} catch (error) {
			this.dead = true;
			throw new Trap(readTrap(this.exports), error);
		}
	}

	#put(bytes) {
		const at = this.exports.blood_alloc(Math.max(bytes.length, 1), 16) >>> 0;
		if (!at) throw Error("the module has no room for the call");
		new Uint8Array(this.exports.memory.buffer, at, bytes.length).set(bytes);
		return at;
	}

	/**
	 * Sends the bytes of a call and answers a copy of the answer's bytes. `export_` names another
	 * function with the same form; `more` are numbers it takes after the bytes.
	 */
	call(bytes, export_ = this.names.call, ...more) {
		if (typeof this.exports[export_] !== "function")
			throw Error(`this module has no ${export_}`);
		const answer = this.#guard(() => {
			const { exports } = this;
			const at = this.#put(bytes);
			const length = exports[export_](this.handle, at, bytes.length, ...more) >>> 0;
			exports.blood_free(at, Math.max(bytes.length, 1));
			const room = Math.max(length, 1);
			const out = exports.blood_alloc(room, 16) >>> 0;
			if (!out) throw Error("the module has no room for the answer");
			const copied = exports[this.names.answer](this.handle, out, length) >>> 0;
			if (copied !== length)
				throw Error(`the answer has ${length} bytes, ${copied} came out`);
			const copy = new Uint8Array(exports.memory.buffer, out, length).slice();
			exports.blood_free(out, room);
			return copy;
		});
		this.#afterCall();
		return answer;
	}

	/** Lets go of the session. The memory stays as large as it got: wasm memory never shrinks. */
	close() {
		if (this.dead || !this.ownsHandle) return;
		this.#guard(() => this.exports[this.names.close](this.handle));
		this.dead = true;
	}
}

/**
 * The module's record of its last trap: 16 bytes at the place `__blood_last_trap_ptr` names, as
 * `{ kind, expression, function name or number, length of the name }`.
 */
export function readTrap(exports) {
	try {
		const at = exports.__blood_last_trap_ptr?.() >>> 0;
		const buffer = exports.memory.buffer;
		if (!at || at + 16 > buffer.byteLength) return null;
		const view = new DataView(buffer, at, 16);
		const kind = view.getUint32(0, true);
		const expr = view.getUint32(4, true);
		const word = view.getUint32(8, true);
		const length = view.getUint32(12, true);
		if (!kind && !expr && !word && !length) return null;
		const named = length > 0 && length < 4096 && word + length <= buffer.byteLength;
		const fn = named
			? decoder.decode(new Uint8Array(buffer, word, length))
			: word
				? `#${word}`
				: "";
		return { kind, expr, fn };
	} catch {
		return null;
	}
}
