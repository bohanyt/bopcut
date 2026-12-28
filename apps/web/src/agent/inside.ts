import { promises as fs } from "node:fs";
import path from "node:path";

export function insidePath(root: string, rel: string, pathApi: typeof path.posix | typeof path.win32 = path): string {
	const full = pathApi.resolve(root, rel);
	const relative = pathApi.relative(root, full);
	if (!relative || relative === ".." || relative.startsWith(`..${pathApi.sep}`) || pathApi.isAbsolute(relative)) {
		throw new Error("Path outside AGENT_FILES_ROOT");
	}
	return full;
}

export function inside(root: string, rel: string): string {
	return insidePath(root, rel);
}

const leadsOut = (base: string, file: string) => {
	const relative = path.relative(base, file);
	return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
};

/**
 * The real path of a regular file under `root`, or null when either is missing. A path or link that leads out
 * of the root, or anything that is not a regular file, is refused, so these reads stay in their folder. A path
 * that leads out is refused before it is looked up: the answer does not tell what there is outside.
 */
export async function fileInside(root: string, ...parts: string[]): Promise<string | null> {
	try {
		const base = await fs.realpath(root);
		const refuse = () => { throw new Error("not a file inside its folder"); };
		if (leadsOut(base, path.join(base, ...parts))) refuse();
		const file = await fs.realpath(path.join(base, ...parts));
		if (leadsOut(base, file) || !(await fs.stat(file)).isFile()) refuse();
		return file;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}

/** Whether it is a folder under `root` (or `root` itself): false too for a folder outside it, also one a link leads to. */
export async function isFolderInside(root: string, folder: string): Promise<boolean> {
	try {
		const base = await fs.realpath(root);
		const found = await fs.realpath(path.join(base, folder));
		return !leadsOut(base, found) && (await fs.stat(found)).isDirectory();
	} catch {
		return false;
	}
}
