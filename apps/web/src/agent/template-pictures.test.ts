import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import * as mediaProcessing from "@/media/processing";
import type { MediaAsset } from "@/media/types";
import type { TProject } from "@/project/types";
import { storageService } from "@/services/storage/service";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations/version";
import { checkTemplateFile } from "@/templates/file";
import { readTemplateFields } from "@/templates/fields";
import { toPictureData } from "@/templates/picture-data";
import type { ImageElement, SceneTracks, TScene } from "@/timeline";
import { t } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { applyDraft } = await import("./bridge");

const PNG = new Uint8Array(createCanvas(8, 4).toBuffer("image/png"));
const span = { startTime: 0, duration: t(4), trimStart: 0, trimEnd: 0 };
const layer = (type: string, element: object) => ({ id: type, name: "", type, hidden: false, muted: false, elements: [element] });
const OPENER = checkTemplateFile({
	format: "bopcut-template", v: 1, project: CURRENT_PROJECT_VERSION, id: "opener", name: "Opener", group: "titles", frame: { width: 1920, height: 1080 }, duration: 4, in: 0.5, out: 0.5, fonts: [],
	fields: [{ id: "logo", name: "Logo", set: [{ element: "logo", param: "mediaId" }] }, { id: "title", name: "Title", set: [{ element: "title", param: "content" }] }],
	tracks: {
		overlay: [layer("video", { ...span, id: "logo", type: "image", name: "logo", mediaId: "a", params: { "box.shape": 2 } }), layer("text", { ...span, id: "title", type: "text", name: "title", params: { content: "Episode 12" } })],
		main: { id: "main", name: "Main", type: "video", hidden: false, muted: false, elements: [] }, audio: [],
	},
	pictures: { a: { type: "image/png", data: toPictureData(PNG), name: "logo.png" } },
});
const media = (id: string, type: "image" | "video", name: string) => ({ id, name, type, file: new File([`${id} file`], name), width: 400, height: 200 }) as MediaAsset;

const removed: string[] = [];
let restore = () => {};
beforeEach(() => {
	const spies = [
		spyOn(mediaProcessing, "processMediaFile").mockImplementation(async ({ file }) => ({ name: file.name, type: file.name.endsWith(".mp3") ? "audio" : "image", file, width: 8, height: 4 })),
		spyOn(storageService, "saveMediaAsset").mockImplementation(async () => undefined as never),
		spyOn(storageService, "promoteMediaAssets").mockImplementation(async () => undefined as never),
		spyOn(storageService, "deleteMediaAsset").mockImplementation(async ({ id }) => void removed.push(id)),
	];
	restore = () => { for (const spy of spies) spy.mockRestore(); };
	removed.length = 0;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = [{
		id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
		tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } as unknown as SceneTracks,
	} as TScene];
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "New project", autoNamed: true, createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
	} as unknown as TProject });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	editor.media.setAssets({ assets: [media("face", "image", "face.png"), media("talk", "video", "talk.mp4"), media("robot", "image", "robot.glb")] });
});
afterEach(() => {
	restore();
	EditorCore.reset();
});

async function apply(...ops: unknown[]) {
	const posted: { results: { ok: boolean; error?: string }[]; error?: string }[] = [];
	const realFetch = globalThis.fetch;
	globalThis.fetch = (async (url: string, init?: { body?: string }) => {
		if (String(url).startsWith("/api/agent/templates")) return String(url).includes("id=opener") ? Response.json({ file: OPENER, hash: "h" }) : Response.json({ error: "none" }, { status: 404 });
		if (String(url).startsWith("/api/agent/file")) return new Response(new Blob(["another picture"]));
		if (String(url) === "/api/agent/applied") posted.push(JSON.parse(init?.body ?? "{}"));
		return new Response("{}");
	}) as unknown as typeof fetch;
	try {
		await applyDraft({ schema: "opencut-agent-draft-1", rev: `r${Math.random()}`, ops } as Parameters<typeof applyDraft>[0]);
	} finally {
		globalThis.fetch = realFetch;
	}
	return posted.at(-1)!;
}
const place = (fields?: object, more: object = {}) => ({ op: "template", template: "opener", agent_id: "intro", start: 0, fields: { title: "Part 1", ...fields }, ...more });
const set = (fields: object) => ({ op: "set", match: { agentId: "intro" }, fields });
const contents = () => EditorCore.getInstance().scenes.getScenes().filter(({ template }) => template);
const logo = (scene = contents()[0]) => scene.tracks.overlay.flatMap(({ elements }) => elements as unknown[]).find((clip) => (clip as ImageElement).type === "image") as ImageElement;
const added = () => EditorCore.getInstance().media.getAssets().filter(({ id }) => !["face", "talk", "robot"].includes(id));

test("the pictures of a template an agent places come into the project, once for the whole draft and once for the next", async () => {
	expect((await apply(place(), place({}, { agent_id: "second", start: 6 }))).results).toMatchObject([{ ok: true }, { ok: true }]);
	const [picture, ...others] = added();
	expect([picture.name, others]).toEqual(["logo.png", []]);
	expect(contents().map((scene) => logo(scene).mediaId)).toEqual([picture.id, picture.id]);
	expect((await apply(place({}, { agent_id: "third", start: 12 }))).results).toMatchObject([{ ok: true }]);
	expect([added().length, logo(contents()[2]).mediaId, removed]).toEqual([1, picture.id, []]);
	// A project takes its name from what it is about, not from a template's logo.
	expect(EditorCore.getInstance().project.getActive().metadata.name).toBe("New project");
});

test("a picture field takes a file, a picture of the project, or nothing", async () => {
	expect((await apply(place({ logo: { path: "brand/acme.png" } }))).results).toMatchObject([{ ok: true }]);
	// The template's own was not needed: it does not stay behind.
	const [picture, ...others] = added();
	expect([picture.name, logo().mediaId === picture.id, others, removed.length]).toEqual(["acme.png", true, [], 1]);
	expect((await apply(set({ logo: "face" }))).results).toMatchObject([{ ok: true }]);
	expect([logo().mediaId, !!logo().hidden]).toEqual(["face", false]);
	expect((await apply(set({ logo: "" }))).results).toMatchObject([{ ok: true }]);
	expect(logo()).toMatchObject({ mediaId: "", hidden: true });
	expect((await apply(set({ logo: { path: "brand/acme.png", name: "Acme" } }))).results).toMatchObject([{ ok: true }]);
	expect(logo().hidden).toBe(false);
	expect(Object.fromEntries(readTemplateFields(contents()[0]).map(({ field, value }) => [field.id, value]))).toEqual({ logo: logo().mediaId, title: "Part 1" });
});

test("what is no picture is refused with what to give instead, and nothing is left behind", async () => {
	const why = async (fields: object) => (await apply(place(fields))).results[0].error;
	expect(await why({ logo: "talk" })).toContain('field "logo" takes a picture: talk is video media; give a file as {"path": …, "name": …}, or the media id of a picture');
	expect(await why({ logo: "robot" })).toContain("robot is 3D or Lottie media");
	expect(await why({ logo: "gone" })).toContain('no media of the project has the id "gone"');
	expect(await why({ logo: { path: "a.glb" } })).toContain("is 3D or Lottie media");
	expect(await why({ logo: { path: "a.mp3" } })).toContain("is audio media");
	// A media id typed as a title would be read by the viewer.
	expect(await why({ title: "face" })).toContain('field "title" is a text, not a picture');
	expect(await why({ title: { path: "a.png" } })).toContain('field "title" is a text, not a picture');
	expect([contents(), added()]).toEqual([[], []]);
});

test("an agent crops a picture with a box of its own shape", async () => {
	const clip = { op: "add", track: { name: "Faces" }, element: { agent_id: "face", name: "Face", mediaId: "face", start: 0, duration: 2, params: { "box.shape": 1, "box.fit": "cover" } } };
	expect((await apply(clip)).results).toMatchObject([{ ok: true }]);
	const face = () => EditorCore.getInstance().scenes.getScenes()[0].tracks.overlay.flatMap(({ elements }) => elements as ImageElement[]).find(({ mediaId }) => mediaId === "face")!;
	expect(face().params).toMatchObject({ "box.shape": 1, "box.fit": "cover" });
	expect((await apply({ op: "set", match: { agentId: "face" }, params: { "box.shape": 0.8, "box.fit": "contain" } })).results).toMatchObject([{ ok: true }]);
	expect(face().params).toMatchObject({ "box.shape": 0.8, "box.fit": "contain" });
});
