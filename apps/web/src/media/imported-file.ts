import type { ImportedFile } from "@/services/storage/types";

/** Files joined from the parts of one recording, with what tells that join from others (see split-import). */
const joins = new WeakMap<object, ImportedFile>();
export function markJoined(file: File, from: ImportedFile): void {
	joins.set(file, from);
}
export const joinedFrom = (file: object): ImportedFile | undefined => joins.get(file);

/** The disk identity of `file`, or of the parts it was joined from; undefined when it has no modification time to tell copies apart. */
export function importedFileOf(file: Pick<File, "name" | "size" | "lastModified">): ImportedFile | undefined {
	const joined = joins.get(file);
	if (joined) return joined;
	return file.lastModified > 0 ? { name: file.name, size: file.size, lastModified: file.lastModified } : undefined;
}

export function isImportedFile(value: unknown): value is ImportedFile {
	if (!value || typeof value !== "object") return false;
	const { name, size, lastModified } = value as Record<string, unknown>;
	return typeof name === "string" && Number.isFinite(size) && Number.isFinite(lastModified) && (lastModified as number) > 0;
}

/** True when `file` is the one `imported` describes: the same file chosen again (name, size and modification time). */
export function isSameImportedFile(file: Pick<File, "name" | "size" | "lastModified">, imported: ImportedFile | undefined): boolean {
	return !!imported && file.lastModified > 0 && imported.lastModified === file.lastModified &&
		imported.size === file.size && imported.name === file.name;
}
