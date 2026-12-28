// node run.mjs [waktu.wasm] [opencut-wasm folder]
// 1. Runs every case of harapan.tsv through the wasm ABI. 2. Times waktu.wasm and opencut-wasm on
// the same calls. 3. Prints file sizes. Without waktu.wasm it only times opencut-wasm.
// Exits 1 when a case is wrong.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { muatRust } from "./muat-rust.mjs";
import { OPS, decodeArgs, encode, wasmArgs } from "./operasi.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const [wasmPath, rustFolder = join(here, "opencut-wasm-36")] = process.argv.slice(2);
const NONE = -(2n ** 63n);

const bloodModule = wasmPath && new WebAssembly.Module(readFileSync(wasmPath));
function startBlood() {
	const { exports } = new WebAssembly.Instance(bloodModule, {});
	exports.__wasm_call_ctors?.();
	return exports;
}

function checkAll() {
	const imports = WebAssembly.Module.imports(bloodModule);
	if (imports.length > 0) throw new Error(`waktu.wasm wants host imports: ${JSON.stringify(imports)}`);
	let e = startBlood();
	if (e.waktu_ticks_per_second() !== 120000) throw new Error("waktu_ticks_per_second is not 120000");
	const count = { cases: 0, wrong: 0, traps: 0, ambiguous: 0 };
	for (const line of readFileSync(join(here, "harapan.tsv"), "utf8").trimEnd().split("\n")) {
		const [name, ...cells] = line.split("\t");
		const want = cells.pop();
		cells.pop(); // who answered
		const { args: kinds, blood } = OPS[name];
		let got;
		try {
			got = encode(blood(e, ...wasmArgs(kinds, decodeArgs(kinds, cells))));
		} catch (error) {
			if (!(error instanceof WebAssembly.RuntimeError)) throw error;
			got = "trap";
			e = startBlood(); // a trapped instance isn't safe to reuse
		}
		count.cases++;
		if (want === "trap") count.traps++;
		// -2^63 is a real answer in these rows, and also the ABI's None.
		if (want === String(NONE) && got === "none") count.ambiguous++;
		else if (got !== want && ++count.wrong <= 20) console.log(`WRONG ${line}\n      got ${got}`);
	}
	console.log("ABI check:", count);
	if (count.wrong > 0) process.exitCode = 1;
}

/** waktu.wasm behind the same functions the app calls today: options in, number or string out. */
function bloodApi(e) {
	const encoder = new TextEncoder();
	const decoder = new TextDecoder();
	const SIZE = 256;
	const p = e.blood_alloc(SIZE, 16) >>> 0;
	if (p === 0) throw new Error("blood_alloc returned 0");
	let bytes = new Uint8Array(0);
	// Growing the memory detaches old views.
	const scratch = () => (bytes.buffer === e.memory.buffer ? bytes : (bytes = new Uint8Array(e.memory.buffer, p, SIZE)));
	const styles = { "MM:SS": 1, "HH:MM:SS": 2, "HH:MM:SS:CS": 3, "HH:MM:SS:FF": 4 };
	const ticks = (x) => (x === NONE ? undefined : Number(x));
	return {
		roundToFrame: ({ time, rate }) => ticks(e.waktu_round_to_frame(BigInt(time), rate.numerator, rate.denominator)),
		formatTimecode({ time, format, rate }) {
			const n = e.waktu_format_timecode(BigInt(time), styles[format] ?? 0, rate?.numerator ?? 0, rate?.denominator ?? 0, p, 32);
			return n === 0 ? undefined : decoder.decode(scratch().subarray(0, n));
		},
		parseTimecode({ timeCode, format, rate }) {
			const { read, written } = encoder.encodeInto(timeCode, scratch());
			if (read < timeCode.length) throw new Error("timecode longer than the scratch buffer");
			return ticks(e.waktu_parse_timecode(p, written, styles[format] ?? 0, rate?.numerator ?? 0, rate?.denominator ?? 0));
		},
	};
}

// The same inputs for both versions, made once.
const rates = [{ numerator: 30, denominator: 1 }, { numerator: 30000, denominator: 1001 }, { numerator: 24, denominator: 1 }];
const inputs = Array.from({ length: 1024 }, (_, i) => ({ time: (i * 7919 * 977) % 1_000_000_000, rate: rates[i % 3] }));
const texts = inputs.map(({ time, rate }) => {
	const s = Math.floor(time / 120000);
	const parts = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60, time % 24];
	return { timeCode: parts.map((x) => String(x).padStart(2, "0")).join(":"), format: "HH:MM:SS:FF", rate };
});
const WORK = {
	roundToFrame: inputs,
	formatTimecode: inputs.map((x) => ({ ...x, format: "HH:MM:SS:FF" })),
	parseTimecode: texts,
};
const ROUNDS = 7;

function pass(call, work, times) {
	let sum = 0;
	for (let i = 0; i < times; i++) for (const x of work) {
		const r = call(x);
		sum += typeof r === "string" ? r.length + r.charCodeAt(r.length - 1) : r;
	}
	return sum;
}
function timed(call, work, times) {
	const from = performance.now();
	const sum = pass(call, work, times);
	return { ns: ((performance.now() - from) * 1e6) / (times * work.length), sum };
}
const median = (xs) => xs.toSorted((a, b) => a - b)[xs.length >> 1];

function timeAll(rust, blood) {
	console.log(`Timing, median of ${ROUNDS * 2} runs in ABBA order, ns a call:`);
	for (const [name, work] of Object.entries(WORK)) {
		const sides = { rust: rust[name], ...(blood && { blood: blood[name] }) };
		if (blood) for (const x of work) {
			if (sides.rust(x) !== sides.blood(x)) throw new Error(`${name} differs on ${JSON.stringify(x)}`);
		}
		const plan = {};
		for (const [side, call] of Object.entries(sides)) {
			timed(call, work, 40); // warm up
			plan[side] = { call, times: Math.max(1, Math.ceil((60e6 / work.length) / timed(call, work, 20).ns)), ns: [] };
		}
		const order = blood ? ["rust", "blood", "blood", "rust"] : ["rust", "rust"];
		for (let round = 0; round < ROUNDS; round++) for (const side of order) {
			const { call, times, ns } = plan[side];
			ns.push(timed(call, work, times).ns);
		}
		const cell = (side) => `${side} ${median(plan[side].ns).toFixed(0)} (${Math.min(...plan[side].ns).toFixed(0)}-${Math.max(...plan[side].ns).toFixed(0)})`;
		console.log(`  ${name.padEnd(15)}`, Object.keys(sides).map(cell).join("   "));
	}
	console.log("  Both include their JavaScript wrapper. Rust reads an options object field by field; Blood gets plain numbers.");
}

function printSize(label, path) {
	const bytes = readFileSync(path);
	console.log(`  ${label}: ${bytes.length} bytes, ${gzipSync(bytes, { level: 9 }).length} gzipped`);
}

if (bloodModule) checkAll();
else console.log("No waktu.wasm given: timing opencut-wasm alone.");
const rust = muatRust(rustFolder);
timeAll(rust.api, bloodModule && bloodApi(startBlood()));
console.log("Sizes:");
if (bloodModule) printSize("waktu.wasm (time only)", wasmPath);
printSize("opencut-wasm (time, compositor, GPU and effects)", rust.wasmPath);
