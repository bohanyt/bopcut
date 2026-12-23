// Cut out character in the editor: an anime character or a VTuber out of a video clip or a picture, with no green
// screen and nothing to set up. The server cuts it out of the clip's source range in a hidden browser on the graphics
// card (agent/character-cutout), and the cutout is laid above the clip as Cut out subject lays its own.
import { CutOutSubjectCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import type { ElementRef } from "@/timeline/types";
import { generateUUID } from "@/utils/id";
import { hasSubject } from "./cut-out-subject";
import { runClipTool, safeFileName } from "./clip-tool";

type CharacterAnswer = { cutout: string; duration?: number };
type Translate = ReturnType<typeof getBrowserTranslator>;

/** What the server says it is doing, in the person's words; null for what needs no words of its own. */
export function characterStage(stage: string, name: string, t: Translate): string | null {
	const download = /\((\d+) of (\d+) MB\)/.exec(stage), percent = /\((\d+)%\)/.exec(stage);
	if (download) return t("character.downloading", { done: download[1], total: download[2] });
	if (percent) return t("character.percent", { name, percent: percent[1] });
	if (stage === "getting the clip ready") return t("character.preparing", { name });
	if (stage === "putting the cutout together") return t("character.joining", { name });
	return stage === "looking for the character" ? t("character.running", { name }) : null;
}

/** Cuts the character out of a video clip or a picture and lays the cutout above it. */
export function cutOutClipCharacter({ editor, clip, fetchImpl = fetch, everyMs = 1500 }: { editor: EditorCore; clip: ElementRef; fetchImpl?: typeof fetch; everyMs?: number }) {
	const t = getBrowserTranslator(), run = generateUUID();
	return runClipTool<CharacterAnswer>({
		editor, clip, tool: "character", t, fetchImpl, accepts: hasSubject, options: { run },
		files: (answer, name) => {
			const picture = answer.cutout.endsWith(".png");
			return [{
				path: answer.cutout, name: `${name} · ${t("character.part")}`,
				fileName: `${safeFileName(name)} ${t("character.part")}.${picture ? "png" : "webm"}`, type: picture ? "image/png" : "video/webm",
			}];
		},
		command: ([cutout]) => new CutOutSubjectCommand({ ...clip, cutout }),
		texts: (name) => ({
			running: t("character.running", { name }), done: t("character.done", { name }), changed: t("cutout.clipChanged"), cancelled: t("character.cancelled"),
			failed: t("character.failed"), failedServer: t("separate.failedServer"), failedImport: t("cutout.failedImport"),
		}),
		// Asked only while it runs: the model takes its time on every frame.
		follow: { everyMs, read: async (name, signal) => {
			const response = await fetchImpl(`/api/agent/character?run=${run}`, { cache: "no-store", signal });
			const { stage } = await response.json() as { stage: string | null };
			return stage && characterStage(stage, name, t);
		} },
	});
}
