// What a 3D model file has in it, read without a 3D library:
//   node --test blood/server/tests/model-file.test.mjs
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { test } from "node:test";
import { modelFacts, modelOf } from "../model-file.js";
import { glb, tempRoot } from "./setup.mjs";

const BOX = { accessors: [{ min: [-1, 0, -1], max: [1, 2, 1] }, { max: [1.25], min: [0] }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] };

test("the parts by the names the engine gives them, the animations, and the height as it stands", () => {
	const facts = modelFacts({
		...BOX,
		scenes: [{ nodes: [0] }],
		nodes: [
			{ name: "Root", children: [1, 2, 4], scale: [2, 2, 2] },
			{ name: "Left Arm", children: [3], mesh: 0 },
			{ name: "Left Arm", mesh: 0, translation: [0, 3, 0] },
			{ name: "mixamo:Hand.L/[1]" },
			{},
			{ name: "Of no scene", mesh: 0, translation: [0, 900, 0] },
		],
		animations: [{ name: "Walk", samplers: [{ input: 1 }] }, { samplers: [] }],
	});
	assert.deepEqual(facts, { parts: ["Root", "Left_Arm", "mixamoHandL1", "Left_Arm_1"], animations: [{ name: "Walk", seconds: 1.25 }, { name: "animation_1", seconds: 0 }], height: 10 });
	// One that lies down is as high as it is thick.
	const lying = { ...BOX, accessors: [{ min: [-1, 0, -0.25], max: [1, 2, 0.25] }], scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] }] };
	assert.equal(modelFacts(lying).height, 0.5);
	// Parts in a circle, and a file of nothing, end too.
	assert.deepEqual(modelFacts({ scenes: [{ nodes: [0] }], nodes: [{ name: "a", children: [1] }, { name: "b", children: [0] }] }).parts, ["a", "b"]);
	assert.deepEqual(modelFacts({}), { parts: [], animations: [] });
});

test("a file is read from its first bytes, a character by its bones, and what is no model is told", async (t) => {
	const root = await tempRoot(t);
	const character = {
		accessors: [...BOX.accessors, { bufferView: 0, componentType: 5126, type: "MAT4" }],
		meshes: BOX.meshes,
		buffers: [{ byteLength: 64 }],
		bufferViews: [{ buffer: 0, byteLength: 64 }],
		skins: [{ joints: [1], inverseBindMatrices: 2 }],
		scenes: [{ nodes: [0] }],
		nodes: [{ name: "Body", mesh: 0, skin: 0, children: [1], scale: [100, 100, 100] }, { name: "Hips", translation: [0, 1, 0] }],
	};
	// The bone takes the points back to a hundredth, and its own part makes them large again.
	const back = [0.01, 0, 0, 0, 0, 0.01, 0, 0, 0, 0, 0.01, 0, 0, -1, 0, 1];
	await writeFile(`${root}/hero.glb`, glb(character, back));
	assert.deepEqual(modelOf(`${root}/hero.glb`), { parts: ["Body", "Hips"], animations: [], height: 2 });
	// A file that changed is read again.
	await writeFile(`${root}/hero.glb`, glb({ scenes: [{ nodes: [0] }], nodes: [{ name: "Other" }] }));
	assert.deepEqual(modelOf(`${root}/hero.glb`)?.parts, ["Other"]);
	await writeFile(`${root}/bad.glb`, "no model at all, but long enough");
	await writeFile(`${root}/cut.glb`, glb(character, back).subarray(0, 200));
	for (const name of ["bad.glb", "cut.glb", "none.glb"]) assert.equal(modelOf(`${root}/${name}`), null);
});
