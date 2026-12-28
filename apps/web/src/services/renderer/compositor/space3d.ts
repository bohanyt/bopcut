// A 3D scene in a frame: its clips are collected one by one, each as a flat picture in the middle of the
// canvas (or as a 3D model), and the scene is drawn as its camera sees them (model3d/space.ts) into one
// picture that covers the canvas, as a compound clip's contents do.
import { getGraphicDefinition } from "@/graphics";
import { loadedModelTools } from "@/model3d/graphics";
import type { SpaceBlend, SpaceModelObject, SpaceObject, SpacePicture, SpacePlace } from "@/model3d/space";
import { heldAt } from "@/rendering/held";
import { heldCamera, nearness, type SceneCamera, sceneCamera, START_CAMERA, viewDepth } from "@/space3d/camera";
import { lightsOf, type SceneGround, sceneGround, sceneLight, type SceneLights } from "@/space3d/lights";
import { keptPicture, nextPictures } from "@/space3d/pictures";
import { project, turned } from "@/space3d/sight";
import { unitsPerPixel } from "@/space3d/units";
import { TICKS_PER_SECOND } from "@/wasm";
import { textBox } from "@/text/text-box";
import type { BlendMode } from "@/rendering";
import type { AnyBaseNode } from "../nodes/base-node";
import { GraphicNode } from "../nodes/graphic-node";
import { Model3dNode, type Model3dNodeParams } from "../nodes/model3d-node";
import { type Space3dNode, SpaceModelNode } from "../nodes/space3d-node";
import { type ResolvedTextNodeState, TextNode } from "../nodes/text-node";
import { VisualNode, type ResolvedPlace3d, type ResolvedVisualNodeState } from "../nodes/visual-node";
import { getRendererLimits } from "../renderer-device";
import { nodeElementId, nodeMixProgress, nodeTransitionMix, type TransitionMix } from "../transition-mix";
import { boxQuad, clipMasks } from "./clip-mask";
import { compoundPictureKey, identityKey } from "./compound-pictures";
import { drawRenderedTexture } from "./draw-rendered-texture";
import { mixTransitionItems } from "./transition-items";
import type { FrameDescriptor, FrameItemDescriptor, FrameSize, QuadTransformDescriptor, TextureUploadDescriptor } from "./types";
import { wasmCompositor } from "./wasm-compositor";

type Collect = (options: {
	node: AnyBaseNode; renderer: FrameSize; path: string;
	items: FrameItemDescriptor[]; textures: Map<string, TextureUploadDescriptor>; signal?: AbortSignal;
}) => Promise<void>;

/** A shape, or what a 3D scene is seen and lit with. */
export const roleOf = (node: GraphicNode) => getGraphicDefinition({ definitionId: node.params.definitionId }).role;

/** The clips of a role shown at this moment, from the top track down; `share`: as they are then (see atShare). */
function shownAs(children: readonly AnyBaseNode[], role: NonNullable<ReturnType<typeof roleOf>>, share?: number) {
	return children.flatMap((node) => {
		if (!(node instanceof GraphicNode) || !node.resolved?.place3d || roleOf(node) !== role) return [];
		const { place3d: place, resolvedParams: params, opacity, atShare, localTime } = node.resolved;
		const then = share === undefined ? null : atShare?.(share);
		return [{ place: then?.place3d ?? place, params: then?.params ?? params, opacity, picture: node.params.picture, held: node.params.held, localTime: then?.localTime ?? localTime }];
	}).reverse();
}

/**
 * The camera clip that looks at this moment: the topmost one shown, as the hands that hold it have it then (on a
 * canvas `canvasHeight` high). `share`: where it is then, while the shutter of the frame is open, if it has motion blur.
 */
export function cameraNow(children: readonly AnyBaseNode[], canvasHeight: number, share?: number): SceneCamera {
	const [camera] = shownAs(children, "camera3d", share);
	if (!camera) return START_CAMERA;
	const own = sceneCamera(camera.params, { position: { x: camera.place.x, y: camera.place.y }, rotate: camera.place.rotate }, camera.place.z);
	return camera.held ? heldCamera(own, heldAt(camera.held, camera.localTime / TICKS_PER_SECOND), unitsPerPixel(canvasHeight)) : own;
}

/** The light clips that shine at this moment, and the ground: the topmost one shown. */
export function litNow(children: readonly AnyBaseNode[]): { lights: SceneLights; ground: SceneGround | null } {
	const at = ({ x, y, z }: ResolvedPlace3d) => ({ x, y, z });
	const [floor] = shownAs(children, "ground3d");
	const ground = floor ? sceneGround(floor.params, at(floor.place), floor.opacity, floor.picture) : null;
	return { ground, lights: lightsOf(shownAs(children, "light3d").map(({ place, params, opacity, picture }) => sceneLight(params, at(place), opacity, picture)), ground) };
}

/** A text or shape is drawn larger the nearer it is, in whole steps, so it stays sharp in front of the camera. */
export function drawnLarger(near: number): number {
	return Math.max(1, Math.min(4, Math.ceil(near / 1.2)));
}

/** The frame a clip is drawn at `times` its size in, within what the graphics device can hold. */
export function largerFrame(renderer: FrameSize, times: number, limit = 8192): FrameSize {
	const fits = Math.max(1, Math.min(times, Math.floor(limit / Math.max(renderer.outputWidth, renderer.outputHeight))));
	if (fits === 1) return renderer;
	const { width, height, outputWidth, outputHeight, renderScale } = renderer;
	return { width, height, outputWidth: outputWidth * fits, outputHeight: outputHeight * fits, renderScale: renderScale * fits };
}

const BLENDS: ReadonlySet<BlendMode> = new Set<BlendMode>(["normal", "plus-lighter", "screen", "multiply"]);
const blendOf = (mode: BlendMode | undefined): SpaceBlend => (mode && BLENDS.has(mode) ? (mode as SpaceBlend) : "normal");

const placeOf = ({ x, y, z, rotate, rotateX, rotateY, faceCamera }: ResolvedPlace3d): SpacePlace => ({ x, y, z, rotate, rotateX, rotateY, faceCamera });
const shadowOf = ({ castShadow, receiveShadow = true }: ResolvedPlace3d, casts: boolean) => ({ casts: castShadow ?? casts, receives: receiveShadow });

/** A model where its clip is in the scene. */
export const modelObject = ({ id, model, state, seconds, place, transform: { scaleX, scaleY } }: Pick<SpaceModelObject, "id" | "model" | "state" | "seconds"> & { place: ResolvedPlace3d; transform: { scaleX: number; scaleY: number } }): SpaceModelObject => ({
	kind: "model", id, model, state, seconds, place: placeOf(place), ...shadowOf(place, true), blend: "normal", opacity: 1,
	scale: { x: scaleX * place.grow, y: scaleY * place.grow },
});

/** What a clip drew, on its own flat canvas. */
type Card = {
	id: string;
	elementId: string | undefined;
	items: FrameItemDescriptor[];
	textures: Map<string, TextureUploadDescriptor>;
	renderer: FrameSize;
	place: ResolvedPlace3d;
	blend: SpaceBlend;
	/** How much of it shows, next to its own opacity (a transition that fades it). */
	fade: number;
};

function surface(before: OffscreenCanvas | undefined, width: number, height: number): OffscreenCanvas {
	return before?.width === width && before.height === height ? before : new OffscreenCanvas(width, height);
}

function contextOf(canvas: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
	const context = canvas.getContext("2d");
	if (!context) throw new Error("Failed to get a 2D context for a 3D scene");
	return context;
}

/** One texture as a picture: a video frame or a photo as it is, a text or shape drawn once for each change. */
function plainPicture(id: string, texture: TextureUploadDescriptor): SpacePicture | null {
	if (texture.kind === "external") {
		const version = `${identityKey(texture.source)}:${texture.version ?? ""}`;
		if (texture.source instanceof OffscreenCanvas) return { id, version, canvas: texture.source };
		return keptPicture(id, version, () => {
			const canvas = new OffscreenCanvas(texture.width, texture.height);
			contextOf(canvas).drawImage(texture.source, 0, 0, texture.width, texture.height);
			return { canvas };
		});
	}
	if (texture.kind !== "rendered") return null;
	return keptPicture(id, texture.contentHash, (before) => {
		const canvas = surface(before?.overWhite ? undefined : before?.canvas, texture.width, texture.height);
		drawRenderedTexture(contextOf(canvas), texture);
		return { canvas };
	});
}

/**
 * Layers with effects, masks or a transition, drawn together by the compositor as on a flat canvas. The
 * compositor's canvas has no transparency, so they are drawn over black and over white, and how
 * see-through each pixel is comes from the difference.
 */
function composedPicture(id: string, items: FrameItemDescriptor[], textures: Map<string, TextureUploadDescriptor>, size: FrameSize): SpacePicture {
	const { outputWidth: width, outputHeight: height } = size;
	const over = (value: number): FrameDescriptor => ({ width, height, clear: { color: [value, value, value, 1] }, items });
	const uploads = [...textures.values()];
	return keptPicture(id, compoundPictureKey(over(0), uploads), (before) => {
		wasmCompositor.ensureInitialized({ width, height });
		wasmCompositor.syncTextures(uploads, { releaseUnused: false, maxTextureDimension: getRendererLimits().maxTextureDimension });
		const draw = (value: number, canvas: OffscreenCanvas) => {
			wasmCompositor.render(over(value));
			contextOf(canvas).drawImage(wasmCompositor.getCanvas(), 0, 0, width, height);
			return canvas;
		};
		return {
			canvas: draw(0, surface(before?.overWhite && before.canvas, width, height)),
			overWhite: draw(1, surface(before?.overWhite, width, height)),
		};
	});
}

/** The item blended normally: what its blend mode works on is the scene, not the empty canvas around it. */
const unblended = (item: FrameItemDescriptor): FrameItemDescriptor => (item.type === "layer" ? { ...item, blendMode: "normal" } : item);

/** A quad drawn at `times` the size, about the middle of the canvas. */
function resized(quad: QuadTransformDescriptor, times: number, { outputWidth, outputHeight }: FrameSize): QuadTransformDescriptor {
	return {
		...quad,
		centerX: outputWidth / 2 + (quad.centerX - outputWidth / 2) * times, centerY: outputHeight / 2 + (quad.centerY - outputHeight / 2) * times,
		width: quad.width * times, height: quad.height * times,
	};
}

/**
 * The items of the clip after a cut with the transition from `part`, the clip before it, whose picture is
 * `times` as large for its size as that clip's. The outlines of its masks, items of their own, come along.
 */
export function transitionInto({ items, part, times, size, mix, progress }: {
	items: FrameItemDescriptor[]; part: FrameItemDescriptor[]; times: number; size: FrameSize; mix: Pick<TransitionMix, "kind" | "params">; progress: number;
}): FrameItemDescriptor[] {
	const mixed = [...items];
	for (const item of part) {
		if (item.type !== "layer") continue;
		mixed.push({
			...item, transform: resized(item.transform, times, size),
			masks: item.masks.map((mask) => ({ ...mask, transform: resized(mask.transform, times, size) })),
		});
	}
	mixTransitionItems({ items: mixed, start: items.length, into: 0, kind: mix.kind, params: mix.params, progress });
	return mixed;
}

/** Stands for the picture of a model until it is drawn. */
const NOT_DRAWN = {} as CanvasImageSource;

/**
 * The box a text would have flat, where it stands in the scene: its middle as the camera sees it, and as large
 * and turned as there, but not tipped. Null behind the camera.
 */
export function textInScene({ resolved }: TextNode, camera: SceneCamera, size: FrameSize): QuadTransformDescriptor | null {
	const { place3d: place, transform, measuredText } = resolved!;
	if (!place) return null;
	const sight = { camera, canvas: size };
	const at = project(sight, [place.x, place.y, place.z]);
	if (!at) return null;
	const [x, y, z] = turned([1, 0, 0], place);
	const beside = place.faceCamera ? null : project(sight, [place.x + x, place.y + y, place.z + z]);
	const times = place.grow * at.near;
	return boxQuad(textBox({
		text: measuredText, canvas: size,
		transform: {
			position: { x: at.x - size.width / 2, y: at.y - size.height / 2 },
			rotate: beside ? (Math.atan2(beside.y - at.y, beside.x - at.x) * 180) / Math.PI : place.rotate,
			scaleX: transform.scaleX * times, scaleY: transform.scaleY * times,
		},
	}), size);
}

/**
 * The effects and masks of a model in a 3D scene, put on the picture of the model alone as the camera sees
 * it: a mask there is placed on the canvas, or on a text's box where it stands. Undefined without any.
 */
async function modelFinish({ node, id, size, camera, uploads, collect }: {
	node: SpaceModelNode | TextNode; id: string; size: FrameSize; camera: SceneCamera; uploads: Map<string, TextureUploadDescriptor>; collect: Collect;
}): Promise<SpaceModelObject["finish"]> {
	const { resolved, params: { masks, animations } } = node;
	if (!resolved || (resolved.effectPasses.length === 0 && !masks?.length)) return undefined;
	// A picture with the clip's effects: which model is in it makes no difference.
	const flat = new Model3dNode({ ...(node.params as Model3dNodeParams), masks: [], blendMode: "normal" });
	flat.resolved = {
		localTime: 0, opacity: 1, effectPasses: resolved.effectPasses,
		transform: { position: { x: 0, y: 0 }, rotate: 0, scaleX: 1, scaleY: 1 },
		source: NOT_DRAWN, sourceWidth: size.width, sourceHeight: size.height,
	};
	const items: FrameItemDescriptor[] = [];
	const textures = new Map<string, TextureUploadDescriptor>();
	await collect({ node: flat, renderer: size, path: id, items, textures });
	const model = [...textures.values()].find((texture) => texture.kind === "external" && texture.source === NOT_DRAWN);
	if (!model) return undefined;
	const text = node instanceof TextNode;
	const frame = text ? textInScene(node, camera, size) : wholeFrame(size);
	const masked = frame && clipMasks({
		masks, animations, localTime: resolved.localTime, renderer: size, path: id, frame, textures,
		...(text && { area: { x: 0, y: 0, width: size.outputWidth, height: size.outputHeight } }),
	});
	for (const item of items) if (item.type === "layer") item.masks = masked?.masks ?? [];
	if (masked) items.push(...masked.outlines);
	for (const texture of textures.values()) if (texture !== model) uploads.set(texture.id, texture);
	return {
		key: compoundPictureKey({ width: size.outputWidth, height: size.outputHeight, clear: { color: [0, 0, 0, 1] }, items }, [...textures.values()]),
		draw: (picture) => composedPicture(id, items, new Map(textures).set(model.id, {
			kind: "external", id: model.id, source: picture, width: picture.width, height: picture.height,
		}), size),
	};
}

function cardObject(card: Card, uploads: Map<string, TextureUploadDescriptor>): SpaceObject {
	const { id, items, textures, renderer, place, blend, fade } = card;
	const [item] = items;
	const base = { kind: "card" as const, place: placeOf(place), blend, ...shadowOf(place, false) };
	// Canvas pixels for one pixel it was drawn at, where a card larger than the canvas is back at its size.
	const across = (renderer.width / renderer.outputWidth) * place.grow;
	const down = (renderer.height / renderer.outputHeight) * place.grow;
	if (items.length === 1 && item.type === "layer" && item.effectPassGroups.length === 0 && item.masks.length === 0) {
		const texture = textures.get(item.textureId);
		const picture = texture && plainPicture(id, texture);
		if (picture) {
			const { centerX, centerY, width, height, flipX, flipY } = item.transform;
			return {
				...base, picture, opacity: item.opacity * fade,
				rect: {
					x: (centerX - renderer.outputWidth / 2) * across, y: (centerY - renderer.outputHeight / 2) * down,
					width: width * across * (flipX ? -1 : 1), height: height * down * (flipY ? -1 : 1),
				},
			};
		}
	}
	// These textures are the compositor's: in the frame's list they stay with it while the scene is shown.
	for (const texture of textures.values()) uploads.set(texture.id, texture);
	return {
		...base, opacity: fade,
		picture: composedPicture(id, items.map(unblended), textures, renderer),
		rect: { x: 0, y: 0, width: renderer.width * place.grow, height: renderer.height * place.grow },
	};
}

/** The clip `object` was made from at the frame's time, as it is at a share of the open shutter. */
export function objectAt(object: SpaceObject, clip: Pick<ResolvedVisualNodeState, "transform" | "opacity" | "place3d" | "atShare">, share: number): SpaceObject {
	const then = clip.atShare?.(share);
	if (!then?.place3d || !clip.place3d) return object;
	const place = placeOf(then.place3d);
	// The opacity at the frame's time is in the object's already, with a transition's fade, or in its picture.
	const opacity = clip.opacity > 0 ? (object.opacity * then.opacity) / clip.opacity : object.opacity;
	const [across, down] = [then.transform.scaleX * then.place3d.grow, then.transform.scaleY * then.place3d.grow];
	if (object.kind === "model") return { ...object, place, opacity, scale: { x: across, y: down }, state: then.pose?.state ?? object.state, seconds: then.pose?.seconds ?? object.seconds };
	const times = (now: number, before: number) => (before === 0 ? 0 : now / (before * clip.place3d!.grow));
	const [wider, higher] = [times(across, clip.transform.scaleX), times(down, clip.transform.scaleY)];
	const { x, y, width, height } = object.rect;
	return { ...object, place, opacity, rect: { x: x * wider, y: y * higher, width: width * wider, height: height * higher } };
}

/**
 * The 3D scene `node` in a frame: its picture, as one layer the size of the canvas, and after it what
 * works on the whole picture: its adjustment layers, and the flash or dip of a transition at a cut.
 */
export async function collectSpace3d({ node, renderer, path, items, textures, signal, collect }: Parameters<Collect>[0] & { node: Space3dNode; collect: Collect }): Promise<void> {
	nextPictures();
	const camera = node.view ?? cameraNow(node.children, renderer.height);
	const unit = unitsPerPixel(renderer.height);
	const size: FrameSize = {
		width: renderer.width, height: renderer.height,
		outputWidth: renderer.outputWidth, outputHeight: renderer.outputHeight, renderScale: renderer.renderScale,
	};
	const layers: (Card | SpaceModelObject)[] = [];
	/** The clips with motion blur, by the id of what they draw. */
	const moving = new Map<string, ResolvedVisualNodeState | ResolvedTextNodeState>();
	const after: FrameItemDescriptor[] = [];
	const tools = loadedModelTools();
	const mixedInto = new Set(node.children.map((child) => (child.resolved ? nodeTransitionMix(child)?.into : undefined)));

	for (const [index, child] of node.children.entries()) {
		if (!child.resolved) continue;
		const id = `${path}:${index}`;
		const clip: ResolvedVisualNodeState | ResolvedTextNodeState | null = child instanceof VisualNode || child instanceof TextNode ? child.resolved : null;
		const place = clip?.place3d;
		if (!clip || !place) {
			await collect({ node: child, renderer, path: id, items: after, textures, signal });
			continue;
		}
		if (clip.atShare) moving.set(id, clip);
		const mix = nodeTransitionMix(child);
		const into = mix && layers.find((layer): layer is Card => "items" in layer && layer.elementId === mix.into);
		const solid = child instanceof TextNode && child.resolved?.solid;
		if (solid || child instanceof SpaceModelNode) {
			const { opacity, transform } = child.resolved!;
			if (!tools) throw new Error("The 3D code is not loaded");
			const { model, state, seconds } = solid ? { model: tools.textModel(child.params.id), state: solid, seconds: 0 } : (child as SpaceModelNode).resolved!;
			layers.push({
				...modelObject({ id, model, state, seconds, place, transform }), blend: blendOf(child.params.blendMode),
				// A model goes into what comes next by fading: a transition's shader mixes flat pictures.
				opacity: opacity * (mix ? 1 - nodeMixProgress(child) : 1),
				finish: await modelFinish({ node: child, id, size, camera, uploads: textures, collect }),
			});
			continue;
		}
		if (child instanceof GraphicNode && roleOf(child)) continue;
		const elementId = nodeElementId(child);
		// Effects, masks and transitions are worked out at the frame's own size.
		const plain = (child instanceof GraphicNode || child instanceof TextNode) && !mix && !mixedInto.has(elementId) &&
			child.resolved!.effectPasses.length === 0 && !child.params.masks?.length;
		const limit = Math.min(8192, getRendererLimits().maxTextureDimension ?? 8192);
		const own = plain ? largerFrame(size, drawnLarger(nearness(camera, viewDepth(camera, place, unit)) * place.grow), limit) : size;
		const card: Card = {
			id, elementId, items: [], textures: new Map(), renderer: own, place, fade: 1,
			blend: blendOf((child as VisualNode | TextNode).params.blendMode),
		};
		await collect({ node: child, renderer: own, path: id, items: card.items, textures: card.textures, signal });
		if (card.items.length === 0) continue;
		if (!mix) {
			layers.push(card);
			continue;
		}
		// Two flat clips at a cut: the transition plays where the clip after the cut is.
		if (into?.items[0]?.type === "layer" && into.renderer === size) {
			into.items = transitionInto({ items: into.items, part: card.items, times: place.grow / into.place.grow, size, mix, progress: nodeMixProgress(child) });
			for (const texture of card.textures.values()) into.textures.set(texture.id, texture);
			continue;
		}
		layers.push({ ...card, fade: 1 - nodeMixProgress(child) });
	}

	const { lights, ground } = litNow(node.children);
	if (layers.length > 0 || ground?.show === "color") {
		if (!tools) throw new Error("The 3D code is not loaded");
		signal?.throwIfAborted();
		const objects = layers.map((layer): SpaceObject => ("items" in layer ? cardObject(layer, textures) : layer));
		const scene = { objects, camera, lights, ground, canvas: { width: size.width, height: size.height }, width: size.outputWidth, height: size.outputHeight };
		const moments = node.shares.map((share): typeof scene => ({
			...scene, camera: node.view ?? cameraNow(node.children, renderer.height, share),
			objects: objects.map((object) => {
				const clip = moving.get(object.kind === "card" ? object.picture.id : object.id);
				return clip ? objectAt(object, clip, share) : object;
			}),
		}));
		if (moments.length === 0) moments.push(scene);
		const key = moments.map(tools.spaceKey).join("\n");
		if (node.drawn?.key !== key) {
			const before = node.drawn;
			const canvas = surface(before?.canvas, scene.width, scene.height);
			// Not taken for drawn if it fails half way.
			node.drawn = null;
			tools.drawSpace3d(moments, canvas);
			node.drawn = { key, canvas, version: (before?.version ?? 0) + 1 };
		}
		const textureId = `${path}:space`;
		textures.set(textureId, { kind: "external", id: textureId, source: node.drawn!.canvas, width: scene.width, height: scene.height, version: node.drawn!.version });
		items.push({ type: "layer", textureId, transform: wholeFrame(size), opacity: 1, blendMode: "normal", effectPassGroups: [], masks: [] });
	}
	items.push(...after);
}

const wholeFrame = ({ outputWidth, outputHeight }: FrameSize): QuadTransformDescriptor => ({
	centerX: outputWidth / 2, centerY: outputHeight / 2, width: outputWidth, height: outputHeight, rotationDegrees: 0, flipX: false, flipY: false,
});
