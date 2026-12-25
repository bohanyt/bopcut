// A character somebody made elsewhere (a GLB from a 3D program), made ready to act like the blocky ones: its bones are
// found by name, or by the names given for them, and each gets a joint that stands as a blocky character's does. So it
// does not matter how the bones lie in the file, whether the arms are spread, which way it faces or how large it is.
// The model itself, its skin weights and its pictures stay as they are. Read and written without three.js: the server does it.
import { propPrimitives } from "./blocky-character";
import { glbJsonRange, partName } from "./bones";
import { inHand, type PropName, PROPS, propSpace } from "./blocky-props";
import { type Digits, digitOf, FINGERS } from "./closing";
import { type Pinch, pinchOf } from "./pinch";
import { type Follows, followsEye } from "./eyes";
import { skinOf, trianglesOfEach } from "./surface";
import { type Trunk, trunkOf } from "./trunk";
import { GlbWriter, glbOf } from "./glb-writer";

export type Vec3 = [number, number, number];
/** Column by column, as glTF has them. */
type Matrix = readonly number[];
type Node = { name?: string; children?: number[]; mesh?: number; skin?: number; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] };
export type Gltf = {
	scene?: number; scenes?: { nodes?: number[] }[]; nodes?: Node[]; meshes?: { name?: string; primitives?: { attributes?: Record<string, number>; indices?: number; material?: number }[] }[];
	skins?: { joints: number[]; inverseBindMatrices?: number }[]; accessors?: { bufferView?: number; min?: number[]; max?: number[] }[]; bufferViews?: { buffer: number; byteOffset?: number }[]; buffers?: { byteLength: number; uri?: string }[];
	materials?: unknown[]; animations?: unknown;
};

/** What each joint hangs on: the first of these the model has, or else the character itself. */
const JOINTS = {
	Body: [], Chest: ["Body"], Head: ["Chest", "Body"], ShoulderR: ["Chest", "Body"], ArmR: ["ShoulderR", "Chest", "Body"], ForearmR: ["ArmR"], TwistR: ["ForearmR"], HandR: ["ForearmR", "ArmR"],
	ShoulderL: ["Chest", "Body"], ArmL: ["ShoulderL", "Chest", "Body"], ForearmL: ["ArmL"], TwistL: ["ForearmL"], HandL: ["ForearmL", "ArmL"],
	LegR: [], ShinR: ["LegR"], LegL: [], ShinL: ["LegL"], Mouth: ["Head"], Eyelids: ["Head"], BrowR: ["Head"], BrowL: ["Head"],
	LidR: ["Head"], LidL: ["Head"], EyebrowR: ["Head"], EyebrowL: ["Head"], PupilR: ["Head"], PupilL: ["Head"],
} as const satisfies Record<string, readonly string[]>;
/** `Mouth_Happy`: a mouth for a feeling, beside the one that talks. */
export type JointName = keyof typeof JOINTS | `Mouth_${string}` | FingerJoint;
export const JOINT_NAMES = Object.keys(JOINTS) as JointName[];
/** Bones that only go along with an arm: the collarbone it hangs on, and the one that turns the skin before the wrist. They count as such only where they are in the way of it. */
const ALONG = { ShoulderR: "ArmR", ShoulderL: "ArmL", TwistR: "ForearmR", TwistL: "ForearmL" } as const;
/** Without these it hardly acts, so an answer names the ones that are missing. */
const EXPECTED: readonly JointName[] = ["Body", "Head", "ArmR", "ForearmR", "HandR", "ArmL", "ForearmL", "LegR", "ShinR", "LegL", "ShinL", "Mouth"];
/** The fingers of a hand and what files call them. A mitten has them in one piece. */
const FINGER_NAMES = { Thumb: /thumb|jempol/i, Index: /index|telunjuk/i, Middle: /middle|tengah/i, Ring: /ring|manis/i, Pinky: /pinky|little|kelingking/i, Fingers: /finger|jari/i } as const;
export type Finger = keyof typeof FINGER_NAMES;
/** `IndexR`, `IndexR2`, `IndexR3`: the joints of a finger, from the hand out. */
export type FingerJoint = `${Finger}${"R" | "L"}${"" | "2" | "3"}`;
/** The end of each limb that hangs straight down at rest. */
const HANGS: Partial<Record<JointName, readonly JointName[]>> = { ArmR: ["ForearmR", "HandR"], ArmL: ["ForearmL", "HandL"], ForearmR: ["HandR"], ForearmL: ["HandL"], LegR: ["ShinR"], LegL: ["ShinL"] };
/** Degrees a limb may stand off from straight down before it is brought there. */
const LOOSE = 25;
/** The height of a blocky character's neck and hips, in units; a person in metres has them there too. */
export const NECK = 1.5, HIPS = 0.75;
/** The height of a blocky head. */
const HEAD = 0.5;
/** Neck heights that are kept: smaller or larger than this, the file is in other units. */
const KEPT = [0.8, 2.4] as const;
/** What waits 0.0625 inside the head, in the size the file is in, until it is brought forward. */
const HIDDEN = /^(Mouth(_.+)?|Eyelids|Lid[RL]|Brow[RL])$/;
/** How far the feet may be off the floor, and the hips off the middle, as somebody may want it. */
const OFF = 0.15;

const times = (a: Matrix, b: Matrix): number[] => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + (i % 4)] * b[Math.floor(i / 4) * 4 + k], 0));
const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const at = (m: Matrix, [x, y, z]: Vec3): Vec3 => [0, 1, 2].map((i) => m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i]) as Vec3;
const placeOf = (m: Matrix): Vec3 => [m[12], m[13], m[14]];
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** The matrix without its place. */
const unplaced = (m: Matrix): number[] => [...m.slice(0, 12), 0, 0, 0, 1];

function localOf({ matrix, translation: [x, y, z] = [0, 0, 0], rotation: [a, b, c, d] = [0, 0, 0, 1], scale: [i, j, k] = [1, 1, 1] }: Node): Matrix {
	if (matrix) return matrix;
	return [
		(1 - 2 * (b * b + c * c)) * i, 2 * (a * b + c * d) * i, 2 * (a * c - b * d) * i, 0,
		2 * (a * b - c * d) * j, (1 - 2 * (a * a + c * c)) * j, 2 * (b * c + a * d) * j, 0,
		2 * (a * c + b * d) * k, 2 * (b * c - a * d) * k, (1 - 2 * (a * a + b * b)) * k, 0, x, y, z, 1,
	];
}

/** The shortest turn that brings a direction straight down. */
function turnDown(direction: Vec3): Matrix {
	const length = Math.hypot(...direction), [x, y, z] = direction.map((value) => value / length) as Vec3;
	// About the axis (z, 0, -x), which is level.
	const cos = -y, sin = Math.hypot(x, z);
	if (sin < 1e-6) return cos > 0 ? IDENTITY : [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];
	const u = z / sin, w = -x / sin, t = 1 - cos;
	return [t * u * u + cos, w * sin, t * u * w, 0, -w * sin, cos, u * sin, 0, t * u * w, -u * sin, t * w * w + cos, 0, 0, 0, 0, 1];
}

/** The joints that say where a character's hands and head are, each with the one it hangs on and its place there (units), and how far the fingers reach past the wrist. */
export type RigJoint = "Body" | "Chest" | "Head" | "ShoulderR" | "ArmR" | "ForearmR" | "HandR" | "ShoulderL" | "ArmL" | "ForearmL" | "HandL";
export type Rig = { joints: Partial<Record<RigJoint, { on?: RigJoint; at: [number, number, number] }>>; hand: number; /** Whether its right hand has fingers that close around something. */ fingers?: boolean; /** The forearms whose skin turns with the hand. */ twists?: readonly ("R" | "L")[]; /** How its right hand holds something thin. */ pinch?: Pinch; /** The end of its right index finger, stretched, as its wrist has it. */ finger?: [number, number, number]; /** How far its palm comes out to its side. */ palm?: number; /** Its right hand, when that has fingers of their own that bend. */ digits?: Digits; /** Its body, which no elbow goes into. */ trunk?: Trunk };
const RIG: readonly RigJoint[] = ["Body", "Chest", "Head", "ShoulderR", "ArmR", "ForearmR", "HandR", "ShoulderL", "ArmL", "ForearmL", "HandL"];

/** A leg that hangs straight down: where its hip is, seen from between the feet, and how long it is above and below the knee (0: it has none). */
export type Leg = { hip: Vec3; upper: number; lower: number };
/** `skirt`: a skirt or a sarong hangs on both, so they part little. */
export type Legs = Record<"R" | "L", Leg> & { skirt?: true };
/** The space a head takes with its hair, hat and glasses, seen from its joint (units). */
export type Skull = { from: Vec3; to: Vec3 };

export type OwnCharacter = {
	/** The file, with the things it holds in its right hand (see buildBlockyCharacter). */
	build: (props?: readonly PropName[]) => Uint8Array;
	/** The joints it has, and those it is worth telling about that it has not. */
	joints: ReadonlySet<string>; missing: JointName[];
	/** How high its neck and hips are, in units; and its head beside a blocky one, 1 (as large, or smaller) to 2. */
	neck: number; hips: number; head: number;
	rig: Rig; legs?: Legs; skull?: Skull;
	/** The mouth it has while nothing else is asked for, when that is a part of its own. */
	rest?: string;
	/** The stickers its face has beside the ones it wears (face-mask.ts): the looks of its eyes, each with the pupil that goes with it (the one at rest, one of its own, or none), what else can be put on, and how far the pupils go to the side and up. */
	stickers?: { eyes: Readonly<Record<string, "rest" | "own" | "none">>; extras: readonly string[]; gaze: readonly [number, number] };
	/** How far each pupil comes to the front when it goes to the side, where the white behind it is round. */
	pupils?: { R?: Follows; L?: Follows };
	/** How it stands in the file as it came: the place between its feet, how many quarters it is turned to face +z, how much larger it is made, and its joints by what the file calls them. */
	came: { ground: Vec3; turned: number; size: number; names: ReadonlyMap<string, string> };
};

/** Whether a file starts as a GLB does. */
export const isGlb = (bytes: Uint8Array) => bytes.length > 20 && new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true) === 0x46546c67;

/**
 * A model as a character that acts. `parts`: the model's own names for joints that are called otherwise. Throws with
 * the names there are when it cannot act.
 */
export function readOwnCharacter(glb: Uint8Array, parts: Readonly<Record<string, string>> = {}): OwnCharacter {
	const { from, to } = glbJsonRange(glb), read = (): Gltf => JSON.parse(new TextDecoder().decode(glb.subarray(from, to))) as Gltf;
	const json = read(), nodes = json.nodes ?? [], roots = json.scenes?.[json.scene ?? 0]?.nodes ?? [];
	const known = [...new Set(nodes.flatMap((node) => (node.name ? [partName(node.name)] : [])))], list = `${known.slice(0, 60).join(", ")}${known.length > 60 ? ` and ${known.length - 60} more` : ""}`;
	const joints = new Set((json.skins ?? []).flatMap((skin) => skin.joints));

	const worlds = worldsOf(json);

	const found = new Map<JointName, number>(), wrong: string[] = [];
	// Not the shapes under them in a file this has written before.
	const mouths = known.filter((name) => /^Mouth_./.test(name) && !name.includes("_of_file")) as JointName[];
	for (const name of [...JOINT_NAMES.filter((each) => !(each in ALONG)), ...(Object.keys(ALONG) as JointName[]), ...mouths]) {
		const wanted = partName(parts[name] ?? name), same = [...worlds.keys()].filter((index) => nodes[index].name && partName(nodes[index].name!) === wanted);
		// Of several of one name, the bone.
		const index = same.find((each) => joints.has(each)) ?? same[0];
		if (index !== undefined && ![...found.values()].includes(index)) found.set(name, index);
		else if (parts[name]) wrong.push(`${name}: ${index === undefined ? `the model has no ${parts[name]}` : `${parts[name]} is another joint already`}`);
	}
	const holds = (index: number, other: number): boolean => index === other || !!nodes[index].children?.some((child) => holds(child, other));
	for (const [name, arm] of Object.entries(ALONG) as [keyof typeof ALONG, JointName][]) {
		const [index, limb] = [found.get(name), found.get(arm)];
		// Something worn on a shoulder may be called one too. A character made here before has its arm beside the bone.
		if (index !== undefined && (limb === undefined || !(joints.has(index) || (name.startsWith("Shoulder") ? holds(index, limb) : holds(limb, index))))) found.delete(name);
	}
	if (wrong.length) throw new Error(`parts: ${wrong.join("; ")}. Its names: ${list || "none"}`);
	if (!(["Head", "ArmR", "ArmL"] as const).some((name) => found.has(name))) {
		throw new Error(known.length > 1 ? `none of its parts is called Head, ArmR or ArmL. Say which is which with parts, such as {"Head": "…", "ArmR": "…"} (${JOINT_NAMES.join(", ")}). Its names: ${list}` : "the model is one piece without bones, so it cannot act. rig_model gives a model bones");
	}

	// Which way it faces, how large it is and where it stands.
	const where = (name: JointName): Vec3 | undefined => { const index = found.get(name); return index === undefined ? undefined : placeOf(worlds.get(index)!); };
	const pair = ([["ArmR", "ArmL"], ["LegR", "LegL"]] as const).flatMap(([right, left]) => { const r = where(right), l = where(left); return r && l && Math.hypot(l[0] - r[0], l[2] - r[2]) > 1e-4 ? [minus(l, r)] : []; })[0];
	const quarter = pair ? Math.round(Math.atan2(pair[2], pair[0]) / (Math.PI / 2)) : 0, [cos, sin] = [[1, 0], [0, 1], [-1, 0], [0, -1]][((quarter % 4) + 4) % 4];
	const turn: Matrix = [cos, 0, -sin, 0, 0, 1, 0, 0, sin, 0, cos, 0, 0, 0, 0, 1];
	const space = spaceOf(glb, to, json, worlds), lowest = space?.from[1] ?? 0, highest = space?.to[1] ?? Number.NEGATIVE_INFINITY;
	const top = where("Head") ?? where("ArmR") ?? where("ArmL")!, tall = top[1] - lowest;
	const size = tall >= KEPT[0] && tall <= KEPT[1] ? 1 : tall > 0 ? NECK / tall : 1;
	const [hx, , hz] = at(turn, middle(where("LegR"), where("LegL")) ?? where("Body") ?? top).map((value) => value * size), floor = lowest * size;
	const placed = times([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, Math.abs(hx) > OFF ? -hx : 0, Math.abs(floor) > OFF ? -floor : 0, Math.abs(hz) > OFF ? -hz : 0, 1], times([size, 0, 0, 0, 0, size, 0, 0, 0, 0, size, 0, 0, 0, 0, 1], turn));

	// Each joint: where it is, how what hangs on it is turned to hang straight, and on what it hangs.
	const stands = new Map<JointName, { place: Vec3; turned: Matrix; on?: JointName }>();
	for (const name of [...JOINT_NAMES, ...mouths]) {
		const index = found.get(name);
		if (index === undefined) continue;
		const place = placeOf(times(placed, worlds.get(index)!)), on = ((name in JOINTS ? JOINTS[name as keyof typeof JOINTS] : JOINTS.Mouth) as readonly JointName[]).find((each) => found.has(each)), above = on ? stands.get(on)!.turned : IDENTITY;
		const end = HANGS[name]?.find((each) => found.has(each)), limb = end && at(above, minus(placeOf(times(placed, worlds.get(found.get(end)!)!)), place));
		const off = limb && Math.hypot(...limb) > 1e-4 ? (Math.acos(Math.max(-1, Math.min(1, -limb[1] / Math.hypot(...limb)))) * 180) / Math.PI : 0;
		stands.set(name, { place, turned: off > LOOSE ? times(turnDown(limb!), above) : above, ...(on && { on }) });
	}
	// The mouth it has at rest is on the face already; the others wait inside, as the one that talks does.
	const waits = stands.get("Mouth")?.place[2], rests = mouths.filter((name) => waits !== undefined && (stands.get(name)?.place[2] ?? waits) > waits + 0.03);
	for (const name of rests.slice(1)) { stands.delete(name); found.delete(name); }
	// Its fingers, each joint on the one before it.
	for (const side of ["R", "L"] as const) {
		const hand = found.get(`Hand${side}`), rows = new Map<Finger, number[]>();
		const follow = (index: number, finger?: Finger): void => {
			for (const child of nodes[index].children ?? []) {
				const name = nodes[child].name ?? "", mine = (Object.keys(FINGER_NAMES) as Finger[]).find((each) => FINGER_NAMES[each].test(name)) ?? finger;
				if (mine && worlds.has(child) && (nodes[child].mesh === undefined || mine !== finger)) rows.set(mine, [...(rows.get(mine) ?? []), child]);
				follow(child, mine);
			}
		};
		if (hand !== undefined) follow(hand);
		// What holds the fingers together is no finger.
		if ((["Index", "Middle", "Ring", "Pinky"] as const).some((name) => rows.has(name))) rows.delete("Fingers");
		for (const [finger, row] of rows) row.slice(0, 3).forEach((index, i) => {
			const name: FingerJoint = `${finger}${side}${(["", "2", "3"] as const)[i]}`;
			found.set(name, index);
			stands.set(name, { place: placeOf(times(placed, worlds.get(index)!)), turned: stands.get(`Hand${side}`)!.turned, on: i ? `${finger}${side}${i > 1 ? "2" : ""}` : `Hand${side}` });
		});
	}
	const hip = middle(stands.get("LegR")?.place, stands.get("LegL")?.place)?.[1] ?? HIPS;

	const leg = (side: "R" | "L"): Leg | null => { const hip = stands.get(`Leg${side}`)?.place, knee = stands.get(`Shin${side}`)?.place[1]; return hip && hip[1] > 0.05 ? { hip, upper: hip[1] - (knee ?? 0), lower: knee ?? 0 } : null; }, right = leg("R"), left = leg("L"), legs: Legs | undefined = right && left ? { R: right, L: left } : undefined;
	const { skull, skirt } = shapeOfSkin(glb, to, json, worlds, { placed, head: found.get("Head"), legs: [found.get("LegR"), found.get("LegL")], neck: stands.get("Head")?.place, knee: stands.get("ShinR")?.place[1] ?? 0 });
	if (legs && skirt) legs.skirt = true;
	const rig: Rig = { joints: {}, hand: 0.08 };
	for (const name of RIG) {
		const stand = stands.get(name), above = stand?.on && stands.get(stand.on);
		if (stand) rig.joints[name] = { ...(stand.on && { on: stand.on as RigJoint }), at: above ? at(above.turned, minus(stand.place, above.place)) : stand.place };
	}
	const twists = (["R", "L"] as const).filter((side) => found.has(`Twist${side}`) && found.has(`Hand${side}`));
	if (twists.length) rig.twists = twists;
	// The bone furthest out in the hand, and as much again as the last piece of a finger.
	const wrist = found.get("HandR") ?? found.get("HandL"), wristAt = wrist !== undefined && placeOf(worlds.get(wrist)!);
	if (wristAt) {
		const fingers = (index: number): number => Math.max(Math.hypot(...minus(placeOf(worlds.get(index) ?? worlds.get(wrist)!), wristAt)), ...(nodes[index].children ?? []).map(fingers));
		rig.hand = Math.min(0.3, Math.max(rig.hand, fingers(wrist) * size * 1.25));
	}

	if ([...found.keys()].some((name) => /^(Index|Middle|Ring|Pinky|Fingers)R$/.test(name))) rig.fingers = true;
	// The bones of a mitten often end long before it does.
	if (found.has("FingersR") || found.has("FingersL")) rig.hand = Math.max(rig.hand, 0.16);
	const handR = stands.get("HandR"), row = (finger: Finger) => (["", "2", "3"] as const).flatMap((joint) => { const stand = stands.get(`${finger}R${joint}`); return stand && handR ? [at(handR.turned, minus(stand.place, handR.place))] : []; });
	// The file is gone through once for all of the hand.
	const flesh = handR ? skinOf(glb, new Set([...found].flatMap(([name, index]) => (/^(Hand|Thumb|Index|Middle|Ring|Pinky|Fingers)R[23]?$/.test(name) && rig.fingers ? [index] : [])))) : [];
	const skinAt = (bones: Set<number>): Vec3[] => {
		return bones.size && handR ? flesh.filter(({ node }) => bones.has(node)).flatMap(({ node, points }) => { const world = times(placed, worlds.get(node)!); return Array.from({ length: Math.floor(points.length / 3) }, (_, i) => at(handR.turned, minus(at(world, [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]), handR.place))); }) : [];
	}, skin = skinAt(new Set((["", "2", "3"] as const).flatMap((joint) => found.has("ThumbR2") ? found.get(`ThumbR${joint}`) ?? [] : []))), palm = skinAt(new Set((found.has("FingersR") ? (["FingersR", "FingersR2"] as const) : rig.fingers ? (["HandR"] as const) : []).flatMap((joint) => found.get(joint) ?? []))).map(([x]) => x);
	const digit = (finger: Finger) => { const joints = row(finger); return digitOf(joints, joints.map((_, i) => skinAt(new Set([found.get(`${finger}R${(["", "2", "3"] as const)[i]}`)!])))); }, own = FINGERS.flatMap((name) => { const each = digit(name); return each ? [[name, each] as const] : []; }), opposed = digit("Thumb");
	if (own.length > 1) { const inside = skinAt(new Set([found.get("HandR")!])), every = Math.max(1, Math.floor(inside.length / 40)); rig.digits = { fingers: Object.fromEntries(own), ...(opposed && { thumb: opposed }), palm: inside.filter((_, i) => i % every === 0) }; }
	const pinch = pinchOf([row("Index"), row("Middle"), row("Fingers")].find(({ length }) => length > 1) ?? [], row("Thumb"), (rig.digits?.fingers.Index ?? rig.digits?.fingers.Middle)?.thick ?? 0.13 * rig.hand, 0, { skin, ...(palm.length && { palm: Math.max(...palm) }) });
	if (pinch) rig.pinch = pinch;
	if (palm.length) rig.palm = Math.max(...palm);
	const index = found.get("IndexR"), end = index !== undefined && handR && endOf(glb, to, json, worlds, index, placed);
	if (end) { const tip = at(handR.turned, minus(end, handR.place)); if (Math.hypot(...tip) < 2 * rig.hand) rig.finger = tip; }

	// Every bone between the hips and the neck carries the body, whatever it is called.
	const chest = stands.get("Chest") ?? stands.get("Body"), upper = found.get("ForearmR") ?? found.get("ForearmL"), elbow = stands.get(found.has("ForearmR") ? "ForearmR" : "ForearmL"), shoulder = stands.get("ArmR") ?? stands.get("ArmL");
	if (chest && shoulder) {
		const others = new Set([...found].flatMap(([name, index]) => (name === "Body" || name === "Chest" ? [] : [index]))), body = new Set<number>(), walk = (index: number): void => { if (others.has(index) || body.has(index)) return; body.add(index); nodes[index].children?.forEach(walk); };
		for (const name of ["Body", "Chest"] as const) if (found.has(name)) walk(found.get(name)!);
		const points = (bones: ReadonlySet<number>, { place, turned }: { place: Vec3; turned: Matrix }) => skinOf(glb, bones).flatMap(({ node, points: own }) => { const world = times(placed, worlds.get(node)!); return Array.from({ length: Math.floor(own.length / 3) }, (_, i) => at(turned, minus(at(world, [own[i * 3], own[i * 3 + 1], own[i * 3 + 2]]), place))); });
		const trunk = trunkOf(points(body, chest), upper !== undefined && elbow ? points(new Set([upper]), elbow) : [], at(chest.turned, minus(shoulder.place, chest.place)));
		if (trunk) rig.trunk = trunk;
	}

	const pupils: OwnCharacter["pupils"] = {};
	let gaze: [number, number] | undefined;
	if (found.has("Head") && (found.has("PupilR") || found.has("PupilL"))) {
		const [right, left] = [where("PupilR"), where("PupilL")];
		// Eyes that are pictures on the head have more room than those of any file are sure to have.
		if (right && left && nodes.some(({ name }) => name?.startsWith("EyeR_"))) gaze = [0.12, 0.08].map((share) => share * size * Math.hypot(...minus(left, right))) as [number, number];
		const under = (index: number): number[] => [index, ...(nodes[index].children ?? []).flatMap(under)], shown = trianglesOfEach(glb, new Set(under(found.get("Head")!).filter((index) => nodes[index].skin === undefined)));
		for (const own of shown.values()) for (let i = 0; i < own.length; i += 3) own.set(at(placed, [own[i], own[i + 1], own[i + 2]]), i);
		for (const side of ["R", "L"] as const) {
			const pupil = found.get(`Pupil${side}`), all = new Set(pupil === undefined ? [] : under(pupil));
			const points = [...all].flatMap((index) => { const each = shown.get(index); return each ? Array.from({ length: each.length / 3 }, (_, i) => [each[i * 3], each[i * 3 + 1], each[i * 3 + 2]] as Vec3) : []; });
			// What else shows on the head may be the white of it.
			const follows = followsEye(points, [...shown].filter(([index]) => !all.has(index)).map(([, own]) => own), gaze);
			if (follows) pupils[side] = follows;
		}
	}

	const eyes = nodes.flatMap((node) => { const look = /^EyeR_(?!of_file)(.+)$/.exec(node.name ?? "")?.[1], { pupil } = (node as { extras?: { pupil?: unknown } }).extras ?? {}; return look ? [[look, pupil === "own" || pupil === "none" ? pupil : look === "closed" ? "none" : "rest"] as const] : []; }), extras = nodes.flatMap(({ name }) => /^Extra_(.+)$/.exec(name ?? "")?.[1] ?? []);

	return {
		...((eyes.length || extras.length) && { stickers: { eyes: Object.fromEntries(eyes), extras, gaze: gaze ?? [0, 0] } }),
		rig, ...((pupils.R || pupils.L) && { pupils }), ...(rests.length && { rest: rests[0] }), joints: new Set(found.keys()), legs, ...(skull && { skull }), missing: EXPECTED.filter((name) => !found.has(name)), neck: stands.get("Head")?.place[1] ?? NECK, hips: hip > 0.05 ? hip : HIPS, head: found.has("Head") && highest > top[1] ? Math.min(2, Math.max(1, ((highest - top[1]) * size) / HEAD)) : 1,
		came: {
			ground: at([cos, 0, sin, 0, 0, 1, 0, 0, -sin, 0, cos, 0, 0, 0, 0, 1], minus([0, 0, 0], placeOf(placed))).map((value) => value / size) as Vec3,
			turned: quarter * 90, size, names: new Map([...found].map(([name, index]) => [partName(nodes[index].name ?? ""), name])),
		},
		build: (props = []) => {
			const out = read(), list = (out.nodes ??= []);
			// What a character made here held before is not in its hand for good.
			if (list[(out.scenes?.[out.scene ?? 0]?.nodes ?? [])[0]]?.name === "Character") { const old = (index: number): boolean => PROPS.some((prop) => prop === list[index].name) || !!list[index].children?.some(old); for (const node of list) if (node.name === "HandR" && node.children) node.children = node.children.filter((child) => !old(child)); }
			const taken = new Set<string>([...JOINT_NAMES, ...found.keys(), "Character", ...props]);
			// The names are the joints' now.
			for (const each of [...list, ...(out.meshes ?? [])]) if (each.name && taken.has(partName(each.name))) each.name = `${each.name}_of_file`;
			const add = (node: Node): number => list.push(node) - 1;
			const moved = new Set(found.values());
			for (const node of list) if (node.children) { node.children = node.children.filter((child) => !moved.has(child)); if (!node.children.length) delete node.children; }
			const mine = new Map<JointName, number>(), top: number[] = roots.filter((index) => !moved.has(index));
			const base = top.length ? [add({ name: "Rest", children: top, matrix: placed as number[] })] : [], root = { name: "Character", children: base };
			for (const [name, { place, turned, on }] of stands) {
				const index = found.get(name)!, node = list[index], above = on && stands.get(on)!;
				// A small model that is made as tall as the others hides its parts that much deeper.
				const deep = HIDDEN.test(name) && name !== rests[0] && size > 0.25 && size < 4 ? size : 1, own = times(turned, unplaced(times(placed, worlds.get(index)!)));
				node.matrix = deep === 1 ? own : own.map((value, i) => (i < 12 ? value / deep : value));
				for (const key of ["translation", "rotation", "scale"] as const) delete node[key];
				const from = above ? at(above.turned, minus(place, above.place)) : place, joint = add({ name, ...(deep === 1 && { translation: from }), children: [index] });
				mine.set(name, joint);
				(on ? list[mine.get(on)!].children! : root.children).push(deep === 1 ? joint : add({ translation: from, scale: [deep, deep, deep], children: [joint] }));
			}
			out.scenes = [{ nodes: [add(root)] }];
			out.scene = 0;
			// Its own animations would move the bones too.
			delete out.animations;
			const hand = mine.get("HandR");
			return joined(glb, to, out, hand === undefined ? [] : props, (node) => {
				const { at: from, shift } = inHand(propSpace(node.name as PropName), rig);
				list[hand!].children!.push(add(rig.fingers ? { translation: from, children: [add({ name: node.name, children: [add({ mesh: node.mesh, translation: shift })] })] } : node));
			});
		},
	};
}

/** Whether a view's numbers are in the file as they are: not in a file beside it, and not packed (meshopt puts those elsewhere). */
const isPlain = (json: Gltf, view: { buffer: number; extensions?: unknown }): boolean =>
	view.buffer === 0 && json.buffers?.[0]?.uri === undefined && !Object.keys(view.extensions ?? {}).some((name) => name.endsWith("meshopt_compression"));

/** The numbers of an accessor, item by item; null for what is stored in a way this does not read. */
export function reader(glb: Uint8Array, jsonEnd: number, json: Gltf, index: number | undefined): { count: number; at: (item: number, part: number) => number } | null {
	const accessor = json.accessors?.[index ?? -1] as { bufferView?: number; byteOffset?: number; componentType?: number; count?: number; type?: string; sparse?: unknown } | undefined, view = json.bufferViews?.[accessor?.bufferView ?? -1] as { buffer: number; byteOffset?: number; byteLength?: number; byteStride?: number } | undefined;
	if (!accessor?.count || !view || accessor.sparse || !isPlain(json, view)) return null;
	const wide = accessor.type === "MAT4" ? 16 : accessor.type === "VEC4" ? 4 : accessor.type === "VEC3" ? 3 : 1, whole = accessor.componentType === 5125, size = whole || accessor.componentType === 5126 ? 4 : accessor.componentType === 5123 ? 2 : accessor.componentType === 5121 ? 1 : 0;
	const step = view.byteStride ?? wide * size, start = glb.byteOffset + jsonEnd + 8 + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
	if (!size || start + step * (accessor.count - 1) + wide * size > glb.byteOffset + glb.length) return null;
	const data = new DataView(glb.buffer);
	return { count: accessor.count, at: (item, part) => { const place = start + item * step + part * size; return whole ? data.getUint32(place, true) : size === 4 ? data.getFloat32(place, true) : size === 2 ? data.getUint16(place, true) : data.getUint8(place); } };
}

/** What only the surface of a model tells: how large its head is with all that is on it, and whether something hangs on both legs below the knees. */
function shapeOfSkin(glb: Uint8Array, jsonEnd: number, json: Gltf, worlds: ReadonlyMap<number, Matrix>, { placed, head, legs, neck, knee }: { placed: Matrix; head?: number; legs: readonly (number | undefined)[]; neck?: Vec3; knee: number }): { skull?: Skull; skirt: boolean } {
	const nodes = json.nodes ?? [], under = (root: number | undefined): Set<number> => { const all = new Set<number>(), walk = (index: number) => { if (all.has(index) || !nodes[index]) return; all.add(index); nodes[index].children?.forEach(walk); }; if (root !== undefined) walk(root); return all; };
	const ofHead = under(head), [ofRight, ofLeft] = legs.map(under), from: Vec3 = [Infinity, Infinity, Infinity], to: Vec3 = [-Infinity, -Infinity, -Infinity];
	const grow = (place: Vec3) => place.forEach((value, axis) => { from[axis] = Math.min(from[axis], value); to[axis] = Math.max(to[axis], value); });
	let skirt = false;
	for (const [index, world] of worlds) {
		const { mesh, skin } = nodes[index], bones = skin === undefined ? undefined : json.skins?.[skin];
		for (const { attributes = {} } of json.meshes?.[mesh ?? -1]?.primitives ?? []) {
			if (!bones) {
				const { min, max } = json.accessors?.[attributes.POSITION ?? -1] ?? {};
				if (ofHead.has(index) && min && max) for (let corner = 0; corner < 8; corner++) grow(at(times(placed, world), [0, 1, 2].map((i) => (corner >> i & 1 ? max : min)[i]) as Vec3));
				continue;
			}
			const own = skinned(glb, jsonEnd, json, bones, worlds), [places, joints, weights] = [attributes.POSITION, attributes.JOINTS_0, attributes.WEIGHTS_0].map((each) => reader(glb, jsonEnd, json, each));
			if (!own || !places || !joints || !weights || weights.count < places.count || joints.count < places.count) continue;
			const stands = times(placed, own), side = bones.joints.map((joint) => (ofHead.has(joint) ? 1 : ofRight.has(joint) ? 2 : ofLeft.has(joint) ? 3 : 0));
			let both = 0;
			for (let item = 0; item < places.count; item++) {
				const share = [0, 0, 0, 0];
				for (let i = 0; i < 4; i++) share[side[joints.at(item, i)] ?? 0] += weights.at(item, i);
				const all = share[0] + share[1] + share[2] + share[3];
				if (!all || (share[1] <= all / 2 && !(share[2] && share[3]))) continue;
				const place = at(stands, [places.at(item, 0), places.at(item, 1), places.at(item, 2)]);
				if (share[1] > all / 2) grow(place); else if (Math.min(share[2], share[3]) > 0.08 * all && place[1] < knee) both++;
			}
			if (both > places.count * 0.05) skirt = true;
		}
	}
	return { skirt, ...(neck && from[0] < to[0] && { skull: { from: minus(from, neck), to: minus(to, neck) } }) };
}

/** The place of a finger, or of anything that hangs on a node, that is furthest from the node. */
function endOf(glb: Uint8Array, jsonEnd: number, json: Gltf, worlds: ReadonlyMap<number, Matrix>, root: number, placed: Matrix): Vec3 | null {
	const nodes = json.nodes ?? [], mine = new Set<number>(), walk = (index: number) => { if (mine.has(index) || !nodes[index]) return; mine.add(index); nodes[index].children?.forEach(walk); };
	walk(root);
	const start = placeOf(times(placed, worlds.get(root)!));
	let end: Vec3 | null = null, far = 0;
	const see = (place: Vec3) => { const away = Math.hypot(...minus(place, start)); if (away > far) { far = away; end = place; } };
	for (const [index, world] of worlds) {
		const { mesh, skin } = nodes[index], bones = skin === undefined ? undefined : json.skins?.[skin], hangs = bones ? bones.joints.some((joint) => mine.has(joint)) : mine.has(index);
		if (!hangs) continue;
		// The file may show it in another pose than the one its surface was made in: each bone says where its own part is.
		const stands = (bones ? bones.joints.map((joint, nth) => (mine.has(joint) ? skinned(glb, jsonEnd, json, bones, worlds, nth) : null)) : [world]).map((each) => each && times(placed, each));
		for (const { attributes = {} } of json.meshes?.[mesh ?? -1]?.primitives ?? []) {
			const [places, joints, weights] = [attributes.POSITION, attributes.JOINTS_0, attributes.WEIGHTS_0].map((each) => reader(glb, jsonEnd, json, each));
			if (!places || (bones && (!joints || !weights || weights.count < places.count || joints.count < places.count))) continue;
			for (let item = 0; item < places.count; item++) {
				let most = 0, own = bones ? null : stands[0];
				for (let i = 0; bones && i < 4; i++) if (weights!.at(item, i) > most) { most = weights!.at(item, i); own = stands[joints!.at(item, i)]; }
				if (own) see(at(own, [places.at(item, 0), places.at(item, 1), places.at(item, 2)]));
			}
		}
	}
	return end;
}

/** Where every node of the file's scene is. */
export function worldsOf({ nodes = [], scenes, scene }: Gltf): Map<number, Matrix> {
	const worlds = new Map<number, Matrix>();
	const walk = (index: number, above: Matrix) => {
		if (worlds.has(index) || !nodes[index]) return;
		const world = times(above, localOf(nodes[index]));
		worlds.set(index, world);
		for (const child of nodes[index].children ?? []) walk(child, world);
	};
	for (const root of scenes?.[scene ?? 0]?.nodes ?? []) walk(root, IDENTITY);
	return worlds;
}

/** The space all of the model takes, in the file's units; null when it shows nothing. */
export function spaceOf(glb: Uint8Array, jsonEnd: number, json: Gltf, worlds: ReadonlyMap<number, Matrix>): { from: Vec3; to: Vec3 } | null {
	const from: Vec3 = [Infinity, Infinity, Infinity], to: Vec3 = [-Infinity, -Infinity, -Infinity];
	for (const [index, world] of worlds) {
		const { mesh, skin } = json.nodes![index];
		if (mesh === undefined) continue;
		// What hangs on bones stands where they put it.
		const first = skin === undefined ? undefined : json.skins?.[skin], own = first ? skinned(glb, jsonEnd, json, first, worlds) : world;
		for (const primitive of json.meshes?.[mesh]?.primitives ?? []) {
			const { min, max } = json.accessors?.[primitive.attributes?.POSITION ?? -1] ?? {};
			if (min && max && own) for (let corner = 0; corner < 8; corner++) at(own, [0, 1, 2].map((i) => (corner >> i & 1 ? max : min)[i]) as Vec3).forEach((value, axis) => { from[axis] = Math.min(from[axis], value); to[axis] = Math.max(to[axis], value); });
		}
	}
	return Number.isFinite(from[1]) ? { from, to } : null;
}

/** What a clip needs to know of a file to put it somewhere: the box around it, and where its one top node is, how it is turned and what it is called. */
export function readStanding(glb: Uint8Array): { box: { from: Vec3; to: Vec3 } | null; top: { place: Vec3; turned: Matrix; name?: string }; /** It has bones. */ bones: boolean } {
	const { from, to } = glbJsonRange(glb), json = JSON.parse(new TextDecoder().decode(glb.subarray(from, to))) as Gltf, worlds = worldsOf(json), roots = json.scenes?.[json.scene ?? 0]?.nodes ?? [];
	const only = roots.length === 1 ? worlds.get(roots[0]) : undefined;
	return { box: spaceOf(glb, to, json, worlds), top: only ? { place: placeOf(only), turned: unplaced(only), name: json.nodes?.[roots[0]].name } : { place: [0, 0, 0], turned: IDENTITY }, bones: !!json.skins?.length };
}

const middle = (a?: Vec3, b?: Vec3): Vec3 | undefined => (a && b ? (a.map((value, i) => (value + b[i]) / 2) as Vec3) : a ?? b);

/** Where a skinned mesh stands before any bone moved: as its first bone has it, or the one at `nth`. */
export function skinned(glb: Uint8Array, jsonEnd: number, json: Gltf, skin: { joints: number[]; inverseBindMatrices?: number }, worlds: ReadonlyMap<number, Matrix>, nth = 0): Matrix | null {
	const bone = worlds.get(skin.joints[nth]), accessor = json.accessors?.[skin.inverseBindMatrices ?? -1] as { bufferView?: number; byteOffset?: number } | undefined;
	if (!bone) return null;
	if (!accessor) return bone;
	const view = json.bufferViews?.[accessor.bufferView ?? -1];
	if (!view || !isPlain(json, view)) return null;
	const start = glb.byteOffset + jsonEnd + 8 + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0) + nth * 64, data = new DataView(glb.buffer);
	return start + 64 <= glb.byteOffset + glb.length ? times(bone, Array.from({ length: 16 }, (_, i) => data.getFloat32(start + i * 4, true))) : null;
}

/** The file with other JSON, and with things made by code behind its own data. */
function joined(glb: Uint8Array, jsonEnd: number, json: Gltf, props: readonly PropName[], add: (node: Node) => void): Uint8Array {
	const data = glb.subarray(Math.min(glb.length, jsonEnd + 8));
	if (!props.length) return glbOf(json, data);
	const file = new GlbWriter(), accessors = (json.accessors ??= []), views = (json.bufferViews ??= []), materials = (json.materials ??= []), meshes = (json.meshes ??= []);
	const accessor = accessors.length, view = views.length;
	for (const name of props) {
		const { primitives, colors } = propPrimitives(file, name, materials.length);
		materials.push(...colors);
		meshes.push({ name, primitives: primitives.map((each) => ({ ...each, indices: each.indices + accessor, attributes: Object.fromEntries(Object.entries(each.attributes).map(([key, value]) => [key, value + accessor])) })) });
		add({ name, mesh: meshes.length - 1 });
	}
	const more = file.data(), start = Math.ceil(data.length / 4) * 4, all = new Uint8Array(start + more.data.length);
	all.set(data);
	all.set(more.data, start);
	accessors.push(...file.accessors.map((each) => ({ ...each, bufferView: (each.bufferView as number) + view })));
	views.push(...more.views.map((each) => ({ ...each, byteOffset: each.byteOffset + start })));
	if (json.buffers?.length) json.buffers[0].byteLength = all.length; else json.buffers = [{ byteLength: all.length }];
	return glbOf(json, all);
}
