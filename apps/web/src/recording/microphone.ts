import type { StaticMessageKey } from "@/i18n/translate";
import { TrackSamples, type Taken } from "./track-samples";

export type MicrophoneOptions = { deviceId: string; noiseSuppression: boolean };

type WorkletMessage =
	| { type: "level"; peak: number }
	| { type: "started"; frame: number }
	| { type: "samples"; samples: Int16Array<ArrayBuffer> }
	| { type: "stopped"; frames: number };

const FLUSH_CHECKS = 8;
const MAX_FLUSH_CHECKS = 10 * FLUSH_CHECKS;

export class Microphone {
	readonly inputLatency: number;
	readonly outputLatency: number;
	readonly deviceId: string;
	/** The name the browser gives it. */
	readonly label: string;
	private chunks: Int16Array<ArrayBuffer>[] = [];
	private onStart?: (frame: number) => void;
	private onStop?: (frames: number | null) => void;
	private messages = 0;
	/** The frame the worklet's samples begin at. */
	private firstFrame = 0;
	private closed = false;
	/** Where the browser has it; else the samples come from the worklet, which otherwise only measures the level. */
	private track: TrackSamples | null;

	private constructor(
		private context: AudioContext,
		private stream: MediaStream,
		private source: MediaStreamAudioSourceNode,
		private node: AudioWorkletNode,
		onLevel: (peak: number) => void,
		onLost: () => void,
	) {
		const settings = stream.getAudioTracks()[0].getSettings();
		const { latency } = settings as MediaTrackSettings & { latency?: number };
		this.outputLatency = (context.baseLatency || 0) + (context.outputLatency || 0);
		this.deviceId = settings.deviceId ?? "";
		this.label = stream.getAudioTracks()[0].label;
		this.track = TrackSamples.isSupported() ? new TrackSamples(stream.getAudioTracks()[0], onLost) : null;
		// The track's samples say themselves when they were captured.
		this.inputLatency = !this.track && Number.isFinite(latency) ? Math.max(0, latency ?? 0) : 0;
		stream.getAudioTracks()[0].addEventListener("ended", onLost, { once: true });
		if (!this.track) node.addEventListener("processorerror", onLost, { once: true });
		node.port.onmessage = ({ data }: MessageEvent<WorkletMessage>) => {
			this.messages++;
			if (data.type === "level") onLevel(data.peak);
			else if (data.type === "samples") this.chunks.push(data.samples);
			else if (data.type === "started") {
				this.firstFrame = data.frame;
				this.onStart?.(data.frame);
			}
			else this.onStop?.(data.frames);
		};
	}

	static async open(
		{ deviceId, noiseSuppression }: MicrophoneOptions,
		signal: AbortSignal,
		onLevel: (peak: number) => void,
		onLost: () => void,
	): Promise<Microphone> {
		if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === "undefined") {
			throw new DOMException("Microphone capture unavailable", "NotSupportedError");
		}
		const context = new AudioContext({ latencyHint: "interactive" });
		let stream: MediaStream | undefined;
		const cleanup = () => {
			stream?.getTracks().forEach((track) => track.stop());
			if (context.state !== "closed") void context.close().catch(() => {});
		};
		signal.addEventListener("abort", cleanup, { once: true });

		try {
			// Resume during the opening gesture. Some devices only report labels after permission.
			const resume = context.resume();
			void resume.catch(() => {});
			stream = await navigator.mediaDevices.getUserMedia({
				audio: {
					...(deviceId ? { deviceId: { exact: deviceId } } : {}),
					channelCount: 1,
					echoCancellation: false,
					autoGainControl: false,
					noiseSuppression,
				},
			});
			signal.throwIfAborted();
			if (!context.audioWorklet) throw new DOMException("Audio worklet unavailable", "NotSupportedError");
			await Promise.all([context.audioWorklet.addModule("/worklets/voice-over.js"), resume]);
			signal.throwIfAborted();
			const source = context.createMediaStreamSource(stream);
			const node = new AudioWorkletNode(context, "voice-over", {
				channelCount: 1,
				channelCountMode: "explicit",
				outputChannelCount: [1],
			});
			const mic = new Microphone(context, stream, source, node, onLevel, onLost);
			source.connect(node).connect(context.destination);
			return mic;
		} catch (error) {
			cleanup();
			throw error;
		} finally {
			signal.removeEventListener("abort", cleanup);
		}
	}

	get sampleRate(): number {
		return this.track?.sampleRate || this.context.sampleRate;
	}

	getTime(): number {
		return this.track?.getTime() ?? this.context.currentTime;
	}

	start(onStart: (frame: number) => void): void {
		if (this.track) return this.track.start(onStart);
		this.onStart = onStart;
		this.node.port.postMessage("start");
	}

	/** Goes on capturing for a take that begins now: `onStart` gets the frame its samples begin at, as from `start`. */
	restart(onStart: (frame: number) => void): void {
		if (this.track) this.track.start(onStart);
		// The worklet counts frames on the clock of `getTime`: what came before is trimmed off its samples.
		else onStart(this.firstFrame);
	}

	/** What was captured so far, without its first `from` pieces; those the worklet still holds come later. */
	taken(from: number): Int16Array<ArrayBuffer>[] {
		return this.track?.taken(from) ?? this.chunks.slice(from);
	}

	/** The samples captured, and whether all of them arrived (the worklet confirms it). */
	async stop({ quietMs = 2000 } = {}): Promise<Taken> {
		if (this.track) {
			const taken = await this.track.stop(quietMs);
			this.close();
			return taken;
		}
		this.onStart = undefined;
		const sent = await new Promise<number | null>((resolve) => {
			let timer: ReturnType<typeof setTimeout>;
			let seen = this.messages;
			let quiet = 0;
			let checks = 0;
			this.onStop = (frames) => {
				clearTimeout(timer);
				this.onStop = undefined;
				resolve(frames);
			};
			// After a stalled main thread, an expired timer can run ahead of the queued samples and
			// acknowledgment. Only a worklet that stays quiet over several turns has failed.
			const check = () => {
				quiet = this.messages === seen ? quiet + 1 : 0;
				seen = this.messages;
				if (quiet >= FLUSH_CHECKS || ++checks >= MAX_FLUSH_CHECKS) this.onStop?.(null);
				else timer = setTimeout(check, quietMs / FLUSH_CHECKS);
			};
			timer = setTimeout(check, quietMs / FLUSH_CHECKS);
			try {
				this.node.port.postMessage("stop");
			} catch {
				this.onStop(null);
			}
		});
		this.close();
		const chunks = this.chunks;
		this.chunks = [];
		const received = chunks.reduce((total, chunk) => total + chunk.length, 0);
		return { chunks, complete: received === sent };
	}

	close(): void {
		if (this.closed) return;
		this.closed = true;
		this.onStop?.(null);
		this.track?.close();
		this.stream.getTracks().forEach((track) => track.stop());
		this.source.disconnect();
		this.node.disconnect();
		this.node.port.close();
		void this.context.close().catch(() => {});
	}
}

export type MicrophoneInput = Pick<Microphone, keyof Microphone>;
export type OpenMicrophone = (...args: Parameters<typeof Microphone.open>) => Promise<MicrophoneInput>;

/** The system default under the name of the microphone it stands for, which the browser gives as "Default - Name". */
export function microphoneName({ deviceId, label }: Pick<Microphone, "deviceId" | "label">, devices: readonly Pick<MediaDeviceInfo, "deviceId" | "label">[]): string {
	const named = devices.filter((device) => device.label && device.deviceId !== "default" && device.deviceId !== "communications");
	// "Default - Headset Microphone (USB)" also ends with "Microphone (USB)": the longest one is it.
	const own = named.find((device) => device.deviceId === deviceId)
		?? named.filter((device) => label.endsWith(device.label)).sort((a, b) => b.label.length - a.label.length)[0];
	return own?.label ?? label;
}

export function microphoneError(error: unknown): StaticMessageKey & `recording.${string}` {
	const name = error instanceof Error ? error.name : "";
	switch (name) {
		case "NotAllowedError":
		case "SecurityError": return "recording.permissionDenied";
		case "NotFoundError":
		case "OverconstrainedError": return "recording.noMicrophone";
		case "NotReadableError":
		case "AbortError": return "recording.microphoneBusy";
		case "NotSupportedError": return "recording.unavailable";
		default: return "recording.microphoneFailed";
	}
}
