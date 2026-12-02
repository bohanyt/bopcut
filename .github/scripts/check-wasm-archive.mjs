// The WASM package the web app installs is the archive that rust/wasm/package.template.json names. Both
// package.json files must install that archive, and every bun.lock entry for it must carry its own bytes'
// hash. A package taken from anywhere else, or a lock hash for other bytes, fails the check.
// Whether the archive is what the Rust source builds is checked by the "WASM package" workflow.
// Run from the repository root: node .github/scripts/check-wasm-archive.mjs
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

const fail = (message) => {
	console.error(`::error::${message}`);
	process.exitCode = 1;
};

const { version } = JSON.parse(readFileSync("rust/wasm/package.template.json", "utf8"));
const archive = `rust/wasm/opencut-wasm-${version}.tgz`;
let integrity = "";
if (existsSync(archive)) integrity = `sha512-${createHash("sha512").update(readFileSync(archive)).digest("base64")}`;
else fail(`${archive} (the version in rust/wasm/package.template.json) is missing`);

const installs = { "package.json": `file:${archive}`, "apps/web/package.json": `file:../../${archive}` };
for (const [file, spec] of Object.entries(installs)) {
	const found = JSON.parse(readFileSync(file, "utf8")).dependencies?.["opencut-wasm"];
	if (found !== spec) fail(`${file} installs opencut-wasm from ${found}, not ${spec}`);
}

// Entries look like: "@opencut/web/opencut-wasm": ["opencut-wasm@../../rust/wasm/x.tgz", {}, "sha512-..."],
const lock = readFileSync("bun.lock", "utf8");
const entries = [...lock.matchAll(/"([^"]*opencut-wasm)": \["opencut-wasm@([^"]+)", \{[^\]]*?\}, "([^"]+)"\]/g)];
const mentions = lock.split("\n").filter((line) => line.includes('"opencut-wasm@')).length;
if (entries.length === 0) fail("bun.lock has no opencut-wasm package entry");
if (mentions !== entries.length) fail(`bun.lock mentions opencut-wasm@ ${mentions} times, but only ${entries.length} entries could be read`);
for (const [, key, from, hash] of entries) {
	if (from !== archive && from !== `../../${archive}`) fail(`bun.lock entry ${key} installs ${from}, not ${archive}`);
	if (hash !== integrity) fail(`bun.lock entry ${key} has ${hash}, but ${archive} hashes to ${integrity}`);
}

if (!process.exitCode) console.log(`${archive}: both package.json files and ${entries.length} bun.lock entries match its bytes.`);
