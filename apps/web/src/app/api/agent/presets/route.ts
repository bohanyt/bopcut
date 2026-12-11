import path from "node:path";
import { isForeignOrigin, refusedResponse } from "@/agent/origin";
import { type TextStylePreset, validateTextPreset } from "@/text/presets";
import { presetFileName, presetsDirectory, readPresets, writeWhole } from "@/text/preset-files";
import { nameOrder } from "@/utils/string";

const MAX_PRESET_BYTES = 256 * 1024;

// Left out of the proxy with the other agent routes (proxy.ts): each handler makes its check first.
export async function GET(request: Request) {
	const refused = refusedResponse(request);
	if (refused) return refused;
	const presets: TextStylePreset[] = [];
	const seen = new Set<string>();
	for (const { preset } of await readPresets()) {
		if (seen.has(preset.name)) continue;
		seen.add(preset.name);
		presets.push(preset);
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
		const text = await request.text();
		if (text.length > MAX_PRESET_BYTES)
			return Response.json({ error: "Preset too large" }, { status: 413 });
		const preset = validateTextPreset(JSON.parse(text));
		// A file that already declares this exact name is replaced, whatever its file name is. A pack's preset is
		// never written: saving its name makes the workspace's own copy, which is listed in its place.
		const existing = (await readPresets()).find((entry) => !entry.pack && entry.preset.name === preset.name);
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
