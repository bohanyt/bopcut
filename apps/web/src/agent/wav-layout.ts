// The layout of a 16-bit PCM WAV from its header: shared by noise reduction (agent/denoise) and its voice
// model's alignment (agent/denoise-ai).

export type WavLayout = { channels: number; sampleRate: number; dataOffset: number; dataBytes: number };

/** Where the samples of a 16-bit PCM WAV are, from its header; null for anything else. */
export function wavLayout(header: Uint8Array, fileSize: number): WavLayout | null {
	const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
	const tag = (at: number) => String.fromCharCode(...header.subarray(at, at + 4));
	if (header.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
	let format: { channels: number; sampleRate: number; bits: number; code: number } | null = null;
	for (let offset = 12; offset + 8 <= header.length;) {
		const id = tag(offset);
		const size = view.getUint32(offset + 4, true);
		if (id === "fmt " && size >= 16 && offset + 24 <= header.length) {
			format = { code: view.getUint16(offset + 8, true), channels: view.getUint16(offset + 10, true), sampleRate: view.getUint32(offset + 12, true), bits: view.getUint16(offset + 22, true) };
		}
		if (id === "data") {
			// PCM, or WAVE_FORMAT_EXTENSIBLE (its subformat is PCM as ffmpeg writes it).
			if (!format || (format.code !== 1 && format.code !== 0xfffe) || format.bits !== 16 || !format.channels || !format.sampleRate) return null;
			const available = fileSize - offset - 8;
			const dataBytes = size === 0 || size === 0xffffffff || size > available ? available : size;
			return { channels: format.channels, sampleRate: format.sampleRate, dataOffset: offset + 8, dataBytes };
		}
		offset += 8 + size + (size % 2);
	}
	return null;
}
