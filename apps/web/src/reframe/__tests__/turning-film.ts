import type { GraySource } from "../track-through";

const [WIDTH, HEIGHT] = [320, 180];
const speckle = (x: number, y: number) => { const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return (n - Math.floor(n)) * 200 + 30; };
/** How the thing of the film is at a moment (seconds), against how it is at 2 s: in times its size, and in degrees clockwise. */
export const grownThen = (seconds: number) => ({ scale: 1.15 ** (seconds - 2), turn: 18 * (seconds - 2) });
/** Its middle, as a share of the picture. */
export const middleThen = (seconds: number) => ({ x: (110 + 30 * seconds) / WIDTH, y: 0.5 });

/** A film (320×180) of a speckled square that goes right, grows and turns clockwise; gone between two moments (seconds). */
export const turningFilm = ([from, to]: readonly [number, number] = [9, 9]): GraySource => ({
	async *frames(times) {
		for (const time of times) {
			const data = new Uint8Array(WIDTH * HEIGHT).fill(90);
			const { scale, turn } = grownThen(time), middle = middleThen(time);
			const [cos, sin] = [Math.cos((turn * Math.PI) / 180) / scale, Math.sin((turn * Math.PI) / 180) / scale];
			if (time < from || time >= to) for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
				const [right, down] = [x + 0.5 - middle.x * WIDTH, y + 0.5 - middle.y * HEIGHT];
				const [u, v] = [(right * cos + down * sin) / 6 + 5, (down * cos - right * sin) / 6 + 5];
				if (u < 0 || v < 0 || u >= 10 || v >= 10) continue;
				const [i, j] = [Math.floor(u), Math.floor(v)], [a, b] = [u - i, v - j];
				data[y * WIDTH + x] = (speckle(i, j) * (1 - a) + speckle(i + 1, j) * a) * (1 - b) + (speckle(i, j + 1) * (1 - a) + speckle(i + 1, j + 1) * a) * b;
			}
			yield { time, width: WIDTH, height: HEIGHT, data };
		}
	},
	close() {},
});
