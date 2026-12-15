import { promises as fs } from "node:fs";
import path from "node:path";
import { isForeignOrigin, refusedResponse } from "@/agent/origin";
import { readTextLimited } from "@/agent/request-body";
import { type ListedTextPreset, validateTextPreset } from "@/text/presets";
import { presetFileName, presetsDirectory, readPresets, writeWhole } from "@/text/preset-files";
import { nameOrder } from "@/utils/string";

const MAX_PRESET_BYTES = 256 * 1024;

// Left out of the proxy with the other agent routes (proxy.ts): each handler makes its check first.
export async function GET(request: Request) {
	const refused = refusedResponse(request);
	if (refused) return refused;
	const presets: ListedTextPreset[] = [];
	const seen = new Set<string>();
	// Only the editor's own requests make the folder with the starters (another site's page only reads).
	for (const { preset, pack } of await readPresets({ seed: !isForeignOrigin(request) })) {
		if (seen.has(preset.name)) continue;
		seen.add(preset.name);
		// A pack's preset says which pack it is from: the editor offers no Delete for it.
		presets.push(pack ? { ...preset, pack } : preset);
	}
	// By name as a person reads it ("Caption 2" before "Caption 10"); the files' order picks among duplicates above.
	presets.sort((a, b) => nameOrder.compare(a.name, b.name));
	return Response.json(presets, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
	const refused = refusedResponse(request);
	if (refused) return refused;
	if (isForeignOrigin(request))
		return Response.json({ error: "Requests must come from the editor itself" }, { status: 403 });
	if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json"))
		return Response.json({ error: "Presets must be sent as application/json" }, { status: 415 });
	try {
		const text = await readTextLimited(request, MAX_PRESET_BYTES);
		if (text === null)
			return Response.json({ error: "Preset too large" }, { status: 413 });
		const preset = validateTextPreset(JSON.parse(text));
		// A file that already declares this exact name is replaced, whatever its file name is. A pack's preset is
		// never written: saving its name makes the workspace's own copy, which is listed in its place.
		const existing = (await readPresets()).find((entry) => !entry.pack && entry.preset.name === preset.name);
		// Made already with the starters, unless they could not be written.
		await fs.mkdir(presetsDirectory(), { recursive: true });
		await writeWhole(path.join(presetsDirectory(), existing?.file ?? presetFileName(preset.name)), JSON.stringify(preset, null, 2));
		return Response.json(preset);
	} catch (error) {
		return Response.json(
			{
				error: error instanceof Error ? error.message : "Could not save preset",
			},
			{ status: 400 },
		);
	}
}

/**
 * Deletes the workspace's preset named `?name=` (every file that declares it, so a hidden duplicate does
 * not take its place). A pack's preset is never deleted (409); with a workspace copy of the same name, the
 * copy goes and the pack's preset is listed again. Answers with the preset as it was listed (the first
 * file), which a POST writes back; hidden duplicates are not kept.
 */
export async function DELETE(request: Request) {
	const refused = refusedResponse(request);
	if (refused) return refused;
	if (isForeignOrigin(request))
		return Response.json({ error: "Requests must come from the editor itself" }, { status: 403 });
	const name = new URL(request.url).searchParams.get("name");
	if (!name) return Response.json({ error: "Preset name is required" }, { status: 400 });
	const named = (await readPresets()).filter((entry) => entry.preset.name === name);
	const own = named.filter((entry) => !entry.pack);
	if (!own.length) {
		return named.length
			? Response.json({ error: "A pack's preset cannot be deleted" }, { status: 409 })
			: Response.json({ error: "No preset with that name" }, { status: 404 });
	}
	// The file names come from listing the presets folder, never from the request.
	const removed = await Promise.allSettled(own.map(({ file }) => fs.rm(path.join(presetsDirectory(), file), { force: true })));
	if (removed.some(({ status }) => status === "rejected"))
		return Response.json({ error: "Could not delete preset" }, { status: 500 });
	return Response.json(own[0].preset);
}
