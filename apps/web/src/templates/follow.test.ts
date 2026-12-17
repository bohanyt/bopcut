// Clips of a template that follow each other: saved, read from a file, filled in, made longer, fitted to another frame
// and made again, they still do.
import { expect, test } from "bun:test";
import { resolveAnimationPathValueAtTime } from "@/animation/resolve";
import type { PropertyFollow, ScalarChannel } from "@/animation/types";
import type { TimelineElement, TScene } from "@/timeline";
import { t } from "@/timeline/__tests__/compound-fixtures";
import { followersUpToDate } from "@/timeline/property-follow";
import { fillTemplate } from "./fields";
import { checkTemplateFile, sceneOfFile, type TemplateFile } from "./file";
import { fitToFrame } from "./fit-frame";
import { renewedTemplate } from "./renew";
import { guessTiming, saveProblem, shownContent, toTemplateFile } from "./save";
import { stretchTemplate } from "./stretch";
import { clipList } from "./tracks";

const WIDE = { width: 1920, height: 1080 }, LARGE = { width: 3840, height: 2160 };
const X = "transform.positionX", TURN = "transform.rotate";
const keys = (...at: [seconds: number, value: number][]) => ({ keys: at.map(([seconds, value], index) => ({ id: `k${index}`, time: t(seconds), value, segmentToNext: "linear", tangentMode: "flat" })) });
const link = (more: Partial<PropertyFollow> = {}) => ({ keys: [], follow: { to: ["bar"], path: X, amount: 1, offset: 0, delay: 0, ...more } });
const clip = (id: string, start: number, duration: number, more: object) => ({
	id, type: "graphic", definitionId: "rectangle", name: id, startTime: t(start), duration: t(duration), trimStart: t(0), trimEnd: t(0), params: { fill: "#C81D34", strokeWidth: 0 }, ...more,
}) as unknown as TimelineElement;
const content = (...elements: TimelineElement[]): TScene => ({
	id: "content", name: "Mine", isMain: false, kind: "compound", bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: followersUpToDate({
		overlay: elements.map((element, index) => ({ id: `layer${index}`, name: "", type: "graphic", hidden: false, elements: [element] })),
		main: { id: "main", name: "Main", type: "video", hidden: false, muted: false, elements: [] }, audio: [],
	} as unknown as TScene["tracks"]),
});
/** A bar that moves and turns, a dot that goes twice as far and a mark that goes half a second later than the dot. */
const design = () => content(
	clip("mark", 0, 4, { animations: { [X]: link({ to: ["dot"], delay: 0.5 }) } }),
	clip("dot", 0, 4, { animations: { [X]: link({ amount: 2, offset: 30 }), [TURN]: link({ path: TURN }) } }),
	clip("bar", 0, 4, { params: { fill: "#C81D34", strokeWidth: 0, [TURN]: 10 }, animations: { [X]: keys([0, 0], [1, 100], [3, 100], [4, 0]) } }),
);
const save = (scene: TScene): TemplateFile => toTemplateFile({ content: scene, id: "mine", name: "Mine", group: "titles", frame: WIDE, timing: { in: 1, out: 1 }, fields: [{ id: "turn", name: "Turn", set: [{ element: "bar", param: TURN }] }] });
const at = (scene: TScene, index: number, seconds: number, path = X) => {
	const { animations, params } = clipList(scene.tracks)[index];
	return resolveAnimationPathValueAtTime({ animations, propertyPath: path, localTime: t(seconds), fallbackValue: (params[path] as number | undefined) ?? 0 });
};
const channel = (scene: Pick<TScene, "tracks">, index: number, path = X) => clipList(scene.tracks)[index].animations![path] as ScalarChannel;
/** In any scene of this design: the dot goes twice as far as the bar (and `far` beside), the mark as the dot does, later. */
const follows = (scene: TScene, far = 30) => {
	const [mark, dot, bar] = clipList(scene.tracks).map(({ id }) => id);
	expect([channel(scene, 0).follow?.to, channel(scene, 1).follow?.to]).toEqual([[dot], [bar]]);
	for (const time of [0, 0.4, 1, 2, 3.4]) {
		expect(at(scene, 1, time)).toBeCloseTo(at(scene, 2, time) * 2 + far, 4);
		expect(at(scene, 0, time + 0.5)).toBeCloseTo(at(scene, 1, time), 4);
	}
	return mark;
};

test("saved, the file holds what they follow without the keyframes they get, which are there again once it is read", () => {
	const scene = design();
	follows(scene);
	const file = save(scene);
	const [mark, dot, bar] = clipList(file.tracks);
	expect(channel(file, 0)).toMatchObject({ follow: { to: [dot.id], path: X, amount: 1, offset: 0, delay: 0.5 } });
	expect(channel(file, 1)).toMatchObject({ follow: { to: [bar.id], path: X, amount: 2, offset: 30, delay: 0 } });
	expect([mark.id, dot.id, bar.id]).not.toContain("bar");
	expect(checkTemplateFile(JSON.parse(JSON.stringify(file)))).toEqual(file);
	const back = sceneOfFile(file, "hash");
	follows(back);
	// Only keyframes someone made count: for how many there can be, and for where the movement ends.
	expect(saveProblem(content(...Array.from({ length: 50 }, (_, index) => clip(`c${index}`, 0, 4, { animations: { [X]: link() } })), clip("bar", 0, 4, { animations: { [X]: keys(...Array.from({ length: 100 }, (_, index): [number, number] => [index / 30, index])) } })))).toBeNull();
	expect(guessTiming(content(clip("dot", 0, 4, { animations: { [X]: link({ delay: 0.9 }) } }), clip("bar", 0, 4, { animations: { [X]: keys([0, 0], [0.5, 100]) } }))).in).toBe(t(0.5));
});

test("filled in, made longer, fitted to another frame and made again from its file, they still follow", () => {
	const file = save(design());
	const scene = sceneOfFile(file, "hash");
	const filled = fillTemplate(scene, { turn: 25 });
	expect(at(filled, 1, 2, TURN)).toBe(25);
	follows(stretchTemplate(scene, t(6)));
	const large = fitToFrame(scene, LARGE);
	expect(at(large, 2, 1)).toBeCloseTo(at(scene, 2, 1) * 2, 4);
	expect(channel(large, 1).follow).toMatchObject({ amount: 2, offset: 60 });
	follows(large, 60);
	expect(at(large, 1, 2, TURN)).toBe(10);
	const again = renewedTemplate({ scene, design: { file, hash: "hash" }, locale: "en", agentId: undefined, keep: true });
	// The bar, which a field sets, is the same clip.
	expect(clipList(again.tracks)[2].id).toBe(clipList(scene.tracks)[2].id);
	follows(again);
});

test("of the part that shows, one whose clip is left out keeps its movement as keyframes", () => {
	const scene = content(clip("dot", 0, 4, { animations: { [X]: link() } }), clip("bar", 0, 1, { animations: { [X]: keys([0, 0], [1, 100]) } }));
	const shown = shownContent(scene, { trimStart: t(1.5), duration: t(2) });
	expect(clipList(shown.tracks).map(({ name }) => name)).toEqual(["dot"]);
	expect(channel(shown, 0)).not.toHaveProperty("follow");
	expect(at(shown, 0, 1)).toBe(100);
});

test("a file where something follows itself, or what is not there, is refused", () => {
	const given = (change: (clips: Record<"mark" | "dot" | "bar", { id: string; animations: Record<string, any> }>) => void) => {
		const file = JSON.parse(JSON.stringify(save(design())));
		const [mark, dot, bar] = file.tracks.overlay.map(({ elements }: { elements: unknown[] }) => elements[0]);
		change({ mark, dot, bar });
		return () => checkTemplateFile(file);
	};
	const to = (id: string, more: object = {}) => link({ to: [id], ...more });
	expect(given(() => {})).not.toThrow();
	expect(given(({ dot }) => { dot.animations[X] = to("gone"); })).toThrow("follows something that is not there");
	expect(given(({ dot, bar }) => { dot.animations[X] = to(bar.id, { path: "fontSize" }); })).toThrow("follows something that is not there");
	expect(given(({ dot }) => { dot.animations[X] = to(dot.id); })).toThrow("follows itself");
	expect(given(({ mark, bar }) => { bar.animations[X] = to(mark.id); })).toThrow("follows itself");
	expect(given(({ dot }) => { dot.animations[X].follow.delay = 60; })).toThrow("delay");
	expect(given(({ dot }) => { dot.animations[X].follow.amount = "2"; })).toThrow("amount");
	expect(given(({ dot }) => { dot.animations[X].follow.to = []; })).toThrow("follows nothing");
});
