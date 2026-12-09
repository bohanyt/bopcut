import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Score } from "../src/agent/scorecard";
import { loadAgentTimeline } from "./agent-draft-check";
import { loadEnvLocal } from "./retrieval-cli";

type Scored = { projectId: string; name: string; score: Score };

/**
 * Scores saved projects from disk, and with `against` compares each with its partner: the same recording
 * edited by another revision, prompt or model. Several pairs are also totalled.
 */
export async function scorecardCommand(options: {
	projects: string[]; against?: string[]; pictures: boolean; usage?: string; json: boolean; timeoutMs: number;
}) {
	const started = performance.now();
	const webDir = path.resolve(import.meta.dir, "..");
	loadEnvLocal(path.join(webDir, ".env.local"));
	const interrupt = new AbortController();
	const stop = () => interrupt.abort(new Error("Scorecard interrupted."));
	process.on("SIGINT", stop);
	process.on("SIGTERM", stop);
	try {
		const signal = AbortSignal.any([AbortSignal.timeout(options.timeoutMs), interrupt.signal]);
		const [, { readReviewableProject }, { calculateTotalDuration }, { TICKS_PER_SECOND }] = await loadAgentTimeline();
		const { formatScoreTable, parseUsage, scoreTimeline, totalScore } = await import("../src/agent/scorecard");
		const { mixCanvas } = await import("../src/timeline/mixes");
		const usage = options.usage ? parseUsage(await readFile(options.usage, "utf8"), options.usage) : undefined;
		const ids = [...new Set([...options.projects, ...options.against ?? []])];
		const scored = new Map<string, Scored>();
		for (const [index, projectId] of ids.entries()) {
			const directory = path.resolve(webDir, process.env.BOPENCUT_DATA ?? "../../workspace", "projects", projectId);
			const { project, root, scenes, media } = await readReviewableProject(projectId, signal, { includeStaged: false, directory });
			if (!root) throw new Error(`No timeline was saved for project ${projectId}.`);
			const { fps = { numerator: 30, denominator: 1 } } = project.settings;
			const canvasSize = mixCanvas(root, project.settings.canvasSize);
			if (!canvasSize || ![canvasSize.width, canvasSize.height, fps.numerator, fps.denominator].every(value => Number.isFinite(value) && value > 0)) {
				throw new Error(`The saved canvas size or frame rate of project ${projectId} is invalid.`);
			}
			let pictures;
			if (options.pictures) {
				const { inspectDraftPictures, pictureDefaults } = await import("../src/agent/draft-check-pictures");
				// What is left of the time is shared by the projects still to score.
				const left = options.timeoutMs - (performance.now() - started) - 1_000;
				pictures = await inspectDraftPictures({ root, scenes, media, directory, from: 0,
					to: calculateTotalDuration({ tracks: root.tracks }) / TICKS_PER_SECOND, options: pictureDefaults, signal, canvas: canvasSize,
					budgetMs: Math.max(1, Math.floor(left / (ids.length - index))) });
			}
			const projectUsage = usage?.get(projectId);
			scored.set(projectId, { projectId, name: project.metadata.name, score: scoreTimeline({ root, scenes, media, canvas: canvasSize,
				fps: fps.numerator / fps.denominator, signal, ...(pictures && { pictures }), ...(projectUsage && { usage: projectUsage }) }) });
		}
		const pairs = options.projects.map((id, index) => ({ left: scored.get(id)!,
			...(options.against && { right: scored.get(options.against[index])! }) }));
		const total = pairs.length > 1 ? { left: totalScore(pairs.map((pair) => pair.left.score)),
			...(options.against && { right: totalScore(pairs.map((pair) => pair.right!.score)) }) } : undefined;
		if (options.json) return { pairs, ...(total && { total }) };
		const label = ({ projectId, name }: Scored) => `${name} (${projectId})`;
		const blocks = pairs.map(({ left, right }) => {
			const legend = right ? `A = ${label(left)}\nB = ${label(right)}\n` : `${label(left)}\n`;
			return legend + formatScoreTable(right ? ["A", "B"] : ["score"], right ? [left.score, right.score] : [left.score]);
		});
		if (total) blocks.push(`Total of ${pairs.length} recordings\n` +
			formatScoreTable(total.right ? ["A", "B"] : ["score"], total.right ? [total.left, total.right] : [total.left]));
		return `Scorecard: lower is better; seconds and words played only describe the edit.\n\n${blocks.join("\n")}`;
	} finally {
		process.removeListener("SIGINT", stop);
		process.removeListener("SIGTERM", stop);
	}
}
