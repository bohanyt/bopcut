import { expect, test } from "bun:test";
import { scenesFromStored, scenesToStored } from "@/sync/stored-scenes";
import { fixture } from "@/timeline/__tests__/compound-fixtures";
import type { TScene } from "@/timeline";
import { computeAgentDraft } from "./draft";
import { cutsIn } from "./draft-cuts";
import { notesMadeBy, reviewableDraft, stagedDraft } from "./staged-draft";

const draftOf = (ops: object[]) => {
	const before = fixture();
	const { scenes: after, results } = computeAgentDraft({ scenes: before, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
	expect(results.every(({ ok }) => ok)).toBe(true);
	return { before, after, rootSceneId: "main", cuts: cutsIn(results), ripple: false, applied: results.length };
};
const saved = (scenes: TScene[]) => scenesFromStored(JSON.parse(JSON.stringify(scenesToStored(scenes))));
const OPS = [{ op: "cut", start: 1, end: 2 }, { op: "set", match: { id: "bg" }, params: { opacity: 0.5 } }, { op: "note", text: "Cut here?", start: 1, review: true }];

test("a draft kept as its changes is the same draft again on the version from before it", () => {
	const draft = draftOf(OPS), { notes, changes } = stagedDraft(draft)!;
	expect(notes).toEqual(notesMadeBy(draft).map(({ id }) => id!));
	const again = reviewableDraft({ scenes: saved(draft.before), changes })!;
	expect(scenesToStored(again.after)).toEqual(scenesToStored(saved(draft.after)));
	expect(again).toMatchObject({ rootSceneId: "main", cuts: draft.cuts, applied: 3 });
});

test("nothing is kept of a draft that staged no edit, and nothing is made of one whose version was another", () => {
	expect(stagedDraft(draftOf([OPS[0], { ...OPS[2], review: undefined }]))).toBeUndefined();
	const draft = draftOf(OPS);
	expect(reviewableDraft({ scenes: draft.after, changes: stagedDraft(draft)!.changes })).toBeUndefined();
});
