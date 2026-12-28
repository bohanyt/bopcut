// The table of the README of `core`, from what `run.mjs` and `replay` said:
//   node check/speed/table.mjs OUT.json NATIVE.txt
import { readFileSync } from "node:fs";

const rows = JSON.parse(readFileSync(process.argv[2], "utf8"));
const native = new Map(readFileSync(process.argv[3], "utf8").split("\n").filter(Boolean).map((line) => line.split(" ").map(Number)));
const of = (ms) => (ms === undefined ? "" : ms < 0.1 ? "<0.1" : ms < 10 ? ms.toFixed(1) : String(Math.round(ms)));
const all = rows.map((row, i) => ({ ...row, native: native.get(i) })).sort((a, b) => (b.ms ?? -1) - (a.ms ?? -1));
console.log("| Message | wasm, ms | native, ms |\n|---|---|---|");
for (const { name, ms, native: own, why } of all) console.log(`| \`${name}\` | ${of(ms)}${ms === undefined ? "not measured" : ""} | ${of(own)} |${why ? ` <!-- ${why} -->` : ""}`);
