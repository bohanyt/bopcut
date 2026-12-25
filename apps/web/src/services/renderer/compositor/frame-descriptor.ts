import { fontLoadCount } from "@/fonts/google-fonts";
import { drawCssBackground } from "@/gradients";
import { incrementCounter } from "@/diagnostics/render-perf";
import type { AnyBaseNode } from "../nodes/base-node";
import { fitSurfaceSize, scaleQuad } from "../scale";
import { BlurBackgroundNode } from "../nodes/blur-background-node";
import { ColorNode } from "../nodes/color-node";
import { EffectLayerNode } from "../nodes/effect-layer-node";
import {
	GraphicNode,
	type ResolvedGraphicNodeState,
} from "../nodes/graphic-node";
import { Model3dNode } from "../nodes/model3d-node";
import { LottieNode } from "../nodes/lottie-node";
import { CompoundNode } from "../nodes/compound-node";
import { Space3dNode } from "../nodes/space3d-node";
import { wasmCompositor } from "./wasm-compositor";
import { areaQuad, boxQuad, clipMasks, type ClipMasks, hasChangingMasks, maskMotions } from "./clip-mask";
import { compoundPicture, compoundPictureKey, identityKey } from "./compound-pictures";
import { textOutputBounds, type PixelBounds } from "./text-bounds";
import { carry, carryQuad, type ClipMoment, type Matrix, neededArea, placeOnOutput } from "../motion-moments";
import { mixTransitionItems } from "./transition-items";
import { collectSpace3d } from "./space3d";
import { nodeElementId, nodeMixProgress, nodeTransitionMix } from "../transition-mix";
import { ImageNode } from "../nodes/image-node";
import { RootNode } from "../nodes/root-node";
import { StickerNode } from "../nodes/sticker-node";
import { renderTextToContext, TextNode } from "../nodes/text-node";
import { loadedModelTools } from "@/model3d/graphics";
import { textBox } from "@/text/text-box";
import { VideoNode } from "../nodes/video-node";
import { isTimedNode } from "../nodes/timed";
import type { EffectPass } from "@/effects/types";
import type { Transform } from "@/rendering";
import type {
	ResolvedVisualNodeState,
	ResolvedVisualSourceNodeState,
} from "../nodes/visual-node";
import type {
	FrameDescriptor,
	FrameItemDescriptor,
	FramePass,
	FrameSize,
	LayerMoment,
	QuadTransformDescriptor,
	TextureUploadDescriptor,
} from "./types";
import { DEFAULT_GRAPHIC_SOURCE_SIZE } from "@/graphics";
import { TICKS_PER_SECOND } from "@/wasm";
import { checkGraphicsContext, getRendererLimits } from "../renderer-device";

export async function buildFrameDescriptor({
	node,
	renderer,
	path = "root",
	signal,
}: {
	node: AnyBaseNode;
	renderer: FrameSize;
	path?: string;
	signal?: AbortSignal;
}): Promise<{
	frame: FrameDescriptor;
	textures: TextureUploadDescriptor[];
}> {
	const items: FrameItemDescriptor[] = [];
	const textures = new Map<string, TextureUploadDescriptor>();

	await collectNode({
		node,
		renderer,
		path,
		items,
		textures,
		signal,
	});

	incrementCounter({ name: "frameItems", by: items.length });
	incrementCounter({ name: "frameTextures", by: textures.size });

	return {
		frame: {
			width: renderer.outputWidth,
			height: renderer.outputHeight,
			clear: {
				color: [0, 0, 0, 1],
			},
			items,
		},
		textures: [...textures.values()],
	};
}

/** The passes as the frame holds them: the tables they read go to `textures`, and the passes name them. */
function framePasses(groups: EffectPass[][], textures: Map<string, TextureUploadDescriptor>): FramePass[][] {
	return groups.map((passes) => passes.map(({ table, ...pass }) => {
		if (!table) return pass;
		const id = `effect-table:${table.id}`;
		textures.set(id, { kind: "table", id, table });
		return { ...pass, table: id };
	}));
}

async function collectNode({
	node,
	renderer,
	path,
	items,
	textures,
	signal,
}: {
	node: AnyBaseNode;
	renderer: FrameSize;
	path: string;
	items: FrameItemDescriptor[];
	textures: Map<string, TextureUploadDescriptor>;
	signal?: AbortSignal;
}): Promise<void> {
	signal?.throwIfAborted();
	if (node instanceof RootNode) {
		// Where each clip's first item is, for a mixed transition part drawn with the clip after its cut.
		const firstItemOf = new Map<string, number>();
		for (let index = 0; index < node.children.length; index++) {
			const child = node.children[index];
			// A clip with nothing to show now (off-time, or a frame that did not load) draws nothing:
			// skip it here instead of awaiting each of thousands of clips on a long timeline.
			if (isTimedNode(child) && !child.resolved) continue;
			const start = items.length;
			await collectNode({
				node: child,
				renderer,
				path: `${path}:${index}`,
				items,
				textures,
				signal,
			});
			if (items.length === start) continue;
			const mix = nodeTransitionMix(child);
			if (mix) {
				// The part is on a track above the clip, so the clip's items came first.
				mixTransitionItems({ items, start, into: firstItemOf.get(mix.into), kind: mix.kind, params: mix.params, progress: nodeMixProgress(child) });
				continue;
			}
			const id = nodeElementId(child);
			if (id !== undefined && !firstItemOf.has(id)) firstItemOf.set(id, start);
		}
		return;
	}

	if (node instanceof ColorNode) {
		const textureId = `${path}:color`;
		const { outputWidth: width, outputHeight: height } = renderer;
		textures.set(textureId, {
			kind: "rendered",
			id: textureId,
			contentHash: `color:${node.params.color}:${width}x${height}`,
			width,
			height,
			draw: (ctx) => {
				if (/gradient\(/i.test(node.params.color)) {
					drawCssBackground({ ctx, width, height, css: node.params.color });
				} else {
					ctx.fillStyle = node.params.color;
					ctx.fillRect(0, 0, width, height);
				}
			},
		});
		items.push({
			type: "layer",
			textureId,
			transform: fullCanvasTransform(renderer),
			opacity: 1,
			blendMode: "normal",
			effectPassGroups: [],
			masks: [],
		});
		return;
	}

	if (node instanceof EffectLayerNode) {
		if (!node.resolved || node.resolved.passes.length === 0) {
			return;
		}
		const effectPassGroups = framePasses([node.resolved.passes], textures);
		// Fork: varian enum Rust `SceneEffect` (serde tag + rename_all) membaca field snake_case;
		// send both so effect tracks (adjustment layers) do not interrupt the preview.
		items.push({
			type: "sceneEffect",
			effectPassGroups,
			effect_pass_groups: effectPassGroups,
		} as any);
		return;
	}

	if (node instanceof BlurBackgroundNode) {
		if (!node.resolved) {
			return;
		}
		const textureId = `${path}:blur-background`;
		const { outputWidth: width, outputHeight: height } = renderer;
		const { backdropSource, passes } = node.resolved;
		// Backdrop pixels come from a decoded video/image frame. Decoders reuse their canvases, so the
		// frame's version (its timestamp) is part of the hash next to the source reference; frozen
		// frames still skip the redraw.
		const contentHash = `blur:${identityKey(backdropSource.source)}:${backdropSource.version ?? ""}:${backdropSource.width}x${backdropSource.height}:${width}x${height}`;
		textures.set(textureId, {
			kind: "rendered",
			id: textureId,
			contentHash,
			width,
			height,
			draw: (ctx) => {
				const coverScale = Math.max(
					width / backdropSource.width,
					height / backdropSource.height,
				);
				const scaledWidth = backdropSource.width * coverScale;
				const scaledHeight = backdropSource.height * coverScale;
				const offsetX = (width - scaledWidth) / 2;
				const offsetY = (height - scaledHeight) / 2;
				ctx.drawImage(
					backdropSource.source,
					offsetX,
					offsetY,
					scaledWidth,
					scaledHeight,
				);
			},
		});
		items.push({
			type: "layer",
			textureId,
			transform: fullCanvasTransform(renderer),
			opacity: 1,
			blendMode: "normal",
			effectPassGroups: framePasses([passes], textures),
			masks: [],
		});
		return;
	}

	if (
		node instanceof VideoNode ||
		node instanceof ImageNode ||
		node instanceof Model3dNode ||
		node instanceof LottieNode ||
		node instanceof StickerNode ||
		node instanceof GraphicNode
	) {
		await collectVisualSourceNode({
			node,
			renderer,
			path,
			items,
			textures,
		});
		return;
	}

	if (node instanceof Space3dNode) {
		await collectSpace3d({ node, renderer, path, items, textures, signal, collect: collectNode });
		return;
	}

	if (node instanceof CompoundNode) {
		await collectCompoundNode({
			node,
			renderer,
			path,
			items,
			textures,
			signal,
		});
		return;
	}

	if (node instanceof TextNode) {
		collectTextNode({
			node,
			renderer,
			path,
			items,
			textures,
		});
	}
}

async function collectVisualSourceNode({
	node,
	renderer,
	path,
	items,
	textures,
}: {
	node: VideoNode | ImageNode | Model3dNode | LottieNode | StickerNode | GraphicNode;
	renderer: FrameSize;
	path: string;
	items: FrameItemDescriptor[];
	textures: Map<string, TextureUploadDescriptor>;
}) {
	if (!node.resolved) {
		return;
	}

	const sourceWidth =
		node instanceof GraphicNode
			? DEFAULT_GRAPHIC_SOURCE_SIZE
			: (node.resolved as ResolvedVisualSourceNodeState).sourceWidth;
	const sourceHeight =
		node instanceof GraphicNode
			? DEFAULT_GRAPHIC_SOURCE_SIZE
			: (node.resolved as ResolvedVisualSourceNodeState).sourceHeight;
	const transform = computeVisualTransform({
		renderer,
		resolved: node.resolved,
		sourceWidth,
		sourceHeight,
	});
	// Rasterize vector graphics at the actual output size, rather than enlarging a fixed texture.
	const graphic = node instanceof GraphicNode;
	const vectorIcon = graphic && node.params.definitionId === "icon";
	const logicalWidth = vectorIcon ? Math.max(1, Math.ceil(transform.width)) : sourceWidth;
	const logicalHeight = vectorIcon ? Math.max(1, Math.ceil(transform.height)) : sourceHeight;
	const { maxTextureDimension } = getRendererLimits();
	const { width, height } = graphic
		? fitSurfaceSize(
			vectorIcon ? logicalWidth : Math.ceil(sourceWidth * renderer.renderScale),
			vectorIcon ? logicalHeight : Math.ceil(sourceHeight * renderer.renderScale),
			maxTextureDimension ?? Infinity,
		)
		: node instanceof VideoNode || node instanceof ImageNode
			? { width: node.resolved.source.width, height: node.resolved.source.height }
			: { width: sourceWidth, height: sourceHeight };
	const source =
		node instanceof GraphicNode
			? node.getSource({
					resolvedParams: node.resolved.resolvedParams,
					width,
					height,
					logicalWidth,
					logicalHeight,
					time: {
						seconds: node.resolved.localTime / TICKS_PER_SECOND,
						duration: node.resolved.duration / TICKS_PER_SECOND,
					},
				})
			: node.resolved.source;
	if (!source) return;
	const textureId = `${path}:source`;
	textures.set(textureId, {
		kind: "external",
		id: textureId,
		source,
		width,
		height,
		version: node instanceof GraphicNode ? node.sourceVersion : (node.resolved as ResolvedVisualSourceNodeState).sourceVersion,
	});
	const { masks, animations } = node.params;
	const moves = movesOf(node.resolved, "picture", renderer);
	const clip = { masks, animations, localTime: node.resolved.localTime, renderer, path, frame: transform, textures, moving: !!moves };
	const masked = clipMasks(clip);
	const start = items.length;

	items.push({
		type: "layer",
		textureId,
		transform,
		opacity: node.resolved.opacity,
		blendMode: node.params.blendMode ?? "normal",
		effectPassGroups: framePasses(node.resolved.effectPasses, textures),
		masks: masked.masks,
	});
	pushOutlines(items, masked, node.resolved.opacity);
	blurMotion({ items, start, moves, clip });
}

type Moves = { moment: ClipMoment; move: Matrix }[];

/** How the clip's picture is moved at each moment of its motion blur, from where it is at the frame's time; undefined when it is drawn once. */
function movesOf({ transform, moments }: { transform: Transform; moments?: ClipMoment[] }, kind: "picture" | "text", renderer: FrameSize): Moves | undefined {
	if (!moments?.length) return undefined;
	const from = placeOnOutput(transform, kind, renderer);
	const moves = moments.flatMap((moment) => {
		const move = carry(from, placeOnOutput(moment.transform, kind, renderer));
		return move ? [{ moment, move }] : [];
	});
	return moves.length === moments.length ? moves : undefined;
}

/**
 * Gives the layers of a clip, from `items[start]` on (its picture, then the outlines of its masks), the moments
 * they are averaged over. `clip` is what its masks were drawn from: one with keyframes is drawn for each moment,
 * one locked to the canvas stays where it is, the others are placed like the picture.
 */
function blurMotion({ items, start, moves, clip }: { items: FrameItemDescriptor[]; start: number; moves: Moves | undefined; clip: Parameters<typeof clipMasks>[0] }): void {
	if (!moves) return;
	const does = maskMotions(clip.masks, clip.animations, clip.path);
	/** The masks with keyframes and their outlines at each moment, by the id they have at the frame's time. */
	const drawn = hasChangingMasks(clip.masks, clip.animations)
		? moves.map(({ moment, move }, index) => {
			const path = `${clip.path}~${index}`;
			const { masks, outlines } = clipMasks({
				...clip, path, changing: true, localTime: moment.localTime, frame: carryQuad(clip.frame, move),
				...(clip.area && { area: areaAround(carryQuad(areaQuad(clip.area), move)) }),
			});
			return new Map([...masks, ...outlines].map((layer) => [clip.path + layer.textureId.slice(path.length), layer]));
		})
		: undefined;
	/** A mask or an outline at a moment; undefined for an outline keyframes have taken away then. */
	const maskThen = <T extends { textureId: string; transform: QuadTransformDescriptor }>(mask: T, at: number): T | undefined => {
		const motion = does.get(mask.textureId);
		if (motion === "stays") return mask;
		if (motion !== "changes") return { ...mask, transform: carryQuad(mask.transform, moves[at].move) };
		const then = drawn?.[at].get(mask.textureId);
		return then && { ...mask, textureId: then.textureId, transform: then.transform, ...("feather" in then && "feather" in mask && { feather: then.feather, inverted: then.inverted }) };
	};
	for (let index = start; index < items.length; index++) {
		const item = items[index];
		if (item.type !== "layer") continue;
		const { type: _type, motion: _motion, ...layer } = item;
		const motion = moves.map(({ moment, move }, at): LayerMoment => {
			if (index > start) {
				const then = maskThen(layer, at);
				return { ...(then ?? layer), opacity: then ? moment.opacity : 0 };
			}
			return {
				...layer, transform: carryQuad(layer.transform, move), opacity: moment.opacity,
				effectPassGroups: framePasses(moment.effectPasses, clip.textures),
				masks: layer.masks.flatMap((mask) => maskThen(mask, at) ?? []),
			};
		});
		items[index] = { ...item, motion };
	}
}

/** The whole pixels around a quad. */
function areaAround({ centerX, centerY, width, height, rotationDegrees }: QuadTransformDescriptor): PixelBounds {
	const radians = (rotationDegrees * Math.PI) / 180;
	const [cos, sin] = [Math.abs(Math.cos(radians)), Math.abs(Math.sin(radians))];
	const [halfWidth, halfHeight] = [(width * cos + height * sin) / 2, (width * sin + height * cos) / 2];
	const [x, y] = [Math.floor(centerX - halfWidth), Math.floor(centerY - halfHeight)];
	return { x, y, width: Math.ceil(centerX + halfWidth) - x, height: Math.ceil(centerY + halfHeight) - y };
}

/** The outlines of a clip's masks fade with it (its own opacity keyframes and animation presets). */
function pushOutlines(items: FrameItemDescriptor[], { outlines }: ClipMasks, opacity: number): void {
	for (const outline of outlines) items.push({ ...outline, opacity });
}

/**
 * Compound clip: composite the nested scene on its own (transparent background, see matte.ts) into one
 * texture, then place that texture as a single layer like an image the size of the canvas.
 * Nested textures stay in the parent list so the parent sync keeps them cached.
 */
async function collectCompoundNode({
	node,
	renderer,
	path,
	items,
	textures,
	signal,
}: {
	node: CompoundNode;
	renderer: FrameSize;
	path: string;
	items: FrameItemDescriptor[];
	textures: Map<string, TextureUploadDescriptor>;
	signal?: AbortSignal;
}) {
	if (!node.resolved) {
		return;
	}

	const contentPath = `${path}:compound`;
	const { frame, textures: nestedTextures } = await buildFrameDescriptor({
		node: node.params.content,
		renderer,
		path: contentPath,
		signal,
	});
	signal?.throwIfAborted();
	if (frame.items.length === 0) {
		return;
	}
	for (const texture of nestedTextures) {
		textures.set(texture.id, texture);
	}

	const { outputWidth: width, outputHeight: height } = renderer;
	const textureId = `${contentPath}:source`;
	const contentKey = compoundPictureKey(frame, nestedTextures);
	// The picture is composited on the GPU into the texture the layer below draws. A compound whose contents
	// do not change (a still picture, a title that holds) is composited once.
	compoundPicture({
		id: textureId,
		key: contentKey,
		draw: () => {
			if (signal) checkGraphicsContext();
			wasmCompositor.ensureInitialized({ width, height });
			wasmCompositor.syncTextures(nestedTextures, {
				releaseUnused: false,
				maxTextureDimension: getRendererLimits().maxTextureDimension,
			});
			wasmCompositor.renderToTexture(frame, textureId);
		},
	});

	textures.set(textureId, {
		kind: "composited",
		id: textureId,
		contentKey,
		width,
		height,
	});
	const transform = computeVisualTransform({
		renderer,
		resolved: node.resolved,
		sourceWidth: renderer.width,
		sourceHeight: renderer.height,
	});
	const { masks, animations } = node.params;
	const moves = movesOf(node.resolved, "picture", renderer);
	const clip = { masks, animations, localTime: node.resolved.localTime, renderer, path, frame: transform, textures, moving: !!moves };
	const masked = clipMasks(clip);
	const start = items.length;
	items.push({
		type: "layer",
		textureId,
		transform,
		opacity: node.resolved.opacity,
		blendMode: node.params.blendMode ?? "normal",
		effectPassGroups: framePasses(node.resolved.effectPasses, textures),
		masks: masked.masks,
	});
	pushOutlines(items, masked, node.resolved.opacity);
	blurMotion({ items, start, moves, clip });
}

function collectTextNode({
	node,
	renderer,
	path,
	items,
	textures,
}: {
	node: TextNode;
	renderer: FrameSize;
	path: string;
	items: FrameItemDescriptor[];
	textures: Map<string, TextureUploadDescriptor>;
}) {
	if (!node.resolved) {
		return;
	}

	const textureId = `${path}:text`;
	const { outputWidth: width, outputHeight: height } = renderer;
	const { solid, moments, localTime, opacity, measuredText } = node.resolved;
	/** The text's masks, over the part of the output it is drawn on: they are placed on its box, which it can reach out of. */
	const clipOver = (area: PixelBounds) => ({
		masks: node.params.masks, animations: node.params.animations, localTime, renderer, path, area, textures,
		frame: boxQuad(textBox({ text: measuredText, transform: node.resolved!.transform, canvas: renderer }), renderer),
	});
	if (solid) {
		// Text in 3D: as large as the canvas, as its letters can turn and come near.
		const tools = loadedModelTools();
		if (!tools) throw new Error("The 3D code is not loaded");
		const blurred = moments?.flatMap(({ transform, solid: state }) => (state ? [{ transform, state }] : []));
		const key = JSON.stringify([width, height, renderer.width, renderer.height, node.resolved.transform, solid, blurred], (_key, value: unknown) => (value instanceof Map ? [...value] : value));
		if (node.drawn?.key !== key) {
			const canvas = tools.renderText3d({ id: node.params.id, state: solid, transform: node.resolved.transform, moments: blurred, canvas: { width: renderer.width, height: renderer.height }, width, height });
			node.drawn = { key, canvas, version: (node.drawn?.version ?? 0) + 1 };
		}
		textures.set(textureId, { kind: "external", id: textureId, source: node.drawn.canvas, width, height, version: node.drawn.version });
		const masked = clipMasks(clipOver({ x: 0, y: 0, width, height }));
		items.push({
			type: "layer", textureId, opacity, blendMode: node.params.blendMode ?? "normal", masks: masked.masks,
			transform: fullCanvasTransform(renderer),
			effectPassGroups: framePasses(node.resolved.effectPasses, textures),
		});
		pushOutlines(items, masked, opacity);
		return;
	}
	// The texture covers only the part of the output the text can draw on. An effect pass (a blur, a
	// glow) can reach past the text, so a text with effects keeps a texture the size of the output.
	const hasEffects = node.resolved.effectPasses.some((group) => group.length > 0);
	const moves = movesOf(node.resolved, "text", renderer);
	// Moving text is drawn as far as it is seen at any moment of the frame.
	const within = neededArea({ width, height }, moves?.map(({ move }) => move) ?? [], getRendererLimits().maxTextureDimension);
	const bounds = hasEffects
		? { x: within.left, y: within.top, width: within.width, height: within.height }
		: textOutputBounds({
				rect: measuredText.visualRect,
				fontSize: measuredText.scaledFontSize,
				transform: node.resolved.transform,
				center: node.params.canvasCenter,
				canvas: renderer,
				output: { width, height },
				within,
			});
	if (!bounds) return;
	// The text's pixels are fully determined by node.params and the resolved state the drawing reads.
	// Both are plain data we can stringify cheaply; the resolved measured layout is the expensive part
	// of text setup, so stringifying it here is orders of magnitude cheaper than re-rasterizing when
	// nothing changed. Opacity, effect passes and masks are left out: the compositor applies them to the
	// layer, so a fade, an animated effect or a moving mask reuses the drawn text.
	const { opacity: _opacity, effectPasses: _effectPasses, localTime: _localTime, moments: _moments, atShare: _atShare, ...drawn } = node.resolved;
	const { masks: _masks, ...params } = node.params;
	// The same settings draw other letters once their font is there.
	const contentHash = `text:${fontLoadCount()}:${width}x${height}:${bounds.x},${bounds.y},${bounds.width}x${bounds.height}:${JSON.stringify({
		params,
		resolved: drawn,
	})}`;
	textures.set(textureId, {
		kind: "rendered",
		id: textureId,
		contentHash,
		width: bounds.width,
		height: bounds.height,
		draw: (ctx) => {
			ctx.save();
			ctx.translate(-bounds.x, -bounds.y);
			ctx.scale(width / renderer.width, height / renderer.height);
			renderTextToContext({ node, ctx });
			ctx.restore();
		},
	});
	const clip = { ...clipOver(bounds), moving: !!moves };
	const masked = clipMasks(clip);
	const start = items.length;
	items.push({
		type: "layer",
		textureId,
		transform: areaQuad(bounds),
		opacity,
		blendMode: node.params.blendMode ?? "normal",
		effectPassGroups: framePasses(node.resolved.effectPasses, textures),
		masks: masked.masks,
	});
	pushOutlines(items, masked, opacity);
	blurMotion({ items, start, moves, clip });
}

function computeVisualTransform({
	renderer,
	resolved,
	sourceWidth,
	sourceHeight,
}: {
	renderer: FrameSize;
	resolved: ResolvedVisualNodeState;
	sourceWidth: number;
	sourceHeight: number;
}): QuadTransformDescriptor {
	const containScale = Math.min(
		renderer.width / sourceWidth,
		renderer.height / sourceHeight,
	);
	const scaledWidth = sourceWidth * containScale * resolved.transform.scaleX;
	const scaledHeight = sourceHeight * containScale * resolved.transform.scaleY;
	const absWidth = Math.abs(scaledWidth);
	const absHeight = Math.abs(scaledHeight);

	return scaleQuad({
		width: renderer.width,
		height: renderer.height,
		targetWidth: renderer.outputWidth,
		targetHeight: renderer.outputHeight,
		transform: {
			centerX: renderer.width / 2 + resolved.transform.position.x,
			centerY: renderer.height / 2 + resolved.transform.position.y,
			width: absWidth,
			height: absHeight,
			rotationDegrees: resolved.transform.rotate,
			flipX: scaledWidth < 0,
			flipY: scaledHeight < 0,
		},
	});
}

function fullCanvasTransform(
	renderer: FrameSize,
): QuadTransformDescriptor {
	return {
		centerX: renderer.outputWidth / 2,
		centerY: renderer.outputHeight / 2,
		width: renderer.outputWidth,
		height: renderer.outputHeight,
		rotationDegrees: 0,
		flipX: false,
		flipY: false,
	};
}
