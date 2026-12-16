import { drawCssBackground } from "@/gradients";
import { getMaskDefinition } from "@/masks";
import { maskAt } from "@/masks/at-time";
import { maskInElementSpace } from "@/masks/canvas-lock";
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
import { compoundPicture, compoundPictureKey, identityKey } from "./compound-pictures";
import { textOutputBounds } from "./text-bounds";
import { mixTransitionItems } from "./transition-items";
import { collectSpace3d } from "./space3d";
import { nodeElementId, nodeMixProgress, nodeTransitionMix } from "../transition-mix";
import { ImageNode } from "../nodes/image-node";
import { RootNode } from "../nodes/root-node";
import { StickerNode } from "../nodes/sticker-node";
import { renderTextToContext, TextNode } from "../nodes/text-node";
import { loadedModelTools } from "@/model3d/graphics";
import { VideoNode } from "../nodes/video-node";
import { isTimedNode } from "../nodes/timed";
import type { EffectPass } from "@/effects/types";
import type {
	ResolvedVisualNodeState,
	ResolvedVisualSourceNodeState,
} from "../nodes/visual-node";
import type {
	FrameDescriptor,
	FrameItemDescriptor,
	FramePass,
	FrameSize,
	LayerMaskDescriptor,
	QuadTransformDescriptor,
	TextureCanvasDrawFn,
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
			mask: null,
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
			mask: null,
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
	const { mask, strokeLayer } = buildMaskArtifacts({
		node,
		renderer,
		path,
		transform,
		textures,
	});

	items.push({
		type: "layer",
		textureId,
		transform,
		opacity: node.resolved.opacity,
		blendMode: node.params.blendMode ?? "normal",
		effectPassGroups: framePasses(node.resolved.effectPasses, textures),
		mask,
	});
	if (strokeLayer?.type === "layer") {
		// The outline fades with its clip (its own opacity keyframes and animation presets).
		items.push({ ...strokeLayer, opacity: node.resolved.opacity });
	} else if (strokeLayer) {
		items.push(strokeLayer);
	}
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
	items.push({
		type: "layer",
		textureId,
		transform: computeVisualTransform({
			renderer,
			resolved: node.resolved,
			sourceWidth: renderer.width,
			sourceHeight: renderer.height,
		}),
		opacity: node.resolved.opacity,
		blendMode: node.params.blendMode ?? "normal",
		effectPassGroups: framePasses(node.resolved.effectPasses, textures),
		mask: null,
	});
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
	const { solid } = node.resolved;
	if (solid) {
		// Text in 3D: as large as the canvas, as its letters can turn and come near.
		const tools = loadedModelTools();
		if (!tools) throw new Error("The 3D code is not loaded");
		const key = JSON.stringify([width, height, renderer.width, renderer.height, node.resolved.transform, solid], (_key, value: unknown) => (value instanceof Map ? [...value] : value));
		if (node.drawn?.key !== key) {
			const canvas = tools.renderText3d({ id: node.params.id, state: solid, transform: node.resolved.transform, canvas: { width: renderer.width, height: renderer.height }, width, height });
			node.drawn = { key, canvas, version: (node.drawn?.version ?? 0) + 1 };
		}
		textures.set(textureId, { kind: "external", id: textureId, source: node.drawn.canvas, width, height, version: node.drawn.version });
		items.push({
			type: "layer", textureId, opacity: node.resolved.opacity, blendMode: node.params.blendMode ?? "normal", mask: null,
			transform: { centerX: width / 2, centerY: height / 2, width, height, rotationDegrees: 0, flipX: false, flipY: false },
			effectPassGroups: framePasses(node.resolved.effectPasses, textures),
		});
		return;
	}
	// The texture covers only the part of the output the text can draw on. An effect pass (a blur, a
	// glow) can reach past the text, so a text with effects keeps a texture the size of the output.
	const hasEffects = node.resolved.effectPasses.some((group) => group.length > 0);
	const bounds = hasEffects
		? { x: 0, y: 0, width, height }
		: textOutputBounds({
				rect: node.resolved.measuredText.visualRect,
				fontSize: node.resolved.measuredText.scaledFontSize,
				transform: node.resolved.transform,
				center: node.params.canvasCenter,
				canvas: renderer,
				output: { width, height },
			});
	if (!bounds) return;
	// The text's pixels are fully determined by node.params and the resolved state the drawing reads.
	// Both are plain data we can stringify cheaply; the resolved measured layout is the expensive part
	// of text setup, so stringifying it here is orders of magnitude cheaper than re-rasterizing when
	// nothing changed. Opacity and effect passes are left out: the compositor applies them to the
	// layer, so a fade or an animated effect reuses the drawn text.
	const { opacity: _opacity, effectPasses: _effectPasses, ...drawn } = node.resolved;
	const contentHash = `text:${width}x${height}:${bounds.x},${bounds.y},${bounds.width}x${bounds.height}:${JSON.stringify({
		params: node.params,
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
	items.push({
		type: "layer",
		textureId,
		transform: {
			centerX: bounds.x + bounds.width / 2,
			centerY: bounds.y + bounds.height / 2,
			width: bounds.width,
			height: bounds.height,
			rotationDegrees: 0,
			flipX: false,
			flipY: false,
		},
		opacity: node.resolved.opacity,
		blendMode: node.params.blendMode ?? "normal",
		effectPassGroups: framePasses(node.resolved.effectPasses, textures),
		mask: null,
	});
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

function buildMaskArtifacts({
	node,
	renderer,
	path,
	transform,
	textures,
}: {
	node: VideoNode | ImageNode | Model3dNode | LottieNode | StickerNode | GraphicNode;
	renderer: FrameSize;
	path: string;
	transform: QuadTransformDescriptor;
	textures: Map<string, TextureUploadDescriptor>;
}): {
	mask: LayerMaskDescriptor | null;
	strokeLayer: FrameItemDescriptor | null;
} {
	const storedMask = node.params.masks?.[0];
	if (!storedMask) {
		return { mask: null, strokeLayer: null };
	}
	// A canvas-locked box stays where it is on the canvas, whatever this frame's element transform.
	const mask = maskInElementSpace({
		mask: maskAt(storedMask, node.params.animations, node.resolved?.localTime ?? 0),
		frame: {
			cx: transform.centerX, cy: transform.centerY, width: transform.width, height: transform.height,
			rotation: transform.rotationDegrees, flipX: transform.flipX, flipY: transform.flipY,
		},
		canvas: { width: renderer.outputWidth, height: renderer.outputHeight },
	});

	const definition = getMaskDefinition(mask.type);

	if (definition.isActive?.(mask.params) === false) {
		return { mask: null, strokeLayer: null };
	}

	const { body } = definition.renderer;
	const usesOpaqueFastPath =
		body.kind === "drawWithFeather" &&
		mask.params.feather === 0 &&
		Boolean(body.opaqueFastPath);
	// drawWithFeather renderers encode feathering analytically in their canvas output
	// (e.g. split mask uses a linear gradient instead of JFA). The descriptor feather is
	// zeroed so the GPU compositor copies the mask texture as-is and does not run a second
	// JFA feather pass on top of an already-soft texture.
	const feather =
		body.kind === "drawWithFeather"
			? 0
			: mask.params.feather * renderer.renderScale;

	const maskTextureId = `${path}:mask`;
	const { outputWidth: canvasWidth, outputHeight: canvasHeight } = renderer;
	const maskScale = renderer.renderScale;
	const logicalWidth = transform.width / maskScale;
	const logicalHeight = transform.height / maskScale;
	const elementSize = fitSurfaceSize(
		Math.round(transform.width),
		Math.round(transform.height),
		canvasWidth,
		canvasHeight,
	);
	const elementScaleX = logicalWidth > 0 ? elementSize.width / logicalWidth : maskScale;
	const elementScaleY = logicalHeight > 0 ? elementSize.height / logicalHeight : maskScale;
	// The mask in the clip's own frame, a texture of the clip's size that the compositor places with the
	// clip's transform: moving or turning the clip does not draw it again.
	const maskContentHash = `mask:${mask.type}:${maskParamsKey(mask.params)}:${elementSize.width}x${elementSize.height}:${elementScaleX}x${elementScaleY}:body=${body.kind}:fastPath=${usesOpaqueFastPath}`;
	const drawMask: TextureCanvasDrawFn = (elementMaskCtx) => {
		elementMaskCtx.scale(elementScaleX, elementScaleY);
		switch (body.kind) {
			case "fillPath": {
				const path2d = body.buildPath({
					resolvedParams: mask.params,
					width: logicalWidth,
					height: logicalHeight,
				});
				elementMaskCtx.fillStyle = "white";
				elementMaskCtx.fill(path2d);
				break;
			}
			case "drawOpaque":
				body.drawOpaque({
					resolvedParams: mask.params,
					ctx: elementMaskCtx,
					width: Math.round(logicalWidth),
					height: Math.round(logicalHeight),
				});
				break;
			case "drawWithFeather":
				if (usesOpaqueFastPath && body.opaqueFastPath) {
					const path2d = body.opaqueFastPath.buildPath({
						resolvedParams: mask.params,
						width: logicalWidth,
						height: logicalHeight,
					});
					elementMaskCtx.fillStyle = "white";
					elementMaskCtx.fill(path2d);
				} else {
					body.drawWithFeather({
						resolvedParams: mask.params,
						ctx: elementMaskCtx,
						width: Math.round(logicalWidth),
						height: Math.round(logicalHeight),
						feather: mask.params.feather,
					});
				}
				break;
		}
	};
	textures.set(maskTextureId, {
		kind: "rendered",
		id: maskTextureId,
		contentHash: maskContentHash,
		isMask: true,
		width: elementSize.width,
		height: elementSize.height,
		draw: drawMask,
	});

	const stroke = definition.renderer.stroke;
	// A box that keyframes closed has no outline either.
	const closed = "width" in mask.params && (mask.params.width <= 0 || mask.params.height <= 0);
	const hasStroke = mask.params.strokeWidth > 0 && !closed && Boolean(stroke);
	let strokeLayer: FrameItemDescriptor | null = null;
	if (hasStroke && stroke) {
		const strokeTextureId = `${path}:mask-stroke`;
		// The outline in the clip's own frame, placed with the clip's transform: a texture of the clip's size,
		// not of the canvas, that moving or turning the clip does not draw again.
		const strokeContentHash = `stroke:${mask.type}:${maskParamsKey(mask.params)}:${elementSize.width}x${elementSize.height}:${elementScaleX}x${elementScaleY}:stroke=${stroke.kind}`;
		const drawStroke: TextureCanvasDrawFn = (strokeCtx) => {
			strokeCtx.scale(elementScaleX, elementScaleY);
			switch (stroke.kind) {
				case "renderStroke":
					stroke.renderStroke({
						resolvedParams: mask.params,
						ctx: strokeCtx,
						width: logicalWidth,
						height: logicalHeight,
					});
					break;
				case "strokeFromPath": {
					const strokePath = stroke.buildStrokePath({
						resolvedParams: mask.params,
						width: logicalWidth,
						height: logicalHeight,
					});
					strokeCtx.strokeStyle = mask.params.strokeColor;
					strokeCtx.lineWidth = mask.params.strokeWidth;
					strokeCtx.stroke(strokePath);
					break;
				}
			}
		};
		textures.set(strokeTextureId, {
			kind: "rendered",
			id: strokeTextureId,
			contentHash: strokeContentHash,
			width: elementSize.width,
			height: elementSize.height,
			draw: drawStroke,
		});
		strokeLayer = {
			type: "layer",
			textureId: strokeTextureId,
			transform,
			opacity: 1,
			blendMode: "normal",
			effectPassGroups: [],
			mask: null,
		};
	}

	return {
		mask: {
			textureId: maskTextureId,
			transform,
			feather,
			inverted: mask.params.inverted,
		},
		strokeLayer,
	};
}

const pathIds = new WeakMap<object, number>();
let nextPathId = 0;

/**
 * Mask params as part of a texture's content hash, built every frame. A freeform path (often thousands
 * of points) stands in by an id per path array instead of being serialized each time: editing a path
 * makes a new array, so a changed path always gets a new id (and an equal path in a new array only
 * draws its texture once more).
 */
export function maskParamsKey(params: object): string {
	const { path, ...rest } = params as { path?: unknown };
	if (!Array.isArray(path)) return JSON.stringify(params);
	let id = pathIds.get(path);
	if (id === undefined) {
		id = ++nextPathId;
		pathIds.set(path, id);
	}
	return `${JSON.stringify(rest)}|path#${id}:${path.length}`;
}

