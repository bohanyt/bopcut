// Facts about media files that agents find once and every later agent reuses: tags, a note, and spans
// that must not be shown (with the reason). They are kept per file content, so the same stock clip
// imported into several projects of a series shares them, and they are checked against where the
// series' timelines use each file (pure helpers; scripts/assets.ts does the reading and writing).

import { clipSourceEnd } from "@/retime/curve";
import type { RetimeConfig } from "@/timeline/types";

/** A span of the file that must not be shown, in seconds of the file; without start and end, the whole file. */
export type BannedSpan = { start?: number; end?: number; reason: string };
export type AssetFacts = { name?: string; tags?: string[]; note?: string; banned?: BannedSpan[]; updatedAt?: string };
export type FactsFile = { version: 1; assets: Record<string, AssetFacts> };

/** A clip that plays part of a media file: where on the timeline and which seconds of the file. */
export type MediaUse = { projectId: string; sceneId: string; elementId: string; name: string; agentId?: string; at: number; start: number; end: number };

export type StoredElement = {
	id?: string; type?: string; name?: string; agentId?: string; mediaId?: string; startTime?: number; duration?: number;
	trimStart?: number; retime?: RetimeConfig;
};
export type StoredProject = { scenes?: { id?: string; tracks?: { main?: { elements?: StoredElement[] }; overlay?: { elements?: StoredElement[] }[]; audio?: { elements?: StoredElement[] }[] } }[] };

export const emptyFacts = (): FactsFile => ({ version: 1, assets: {} });

/** The facts file as read, or an empty one when it is missing; a file of another shape is refused. */
export function parseFacts(text: string | null): FactsFile {
	if (text === null || !text.trim()) return emptyFacts();
	const parsed = JSON.parse(text) as Partial<FactsFile>;
	if (parsed?.version !== 1 || !parsed.assets || typeof parsed.assets !== "object") throw new Error("asset-facts.json is not a version 1 facts file");
	return parsed as FactsFile;
}

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** Every clip in the project's scenes that uses media, with the seconds of the file it plays. */
export function mediaUses(projectId: string, project: StoredProject, ticksPerSecond: number): Map<string, MediaUse[]> {
	const uses = new Map<string, MediaUse[]>();
	for (const scene of project.scenes ?? []) {
		const tracks = scene.tracks ?? {};
		for (const track of [tracks.main, ...(tracks.overlay ?? []), ...(tracks.audio ?? [])]) {
			for (const element of track?.elements ?? []) {
				if (typeof element.mediaId !== "string" || typeof element.duration !== "number") continue;
				const trimStart = element.trimStart ?? 0;
				const end = clipSourceEnd({ trimStart, duration: element.duration, retime: element.retime });
				const list = uses.get(element.mediaId) ?? [];
				list.push({
					projectId, sceneId: scene.id ?? "", elementId: element.id ?? "", name: element.name ?? "", ...(element.agentId ? { agentId: element.agentId } : {}),
					at: round((element.startTime ?? 0) / ticksPerSecond), start: round(trimStart / ticksPerSecond), end: round(end / ticksPerSecond),
				});
				uses.set(element.mediaId, list);
			}
		}
	}
	return uses;
}

/** The banned spans a use plays (any overlap; a span without bounds covers the whole file). */
export function bannedHits(use: Pick<MediaUse, "start" | "end">, banned: readonly BannedSpan[] = []): BannedSpan[] {
	return banned.filter((span) => (span.start ?? -Infinity) < use.end && (span.end ?? Infinity) > use.start);
}

export type FactsChange = {
	name?: string; addTags?: string[]; removeTags?: string[]; note?: string | null;
	ban?: BannedSpan; unban?: { index?: number; all?: boolean };
};

/** The facts with one change applied (a new object; tags are kept lowercase, sorted and unique). */
export function changeFacts(file: FactsFile, fingerprint: string, change: FactsChange, now = new Date()): FactsFile {
	const current = file.assets[fingerprint] ?? {};
	const tags = new Set((current.tags ?? []).map((tag) => tag.toLowerCase()));
	for (const tag of change.addTags ?? []) if (tag.trim()) tags.add(tag.trim().toLowerCase());
	for (const tag of change.removeTags ?? []) tags.delete(tag.trim().toLowerCase());
	let banned = [...(current.banned ?? [])];
	if (change.ban) {
		const { start, end, reason } = change.ban;
		if (typeof reason !== "string" || !reason.trim()) throw new Error("a banned span needs a reason");
		if ((start !== undefined && (!Number.isFinite(start) || start < 0)) || (end !== undefined && !Number.isFinite(end))) throw new Error("start and end are seconds of the file");
		if (start !== undefined && end !== undefined && end <= start) throw new Error("the banned span ends before it starts");
		banned.push({ ...(start !== undefined ? { start: round(start) } : {}), ...(end !== undefined ? { end: round(end) } : {}), reason: reason.trim() });
	}
	if (change.unban?.all) banned = [];
	else if (change.unban?.index !== undefined) {
		if (!banned[change.unban.index]) throw new Error(`there is no banned span ${change.unban.index + 1}`);
		banned.splice(change.unban.index, 1);
	}
	const note = change.note === null ? undefined : (change.note ?? current.note);
	const next: AssetFacts = {
		...(change.name ?? current.name ? { name: change.name ?? current.name } : {}),
		...(tags.size ? { tags: [...tags].sort() } : {}),
		...(note?.trim() ? { note: note.trim() } : {}),
		...(banned.length ? { banned } : {}),
		updatedAt: now.toISOString(),
	};
	return { version: 1, assets: { ...file.assets, [fingerprint]: next } };
}

export type BinMedia = { projectId: string; id: string; name: string; type: string; fingerprint: string };
export type AssetRow = {
	fingerprint: string; name: string; type: string;
	/** The media entries of this file, one per project bin it is in. */
	media: { projectId: string; id: string }[];
	uses: MediaUse[];
	facts?: AssetFacts;
	/** Uses that play a banned span. */
	violations: { use: MediaUse; spans: BannedSpan[] }[];
};

/** One row per file (by content) in the projects' bins, with every use across the projects and its facts. */
export function assetRows({ media, uses, facts }: { media: readonly BinMedia[]; uses: ReadonlyMap<string, readonly MediaUse[]>; facts: FactsFile }): AssetRow[] {
	const rows = new Map<string, AssetRow>();
	for (const item of media) {
		const row = rows.get(item.fingerprint) ?? { fingerprint: item.fingerprint, name: item.name, type: item.type, media: [], uses: [], violations: [], ...(facts.assets[item.fingerprint] ? { facts: facts.assets[item.fingerprint] } : {}) };
		row.media.push({ projectId: item.projectId, id: item.id });
		for (const use of uses.get(`${item.projectId}/${item.id}`) ?? []) {
			row.uses.push(use);
			const spans = bannedHits(use, row.facts?.banned);
			if (spans.length) row.violations.push({ use, spans });
		}
		rows.set(item.fingerprint, row);
	}
	return [...rows.values()].sort((a, b) => b.violations.length - a.violations.length || b.uses.length - a.uses.length || a.name.localeCompare(b.name));
}

const span = (s: BannedSpan) => (s.start === undefined && s.end === undefined ? "whole file" : `${s.start ?? 0}–${s.end ?? "end"} s`);

/** A readable line per file, with its banned uses under it. */
export function formatRows(rows: readonly AssetRow[], partName: (projectId: string) => string): string {
	return rows.map((row) => {
		const byPart = new Map<string, number>();
		for (const use of row.uses) byPart.set(use.projectId, (byPart.get(use.projectId) ?? 0) + 1);
		const used = row.uses.length
			? `used ${row.uses.length}× (${[...byPart].map(([projectId, count]) => `${partName(projectId)} ×${count}`).join(", ")})`
			: "unused";
		const facts = [
			row.facts?.tags?.length ? `tags: ${row.facts.tags.join(", ")}` : "",
			row.facts?.banned?.length ? `banned: ${row.facts.banned.map((s) => `${span(s)} (${s.reason})`).join("; ")}` : "",
			row.facts?.note ? `note: ${row.facts.note}` : "",
		].filter(Boolean);
		const lines = [`${row.name} [${row.type}] ${row.fingerprint} ${used}${facts.length ? ` | ${facts.join(" | ")}` : ""}`];
		for (const { use, spans } of row.violations) {
			lines.push(`  ! ${partName(use.projectId)} at ${use.at} s: "${use.agentId ?? use.name}" plays ${use.start}–${use.end} s of the file, banned ${spans.map((s) => `${span(s)} (${s.reason})`).join("; ")}`);
		}
		return lines.join("\n");
	}).join("\n");
}
