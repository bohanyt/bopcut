// Draws HDR video frames as bright as they were meant (see hdr-tone): the browser draws the frame, and the graphics card
// then brightens it by what a gray ramp showed the browser had taken away. Where that cannot be done (no WebGL 2, or a
// browser that takes no 10-bit frames) the picture stays as the browser draws it.
import type { InputVideoTrack } from "mediabunny";
import { GAIN_STEPS, gainTable, hdrTransfer, type HdrTransfer, lightOf } from "./hdr-tone";

type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0), 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_picture;
uniform sampler2D u_gains;
uniform bool u_measure;
out vec4 color;
vec3 light(vec3 code) { return mix(code / 12.92, pow((code + 0.055) / 1.055, vec3(2.4)), step(0.04045, code)); }
vec3 coded(vec3 light) { return mix(light * 12.92, 1.055 * pow(light, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, light)); }
// sRGB's colors in BT.2020, HDR video's: browsers squeeze the light by the brightest of these.
const mat3 WIDE = mat3(0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.0880, 0.0433, 0.0114, 0.8956);
void main() {
	ivec2 size = textureSize(u_picture, 0);
	vec4 drawn = clamp(texelFetch(u_picture, ivec2(int(gl_FragCoord.x), size.y - 1 - int(gl_FragCoord.y)), 0), 0.0, 1.0);
	if (u_measure) { color = vec4(drawn.rgb, 1.0); return; }
	vec3 shown = light(drawn.rgb), wide = WIDE * shown;
	float code = coded(vec3(max(wide.r, max(wide.g, wide.b)))).r;
	float gain = texture(u_gains, vec2((clamp(code, 0.0, 1.0) * ${GAIN_STEPS - 1}.0 + 0.5) / ${GAIN_STEPS}.0, 0.5)).r;
	// A canvas keeps its colors multiplied by how opaque they are.
	color = vec4(coded(min(shown * gain, vec3(1.0))) * drawn.a, drawn.a);
}`;

/** Grays of the ramp, each a few pixels wide: every fourth value of a 10-bit signal. */
const GRAYS = 220;
const GRAY_WIDTH = 4;
const RAMP_HEIGHT = 8;

/** A 10-bit frame of grays from black to the most light, as a camera's HDR video codes them. */
function grayRamp(transfer: HdrTransfer): VideoFrame {
	const width = GRAYS * GRAY_WIDTH, luma = width * RAMP_HEIGHT;
	const data = new Uint16Array(luma * 1.5).fill(512, luma);
	for (let at = 0; at < luma; at++) data[at] = 64 + 4 * Math.floor((at % width) / GRAY_WIDTH);
	return new VideoFrame(data, {
		format: "I420P10" as VideoPixelFormat, codedWidth: width, codedHeight: RAMP_HEIGHT, timestamp: 0,
		// The DOM types list only standard-range color.
		colorSpace: { primaries: "bt2020", transfer, matrix: "bt2020-ncl", fullRange: false } as unknown as VideoColorSpaceInit,
	});
}
/** The light of each of its grays. */
const rampLight = (transfer: HdrTransfer, gray: number) => lightOf(transfer, (4 * gray) / 876);

class HdrPainter {
	/** The frame as the browser draws it, with more than 8 bits where it can: brightening would show their steps. */
	private readonly drawn = new OffscreenCanvas(1, 1);
	private readonly context = this.drawn.getContext("2d", { colorType: "float16" } as CanvasRenderingContext2DSettings);
	private readonly canvas = new OffscreenCanvas(1, 1);
	private readonly gl = this.canvas.getContext("webgl2", { antialias: false, depth: false });
	private readonly gains = new Map<HdrTransfer, WebGLTexture | null>();
	private readonly picture: WebGLTexture;
	private readonly measure: WebGLUniformLocation | null;

	constructor() {
		const gl = this.gl;
		if (!gl || !this.context) throw new Error("No WebGL 2");
		const program = gl.createProgram();
		for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
			const shader = gl.createShader(type);
			if (!shader) throw new Error("No shader");
			gl.shaderSource(shader, source);
			gl.compileShader(shader);
			gl.attachShader(program, shader);
		}
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "The shader was not built");
		gl.useProgram(program);
		gl.uniform1i(gl.getUniformLocation(program, "u_picture"), 0);
		gl.uniform1i(gl.getUniformLocation(program, "u_gains"), 1);
		this.measure = gl.getUniformLocation(program, "u_measure");
		this.picture = this.texture(gl.NEAREST);
	}

	get lost(): boolean {
		return !this.gl || this.gl.isContextLost();
	}

	private texture(filter: number): WebGLTexture {
		const gl = this.gl!;
		const texture = gl.createTexture();
		// Never where the gains are read: the ramp is drawn into one of these, which must not be read meanwhile.
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, texture);
		for (const name of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, name, filter);
		for (const name of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, name, gl.CLAMP_TO_EDGE);
		return texture;
	}

	/** The browser's own drawing of a picture of this size, on the graphics card. */
	private load(width: number, height: number, draw: (context: Context2D) => void): void {
		const gl = this.gl!, context = this.context!;
		if (this.drawn.width !== width || this.drawn.height !== height) {
			this.drawn.width = width;
			this.drawn.height = height;
		} else context.clearRect(0, 0, width, height);
		draw(context);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, this.picture);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, this.drawn);
		gl.viewport(0, 0, width, height);
	}

	/** The gains for `transfer`, measured once; null when this browser's drawing cannot be measured. */
	private gainsFor(transfer: HdrTransfer): WebGLTexture | null {
		const known = this.gains.get(transfer);
		if (known !== undefined) return known;
		const gl = this.gl!, width = GRAYS * GRAY_WIDTH;
		let table: Float32Array | null = null;
		const ramp = grayRamp(transfer);
		const target = gl.createFramebuffer(), into = this.texture(gl.NEAREST);
		try {
			this.load(width, RAMP_HEIGHT, (context) => context.drawImage(ramp, 0, 0));
			gl.bindTexture(gl.TEXTURE_2D, into);
			const exact = !!gl.getExtension("EXT_color_buffer_float");
			if (exact) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, RAMP_HEIGHT, 0, gl.RGBA, gl.HALF_FLOAT, null);
			else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, RAMP_HEIGHT, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
			gl.bindFramebuffer(gl.FRAMEBUFFER, target);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, into, 0);
			gl.bindTexture(gl.TEXTURE_2D, this.picture);
			gl.uniform1i(this.measure, 1);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			const row = exact ? new Float32Array(width * 4) : new Uint8Array(width * 4);
			gl.readPixels(0, RAMP_HEIGHT / 2, width, 1, gl.RGBA, exact ? gl.FLOAT : gl.UNSIGNED_BYTE, row);
			table = gainTable(Array.from({ length: GRAYS }, (_, gray) => ({
				light: rampLight(transfer, gray), code: row[(gray * GRAY_WIDTH + GRAY_WIDTH / 2) * 4 + 1] / (exact ? 1 : 255),
			})));
		} finally {
			ramp.close();
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.deleteFramebuffer(target);
			gl.deleteTexture(into);
			gl.uniform1i(this.measure, 0);
		}
		let gains: WebGLTexture | null = null;
		if (table) {
			gains = this.texture(gl.LINEAR);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, GAIN_STEPS, 1, 0, gl.RED, gl.FLOAT, table);
		}
		this.gains.set(transfer, gains);
		return gains;
	}

	/** False when this browser's drawing cannot be measured: nothing was drawn. */
	paint(target: Context2D, transfer: HdrTransfer, draw: (context: Context2D) => void): boolean {
		const gl = this.gl!, { width, height } = target.canvas;
		const gains = this.gainsFor(transfer);
		if (!gains) return false;
		if (this.canvas.width !== width || this.canvas.height !== height) {
			this.canvas.width = width;
			this.canvas.height = height;
		}
		this.load(width, height, draw);
		gl.activeTexture(gl.TEXTURE1);
		gl.bindTexture(gl.TEXTURE_2D, gains);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
		if (gl.isContextLost()) return false;
		target.drawImage(this.canvas, 0, 0);
		return true;
	}
}

let painter: HdrPainter | null = null;
/** How often it failed: once may be a graphics card that was just lost, more often is a browser that cannot do it. */
let failures = 0;
const MAX_FAILURES = 3;

/**
 * Draws a frame that fills `target`'s canvas: `draw` draws it as the browser does, on a context of the same size. A
 * frame of HDR video (`transfer`) is made as bright as it was meant.
 */
export function drawFrame(target: Context2D, transfer: HdrTransfer | null, draw: (context: Context2D) => void): void {
	if (transfer && failures < MAX_FAILURES) {
		// A frame that cannot be drawn is the caller's to know, and says nothing about this browser.
		let undrawn: { error: unknown } | undefined;
		const drawing = (context: Context2D) => {
			try {
				draw(context);
			} catch (error) {
				undrawn = { error };
				throw error;
			}
		};
		try {
			if (painter?.lost) painter = null;
			painter ??= new HdrPainter();
			if (painter.paint(target, transfer, drawing)) return;
		} catch (error) {
			if (undrawn) throw undrawn.error;
			painter = null;
			if (++failures === MAX_FAILURES) console.warn("HDR video is shown as the browser draws it:", error);
		}
	}
	draw(target);
}

/** A whole picture of `track` that the browser already drew, as drawFrame draws it. */
export async function asMeant<Picture extends HTMLCanvasElement | OffscreenCanvas>(track: InputVideoTrack, picture: Picture): Promise<Picture | OffscreenCanvas> {
	const transfer = hdrTransfer((await track.getColorSpace().catch(() => null))?.transfer);
	if (!transfer) return picture;
	const canvas = new OffscreenCanvas(picture.width, picture.height);
	const context = canvas.getContext("2d");
	if (!context) return picture;
	drawFrame(context, transfer, (drawn) => drawn.drawImage(picture, 0, 0));
	return canvas;
}
