// Which media of a project have banned spans (asset-facts.json in the agent workspace), for drafts that
// must not place them. Fingerprints are read from the stored files and kept while a file's size and
// time stay the same; without any banned span nothing is read at all (server only).
import { promises as fs } from "node:fs";
import path from "node:path";
import { projectDir } from "@/services/storage/server/files";
import { type BannedSpan, parseFacts } from "./asset-facts";
import { fingerprintFile } from "./asset-fingerprint";

export type BannedMedia = Record<string, { name: string; banned: BannedSpan[] }>;

const fingerprints = new Map<string, { stamp: string; fingerprint: string }>();
const KEPT = 4096;

async function fingerprintOf(file: string): Promise<string | null> {
	const stat = await fs.stat(file).catch(() => null);
	if (!stat?.isFile()) return null;
	const stamp = `${stat.size}:${stat.mtimeMs}`;
	const known = fingerprints.get(file);
	if (known?.stamp === stamp) return known.fingerprint;
	const fingerprint = await fingerprintFile(file);
	if (fingerprints.size >= KEPT) fingerprints.delete(fingerprints.keys().next().value as string);
	fingerprints.set(file, { stamp, fingerprint });
	return fingerprint;
}

/** The project's media (staged ones too: a draft may be placing them) whose file has banned spans. */
export async function bannedMediaOf({ workspace, projectId, directory = projectDir(projectId) }: { workspace: string; projectId: string; directory?: string }): Promise<BannedMedia> {
	const facts = parseFacts(await fs.readFile(path.join(workspace, "asset-facts.json"), "utf8").catch(() => null));
	const banned = new Map(Object.entries(facts.assets).filter(([, entry]) => entry.banned?.length).map(([fingerprint, entry]) => [fingerprint, entry.banned!]));
	if (banned.size === 0) return {};
	const metadataDir = path.join(directory, "media", "_metadata");
	const names = (await fs.readdir(metadataDir).catch(() => [] as string[])).filter((name) => /^[a-zA-Z0-9_-]{1,128}\.json$/.test(name));
	const out: BannedMedia = {};
	for (let index = 0; index < names.length; index += 16) {
		await Promise.all(names.slice(index, index + 16).map(async (name) => {
			const metadata = JSON.parse(await fs.readFile(path.join(metadataDir, name), "utf8").catch(() => "null")) as { id?: string; name?: string; diskFile?: string } | null;
			const id = name.slice(0, -5);
			if (!metadata || typeof metadata.diskFile !== "string" || !new RegExp(`^${id}\\.[a-z0-9]{1,10}$`).test(metadata.diskFile)) return;
			const fingerprint = await fingerprintOf(path.join(directory, "media", metadata.diskFile));
			const spans = fingerprint ? banned.get(fingerprint) : undefined;
			if (spans) out[id] = { name: metadata.name ?? id, banned: spans };
		}));
	}
	return out;
}
