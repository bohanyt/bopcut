import { downloadUrl } from "@/utils/browser";

/** Where the editor's server gives a project as one file; without media it is small (#1990). */
export function projectFileUrl(id: string, { media }: { media: boolean }): string {
	return `/api/storage/projects/${encodeURIComponent(id)}/file${media ? "" : "?media=0"}`;
}

/**
 * Writes the open project to disk, then has the browser save it as one file (the server names it after
 * the project). False, with nothing downloaded, when the latest changes could not be written: the file is
 * made from what is on disk.
 */
export async function saveProjectFile({
	id,
	media,
	save,
	download = downloadUrl,
}: {
	id: string;
	media: boolean;
	save: () => Promise<boolean>;
	download?: (file: { url: string; filename: string }) => void;
}): Promise<boolean> {
	if (!(await save())) return false;
	download({ url: projectFileUrl(id, { media }), filename: "" });
	return true;
}

/**
 * What the server answers once a project file is opened: `media` false when it was saved without them, `missing`
 * how many were already gone where it was saved.
 */
export type OpenedProjectFile = { id: string; name: string; media: boolean; missing?: number };

/** Sends a project file to the editor's server, which checks every file and never replaces a project. */
export async function openProjectFile(file: Blob, request: typeof fetch = fetch): Promise<OpenedProjectFile> {
	const response = await request("/api/storage/project-file", { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" } });
	const answer = (await response.json().catch(() => null)) as Partial<OpenedProjectFile> & { error?: string } | null;
	if (!response.ok || typeof answer?.id !== "string") throw new Error(answer?.error ?? `request failed (${response.status})`);
	return { id: answer.id, name: typeof answer.name === "string" ? answer.name : answer.id, media: answer.media !== false, ...(answer.missing && { missing: answer.missing }) };
}
