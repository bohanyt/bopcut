import { describe, expect, test } from "bun:test";
import { CAMERA_3D_ID } from "@/space3d/camera";
import { GROUND_3D_ID, LIGHT_3D_ID } from "@/space3d/lights";
import type { CompoundElement, GraphicElement, OverlayTrack, TScene } from "@/timeline";
import { canPutIn3dScene, newSceneClip, next3dSceneName, sceneClipsOf, viewAt } from "@/timeline/scene3d";
import { getElementBounds } from "@/preview/element-bounds";
import { audio, rect, scene, t, text, video } from "./compound-fixtures";

const graphic = (id: string, definitionId: string, start: number, duration: number, extra: Partial<GraphicElement> = {}): GraphicElement =>
	({ ...rect(id, start, duration), definitionId, ...extra });
const compound = (id: string, sceneId: string): CompoundElement => ({ ...video(id, 0, 5), type: "compound", sceneId }) as unknown as CompoundElement;
const track = (element: GraphicElement, hidden = false): OverlayTrack => ({ id: `t-${element.id}`, name: element.id, type: "graphic", hidden, elements: [element] });
const tracks = (overlay: OverlayTrack[] = [], elements = [video("bg", 0, 10)]): TScene["tracks"] =>
	({ overlay, main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements }, audio: [] });
const room = (...overlay: OverlayTrack[]) => scene("room", tracks(overlay), { kind: "compound", space: "3d" });

test("a click in the preview does not land on a camera, a light or the ground", () => {
	const bounds = (id: string) => getElementBounds({ element: graphic("clip", id, 0, 5), canvasSize: { width: 1920, height: 1080 }, localTime: 0 });
	expect([CAMERA_3D_ID, LIGHT_3D_ID, GROUND_3D_ID].map(bounds)).toEqual([null, null, null]);
	expect(bounds("rectangle")).not.toBeNull();
});

describe("what can be put in a 3D scene", () => {
	const flat = scene("flat", tracks(), { kind: "compound" });
	const sound = scene("sound", { ...tracks([], []), audio: [{ id: "a", name: "a", type: "audio", muted: false, elements: [audio("m", 0, 5)] }] }, { kind: "compound" });
	const main = scene("main", tracks());
	const scenes = [main, flat, sound, room()];
	const can = (elements: Parameters<typeof canPutIn3dScene>[0]["elements"], open: TScene | null = main) => canPutIn3dScene({ scenes, open, elements });

	test("anything with a picture, also one clip alone and together with sound", () => {
		expect(can([video("a", 0, 5)])).toBe(true);
		expect(can([text("a", 0, 5), audio("b", 0, 5)])).toBe(true);
		expect(can([compound("a", "flat")])).toBe(true);
	});

	test("not sound alone, nor a camera left in a flat scene", () => {
		expect(can([])).toBe(false);
		expect(can([audio("a", 0, 5)])).toBe(false);
		expect(can([compound("a", "sound")])).toBe(false);
		expect(can([graphic("cam", CAMERA_3D_ID, 0, 5)])).toBe(false);
	});

	test("not what is in a 3D scene already, nor a 3D scene on its own; one next to other clips can", () => {
		expect(can([video("a", 0, 5)], room())).toBe(false);
		expect(can([compound("a", "room")])).toBe(false);
		expect(can([compound("a", "room"), audio("b", 0, 5)])).toBe(false);
		expect(can([compound("a", "room"), text("b", 0, 5)])).toBe(true);
	});
});

test("3D scenes are numbered after the highest one", () => {
	const named = (name: string) => ({ ...room(), name });
	expect(next3dSceneName([], "3D scene")).toBe("3D scene 1");
	expect(next3dSceneName([named("3D scene 4"), named("3D scene 2"), named("3D scene at night")], "3D scene")).toBe("3D scene 5");
});

describe("a camera, light or ground added by hand", () => {
	const moving = graphic("cam", CAMERA_3D_ID, 2, 8, {
		params: { cameraDistance: 5, "transform.positionX": 40, "transform.rotate": 3 },
		animations: { "params.cameraOrbit": { keys: [
			{ id: "a", time: t(0), value: 0, segmentToNext: "linear", tangentMode: "flat" },
			{ id: "b", time: t(8), value: 80, segmentToNext: "linear", tangentMode: "flat" },
		] } } as never,
	});

	test("the first camera, a light and the ground are there for the whole scene, wherever the playhead is", () => {
		for (const id of [CAMERA_3D_ID, LIGHT_3D_ID, GROUND_3D_ID]) expect(newSceneClip(room(), id, t(4))).toEqual({ startTime: t(0), params: {} });
	});

	test("another camera is a cut at the playhead, and sees what was seen there", () => {
		const { startTime, params } = newSceneClip(room(track(moving)), CAMERA_3D_ID, t(6));
		expect(startTime).toBe(t(6));
		expect(params).toMatchObject({ cameraDistance: 5, cameraOrbit: 40, cameraRoll: 3, "transform.positionX": 40, "transform.positionZ": 0 });
	});

	test("with the playhead past the end it starts at the beginning, with the view there", () => {
		expect(newSceneClip(room(track(graphic("cam", CAMERA_3D_ID, 0, 10, { params: { cameraFov: 30 } }))), CAMERA_3D_ID, t(10)))
			.toEqual({ startTime: t(0), params: expect.objectContaining({ cameraFov: 30 }) });
	});

	test("the view is the topmost camera's that shows then; none where there is none", () => {
		const under = graphic("under", CAMERA_3D_ID, 0, 10, { params: { cameraFov: 20 } });
		expect(viewAt(room(track({ ...under, id: "hidden", params: { cameraFov: 90 } }, true), track(moving), track(under)), t(1)).cameraFov).toBe(20);
		expect(viewAt(room(track(moving), track(under)), t(3)).cameraDistance).toBe(5);
		expect(viewAt(room(track(moving)), t(1))).toEqual({});
	});

	test("the first light keeps the shadow the starting light casts on a ground", () => {
		const ground = track(graphic("ground", GROUND_3D_ID, 0, 10));
		const ambient = track(graphic("dim", LIGHT_3D_ID, 0, 10, { params: { lightKind: "ambient" } }));
		expect(newSceneClip(room(ground, ambient), LIGHT_3D_ID, t(0)).params).toEqual({ lightShadow: true });
		expect(newSceneClip(room(ground, track(graphic("sun", LIGHT_3D_ID, 0, 10))), LIGHT_3D_ID, t(0)).params).toEqual({});
		expect(sceneClipsOf(room(ground, ambient), LIGHT_3D_ID).map(({ elementId }) => elementId)).toEqual(["dim"]);
	});
});
