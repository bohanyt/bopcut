// A worker for tests in place of worker.js, with the same messages and no model. What it leaves of every picture is a
// round piece in the middle, or what is in the box. A file whose address has "empty" in it has nothing to cut out.
const LEFT = { left: 0.3, top: 0.1, width: 0.4, height: 0.8 };
const pause = (time) => new Promise((done) => setTimeout(done, time));

async function pictureOf(wish, type) {
	const canvas = new OffscreenCanvas(320, 180);
	const ink = canvas.getContext("2d");
	const { left, top, width, height } = wish.what === "box" ? { left: wish.box[0], top: wish.box[1], width: wish.box[2], height: wish.box[3] } : LEFT;
	ink.fillStyle = type === "look" ? "#d86f9f" : "#fff";
	ink.beginPath();
	ink.ellipse(320 * (left + width / 2), 180 * (top + height / 2), 160 * width, 90 * height, 0, 0, 2 * Math.PI);
	ink.fill();
	return canvas.convertToBlob();
}

const does = {
	load: async () => ({}),
	async look({ id, address, wish }) {
		for (let i = 1; i <= 4; i++) await pause(60), self.postMessage({ id, told: { stage: "find", share: i / 4 } });
		if (address.includes("empty")) throw Object.assign(Error("No drawn character was found. Draw a box around what should stay."), { code: "nothing" });
		return { picture: await pictureOf(wish, "look"), drawn: true, about: wish.kind === "image" ? 0 : 200, width: 320, height: 180 };
	},
	async cut({ id, wish }) {
		for (let i = 1; i <= 10; i++) await pause(100), self.postMessage({ id, told: { stage: "cut", share: i / 10, left: 130 - 13 * i } });
		return { file: await pictureOf(wish, "cut"), from: wish.from ?? 0, to: wish.to ?? 0, width: 320, height: 180 };
	},
};

self.onmessage = async ({ data }) => {
	try {
		self.postMessage({ id: data.id, ok: true, got: await does[data.do](data) });
	} catch (error) {
		self.postMessage({ id: data.id, ok: false, why: error.message, code: error.code ?? "" });
	}
};
