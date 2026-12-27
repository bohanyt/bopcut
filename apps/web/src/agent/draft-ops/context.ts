// What an op handler of a draft reads and changes: computeAgentDraft (agent/draft) builds one context
// per draft and passes it to the handlers in this folder. Everything an op changes goes through it,
// so a failed op is still undone by restoring the scene list, touched and finish lists.
import type { FrameRate } from "opencut-wasm";
import type { SourceWord } from "@/media/words";
import type { Bookmark, SceneTracks, TScene } from "@/timeline";
import type { DraftOp, DraftTrackRef, Piece, Touched } from "../draft";
import type { AgentElement, LoadedMedia } from "../elements";
import type { ElementHit } from "../scene-graph";
import type { ElementRecord } from "../stale";
import type { ParamValues } from "@/params";
import type { FollowedClip } from "@/reframe/follow-trace";
import type { OwnTemplateOf } from "../own-templates";
import type { PointSeen } from "../point-follow-prep";
import type { ShotPlan } from "../split-shots-prep";
import type { CoverParts } from "../cover-prep";
import type { CaptionsPrep } from "./captions";
import type { TypingSounds } from "./typing-sound";
import type { LinedRecording } from "@/multicam/line-up-answer";

/** The draft op with this `op` name. */
export type OpOf<K extends DraftOp["op"]> = Extract<DraftOp, { op: K }>;

export type DraftContext = {
	readonly rootSceneId: string;
	readonly canvas: { width: number; height: number };
	readonly fps: FrameRate;
	readonly ripple: boolean;
	/** Element state at the draft's `basedOn` snapshot, and the timeline before the draft: for stale checks. */
	readonly base: ReadonlyMap<string, ElementRecord> | undefined;
	readonly now: ReadonlyMap<string, ElementRecord> | undefined;
	readonly mediaFor: (e: AgentElement) => LoadedMedia | undefined;
	readonly sizeOf: ((mediaId: string) => { width: number; height: number } | undefined) | undefined;
	/** Whether a project media file is a 3D model. */
	readonly isModel: (mediaId: string) => boolean;
	/** What a media file of the project is (see templateMediaType); undefined when it has none with that id. */
	readonly mediaType: (mediaId: string) => string | undefined;
	/** How high the ground under a model with these settings is, in its units, where the model is loaded (the editor). */
	readonly groundUnder: ((mediaId: string, params: ParamValues) => number | undefined) | undefined;
	/** What following the face of a `face-follow` op found before the draft ran (why not, as a message). */
	readonly followOf: ((op: DraftOp) => FollowedClip[] | string | undefined) | undefined;
	/** Where the point of a `follow-point` op was found before the draft ran (why not, as a message). */
	readonly pointOf: ((op: DraftOp) => PointSeen | string | undefined) | undefined;
	/** Where a `split-shots` op's clip changes shot, found before the draft ran (why not, as a message). */
	readonly shotsOf: ((op: DraftOp) => ShotPlan | string | undefined) | undefined;
	/** The frame and cut-out subject of a `cover` op, made before the draft ran (why not, as a message). */
	readonly coverOf: ((op: DraftOp) => CoverParts | string | undefined) | undefined;
	/** The text preset and the glossary for a `captions` op, read before the draft ran (why not, as a message). */
	readonly captionsOf?: (op: DraftOp) => CaptionsPrep | string | undefined;
	/** The sounds for `typing-sound` ops, where they are made (the editor). */
	readonly typing?: TypingSounds;
	/** How the recordings of a `line-up` or `multicam` op line up, compared before the draft ran (why not, as a message). */
	readonly lineUpOf: ((op: DraftOp) => LinedRecording[] | string | undefined) | undefined;
	/** One of the person's own templates, read before the draft ran. */
	readonly templateOf: OwnTemplateOf | undefined;
	/** Whether a project media file has sound. */
	readonly hasSound: (mediaId: string) => boolean;
	/** The scenes as they were before the draft: what a picture of the timeline showed. */
	readonly before: TScene[];
	/** The scenes as the draft has changed them so far. */
	list: TScene[];
	/** The current op keeps what the person changed (`onConflict: "keep"`). */
	readonly keep: boolean;
	/** The fields the person changed on an element since `basedOn`, without those an earlier op took back. */
	readonly changedByPerson: (hit: Pick<ElementHit, "sceneId" | "element">) => string[];
	/** The op took these fields of an element back from the person (`take`): later ops can change them. */
	readonly release: (elementId: string, fields: readonly string[]) => void;
	/** Elements the draft changed, for the selection and the checks after each op. */
	readonly touched: Touched[];
	/** Clips an op cut beyond `touched`, and where a new piece was split off: for its cut warnings only. */
	readonly pieces: Piece[];
	/** Run once the draft is complete (result addresses against the final scenes). */
	readonly finish: (() => void)[];
	/** Words set by `words` ops of this draft; null: removed by an `audio-track` op. */
	readonly draftWords: Map<string, SourceWord[] | null>;
	readonly sceneOf: (sceneId: string) => TScene;
	readonly replace: (scene: TScene) => void;
	/** Edits one scene's tracks; plain edits ripple like a timeline edit when ripple editing is on. */
	readonly editTracks: <T>(sceneId: string, edit: (tracks: SceneTracks) => T, options?: { noRipple?: boolean }) => T;
	/** The element a match names; a locked clip (or one on a locked track) is refused. */
	readonly find: (match: unknown) => ElementHit;
	readonly address: (result: any, key: string, sceneId: string, elementId: string) => void;
	readonly addresses: (result: any, key: string, refs: Touched[]) => void;
	readonly bookmarksOfRoot: () => Bookmark[];
	readonly setRootBookmarks: (bookmarks: Bookmark[]) => void;
	readonly findNote: (note: { id: string; sceneId?: string }) => { scene: TScene; index: number };
	readonly add: (track: DraftTrackRef | undefined, element: AgentElement, result: any) => void;
	/** Spoken words of a project media file: from this draft's `words` ops, else as stored. */
	readonly wordsFor: (mediaId: unknown) => SourceWord[] | undefined;
	/** What the script says a take without words says, at guessed times (see revoice/script-words). */
	readonly scriptWordsOf?: (mediaId: string) => readonly SourceWord[] | undefined;
	/** Runs another op as part of this one (a motion runs as a `set`). */
	readonly run: (op: DraftOp, result: any) => void;
};
