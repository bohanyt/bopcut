// Changes a tree for measuring: what each decoder is at can be asked for, and one thing is as it was.
import fs from "node:fs";
const [web, what] = process.argv.slice(2);
const change = (name, from, to) => {
	const text = fs.readFileSync(`${web}/${name}`, "utf8");
	if (!text.includes(from)) throw Error(`${name} has no ${from}`);
	fs.writeFileSync(`${web}/${name}`, text.replace(from, () => to));
};
if (!fs.readFileSync(`${web}/sources/show.js`, "utf8").includes("get waits()")) change("sources/show.js", "	get notes() {", "	get waits() {\n		return { videos: this.#sources.videos.state() };\n	}\n	get notes() {");
if (what === "canvas") change("gpu/drawer.js", "return device.queue.writeTexture({ texture }, this.#multiplied(this.#flat.getImageData(0, 0, width, height)), { bytesPerRow: width * 4 }, [width, height]);", "return put(canvas);");
if (what === "pairs") change("sources/video.js", "this.readsBytes && !reader.isPaired", "this.readsBytes");
