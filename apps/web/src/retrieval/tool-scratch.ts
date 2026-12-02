import { promises as fs } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

/**
 * The real path of `target`. When it does not exist yet, the links in its nearest existing ancestor are
 * resolved and the missing part is appended, so two paths through one linked folder still compare equal.
 */
export async function realPathOf(target: string): Promise<string> {
	const resolved = path.resolve(target);
	const missing: string[] = [];
	for (let current = resolved; ;) {
		try {
			return path.join(await fs.realpath(current), ...missing.reverse());
		} catch {
			const parent = path.dirname(current);
			if (parent === current) return resolved;
			missing.push(path.basename(current));
			current = parent;
		}
	}
}

export function contains(root: string, target: string) {
	const relative = path.relative(root, target);
	return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

/** Where private tool scratch (cookie copies among it) may be made: in the temp folder, else in the home folder. */
export async function privateToolFolders(): Promise<string[]> {
	const uid = process.getuid?.();
	const name = ".bopencut-tool-jobs" + (uid === undefined ? "" : "-" + uid);
	return Promise.all([tmpdir(), homedir()].map(async (base) => path.join(await realPathOf(base), name)));
}

/**
 * The real path to serve for `file`, or null when it leads into the private tool scratch. Links in the
 * files root are followed (linked media caches), so a link to that scratch must not expose a cookie copy.
 */
export async function servedFile(file: string): Promise<string | null> {
	const real = await realPathOf(file);
	return (await privateToolFolders()).some((folder) => contains(folder, real)) ? null : real;
}
