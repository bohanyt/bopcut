// Reads trees and files out of git's history, without a checkout.
import { spawnSync } from "node:child_process";

export function git(args, options = {}) {
	const done = spawnSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"], ...options });
	if (done.status !== 0) return null;
	return done.stdout;
}

/// Whether the commit and all its files are here.
export function has_commit(commit) {
	return git(["cat-file", "-e", `${commit}^{tree}`]) !== null;
}

/// Every file of a commit: `{ path, id, size }`.
export function tree(commit) {
	const listed = git(["ls-tree", "-r", "-l", "-z", commit]);
	if (listed === null) return null;
	const files = [];
	for (const row of listed.split("\0")) {
		const m = /^(\d+) (\w+) ([0-9a-f]+) +(\S+)\t([\s\S]+)$/.exec(row);
		if (m && m[2] === "blob" && m[1] !== "120000") files.push({ path: m[5], id: m[3], size: Number(m[4]) });
	}
	return files;
}

/// The bytes of many files in one run of git. Calls `each(file, bytes)` in the order given.
export function read_files(files, each) {
	const step = 400;
	for (let at = 0; at < files.length; at += step) {
		const part = files.slice(at, at + step);
		const done = spawnSync("git", ["cat-file", "--batch"], { input: part.map((f) => f.id).join("\n") + "\n", maxBuffer: 1 << 29 });
		if (done.status !== 0) throw new Error(`git cat-file failed: ${done.stderr}`);
		const out = done.stdout;
		let pos = 0;
		for (const file of part) {
			const end = out.indexOf(10, pos);
			const head = out.toString("latin1", pos, end).split(" ");
			if (head[1] !== "blob") throw new Error(`${file.path}: not a file in git (${head.join(" ")})`);
			const size = Number(head[2]);
			each(file, out.subarray(end + 1, end + 1 + size));
			pos = end + 1 + size + 1;
		}
	}
}
