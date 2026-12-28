import { getBrowserTranslator } from "@/i18n/browser";
// Import an agent bundle (AGENT_WORKSPACE/bundle/bundle.json) as a normal OpenCut project.
// All elements remain native OpenCut elements and can be moved, trimmed, or deleted as usual.
// An element with `compound:{main?,overlay?,audio?,elements?}` becomes a compound clip whose
// nested tracks are built the same way (times relative to the clip's content).
import { EditorCore } from "@/core";
import type { AudioTrack, OverlayTrack, SceneTracks, TScene, VideoTrack } from "@/timeline";
import { relocateVisualCompounds, syncCompoundDurations } from "@/timeline/compound";
import { loadElementIcon } from "./icons";
import { generateUUID } from "@/utils/id";
import { floatToFrameRate } from "@/fps/utils";
import { SHUTTER_ANGLE } from "@/rendering/motion-blur";
import { releaseMediaAssetUrls } from "@/media/url-release";
import { buildNewProject } from "@/project/create";
import { isProjectMode, type TProjectSettings } from "@/project/types";
import { storageService } from "@/services/storage/service";
import { getProjectDurationFromScenes } from "@/timeline/scenes";
import { framed } from "./touching";
import { type AgentAsset, type AgentElement, type AgentTrackType, type LoadedMedia, buildAgentElement, checkAgentDuration, checkAgentTrim, createAgentTrack, fittedTextFamily } from "./elements";
import { FONT_WAIT_MS, loadFonts } from "@/fonts/google-fonts";
import { waitAtMost, waitWithAbort } from "@/utils/abort";
import { prepareBundleAsset } from "./asset-loading";
import { attachAgentClips } from "./attach";
import { type BuildContext, applyAgentKeyframes, buildAgentCompound, walkAgentElements } from "./compound-content";
import { applyPendingRules } from "./rules";
import { applyPendingMotions } from "./motion-clip";
import { scenesUpToDate } from "@/timeline/property-follow";
import { loadTextPresets } from "@/text/presets";
import { checkAgentCaption, resolveCaptionPreset } from "./captions";
import { BUNDLE_REV_HEADER } from "./inbox-types";
import { fillNewScreenColors } from "./key-color-prep";
import { fillElementLuts } from "./lut-prep";
import { screenColorOf } from "@/effects/green-screen/clip-picture";

export type Bundle = {
	name: string; width: number; height: number;
	/** Project frame rate (frames per second); the editor default when omitted. Imported media never change it. */
	fps?: number;
	/** How long the shutter is open for clips with motion blur, in degrees of a frame (1 to 360); 180 when omitted. */
	shutterAngle?: number;
	/** What the project is for (AGENT.md, *Work modes*); left unset when omitted or unknown. */
	mode?: string;
	assets: (AgentAsset & { key: string })[];
	main: AgentElement[]; audio: AgentElement[];
	overlay: { name: string; type: "video" | "effect" | "graphic" | "text"; elements: AgentElement[] }[];
};

/** Project settings a bundle asks for: its canvas size (custom, and chosen) and, when given, its frame rate and shutter angle. */
export function bundleProjectSettings(bundle: Pick<Bundle, "width" | "height" | "fps" | "shutterAngle">): Partial<TProjectSettings> | null {
	const settings: Partial<TProjectSettings> = {};
	const size = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 16 && n <= 8192;
	if (size(bundle.width) && size(bundle.height)) {
		settings.canvasSize = { width: bundle.width, height: bundle.height };
		settings.canvasSizeMode = "custom";
		// The bundle asked for this frame: its first clip does not size the canvas to itself.
		settings.canvasSizeChosen = true;
	}
	if (typeof bundle.fps === "number" && Number.isFinite(bundle.fps) && bundle.fps >= 1 && bundle.fps <= 240) {
		const rate = floatToFrameRate(bundle.fps);
		if (rate.numerator > 0 && rate.denominator > 0) settings.fps = rate;
	}
	if (typeof bundle.shutterAngle === "number" && bundle.shutterAngle >= SHUTTER_ANGLE.min && bundle.shutterAngle <= SHUTTER_ANGLE.max) settings.shutterAngle = bundle.shutterAngle;
	return Object.keys(settings).length ? settings : null;
}

export function checkBundleAssetKeys(bundle: Pick<Bundle, "assets">): void {
	const seen = new Set<string>();
	for (const a of bundle.assets ?? []) {
		if (seen.has(a.key)) throw new Error(`Duplicate asset key: ${a.key}`);
		seen.add(a.key);
	}
}

/** Root tracks and nested compound scenes of a bundle (pure, given its loaded media). */
export function buildBundleScenes({ bundle, media, sceneId }: { bundle: Bundle; media: Map<string, LoadedMedia>; sceneId: string }): { tracks: SceneTracks; scenes: TScene[] } {
	const fps = bundleProjectSettings(bundle)?.fps ?? floatToFrameRate(30);
	const ctx: BuildContext = {
		fps, canvas: { width: bundle.width, height: bundle.height }, keyframes: [], created: [], existing: [], attachments: [], rules: [], motions: [],
		mediaFor: (e) => (typeof e.asset === "string" ? media.get(e.asset) : undefined),
	};
	const build = (e: AgentElement, trackId: string, allowed: "video" | "audio" | null, trackType: AgentTrackType) => {
		if (!e.compound) return framed(buildAgentElement({ e, media: ctx.mediaFor(e), trackId, sceneId, canvas: ctx.canvas, keyframes: ctx.keyframes, trackType, attachments: ctx.attachments, rules: ctx.rules, motions: ctx.motions }), fps);
		if (!allowed) throw new Error(`compound clip ${e.name} must be on the main, a video overlay, or the audio track`);
		return framed(buildAgentCompound({ e, hostSceneId: sceneId, ctx }), fps);
	};
	const overlayAllows = (type: Bundle["overlay"][number]["type"]) => (type === "video" ? "video" : null);
	const mainId = generateUUID();
	const audioId = generateUUID();
	const tracks: SceneTracks = {
		main: { id: mainId, name: "Main", type: "video", muted: false, hidden: false, elements: (bundle.main ?? []).map((e) => build(e, mainId, "video", "video")) } as VideoTrack,
		overlay: (bundle.overlay ?? []).map((t) => {
			const track = createAgentTrack(t.type, t.name);
			track.elements = (t.elements ?? []).map((e) => build(e, track.id, overlayAllows(t.type), t.type));
			return track;
		}) as OverlayTrack[],
		audio: [{ id: audioId, name: "Audio", type: "audio", muted: false, elements: (bundle.audio ?? []).map((e) => build(e, audioId, "audio", "audio")) } as AudioTrack],
	};
	const scenes = applyAgentKeyframes({ scenes: ctx.created, keyframes: ctx.keyframes, defaultSceneId: sceneId });
	const [host] = applyAgentKeyframes({ scenes: [{ id: sceneId, tracks } as TScene], keyframes: ctx.keyframes, defaultSceneId: sceneId });
	const ruled = applyPendingRules({ scenes: [host, ...scenes], rules: ctx.rules, defaultSceneId: sceneId });
	const moved = applyPendingMotions({
		scenes: ruled, motions: ctx.motions, defaultSceneId: sceneId,
		wordsFor: (mediaId) => [...media.values()].find(({ id }) => id === mediaId)?.words,
	});
	const [{ tracks: attached }, ...nested] = scenesUpToDate(attachAgentClips(moved, ctx.attachments, {
		canvas: ctx.canvas,
		sizeOf: (mediaId) => { const file = [...media.values()].find(({ id }) => id === mediaId); return file?.width && file.height ? { width: file.width, height: file.height } : undefined; },
		isModel: (mediaId) => [...media.values()].some(({ id, type }) => id === mediaId && type === "model"),
	}));
	return { tracks: attached, scenes: nested };
}

/** The project exists either way: if the record fails, the home page only keeps offering the bundle. */
async function recordImport(rev: string, projectId: string) {
	try {
		const response = await fetch("/api/agent/bundle-imported", {
			method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rev, projectId }),
		});
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
	} catch (error) {
		console.warn("Could not record the bundle import", error);
	}
}

/** Imports bundle/bundle.json (the home page's **Import as a project**) and records the version it imported. */
export async function importAgentBundle({ onStatus }: { onStatus: (text: string) => void }): Promise<string> {
	const response = await fetch("/api/agent/bundle", { cache: "no-store" });
	const bundle: Bundle = await response.json();
	if (!response.ok) throw new Error((bundle as { error?: string })?.error ?? `HTTP ${response.status}`);
	// The version read, so the home page stops offering this bundle once it is a project.
	const rev = response.headers.get(BUNDLE_REV_HEADER);
	const projectId = await createProjectFromBundle({ bundle, onStatus });
	if (rev) await recordImport(rev, projectId);
	return projectId;
}

/**
 * Makes a bundle a new project: its media processed and saved, then its timeline. A bundle that fails
 * leaves no project behind. Also run by the hidden browser of an agent's `import_bundle` (#1158).
 */
export async function createProjectFromBundle({ bundle, onStatus, projectId: id }: {
	bundle: Bundle; onStatus: (text: string) => void;
	/** The new project's ID when the caller chose it (an agent's import, so its server can clean up); new otherwise. */
	projectId?: string;
}): Promise<string> {
	const signal = EditorCore.getInstance().project.getSessionSignal();
	// Captions, trims, durations and asset keys are checked first: a bad bundle fails before a project is created.
	let presets: ReturnType<typeof loadTextPresets> | undefined;
	const allElements = () => walkAgentElements([...(bundle.main ?? []), ...(bundle.audio ?? []), ...(bundle.overlay ?? []).flatMap((t) => t.elements ?? [])]);
	for (const e of allElements()) {
		if (e.caption?.preset) e.caption = resolveCaptionPreset(e.caption, await (presets ??= loadTextPresets()));
		checkAgentCaption(e);
		checkAgentTrim(e);
		checkAgentDuration(e);
	}
	checkBundleAssetKeys(bundle);
	const project = buildNewProject({ name: bundle.name, mode: isProjectMode(bundle.mode) ? bundle.mode : undefined, id });
	const projectId = project.metadata.id;
	const settings = { ...project.settings, ...bundleProjectSettings(bundle) };
	const media = new Map<string, LoadedMedia>();
	let storageTouched = false;
	try {
		for (const [index, asset] of bundle.assets.entries()) {
			onStatus(getBrowserTranslator()("agentImport.asset", { done: index + 1, total: bundle.assets.length, name: asset.name }));
			const { mediaAsset, loaded } = await prepareBundleAsset({ asset, signal });
			try {
				signal.throwIfAborted();
				storageTouched = true;
				await storageService.saveMediaAsset({ projectId, mediaAsset });
				media.set(asset.key, loaded);
				await fillNewScreenColors({
					elements: allElements(), mediaIdOf: (e) => (e.asset === asset.key ? loaded.id : undefined),
					read: ({ seconds }) => screenColorOf({ media: mediaAsset, seconds }),
				});
			} finally {
				releaseMediaAssetUrls(mediaAsset);
			}
		}
		await fillElementLuts(allElements(), {
			// The project is new: the only LUTs it has are the bundle's own.
			typeOf: (id) => [...media.values()].find((loaded) => loaded.id === id)?.type,
			load: async (asset) => {
				const loaded = typeof asset === "string" ? media.get(asset) : undefined;
				if (!loaded) throw new Error(`no asset of the bundle has the key ${JSON.stringify(asset)}`);
				return loaded;
			},
		});
		const textFamilies = new Set<string>();
		for (const e of allElements()) {
			signal.throwIfAborted();
			if (e.icon) await loadElementIcon(e);
			const family = fittedTextFamily(e);
			if (family) textFamilies.add(family);
		}
		// New text is fitted to the frame in its font, and that size is saved: the font comes in first.
		if (textFamilies.size) await waitWithAbort(waitAtMost(loadFonts({ families: [...textFamilies] }), FONT_WAIT_MS), signal).catch(() => {});
		signal.throwIfAborted();
		onStatus(getBrowserTranslator()("agentImport.timeline"));
		const [main] = project.scenes;
		const built = buildBundleScenes({ bundle: { ...bundle, ...settings.canvasSize }, media, sceneId: main.id });
		const scenes = syncCompoundDurations(relocateVisualCompounds([{ ...main, tracks: built.tracks }, ...built.scenes]));
		storageTouched = true;
		await storageService.saveProject({ project: {
			...project,
			settings,
			scenes,
			metadata: { ...project.metadata, duration: getProjectDurationFromScenes({ scenes }), updatedAt: new Date() },
		} });
	} catch (error) {
		if (storageTouched) {
			try {
				await storageService.deleteProject({ id: projectId });
			} catch (cleanupError) {
				const message = (value: unknown) => value instanceof Error ? value.message : String(value);
				throw new Error(getBrowserTranslator()("agentImport.cleanupFailed", {
					error: message(error), cleanup: message(cleanupError),
				}), { cause: error });
			}
		}
		throw error;
	}
	onStatus(getBrowserTranslator()("agentImport.done", { count: bundle.assets.length }));
	return projectId;
}
