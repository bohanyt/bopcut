// What is in the file of a 3D model: its parts, its animations and how high it is. The package `model` keeps it on a clip.

/** `{ parts, animations: [{ name, seconds }], height }` of the file at this address. */
export async function shapeOf(url) {
	const [response, { asGlb, parse, shapesOnly }, { prepare }, { Box3 }] = await Promise.all([fetch(url), import("./space/parse.js"), import("./space/model.js"), import("three")]);
	const { root, animations, isNode } = await parse(shapesOnly(await asGlb(await response.arrayBuffer())));
	const { min, max } = new Box3().setFromObject(root);
	const model = prepare(root, animations, isNode);
	return { parts: [...model.parts.keys()], animations: model.animations.map(({ name, length }) => ({ name, seconds: length })), height: max.y - min.y };
}
