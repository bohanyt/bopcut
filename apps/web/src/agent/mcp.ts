import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { EXPORT_BITRATE_MAX, EXPORT_BITRATE_MIN, EXPORT_FORMAT_VALUES, EXPORT_QUALITY_VALUES, EXPORT_SIZE_MAX, EXPORT_SIZE_MIN } from "@/export";
import { EXPORT_LOUDNESS_MAX, EXPORT_LOUDNESS_MIN } from "@/media/loudness-meter";
import { DEFAULT_GIF_OPTIONS, GIF_COLOR_MODES, GIF_FPS_MAX, GIF_FPS_MIN, GIF_WIDTH_MAX, GIF_WIDTH_MIN } from "@/export/gif";
import { dataRoot } from "@/services/storage/server/files";
import { readProjectSummary } from "@/services/storage/server/projects";
import { readArchivedProjectIds } from "@/services/storage/server/archive";
import { handleCli } from "./cli-api";
import { launchBrowser } from "./hidden-browser";
import { afterDraft, type DraftContext, draftResult, MAX_DRAFT_OPS, MAX_DRAFT_WAIT_SECONDS, submitDraft } from "./mcp-drafts";
import { actJob, cancelJob, exportVideo, getFileWords, getWords, readLink, importBundleJob, type JobAnswer, type JobContext, jobStatus, makeVoice, MAX_JOB_WAIT_SECONDS, makeAnimationJob, makeStoryJob, renderFrames, separateVoice, reduceNoise, cutOutCharacter, cutOutSubject, upscaleClip, removeArea, reverseClip, stabilizeClip, imageTo3d, rigModel, convertVideoJob, joinRecordingJob, updateProjectJob } from "./mcp-jobs";
import { openHiddenEditor } from "./hidden-editor";
import { REMOVE_FILLS } from "@/editing/remove-area-fill";
import { applyPendingDraftOnServer } from "./server-draft";
import { isForeignOrigin } from "./origin";
import { readJsonLimited, TOO_LARGE } from "./request-body";
import { lookAtMedia, MAX_LOOK, parseLook } from "./look-media-server";
import { MAX_FRAMES } from "./render-input";
import { MAX_VOICE_TEXT, voiceTool } from "./voice";
import { DEFAULT_VOICE, HOSTED_VOICES, MAX_VOICE_SPEED, MAX_VOICE_STYLE, MIN_VOICE_SPEED } from "./voice-options";
import { applyTimelineOps, MAX_MCP_OPS, readChanges, readTimeline } from "./mcp-ops";
import { mcpOutcome, noteMcpCall, noteMcpClient } from "./mcp-presence";
import { projectBrief } from "./brief-server";
import { saveTakes, TakeFilesError } from "@/recording/take-files-server";
import { EDITOR_TARGETS, isEditorTarget } from "@/export/editor-targets";
import { addAgentSources, BriefFullError, BriefSourcesError } from "@/brief/brief-store-server";
import { MAX_CANDIDATES } from "@/candidates/candidates";
import { proposeCandidates, readCandidates } from "@/candidates/candidates-server";
import { MAX_PROPOSED } from "@/candidates/moments";
import { listMoments, proposeMoments } from "@/candidates/moments-server";
import { findMedia, FOUND_TYPES, MAX_RESULTS } from "@/candidates/find-media";
import { MAX_SCRIPT_BYTES, readProjectScript, writeProjectScript } from "./script-server";
import { duplicateCodesError, scriptLines } from "./script-lines";
import { readAngles } from "./angles-server";
import { listTemplates, TEMPLATE_GROUPS } from "@/templates/catalog";
import { listOwnTemplates } from "@/templates/template-files";
import { listMixes } from "./mixes-server";
import { projectVersions, saveProjectVersion } from "./versions-server";
import { glossarySummary, readGlossary, writeGlossary } from "@/transcription/glossary-server";
import { MAX_GLOSSARY_BYTES } from "@/transcription/glossary";
import { guideText } from "./guide";
import { liveSyncEnabled } from "@/sync/op-log-server";
import { emptyTimelineNote, mixStatus } from "./mix-status-server";
import { clipsNamed, shortDraftResult, shortStatus } from "./short-answers";
import { readDefaultPreset, readPresets } from "@/text/preset-files";
import { ACTING_LINES } from "./acting/check-timeline";
import { HAND_NAMES } from "./acting/hands";
import { MOVE_JOINTS } from "./acting/moves";
import { CHECK_LINES, checkProject } from "./check-server";
import { LOST_LINES } from "./covered-sounds";
import { PROJECT_MODES } from "@/project/types";
import { HAIR_STYLES, LOOK_FIELDS, PATTERNS, SKIN_TONES, SLEEVES } from "@/model3d/draw-skin";
import { JOINT_NAMES } from "@/model3d/own-character";
import { FRONT_NAMES, GRIPS } from "@/model3d/own-thing";
import { makeBuilding } from "./building";
import { makeCharacter } from "./character";
import { createProject, SHAPES } from "./new-project";
import { FEELING_NAMES } from "./acting/faces";
import { ACTIONS, FACES, NARRATOR } from "./acting/script";
import { LIGHT_NAMES } from "./acting/lights";
import { ANGLES, LENSES, MOVES, SHOTS, VIAS } from "./acting/shots";
import { PLACE_NAMES, placeOf, SKY_NAMES } from "@/model3d/blocky-place";
import { PROPS } from "@/model3d/blocky-props";

/**
 * A Model Context Protocol server over Streamable HTTP, stateless with JSON answers (no event
 * stream). The tools reuse the agent CLI handlers, so their checks and messages are the same.
 */

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
export const SERVER_INFO = { name: "bopcut", title: "bopcut video editor", version: "0.1.0" };
export const INSTRUCTIONS = "Tools for a local bopcut editor. Start a project's work with get_brief: what the person wants to make, its sources, pipeline, script and preferences, and the next step. " +
	"guide says in a few lines how to do a job (an animation, a short from a long recording, captions, music) and what each draft op takes, with an example. " +
	"No project yet? create_project. Then list projects, read a project's status, notes, " +
	"selection and timeline transcript, and plan dead-air cuts. A recording without words gets them with get_words. Times are seconds on the root timeline. " +
	"Change a project with submit_draft: its ops apply in the open editor (or a hidden one when no tab is open) as one Undo step, which the person can undo. " +
	"Put the snapshot's syncedAt from get_status in basedOn, so ops on clips the person changed since are refused. " +
	"look_at_media shows files before you place them. Look at the result with get_frames and export it with export_video; both run as jobs that get_job follows. " +
	"make_voice, when the editor has a text-to-speech command, speaks narration for a draft, separate_voice splits a recording's voice from its music or background, " +
	"reduce_noise takes steady noise (hiss, hum, fans, room tone) out of a recording, " +
	"cut_out_character cuts an anime character or a VTuber out of a normal recording, " +
	"cut_out_subject, when it has a subject cutout command, cuts a person out of a video so text can go behind them, " +
	"upscale_clip, when it has an upscaling command, makes a low-resolution video or picture larger, " +
	"remove_area takes a still logo or timestamp out of a video or picture, reverse_clip writes a video's range backwards, stabilize_clip steadies shaky footage, " +
	"image_to_3d, when it has an image to 3D command, makes a 3D model of a picture to go on the timeline as a 3D clip, " +
	"make_story makes a whole narrated video from its script, make_animation makes a whole blocky (Minecraft-style) animation from names of characters, places, gestures and shots, act makes characters act that are in a 3D scene of the timeline already, make_character one character for your own 3D scene, make_building a building saved in Minecraft as its set (make_animation takes its file as a place), " +
	"and rig_model, when it has a rigging command, gives a 3D model without bones a skeleton to pose and keyframe. " +
	"convert_video converts a video the browser cannot play (an NDI recording, ProRes, HEVC) before a draft adds it, and join_recording joins a recording split into many files.";
const LIVE_INSTRUCTIONS = " With live sync on the server, apply_ops changes the stored timeline with small ops (each carries the value it replaces, from read_timeline); " +
	"they reach every open tab at once, and read_changes says what changed since a seq.";

type JsonRpcId = string | number | null;
type JsonRpcMessage = { jsonrpc?: unknown; id?: JsonRpcId; method?: unknown; params?: unknown };
type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: "image/jpeg" };
type ToolResult = { content: Content[]; structuredContent?: Record<string, unknown>; isError?: boolean };
type Args = Record<string, unknown>;

const projectId = { type: "string", description: "Project ID from list_projects." };
const detail = { type: "string", enum: ["short", "full"], description: "short (default) or full." };
const draftDetail = { ...detail, description: "short (default): how many ops applied, the ones that failed and why, and warnings. full: each op's result." };
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
/** Clients ask the person before a tool that changes a project. Draft assets can come from links. */
const changesProject = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };
/** What people do in a 3D scene, in one made from names (make_animation) and in one that is there (act). */
const ACTING = {
	actions: { type: "array", items: { type: "object", additionalProperties: false, required: ["who", "do"], properties: {
		who: { type: "string" }, do: { type: "string", description: `One of ${ACTIONS.join(", ")}, or a name from moves. offer holds out what they hold, and it stays there until somebody takes it; check reads it; show turns its front to somebody or the viewer. The other person looks and leans in by themselves.` },
		side: { type: "string", enum: ["left", "right"], description: "The arm of a gesture, their own left or right. One gesture with each arm can go on at once." }, strength: { type: "number", minimum: 0.2, maximum: 2, description: "Of a gesture: 0.5 small, 1 as it is, 1.6 overdone." }, speed: { type: "number", minimum: 0.25, maximum: 3, description: "Of a gesture." },
		at: { type: "string", description: "offer, give, take, tap, insert, show, look, lean-in, point, hit (a person only): a person, a thing somebody holds (Phone), one of your things that stands there, one part of it by its name in the GLB (Machine.Slot; a wrong name gets you the list), or for look a spot or camera. Left out: the only other person; of show, the viewer." }, when: { type: ["number", "string"] }, until: { type: ["number", "string"] },
		to: { type: "string", description: "walk, run: the spot." }, faces: { type: "string" }, what: { type: "string", description: "take-out: as in holds; what they put into a machine comes out of it again." }, tries: { type: "integer", minimum: 1, maximum: 4, description: "insert: 2 and more, it sticks first." }, back: { type: "boolean", description: "show: its back too, then its front again." },
		text: { type: "string", maxLength: 24, description: "hit: a word that is read over whoever is hit from the frame it lands on, such as BAM." }, sound: { type: "string", description: "hit: a sound file (find_media type audio) that starts on that frame." },
		face: { type: ["string", "object"], description: `What the face says from then on: ${FEELING_NAMES.join(", ")}, or a mouth of their model (Mouth_Grin: Grin). Or piece by piece: {feeling, eyes, eyeR, eyeL, brows, browR, browL, mouth, extra, look: [right, up] -1 to 1}, such as {"eyeR": "angry", "eyeL": "closed", "mouth": "open"}; R and L are their own sides, a wrong name gets you the list. With any action, or do: feel for the face alone. angry, shocked, laugh and such bring their own.` },
		hand: { type: "string", enum: [...HAND_NAMES], description: "What the fingers of the arm it uses do meanwhile (of an action without arms, the right hand), such as hold-up with thumbs-up. Left out, they fit the action and what is held." },
	} } },
	things: { type: "array", description: "3D models of your own (GLB, standing upright, front to +z) that somebody holds or that stand in a scene. Each is there once; use its name wherever a thing is asked for.", items: { type: "object", additionalProperties: false, required: ["name", "model"], properties: {
		name: { type: "string", description: "One word, such as Receipt." }, model: { type: "string", description: "A GLB under the agent files folder (find_media type model), or a media name of the project." },
		size: { type: "number", description: "How long its longest side is. A person is 1.9 tall, a phone 0.38. Left out: as in the file when that fits." },
		states: { type: "object", description: "Other looks of it, by a name of yours: {\"broken\": {\"hide\": [\"Roof\"], \"show\": [\"Smoke\"]}} by the names of its parts (a part some state shows is not seen until then), or {\"broken\": {\"model\": \"car-broken.glb\"}}. A scene asks for one in its things: {what, state, from}.", additionalProperties: { type: "object", additionalProperties: false, properties: { model: { type: "string" }, hide: { type: "array", items: { type: "string" } }, show: { type: "array", items: { type: "string" } } } } },
		grip: { type: "string", enum: Object.keys(GRIPS), description: `Only when its shape does not say it: ${Object.entries(GRIPS).map(([name, how]) => `${name} (${how})`).join(", ")}.` },
		at: { type: "number", minimum: 0, maximum: 1, description: "How far up from its foot it is held." },
		front: { type: "string", enum: [...FRONT_NAMES], description: "Which side of the file is its front, when that is not +z." },
	} } },
	moves: { type: "array", description: "Poses and movements of your own, asked for by name with do. Kept for every project once given.", items: { type: "object", additionalProperties: false, required: ["name"], properties: {
		name: { type: "string", description: "Small letters, such as proud." }, pose: { type: "object", description: `Joints with [x, y, z] in degrees, such as {"ArmR": [-90, 0, 0]}: below 0 x brings an arm or leg forward, z opens the right arm. Joints: ${MOVE_JOINTS.join(", ")}.` },
		keys: { type: "array", items: { type: "object" }, description: "Or a movement: [{at: 0, ArmR: …}, {at: 0.4, ArmR: …}], at in seconds." },
		from: { type: "object", additionalProperties: false, required: ["who", "at"], description: "Or taken from a character on a timeline, such as one the person posed by hand.", properties: { who: { type: "string", description: "The name of its clip." }, at: { type: "number", description: "Seconds on the timeline." }, to: { type: "number", description: "For a movement: its end." }, projectId: { type: "string", description: "Left out: this project." } } },
		stays: { type: "boolean", description: "Stays until another gesture (a pose does)." }, repeat: { type: "boolean", description: "Again and again until its until." },
	} } },
	alive: { type: "number", minimum: 0, maximum: 2, description: "How much everybody moves by themselves: weight from leg to leg, breath, blinks, a body that leads its hands. Default 1; 0 for statues, 1.5 for restless people." },
};
/** Which part of a picture is seen. */
const FRAMING = {
	crop: { type: "object", description: "Percent of the picture to take off a side, of top, bottom, left, right. What is left fills the frame. Subtitles in it: {\"bottom\": 20}, then look whether they are gone." },
	at: { type: "array", items: { type: "number" }, description: "[x, y] in percent of the picture: the spot to keep in the middle." },
	whole: { type: "boolean", description: "true: all of the picture, with bars beside it." },
};
/** Renders write new files into the workspace and leave the project as it is. */
const writesFiles = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const jobId = { type: "string", description: "The jobId that export_video, get_frames, get_words, make_voice, separate_voice, reduce_noise, cut_out_subject, cut_out_character, upscale_clip, remove_area, reverse_clip, stabilize_clip, image_to_3d, rig_model, convert_video, join_recording, make_animation, make_story or act returned." };
/** Pictures for a client to look at: smaller than a full frame unless asked for. */
const MCP_FRAME_WIDTH = 960;
/** And a part of one, which is enlarged anyway. */
const MCP_AREA_WIDTH = 512;

export const MCP_TOOLS = [
	{
		name: "guide", title: "How to",
		description: "A few lines on how to do something here: without topic, the jobs, ops and lists there are; a job (animation, short-from-stream, edit-talk, captions, title, put-on, music, narrated, notes, check-export) gives its steps with the tools to call; " +
			"an op (cut, add, set, captions, …) what it does, its fields and an example to send to submit_draft; a list (element, effects, transitions, animations, masks) the names you can use. Answers plain text.",
		inputSchema: { type: "object", additionalProperties: false, properties: {
			topic: { type: "string", maxLength: 80, description: "A job, an op or a list, such as short-from-stream, cut or effects; op: or job: in front picks one of two with the same name." },
		} },
		annotations: readOnly,
	},
	{
		name: "list_projects", title: "List projects",
		description: "Projects saved in this editor, newest first, with their IDs, names and last change. A project's mode (editing, creating or generating) says what it is for; archived projects (hidden from the home page's list) have archived: true.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "create_project", title: "Make an empty project",
		description: "Makes a new, empty project and answers its projectId, for the other tools. Fill it with submit_draft.",
		inputSchema: { type: "object", additionalProperties: false, required: ["name"], properties: {
			name: { type: "string", minLength: 1, maxLength: 200 },
			shape: { type: "string", enum: ["tall", "wide", "square"], description: "tall for a short (1080 × 1920), wide (1920 × 1080, the default) or square (1080 × 1080)." },
			width: { type: "integer", minimum: 16, maximum: 8192, description: "Another size, with height, in place of shape." },
			height: { type: "integer", minimum: 16, maximum: 8192 },
			fps: { type: "number", minimum: 1, maximum: 240, description: "Default 30." },
			mode: { type: "string", enum: [...PROJECT_MODES], description: "What the project is for; leave it out when unsure." },
		} },
		annotations: writesFiles,
	},
	{
		name: "get_brief", title: "Read the brief",
		description: "Call this first for a project: what the person wants to make and its sources (links, files, documents, notes), the project's pipeline (editing, creating, generating), the script, how many notes are open, the person's preferences, the edits they keep making to agent-made clips (ruleCandidates), and the next step for the pipeline. The editor shows the person that you are working on the project.",
		inputSchema: { type: "object", properties: { projectId }, required: ["projectId"], additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "add_to_brief", title: "Add to the brief",
		description: "Adds sources you found, or questions for the person, to the project's Brief. They show in the editor's Brief tab as yours. Each source: {kind: link | file | document | note, value, note?}: a file is a media name in the project or a path; put a question in a note. New sources stop at 200: an addition past that is refused whole.",
		inputSchema: { type: "object", properties: {
			projectId,
			sources: { type: "array", minItems: 1, maxItems: 50, items: { type: "object", properties: { kind: { type: "string", enum: ["link", "file", "document", "note"] }, value: { type: "string" }, note: { type: "string" } }, required: ["kind", "value"] } },
		}, required: ["projectId", "sources"], additionalProperties: false },
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
	},
	{
		name: "propose_candidates", title: "Propose footage candidates",
		description: "Shows the person a few files you found for one moment (a goal: a script line, a highlight) as cards in the editor's Candidates tab, each with why it fits, so they pick instead of searching. " +
			"A pick places that file at target.start (a later pick swaps it); they can also reject cards. Read their choices with list_candidates, then propose better ones under the same goalId, which replaces that goal's cards (a card they rejected stays rejected). " +
			`Each item: {title, path: a file under AGENT_FILES_ROOT (a fetched section, a found image), why?, start? and end? in the file's seconds, type? (video, image or audio; by default from the extension), momentId? (shared by cards of one moment that open at different points)}. 1 to ${MAX_CANDIDATES} items. ` +
			`Or moments of a recording that is already in the project: pass media instead of goalId, label and target, and 1 to ${MAX_PROPOSED} items {title, start, end, why?} in the recording's seconds. Start where the situation is set up and end right after the payoff, on whole words (read_transcript). The person plays, adds or rejects them in Find moments; new ones replace those still waiting, and one like a passage they rejected, kept or added is not shown again (its state in the answer says so).`,
		inputSchema: { type: "object", additionalProperties: false, required: ["projectId", "items"], properties: {
			projectId,
			media: { type: "string", description: "For moments: the name or ID of a recording in the project." },
			goalId: { type: "string", pattern: "^[\\w-]{1,64}$", description: "Your id for the moment, such as A03 or hook." },
			label: { type: "string", description: "What the moment is, for the person." },
			target: { type: "object", required: ["start"], additionalProperties: false, properties: {
				start: { type: "number", minimum: 0, description: "Root timeline seconds where the pick goes." },
				duration: { type: "number", exclusiveMinimum: 0, description: "How long the pick plays. By default its range; an image's is 5 seconds." },
				track: { type: "string", description: "The name of the track the pick goes on. By default a track with room." },
				replaces: { type: "string", description: "The agent id of a placeholder the first pick takes the place of, such as todo-A03 from assemble's targets." },
			} },
			items: { type: "array", minItems: 1, maxItems: MAX_PROPOSED, description: `At most ${MAX_CANDIDATES} files for a goal, or ${MAX_PROPOSED} moments.`, items: { type: "object", required: ["title"], properties: {
				title: { type: "string" }, path: { type: "string" }, why: { type: "string" },
				start: { type: "number", minimum: 0 }, end: { type: "number", exclusiveMinimum: 0 },
				type: { type: "string", enum: ["video", "image", "audio"] }, momentId: { type: "string" },
			} } },
		} },
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
	},
	{
		name: "list_candidates", title: "Read footage candidates",
		description: "Your candidates per goal, the ones the person rejected, and their decisions oldest first (pick, reject, restore): learn what they like and propose better. A goal's pick is on the timeline with agentId candidate-<goalId>. With media, only the moments of that recording, each with its state (waiting, rejected, kept by the person, added with the part they used).",
		inputSchema: { type: "object", properties: { projectId, media: { type: "string", description: "The name or ID of a recording in the project." } }, required: ["projectId"], additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "find_media", title: "Find media files",
		description: "Finds video, image, audio, 3D model (.glb, .fbx, …), building (.litematic, .schem, .nbt, for make_building) and LUT (.cube) files under AGENT_FILES_ROOT (the person's footage folder, fetched sections, music, sound effects) whose path has words starting with the query's words: the file name and its folders, so a folder name works as a tag. " +
			"Best first: more of the query's words, then words in the file name, then the newest; without a query, the newest files. Each result has the path to use in propose_candidates, drafts and assemble plans, its type, size, modified time, " +
			"for video and audio its length in seconds (a video also its width and height), and for a model its parts, animations, acts (a character: give its path as skin to make_animation) and what the .json beside it says (name, about, tags; also searched). found is how many files matched; when none did, others are the files there are; truncated means the folder holds more media than one search looks at, so narrow it with folder. Next: look_at_media shows the pictures and videos you found, before you place any.",
		inputSchema: { type: "object", additionalProperties: false, properties: {
			query: { type: "string", description: "Words to find, such as crowd night or whoosh." },
			type: { type: "string", enum: FOUND_TYPES },
			folder: { type: "string", description: "Search only this folder under AGENT_FILES_ROOT." },
			limit: { type: "integer", minimum: 1, maximum: MAX_RESULTS, description: "How many results (default 20)." },
		} },
		annotations: readOnly,
	},
	{
		name: "look_at_media", title: "Look at files",
		description: "Shows pictures and moments of videos beside each other in one JPEG, before you place them: each with a number, its name and its real size. " +
			"Choose between files with it, and with grid read where something is in a picture: a face, a hand, an empty spot. " +
			"The lines are in fractions from the top left, 0 to 1, as point, seen and area are given; for an exact spot, one file with area around it. " +
			"A see-through file lies on a plain ground, and drawn says which part of it is filled. Answers file (the sheet), cells (number, file, width, height, and of a video at and seconds, its length) and skipped (what could not be shown, and why).",
		inputSchema: { type: "object", additionalProperties: false, required: ["files"], properties: {
			files: { type: "array", minItems: 1, maxItems: MAX_LOOK, description: `Up to ${MAX_LOOK}: paths from find_media, or with projectId also media names or IDs of the project. For a video, the second: {file, at: 2.5}, or several: at: [1, 4]; left out, its middle.`, items: { anyOf: [
				{ type: "string" },
				{ type: "object", additionalProperties: false, required: ["file"], properties: { file: { type: "string" }, at: { anyOf: [{ type: "number", minimum: 0 }, { type: "array", items: { type: "number", minimum: 0 } }] } } },
			] } },
			grid: { type: "boolean", description: "Guide lines with their fractions of the picture." },
			area: { type: "array", minItems: 4, maxItems: 4, items: { type: "number", minimum: 0, maximum: 1 }, description: "One file: only this part, enlarged: [x, y, width, height] as shares of the picture, from its top left. The lines stay in fractions of the whole picture." },
			projectId: { type: "string", description: "For files that are in this project, by their media name or ID." },
		} },
		annotations: writesFiles,
	},
	{
		name: "get_script", title: "Read the script",
		description: "The project's whole script (get_brief shortens a long one) and its lines, each with its code (A01) when the script uses codes. text is null when the project has no script yet.",
		inputSchema: { type: "object", properties: { projectId }, required: ["projectId"], additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "set_script", title: "Write the script",
		description: "Replaces the project's script with text: coded lines like A01. Text, one per line (headings and notes between them are left out of the lines), or plain lines. Each code once: a script that repeats a code is refused. " +
			"The editor's Script panel shows it, as the person's teleprompter while they record. Show the person the script and ask for an OK before you build on it. Answers how many lines it has.",
		inputSchema: { type: "object", additionalProperties: false, required: ["projectId", "text"], properties: {
			projectId,
			text: { type: "string", minLength: 1, description: `The whole script, at most ${MAX_SCRIPT_BYTES / 1024} KB.` },
		} },
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: "get_glossary", title: "Read the glossary",
		description: "The project's glossary: names, game terms and slang spellings used when words are heard, and the emphasis words captions highlight (*gokil). text is null when the project has none.",
		inputSchema: { type: "object", properties: { projectId }, required: ["projectId"], additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "set_glossary", title: "Write the glossary",
		description: "Replaces the project's glossary with text, one entry per line (# starts a note). A plain line of terms (Budi, GTA VI, gokil) tells speech-to-text how they are spelled; " +
			"a fix (budi, bu di -> Budi) replaces what is heard on the left with the right, in words got from now on and in captions made in the editor or by the captions op. " +
			"A * in front of a term (*gokil) or of a fix's right side (bu di -> *Budi) makes it an emphasis word that captions made by the editor or the captions op, or imported, highlight; a * goes nowhere else. Empty text removes the glossary. " +
			"Answers how many terms, fixes and emphasis words (keywords) it has, and the lines that were left out.",
		inputSchema: { type: "object", additionalProperties: false, required: ["projectId", "text"], properties: {
			projectId,
			text: { type: "string", description: `The whole glossary, at most ${MAX_GLOSSARY_BYTES / 1024} KB.` },
		} },
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: "get_status", title: "Project status",
		description: "The latest timeline of a project, in short: one line per clip with its times, agent ID and the settings that are not at their default, runs of captions or pieces of one recording folded into one line, and the basedOn for drafts. " +
			"from and to show only the clips of a part; ids gives those clips in full; detail full the whole snapshot (large).",
		inputSchema: { type: "object", properties: {
			projectId,
			sceneId: { type: "string", description: "A Mix from list_mixes, such as a 9:16 one (default the timeline open in the editor)." },
			from: { type: "number", minimum: 0, description: "Only clips after this second." },
			to: { type: "number", minimum: 0, description: "Only clips before this second." },
			ids: { type: "array", minItems: 1, maxItems: 50, items: { type: "string" }, description: "Agent IDs or IDs of clips to give in full." },
			detail,
		}, required: ["projectId"], additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "get_notes", title: "Project notes",
		description: "Notes the person left on ranges, clips or areas of the picture, with replies.",
		inputSchema: { type: "object", properties: { projectId }, required: ["projectId"], additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "get_selection", title: "Current selection",
		description: "What the person selected last in the editor (clips, keyframes or a range), optionally only for one project.",
		inputSchema: { type: "object", properties: { projectId }, additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "read_transcript", title: "Read the transcript",
		description: "Stored words of the saved timeline as phrases with timeline and source seconds, or of one media file when media is given. A long answer is cut and names the from to read on with. In a long recording, use find first, then read only the parts around the matches with from and to.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["projectId"],
			properties: {
				projectId, media: { type: "string", description: "A media name or ID for the whole source instead of the timeline." },
				sceneId: { type: "string", description: "A Mix from list_mixes, in the seconds of its own timeline (default the root timeline)." },
				from: { type: "number", minimum: 0, description: "Read from this second on." }, to: { type: "number", minimum: 0, description: "Read up to this second." },
				find: { type: "string", description: "With media: only where these words are said, with the lines around them. Other spellings and near misses are found too." },
				sounds: { type: "boolean", description: "What is heard between the words instead: silence, laughs, and a voice without words (a laugh, a shout, a missed word). Before cutting something funny, so that the reaction stays." },
			},
		},
		annotations: readOnly,
	},
	{
		name: "get_words", title: "Get a recording's words",
		description: "Hears what is said in a video or sound of the project, with the time of each word, and stores the words with it: read_transcript, plan_silence_cuts, plan_clean_takes and captions need them. " +
			"The recording's sound is sent to the speech-to-text service the person chose in Setup; without one, the error says how to set it up. A recording that has words keeps them. " +
			"Runs as a job like export_video (about a minute per hour of recording); its result says how many words there are, not the words. " +
			"With file, a recording that is in no project yet: the answer is what is said in it, with times.",
		inputSchema: {
			type: "object", additionalProperties: false,
			properties: {
				projectId, file: { type: "string", description: "Instead of projectId: a video or sound from find_media." }, from: { type: "number", description: "With file: only from this second of it." }, to: { type: "number" },
				media: { type: "string", description: "The name or ID of the recording in the project (default: the only one with sound)." },
				language: { type: "string", pattern: "^[a-z]{2,3}$", description: "The language spoken, such as id or en (default: the one chosen in Setup, else detected)." },
				again: { type: "boolean", description: "Hear it again although it has words, for example after the glossary or the audio track changed. The new words replace the old." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
	},
	{
		name: "read_link", title: "Read what is said in an online video",
		description: "What is said in an online video, from its captions, or in a live stream that is still running, with times in seconds from its start: to choose the part a draft then adds with an asset {url, start, end}, so only that part is downloaded. " +
			"A running stream has no captions: the part asked for (its last 10 minutes by default) is heard by the speech-to-text service chosen in Setup, at most an hour at once; so is a part of a video without captions. " +
			"Use find first in a long video, then read around the matches with from and to. With chat, the live chat of a stream that is over: where viewers reacted most. Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["url"],
			properties: {
				url: { type: "string", description: "The link of one video or stream." },
				from: { type: "number", minimum: 0, description: "Read from this second on." }, to: { type: "number", minimum: 0, description: "Read up to this second." },
				last: { type: "number", minimum: 1, maximum: 3600, description: "Of a running stream, in place of from and to: its last seconds." },
				find: { type: "string", description: "Only where these words are said, with the lines around them. Other spellings and near misses are found too." },
				language: { type: "string", description: "Language code such as id or en (default: the video's own)." },
				chat: { type: "boolean", description: "Its live chat instead, once the stream is over: the moments most people wrote and what they wrote, or every message between from and to, or with find. Chat reacts some seconds after the moment itself. Minutes for a long busy stream." },
				projectId: { ...projectId, description: "Its glossary helps to spell names in what is heard." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
	},
	{
		name: "analyze_music", title: "Beats and sections of music",
		description: "Beats, bars (every fourth beat, assuming 4/4) and coarse energy sections (intro, build, drop, break, outro, or low/mid/high) of the music on the saved root timeline, or of the named media files. Times are seconds in the file, and under clips, seconds on the timeline for each clip that plays the file, so cuts, transitions and motion hits can go on a beat. bpm is null and beats are empty when there is no steady pulse; a beatStrength under about 0.3 means rough beats.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["projectId"],
			properties: {
				projectId,
				media: { type: "array", items: { type: "string" }, maxItems: 6, description: "Media names or IDs. Without it: every audio file without stored words that a timeline clip plays." },
				sceneId: { type: "string", description: "A Mix from list_mixes: the music on its timeline, with the beats in its seconds (default the root timeline)." },
			},
		},
		annotations: readOnly,
	},
	{
		name: "plan_silence_cuts", title: "Plan dead-air cuts",
		description: "Frame-exact cut ops for pauses and filler sounds, from the stored words. Each source's sound is read for its pauses: they refine the words' edges, and voice no word covers stays out of the cuts (listed under onVoice). Clips with sound but no words block cuts unless their media is ignored. The ops run from the last cut to the first and go into one draft as they are.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["projectId"],
			properties: {
				projectId,
				minGap: { type: "number", minimum: 0.05, maximum: 10, description: "Shortest pause to cut, in seconds (default 0.4)." },
				pad: { type: "number", minimum: 0, maximum: 1, description: "Seconds kept next to each word (default 0.08)." },
				keepFillers: { type: "boolean", description: "Do not cut filler sounds such as eh or umm." },
				keepLead: { type: "boolean", description: "Keep the silence before the first word." },
				tail: { type: "boolean", description: "Also cut the silence after the last word." },
				ignoreMedia: { type: "array", items: { type: "string" }, maxItems: 50, description: "Media names or IDs without words that cuts may run through, such as a music bed." },
				audioCheck: { type: "boolean", description: "Read the sources' sound for pauses and voice (default true); false plans from the words alone, faster." },
				from: { type: "number", minimum: 0, description: "Only cuts after this second of the timeline; a cut over the edge is shortened to it." },
				to: { type: "number", minimum: 0, description: "Only cuts before this second." },
				sceneId: { type: "string", description: "A Mix from list_mixes, such as a 9:16 one, planned on its own timeline (default the root timeline). Send the ops in a draft with the same sceneId." },
			},
		},
		annotations: readOnly,
	},
	{
		name: "save_takes", title: "Save the takes",
		description: "Copies the narration recorded in the editor to takes/<projectId>/ in the workspace: one sound file per script line, named by its code (A01.wav; of several takes of a line, the one on the timeline), and takes.json. " +
			"Answers the same list: each file's lines and text, its length, the parts of it that play (at: seconds of the timeline, from: seconds of the file), and missing, the lines nobody recorded.",
		inputSchema: { type: "object", properties: { projectId }, required: ["projectId"], additionalProperties: false },
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
	},
	{
		name: "save_editor_timeline", title: "Save the timeline for another editor",
		description: "Writes the timeline to exports/ in the workspace as a file Premiere Pro or DaVinci Resolve opens (Final Cut Pro 7 XML), when the person wants to go on there. " +
			"Cuts, tracks, speed, position, size, rotation, opacity, volume, fades and compound clips go along. `left` lists what does not (texts, effects, transitions, 3D): tell the person. " +
			"Captions are saved beside it as .srt. The file points at the project's own media files, so it opens on the computer bopcut runs on.",
		inputSchema: {
			type: "object", required: ["projectId", "for"], additionalProperties: false,
			properties: {
				projectId,
				for: { type: "string", enum: [...EDITOR_TARGETS], description: "The editor that will open it: the two read stereo sound differently." },
				sceneId: { type: "string", description: "A Mix from list_mixes (default the root timeline)." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
	},
	{
		name: "plan_clean_takes", title: "Plan clean takes",
		description: "One clean piece of speech per script line from the project's narration takes (the audio clips with words on the saved timeline, as they are cut now). " +
			"Finds each line's readings, picks the last complete one (or the one `takes` names), cuts a word group said twice in a row to its last reading, and checks the audio for sound no word covers (often a cut-off restart). " +
			"Answers the lines to check by ear and draft ops that lay the clean lines back to back on a new track with captions of the words said, each line brought to a loudness target (-16 LUFS; the editor's master limiter catches the peaks) by its pieces' volume; send them with submit_draft. The takes are not changed. " +
			"Needs the project's script (set_script) and words on the takes. The plan is also written to clean-takes/<projectId>.json in the workspace.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["projectId"],
			properties: {
				projectId,
				gap: { type: "number", minimum: 0, maximum: 10, description: "Seconds between lines on the new track (default 0.3)." },
				track: { type: "string", maxLength: 80, description: "Name of the new track (default Narration)." },
				media: { type: "array", items: { type: "string" }, maxItems: 50, description: "Only clips of these media names or IDs are takes (default every audio clip with words)." },
				takes: { type: "object", maxProperties: 200, additionalProperties: { type: "integer", minimum: 1, maximum: 999 },
					description: "Another reading for some lines, by line code: {\"A03\": 1} uses A03's first reading (counted in time order; a line's `readings` lists them)." },
				noCaptions: { type: "boolean", description: "Leave out the captions." },
				loudness: { type: "number", minimum: -40, maximum: -5, description: "Integrated loudness (LUFS) each line is brought to (default -16)." },
				keepLoudness: { type: "boolean", description: "Keep the takes' own levels: no volume on the clean pieces." },
				breath: { type: "string", enum: ["cut", "keep"], description: "keep: each line starts with the breath right before its first word (quiet sound no word covers; louder sound there, such as a cut-off restart, is never kept). cut (default): each line starts just before its first word." },
				noNotes: { type: "boolean", description: "No timeline notes over the lines to check and at the splices." },
				verify: { type: "boolean", description: "Have speech-to-text hear the clean lines again as they will play (needs a speech-to-text key: the home page's Setup tab) and list words heard twice, words heard on top of what the plan keeps, fillers and kept words not heard." },
			},
		},
		annotations: writesFiles,
	},
	{
		name: "submit_draft", title: "Send a draft",
		description: "Changes a project: the editor applies the ops in order as one Undo step and selects what changed. " +
			"The ops are those of draft.json in the bopcut agent guide (AGENT.md), such as set, delete, add, cut, animate and note; guide {topic: \"op:NAME\"} gives one's fields and an example. " +
			"the ops of plan_silence_cuts go in as they are. With no editor tab of the project open, a hidden editor opens the saved project and applies it there. " +
			"Waits a few seconds for the result; get_draft_result reads it later.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["projectId", "ops"],
			properties: {
				projectId,
				ops: {
					type: "array", minItems: 1, maxItems: MAX_DRAFT_OPS, description: "Draft ops, applied in order.",
					items: { type: "object", required: ["op"], properties: { op: { type: "string" } } },
				},
				label: { type: "string", maxLength: 200, description: "Short name the editor shows when the draft applies, such as Cut dead air." },
				sceneId: { type: "string", description: "The Mix (scene from list_mixes) whose timeline the ops edit; default the one open in the editor. The editor stays on the scene the person has open." },
				basedOn: { type: "string", description: "The syncedAt of the get_status snapshot the ops were planned from. Ops on clips the person changed since are refused." },
				atomic: { type: "boolean", description: "Apply every op or none." },
				onConflict: { type: "string", enum: ["keep", "refuse"], description: "keep: leave the fields the person changed since basedOn and apply the rest." },
				detail: draftDetail,
			},
		},
		annotations: changesProject,
	},
	{
		name: "get_draft_result", title: "Draft result",
		description: "Whether a draft from submit_draft applied and was saved, with the editor's result for each op, or why it is still waiting. " +
			"Waits for the result while the project is open in the editor.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["projectId", "rev"],
			properties: {
				projectId,
				rev: { type: "string", description: "The rev that submit_draft returned." },
				waitSeconds: { type: "number", minimum: 0, maximum: MAX_DRAFT_WAIT_SECONDS, description: "Longest wait for the open editor (default 15)." },
				detail: draftDetail,
			},
		},
		annotations: readOnly,
	},
	{
		name: "export_video", title: "Export the video",
		description: "Renders the root timeline to a video file in the workspace's exports folder, in an open editor tab of the project " +
			"or in a hidden browser. Answers within about 20 s with the file's path, or with a jobId to follow with get_job while it renders.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["projectId"],
			properties: {
				projectId,
				name: { type: "string", maxLength: 80, description: "File name without extension (default: the project name). A name in use gets a number." },
				format: { type: "string", enum: [...EXPORT_FORMAT_VALUES], description: "Default mp4. gif: a looping GIF without sound, made with the editor's FFmpeg; set it with gif, not size, fps, quality, bitrate or loudness. wav: only the sound, for a podcast or another program." },
				start: { type: "number", minimum: 0, description: "Export only a part: from this time on the timeline, in seconds (default: its start)." },
				end: { type: "number", exclusiveMinimum: 0, description: "Up to this time, in seconds (default: its end)." },
				quality: { type: "string", enum: [...EXPORT_QUALITY_VALUES], description: "Default very_high." },
				fps: { type: "number", minimum: 1, maximum: 240, description: "Frame rate (default: the project's)." },
				allowMissing: { type: "boolean", description: "Export even when media files are missing." },
				size: { type: "integer", minimum: EXPORT_SIZE_MIN, maximum: EXPORT_SIZE_MAX, description: "The video's shorter side in pixels: smaller than the canvas for a quick copy, larger (for example 1440 or 2160) for a sharper upload with the same layout (default: the canvas size)." },
				bitrate: { type: "number", minimum: EXPORT_BITRATE_MIN, maximum: EXPORT_BITRATE_MAX, description: "Video bitrate in Mbps (default: from quality, size and frame rate)." },
				loudness: { type: "number", minimum: EXPORT_LOUDNESS_MIN, maximum: EXPORT_LOUDNESS_MAX, description: "Bring the audio to this integrated loudness in LUFS, for example -14 for YouTube and TikTok: measured first (ITU BS.1770), then one gain before the peak limiter. The result's loudness has before, gainDb and after (default: as mixed)." },
				preview: { type: "boolean", description: "A quick review copy: size 540 and quality low, unless they are given." },
				sceneId: { type: "string", description: "The Mix (scene from list_mixes) to export, at its own frame (default: the root timeline of the editor)." },
				pace: { type: "string", enum: ["gentle", "fast"], description: "gentle: pause after each frame so the person's computer stays smooth (up to 2x slower). Default: gentle only while they use the preview." },
				subtitles: { type: "string", enum: ["srt", "vtt"], description: "Also save the captions as a subtitle file beside the video, for YouTube's closed captions (result.subtitles). The result's chapters has the lines `Chapter: Title` notes give, for the description." },
				gif: {
					type: "object", additionalProperties: false,
					description: "With format gif. GIFs grow fast with length: keep them short (a few seconds) and small.",
					properties: {
						width: { type: "integer", minimum: GIF_WIDTH_MIN, maximum: GIF_WIDTH_MAX, description: `Width in pixels, at most the canvas's; the height follows the canvas, and the shorter side is at least 144 (default ${DEFAULT_GIF_OPTIONS.width}).` },
						fps: { type: "integer", minimum: GIF_FPS_MIN, maximum: GIF_FPS_MAX, description: `Frames per second (default ${DEFAULT_GIF_OPTIONS.fps}).` },
						loop: { type: "boolean", description: "Plays again and again (default true), or once." },
						colors: { type: "string", enum: [...GIF_COLOR_MODES], description: "smaller: one palette for the whole GIF, only changed pixels stored (default). better: a palette per frame, for clips whose shots look very different; larger file." },
					},
				},
			},
		},
		annotations: writesFiles,
	},
	{
		name: "get_frames", title: "Look at frames",
		description: "Renders frames of the root timeline (or of another Mix, with sceneId) and returns them as JPEG pictures to look at, with their paths: " +
			"at times in seconds, at the start of clips (elements), or at a note. Pass one of times, elements or noteId. Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["projectId"],
			properties: {
				projectId,
				times: { type: "array", minItems: 1, maxItems: MAX_FRAMES, items: { type: "number", minimum: 0 }, description: "Seconds on the root timeline, or on the Mix named by sceneId." },
				elements: { type: "array", minItems: 1, maxItems: MAX_FRAMES, items: { type: "string" }, description: "Clip IDs or agent IDs from get_status." },
				noteId: { type: "string", description: "A note from get_notes; an area note also gives a crop of its box." },
				sceneId: { type: "string", description: "With times or elements: a Mix from list_mixes, rendered at its own frame instead of the one open in the editor. With noteId: the note's scene, when its ID is shared by copies." },
				width: { type: "integer", minimum: 1, maximum: 4096, description: `Picture width in pixels (default ${MCP_FRAME_WIDTH}, ${MCP_AREA_WIDTH} with area, or the full frame for a png).` },
				area: { type: "array", minItems: 4, maxItems: 4, items: { type: "number", minimum: 0, maximum: 1 }, description: "Only this part, enlarged: [x, y, width, height] as shares of the picture, from its top left. For a hand or a face that is small in it." },
				angles: { type: "boolean", description: "With times or elements: per time one picture with every angle of the multicam clip there, numbered, and a border around the one that shows." },
				format: { type: "string", enum: ["jpeg", "png"], description: "png saves a picture to keep, such as a cover, at full size, and returns only its path (default jpeg, to look at)." },
				transparent: { type: "boolean", description: "With format png: without the canvas background, see-through where no clip is." },
				allowMissing: { type: "boolean", description: "Render even when media files are missing." },
			},
		},
		annotations: writesFiles,
	},
	{
		name: "list_mixes", title: "List the project's mixes",
		description: "The Mixes of a project: its scenes, each one cut of the same media (a 16:9 main cut, a 9:16 Short, another hook), " +
			"with its sceneId, name, frame (canvas, aspect, ownFrame), length in seconds and whether it is open in the editor. " +
			"Make one with the draft op mix, or a cover picture with the op cover; pass a sceneId to submit_draft or export_video to edit or export that Mix.",
		inputSchema: { type: "object", properties: { projectId }, required: ["projectId"], additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "get_angles", title: "Read the multicam clips",
		description: "The multicam clips of a project, in few tokens: per clip match (for the op), angles (names, angle 1 first), sound, cuts [[time, angle], ...] in timeline seconds, and noPicture where an angle was not recorded. " +
			"To change which camera shows, send submit_draft with {op: \"angles\", match, cuts}: the changed list, or the part of it from a time on, with to where it stops.",
		inputSchema: { type: "object", properties: { projectId }, required: ["projectId"], additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "list_presets", title: "List text styles",
		description: "The text styles saved in this editor (presets): each one's name, the settings it gives a text, its in and out animation, and which one new text and captions take (default). " +
			"Use a name as preset in a captions op, a caption, or an add op's text.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "check", title: "Check a part of the timeline",
		description: "Looks a saved timeline over as the Export panel does, without drawing frames: text outside the frame or at its edge, words cut at an edit, flashes of a frame or two, and gaps on Main. It also listens: short sounds that nobody hears, because what plays over them is louder. In 3D scenes with characters also the acting: feet that slide, joints that bend wrong or jump, a thing away from its hand, somebody still as a statue, a face out of the picture or under a text. " +
			`Answers at most ${CHECK_LINES} lines, ${LOST_LINES} on sounds and ${ACTING_LINES} on the acting, each with what fixes it; checks is empty when all is right. A draft's result already has checks for the part it changed: use this for a part the person names, or before exporting.`,
		inputSchema: { type: "object", properties: {
			projectId,
			from: { type: "number", description: "Seconds on the timeline (default 0)." },
			to: { type: "number", description: "Seconds on the timeline (default its end)." },
			sceneId: { type: "string", description: "A Mix from list_mixes (default the root timeline of the editor)." },
		}, required: ["projectId"], additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "list_templates", title: "List the ready-made designs",
		description: "Designs to put in a video and fill in (names, titles, chapters, quotes, numbers, end cards), so titles need not be built by hand. The person's own come first (own: true): prefer those, they are the look they chose. Of the others keep to one family in a video: margin (calm), ticket (vlogs, lists) or slab (loud). " +
			"Per design: id, about (when to use it), len (seconds), min (the shortest with its whole start and end) and fields: \"text 30: Name\" holds about 30 characters at full size, \"picture: Logo\" takes a media id or {path, name}. " +
			"Add one with submit_draft: {op: \"template\", template: id, agent_id, start, duration, fields: {title: \"…\"}}. Change it later with {op: \"set\", match, fields, duration}.",
		inputSchema: { type: "object", properties: { group: { type: "string", enum: [...TEMPLATE_GROUPS], description: "Only this kind, or own: the person's own (default all)." } }, additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "list_versions", title: "List earlier versions",
		description: "The earlier versions kept of a project, the latest first: id, when (at), why (kind: draft is the project before an agent draft, export as it was exported, saved by the person or save_version, restore before another version was restored), label, length in seconds and clips. " +
			"To go back to one, only when the person asked for it, send submit_draft with the op {op: \"restore-version\", id} alone.",
		inputSchema: { type: "object", properties: { projectId }, required: ["projectId"], additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "save_version", title: "Save a version",
		description: "Keeps the project as it is saved now as an earlier version that stays until the person deletes it, for example before a large rework. " +
			"Drafts need none: the project is kept before each one.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["projectId"],
			properties: { projectId, name: { type: "string", maxLength: 200, description: "Short name the person sees in Earlier versions, such as Before the new intro." } },
		},
		annotations: writesFiles,
	},
	{
		name: "read_timeline", title: "Read the timeline",
		description: "The stored timeline with the seq of its last change: scenes, tracks (with their group: overlay, main or audio) and elements with every field. Filter with sceneId, trackIds or elementIds. apply_ops ops need these ids and current values.",
		inputSchema: { type: "object", properties: {
			projectId,
			sceneId: { type: "string" },
			trackIds: { type: "array", items: { type: "string" } },
			elementIds: { type: "array", items: { type: "string" } },
		}, required: ["projectId"], additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "apply_ops", title: "Change the timeline",
		description: "Applies small timeline ops to the stored project at once; every open editor tab shows them. Each op carries the value it replaces: element.set {sceneId, trackId, elementId, field (startTime, duration, trimStart, name, or params.<key>), from, to}, element.add {sceneId, trackId, element, index?}, element.remove {sceneId, trackId, elementId, element}, element.move {sceneId, elementId, fromTrackId, toTrackId}, track.set {sceneId, trackId, field, from, to}. An op whose from no longer matches is refused with the current value; so is a change to a field the person changed on a clip an agent made, unless force is true and the person agreed. Give new elements an agentId. Needs live sync on the server (BOPENCUT_LIVE_SYNC=1); otherwise use submit_draft.",
		inputSchema: { type: "object", properties: {
			projectId,
			ops: { type: "array", maxItems: MAX_MCP_OPS, items: { type: "object" } },
			force: { type: "boolean" },
		}, required: ["projectId", "ops"], additionalProperties: false },
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: "read_changes", title: "What changed",
		description: "The timeline changes after a seq (from read_timeline or apply_ops), in order: each event has its seq, the tab or agent that made it, and its ops. reload: true means the seq is too old; read the timeline again.",
		inputSchema: { type: "object", properties: { projectId, after: { type: "integer", minimum: 0 } }, required: ["projectId", "after"], additionalProperties: false },
		annotations: readOnly,
	},
	{
		name: "make_voice", title: "Make narration",
		description: "Speaks a text with the editor's text-to-speech command (BOPENCUT_TTS) or the Google or OpenRouter key saved in Setup, and saves voice/<name>.wav under the agent files " +
			"folder, with the spoken words' times when they are known. The result's asset goes into a submit_draft add op as it is; " +
			"its words allow cuts by word and captions. Speak one line or section per name, so each can be redone alone. Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["name", "text"],
			properties: {
				name: { type: "string", pattern: "^[\\w-]{1,64}$", description: "File name without extension: 1 to 64 letters, digits, - or _." },
				text: { type: "string", maxLength: MAX_VOICE_TEXT, description: "The words to speak." },
				voice: { type: "string", description: `With a saved key: ${HOSTED_VOICES.map(([name, character]) => `${name} (${character})`).join(", ")}. Default ${DEFAULT_VOICE}. With BOPENCUT_TTS: one the command lists; a wrong one is answered with the list.` },
				style: { type: "string", maxLength: MAX_VOICE_STYLE, description: "Only with a saved key: how it should sound, in words, such as \"excited, a little fast\"." },
				speed: { type: "number", minimum: MIN_VOICE_SPEED, maximum: MAX_VOICE_SPEED, description: "Only with a BOPENCUT_TTS command that takes a speed; 1 is its own." },
				replace: { type: "boolean", description: "Make a name that exists again. The old take stays until the new one is done." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: "separate_voice", title: "Separate the voice",
		description: "Splits the voice from the rest of the sound (game, music, room) in a recording, or a range of it, " +
			"and saves separated/<name>.voice.wav and separated/<name>.background.wav under the agent files folder. Second 0 of both is `start` of the source, " +
			"so a clip that plays the source from trimStart T lines up when start is T. The result's assets go into submit_draft add ops as they are. " +
			"Without a separation model on the server it learns the music where nobody speaks: it needs a project's media with words (get_words), and some music stays under the voice. Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["name"],
			properties: {
				name: { type: "string", pattern: "^[\\w-]{1,64}$", description: "Names both files: 1 to 64 letters, digits, - or _." },
				path: { type: "string", description: "A file under the agent files folder (or pass projectId and media)." },
				projectId: { type: "string", description: "The project whose stored media to separate, with media." },
				media: { type: "string", description: "A media name or ID of the project." },
				start: { type: "number", minimum: 0, description: "Source seconds where the range starts (default 0)." },
				end: { type: "number", minimum: 0, description: "Source seconds where it ends (default: the end of the file)." },
				replace: { type: "boolean", description: "Make a name that exists again. The old files stay until the new ones are done." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: "reduce_noise", title: "Reduce noise",
		description: "Takes steady noise (hiss, hum, fans, room tone) out of a recording, or a range of it, with FFmpeg's own noise reduction, " +
			"and saves denoised/<name>.wav under the agent files folder, as long as the range. Second 0 is `start` of the source, " +
			"so a clip that plays the source from trimStart T lines up when start is T. The noise is learned from the range's quietest half second " +
			"(a pause between words), or from noiseStart-noiseEnd; the answer's `noise` says which stretch, or null when the range had no pause. " +
			"It does not take out music, voices or sudden sounds. strength \"ai\" runs the voice noise reduction command set in " +
			"BOPENCUT_DENOISE_AI instead (a speech model such as DeepFilterNet): it also takes out changing noise, but only keeps voices; " +
			"its answer has noise null and `delay`, the seconds its sound came late (cut off again). The result's asset goes into a submit_draft add op as it is, " +
			"in place of the clip's own sound (turn the clip's volume down or off). Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["name"],
			properties: {
				name: { type: "string", pattern: "^[\\w-]{1,64}$", description: "Names the file: 1 to 64 letters, digits, - or _." },
				path: { type: "string", description: "A file under the agent files folder (or pass projectId and media)." },
				projectId: { type: "string", description: "The project whose stored media to clean, with media." },
				media: { type: "string", description: "A media name or ID of the project." },
				start: { type: "number", minimum: 0, description: "Source seconds where the range starts (default 0)." },
				end: { type: "number", minimum: 0, description: "Source seconds where it ends (default: the end of the file, at most 3 hours)." },
				strength: { type: "string", enum: ["light", "medium", "strong", "ai"], description: "How far the noise goes down: light 6 dB, medium 12 dB (default), strong 20 dB. Strong can make a voice sound thin. ai: the voice model in BOPENCUT_DENOISE_AI, when it is set." },
				noiseStart: { type: "number", minimum: 0, description: "Seconds from the range's start where a stretch of only noise starts, at least 0.1 s long, with noiseEnd." },
				noiseEnd: { type: "number", minimum: 0, description: "Seconds from the range's start where that stretch ends." },
				replace: { type: "boolean", description: "Make a name that exists again. The old file stays until the new one is done." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: "cut_out_character", title: "Cut out a VTuber or anime character",
		description: "Cuts drawn characters (a VTuber, an anime character), or one thing you point at, out of a normal video, a range of it, or a picture, with no green screen, " +
			"and saves cutouts/<name>.webm with a transparent background (a picture: .png) under the agent files folder. The result's asset goes into a submit_draft add op as it is, " +
			"with the clip's timing and transform to stand exactly over it, or anywhere else: before another background, in a 3D scene. Cut out only the seconds you use: every frame goes through a model on the graphics card, " +
			"roughly 10 seconds for each second of video on a good one. A VTuber at the edge of a game is cut out alone, without the game's own drawn characters; pass area to choose yourself, and at to follow one character who moves or stands among others, or anything else: a car, a cup, a pet, a person (roughly 30 seconds for each second of video; its edge is less fine than a drawn character's). The first run downloads the model (176 MB, and 65 MB to follow). Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["name"],
			properties: {
				name: { type: "string", pattern: "^[\\w-]{1,64}$", description: "Names the file: 1 to 64 letters, digits, - or _." },
				path: { type: "string", description: "A video or picture under the agent files folder (or pass projectId and media)." },
				projectId: { type: "string", description: "The project whose stored media to cut out, with media." },
				media: { type: "string", description: "A media name or ID of the project." },
				start: { type: "number", minimum: 0, description: "Source seconds where the range starts (default 0); not for a picture." },
				end: { type: "number", minimum: 0, description: "Source seconds where it ends (at most 5 minutes after start)." },
				area: { type: "object", additionalProperties: false, required: ["x", "y", "width", "height"], description: "Only what is in this part of the picture, in fractions of its width and height from its top left: one of two characters, or one that was missed.",
					properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } } },
				at: { type: "number", minimum: 0, description: "Follows one character or thing: at most 2 minutes, and area is then a close box around all of it at this source second (0 for a picture), and it comes out alone wherever it goes. Choose a moment when all of it shows." },
				replace: { type: "boolean", description: "Make a name that exists again. The old file stays until the new one is done." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: "cut_out_subject", title: "Cut out the subject",
		description: "Cuts the subject (a person) out of a video, a range of it, or a picture, with the editor's subject cutout command (BOPENCUT_CUTOUT), " +
			"and saves cutouts/<name>.webm, a video with a transparent background, under the agent files folder. Second 0 is `start` of the source. A picture becomes cutouts/<name>.png. " +
			"On a track above the clip it was cut from, with the clip's timing and transform, text and graphics on the tracks between the two go behind the subject. " +
			"The result's asset goes into a submit_draft add op as it is. Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["name"],
			properties: {
				name: { type: "string", pattern: "^[\\w-]{1,64}$", description: "Names the file: 1 to 64 letters, digits, - or _." },
				path: { type: "string", description: "A video or picture under the agent files folder (or pass projectId and media)." },
				projectId: { type: "string", description: "The project whose stored media to cut out, with media." },
				media: { type: "string", description: "A media name or ID of the project." },
				start: { type: "number", minimum: 0, description: "Source seconds where the range starts (default 0); not for a picture." },
				end: { type: "number", minimum: 0, description: "Source seconds where it ends (default: the end of the file, at most 30 minutes)." },
				replace: { type: "boolean", description: "Make a name that exists again. The old file stays until the new one is done." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: "upscale_clip", title: "Upscale a video or a picture",
		description: "Makes a low-resolution video, a range of it, or a picture 2 or 4 times as large with the editor's upscaling command (BOPENCUT_UPSCALE), " +
			"and saves upscaled/<name>.mp4 (with the range's sound) or upscaled/<name>.png under the agent files folder. Results past 3840x2160 (a picture: 8192 a side) are scaled down to fit, " +
			"and a video that is already 4K is refused. Second 0 is `start` of the source, so a clip that played the source from trimStart T plays the result from T minus start. " +
			"The result's asset goes into a submit_draft add op as it is. Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["name"],
			properties: {
				name: { type: "string", pattern: "^[\\w-]{1,64}$", description: "Names the file: 1 to 64 letters, digits, - or _." },
				path: { type: "string", description: "A video or picture under the agent files folder (or pass projectId and media)." },
				projectId: { type: "string", description: "The project whose stored media to upscale, with media." },
				media: { type: "string", description: "A media name or ID of the project." },
				start: { type: "number", minimum: 0, description: "Source seconds where a video's range starts (default 0). A picture takes no range." },
				end: { type: "number", minimum: 0, description: "Source seconds where it ends (default: the end of the file, at most 10 minutes)." },
				scale: { type: "number", enum: [2, 4], description: "How many times as large (default 2)." },
				replace: { type: "boolean", description: "Make a name that exists again. The old file stays until the new one is done." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: "remove_area", title: "Remove a logo, a timestamp or a passer-by",
		description: "Takes a rectangle (a logo, a timestamp, a channel bug, what passes through it) out of a video, a range of it, or a picture with FFmpeg's own filters: " +
			"fill \"delogo\" (default) fills it from the pixels around it, \"blur\" blurs it and \"pixelate\" turns it into large squares. " +
			"\"background\" is for someone or something that passes through a video whose camera stands still: it puts there what the same place looks like at other moments. " +
			"Draw the area around its whole way. What is there for more than half of the time stays, and `steady` false in the result means the camera moves and the background does not fit: " +
			"look at it first with preview. " +
			"What moves (a logo that slides, a face or a number plate to blur) is followed with `follow`: the source second at which the area lies over it; `lost` in the result is how many seconds it was not found. " +
			"The area is in pixels of the picture as it shows (square pixels; a part outside it is left out). It saves cleaned/<name>.mp4 (with the range's sound) " +
			"or cleaned/<name>.png under the agent files folder. Second 0 is `start` of the source, so a clip that played the source from trimStart T plays the result from T minus start. " +
			"The result's asset goes into a submit_draft add op as it is. Meant for the person's own footage. Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["name", "x", "y", "width", "height"],
			properties: {
				name: { type: "string", pattern: "^[\\w-]{1,64}$", description: "Names the file: 1 to 64 letters, digits, - or _." },
				path: { type: "string", description: "A video or picture under the agent files folder (or pass projectId and media)." },
				projectId: { type: "string", description: "The project whose stored media to clean, with media." },
				media: { type: "string", description: "A media name or ID of the project." },
				x: { type: "number", description: "Pixels from the picture's left edge to the area." },
				y: { type: "number", description: "Pixels from the picture's top edge to the area." },
				width: { type: "number", exclusiveMinimum: 0, description: "The area's width in pixels." },
				height: { type: "number", exclusiveMinimum: 0, description: "The area's height in pixels." },
				fill: { type: "string", enum: [...REMOVE_FILLS], description: "How the area is filled (default delogo)." },
				follow: { type: "number", minimum: 0, description: "The area moves with what is in it, from this source second both ways through the range (at most 10 minutes). Not with fill background." },
				preview: { type: "boolean", description: "With fill background: only save that background, as cleaned/<name>.png, in a few seconds." },
				start: { type: "number", minimum: 0, description: "Source seconds where a video's range starts (default 0). A picture takes no range." },
				end: { type: "number", minimum: 0, description: "Source seconds where it ends (default: the end of the file, at most 60 minutes)." },
				replace: { type: "boolean", description: "Make a name that exists again. The old file stays until the new one is done." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: "reverse_clip", title: "Play a video backwards",
		description: "Writes a video's range backwards with FFmpeg, its sound too unless sound is false, as reversed/<name>.mp4 under the agent files folder (at most 10 minutes; " +
			"a long range goes in slices, so memory stays small). Second 0 is `end` of the source: a clip that played the source from trimStart T for D seconds " +
			"plays the result from trimStart end minus T minus D. The result's asset goes into a submit_draft add op as it is. Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["name"],
			properties: {
				name: { type: "string", pattern: "^[\\w-]{1,64}$", description: "Names the file: 1 to 64 letters, digits, - or _." },
				path: { type: "string", description: "A video under the agent files folder (or pass projectId and media)." },
				projectId: { type: "string", description: "The project whose stored media to reverse, with media." },
				media: { type: "string", description: "A media name or ID of the project." },
				start: { type: "number", minimum: 0, description: "Source seconds where the range starts (default 0)." },
				end: { type: "number", minimum: 0, description: "Source seconds where it ends (default: the end of the file)." },
				sound: { type: "boolean", description: "false leaves the sound out (default: it goes backwards too)." },
				replace: { type: "boolean", description: "Make a name that exists again. The old file stays until the new one is done." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: "stabilize_clip", title: "Steady shaky footage",
		description: "Steadies a video's range filmed by hand with FFmpeg (vid.stab in two passes where the build has it, else deshake), with its sound, " +
			"as stabilized/<name>.mp4 under the agent files folder (at most 60 minutes). By default the picture is zoomed in just enough to hide the moving edges; " +
			"crop false keeps the whole picture. Second 0 is `start` of the source, so a clip that played the source from trimStart T plays the result from T minus start. " +
			"The result's asset goes into a submit_draft add op as it is. Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["name"],
			properties: {
				name: { type: "string", pattern: "^[\\w-]{1,64}$", description: "Names the file: 1 to 64 letters, digits, - or _." },
				path: { type: "string", description: "A video under the agent files folder (or pass projectId and media)." },
				projectId: { type: "string", description: "The project whose stored media to steady, with media." },
				media: { type: "string", description: "A media name or ID of the project." },
				start: { type: "number", minimum: 0, description: "Source seconds where the range starts (default 0)." },
				end: { type: "number", minimum: 0, description: "Source seconds where it ends (default: the end of the file)." },
				strength: { type: "string", enum: ["light", "medium", "strong"], description: "How much of the camera's movement is smoothed away (default medium)." },
				crop: { type: "boolean", description: "false keeps the whole picture; the edges that move in are filled (default true: zoom in to hide them)." },
				replace: { type: "boolean", description: "Make a name that exists again. The old file stays until the new one is done." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: "image_to_3d", title: "Make a 3D model of a picture",
		description: "Makes a 3D model of a picture (a character, a prop, a logo), or of a video's frame, with the editor's image to 3D command (BOPENCUT_IMAGE_TO_3D), " +
			"and saves models/<name>.glb under the agent files folder, checked as an imported model is. The result's asset (type model) goes into a submit_draft add op as it is, " +
			"with model3d params to turn, light and place it as a 3D clip. Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["name"],
			properties: {
				name: { type: "string", pattern: "^[\\w-]{1,64}$", description: "Names the file: 1 to 64 letters, digits, - or _." },
				path: { type: "string", description: "A picture or video under the agent files folder (or pass projectId and media)." },
				projectId: { type: "string", description: "The project whose stored media to use, with media." },
				media: { type: "string", description: "A media name or ID of the project." },
				at: { type: "number", minimum: 0, description: "For a video: the second of the frame to use (default 0). A picture has only second 0." },
				replace: { type: "boolean", description: "Make a name that exists again. The old file stays until the new one is done." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: "make_character", title: "Make a blocky 3D character",
		description: "Makes a blocky (Minecraft-style) 3D character that can move, bend its arms and legs and show a face, and saves models/<name>.glb under the agent files folder. " +
			"From a skin picture (a PNG of 64 × 64 pixels: path, or projectId and media), or, without one, from look: a few words about how they look. " +
			"Or gives a character's own GLB (path) a face of stickers with face: basic, so make_animation and act can choose each eye, the mouth and more by name. " +
			"The result's asset (type model) goes into a submit_draft add op as it is, best inside a compound with space 3d; motions on that element make it act. Never put a skin PNG itself on the timeline.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["name"],
			properties: {
				name: { type: "string", pattern: "^[\\w-]{1,64}$", description: "Names the file: 1 to 64 letters, digits, - or _." },
				path: { type: "string", description: "The skin: a PNG under the agent files folder." },
				projectId: { type: "string", description: "The project whose stored media is the skin, with media." },
				media: { type: "string", description: "A media name or ID of the project." },
				look: {
					type: "object", additionalProperties: false, description: "In place of a skin. Colors: #rrggbb or a name (black, white, grey, red, blue, green, pink, brown, …). Everything is optional.",
					properties: {
						skin: { type: "string", description: `${Object.keys(SKIN_TONES).join(", ")}, or a color.` }, eyes: { type: "string" },
						hairStyle: { type: "string", enum: [...HAIR_STYLES] }, hair: { type: "string", description: "Its color." }, headwear: { type: "string", description: "The color of the cap or hijab." },
						beard: { type: "boolean" }, glasses: { type: "boolean" },
						shirt: { type: "string", description: "Its color." }, sleeves: { type: "string", enum: [...SLEEVES] }, pattern: { type: "string", enum: [...PATTERNS] }, patternColor: { type: "string" }, tie: { type: "string", description: "The color of a tie." },
						trousers: { type: "string" }, shoes: { type: "string" },
					},
				},
				slim: { type: "boolean", description: "Arms three pixels wide; read from the skin when left out." },
				face: { type: "string", description: "Only for a GLB: basic, or a pack of your own in faces/<pack>/pack.json; pack/style for one style of it. Takes the place of the face it has." },
				hide: { type: "array", items: { type: "string" }, description: "With face: more parts of the head to leave out, by name." },
				parts: { type: "object", additionalProperties: { type: "string" }, description: "With face: for a GLB that names its bones otherwise, as in make_animation." },
				replace: { type: "boolean", description: "Make a name that exists again." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: "make_building", title: "Make a 3D model of a building from Minecraft",
		description: "Makes a 3D model of a building the person built and saved in Minecraft with Litematica (.litematic), WorldEdit (.schem) or a structure block (.nbt), with every block's real shape and picture and its torches and lamps lit, and saves models/<name>.glb under the agent files folder. " +
			"The blocks' looks are read from the Minecraft: Java Edition on this computer; without it, the answer says so. One unit is one block, a blocky character is two tall; the ground is at 0, the middle at x 0 and z 0, south is +z. " +
			"The result's asset (type model) goes into a submit_draft add op as it is, inside a compound with space 3d and with model3d params modelPlacement file. left names blocks whose looks are not known.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["name", "path"],
			properties: {
				name: { type: "string", pattern: "^[\\w-]{1,64}$", description: "Names the file: 1 to 64 letters, digits, - or _." },
				path: { type: "string", description: "The building's file under the agent files folder (find_media type building)." },
				replace: { type: "boolean", description: "Make a name that exists again." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
	},
	{
		name: "make_animation", title: "Make a blocky 3D animation",
		description: "Makes a whole Minecraft-style animated scene, or a short of several, from names: who, where, which light, which gesture, which shot. bopcut works out the coordinates, the walking, the talking mouths, the lights, the camera and the captions, and places it on the timeline. " +
			"With a voice recording, its words are heard first; then a time can be the words said there (when: \"but why\") instead of seconds. Everything wrong with the description is told at once, with what to pick. " +
			"The same name in the same project takes the place of the earlier one, so change it by sending the whole description again; what was changed on its clips since, by the person or with submit_draft, is done again on the new version (kept in the answer). guide animation has an example. Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["characters", "scenes"],
			properties: {
				projectId: { type: "string", description: "Leave out to make a new project." }, name: { type: "string", maxLength: 100 },
				shape: { type: "string", enum: Object.keys(SHAPES), description: "Of a new project: tall (default) for shorts." },
				voice: { type: "object", additionalProperties: false, description: "The recording they speak with. Without one, give each line from and to.", properties: {
					path: { type: "string", description: "A file under the agent files folder (find_media)." }, media: { type: "string", description: "Or a media name of the project." }, from: { type: "number", minimum: 0 }, to: { type: "number" },
					leaveOut: { type: "array", items: { type: "string" }, description: "Words to cut out of the voice: repeats, half sentences, asides." },
					pauses: { type: "string", enum: ["cut", "keep"], description: "Pauses and umms are cut (default); times move along." }, pauseAfter: { type: "array", items: { type: "string" }, description: "Words whose pause stays, for a joke." },
				} },
				characters: { type: "array", minItems: 1, description: `Everyone who is seen. A voice nobody sees is ${NARRATOR} in lines, not here.`, items: { type: "object", additionalProperties: false, required: ["name"], properties: {
					name: { type: "string", description: "One word." }, skin: { type: "string", description: "A Minecraft skin PNG under the agent files folder, or a character's GLB (find_media type model) whose bones are named as make_character names them. Or streamer: a free one, an anime streamer in a hoodie." },
					parts: { type: "object", additionalProperties: { type: "string" }, description: `Only for a GLB that names its bones otherwise: {"ArmR": "its name", …}, of ${JOINT_NAMES.join(", ")}. R is the character's own right.` }, look: { type: "object", description: `Without a skin, any of: ${LOOK_FIELDS.join(", ")} (as in make_character).` }, slim: { type: "boolean" },
				} } },
				things: ACTING.things,
				lines: { type: "array", description: "Who says what, in the order it is said.", items: { type: "object", additionalProperties: false, required: ["who"], properties: {
					who: { type: "string", description: `A character, or ${NARRATOR}: heard, not seen.` }, says: { type: "string" }, from: { type: "number" }, to: { type: "number" },
				} } },
				scenes: { type: "array", minItems: 1, description: "In order. A time is the words said then, or seconds: of the voice as it was recorded, even where its pauses are cut.", items: { type: "object", additionalProperties: false, required: ["place"], properties: {
					from: { type: ["number", "string"], description: "When it starts; the first one at 0." },
					place: { type: "string", description: `${PLACE_NAMES.join(", ")}, or a building saved in Minecraft: the path of its .litematic, .schem or .nbt (find_media type building), or a model of your own: the path of its .glb, whose named parts and empties are spots for at, look and shots (guide places).` }, area: { type: "string", description: "Of a building: front (default), inside, inside-2 and so on, by size. make_building lists them with their spots." }, light: { description: `${LIGHT_NAMES.join(", ")}, a light of your own by its name (lights), or its colors here: {"like": "night", "key": "#ffb066", "edge": "#2fc9ff", "around": "#6a74b8"}.` }, held: { description: 'The cameras of this scene move as if held by hand: {"like": "calm"} (calm, walk, run, jolt), or as the camera of a video of yours did: {"video": "walk.mp4", "strength": 0.8} (guide held).' },
					cast: { type: "array", items: { type: "object", additionalProperties: false, required: ["who", "at"], properties: {
						who: { type: "string" }, at: { type: "string", description: `Where they are at the start. ${PLACE_NAMES.map((name) => `${name}: ${Object.keys(placeOf(name).spots).join(", ")}`).join("; ")}. A building: left, middle, right, and beside what is there, such as door, chest, bed.` },
						faces: { type: "string", description: `A name, or ${FACES.join(", ")}. Left out: each other, half to the camera.` }, holds: { type: "string", description: `${PROPS.join(", ")}, or one of your things.` }, face: { type: ["string", "object"], description: `From the start: ${FEELING_NAMES.join(", ")}.` },
					} } },
					things: { type: "array", description: "Your things that stand here, on a spot nobody stands on: {what, at}. And how one looks from a moment on, without at: {\"what\": \"Car\", \"state\": \"broken\", \"from\": \"it melts\"}. It stays so in the scenes after.", items: { type: "object", additionalProperties: false, required: ["what"], properties: { what: { type: "string", description: "One of your things; for a change also a named part of a place of your own." }, at: { type: "string", description: "A spot of the place." }, faces: { type: "string", enum: [...FACES] }, state: { type: "string", description: "One of its states, there (as its file is) or gone (not seen). With at: how it looks as the scene begins." }, from: { type: ["number", "string"], description: "Of a change: the words said as it happens, or seconds. Left out: as the scene begins." }, pop: { type: "boolean", description: "Of a change: what comes pops in for a moment. Left out: a cut." } } } },
					actions: ACTING.actions,
					shots: { type: "array", description: "Leave out to have the camera follow who speaks.", items: { type: "object", additionalProperties: false, required: ["shot"], properties: {
						shot: { type: "string", enum: [...SHOTS], description: "far: a building whole, with them small before it. hand: near what a hand does, going along with it. over-shoulder: on is who is seen. thing: all of something that stands there. detail: near it. inside: from inside it, looking out." }, on: { type: ["string", "array"], items: { type: "string" }, description: "Who is in it. For thing, detail and inside: what it is of (one of the scene's things, a part of it as Tower.Door, or a spot of the place), and who is seen with it: [\"Tower\", \"Ann\"]." }, when: { type: ["number", "string"] }, via: { type: "string", enum: [...VIAS], description: "How the camera comes from the shot before, to be here on that word: cut (default), or without a cut: whip (a fast turn), sweep (slow), through (straight on, through what is between)." }, move: { type: "string", enum: [...MOVES], description: "Default still." },
						lens: { type: "string", enum: Object.keys(LENSES), description: "wide is near and pushy, long calm." }, angle: { type: "string", enum: Object.keys(ANGLES), description: "low makes them strong, high small." },
					} } },
				} } },
				captions: { type: "boolean", description: "The words as they are said (default true)." },
				moves: ACTING.moves,
				lights: { type: "array", description: "Lights of your own, asked for by name with a scene's light. Kept for every project once given.", items: { type: "object", additionalProperties: false, required: ["name"], properties: {
					name: { type: "string", description: "Small letters, such as alley." }, like: { type: "string", enum: [...LIGHT_NAMES], description: "The light whose lamps it has (default day)." },
					key: { type: "string", description: "#rrggbb of the lamp that casts the shadow." }, edge: { type: "string", description: "#rrggbb of the lamp from the other side." }, around: { type: "string", description: "#rrggbb of the even light." },
					sky: { type: "string", enum: [...SKY_NAMES] }, strength: { type: "number", minimum: 0.2, maximum: 3, description: "How bright all of it is (default 1)." },
				} } },
				alive: ACTING.alive,
				start: { type: "number", minimum: 0, description: "Where on the timeline (default 0)." },
				keepEdits: { type: "boolean", description: "false: made again without the changes on the earlier version. Only when the person wants them gone." },
			},
		},
		annotations: changesProject,
	},
	{
		name: "make_story", title: "Make a narrated video from its script",
		description: "Makes a whole narrated video from a short plan: what the narrator says, which picture or video is seen on which word, and real clips in between that play with their own sound. bopcut works out every time, the captions (an outline for each speaker), how loud each voice and clip is, and the music, which stops while a clip plays. " +
			"The narrator is one recording (voice), one per line, or read aloud when make_voice is set up; without any, the times are a guess until the person records. Everything wrong with the plan is told at once. The same name in the same project takes the place of the earlier one, and changes by hand stay. guide narrated has an example. Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["parts"],
			properties: {
				projectId: { type: "string", description: "Leave out to make a new project." }, name: { type: "string", maxLength: 100 },
				shape: { type: "string", enum: Object.keys(SHAPES), description: "Of a new project: tall (default) for shorts, wide for YouTube." },
				voice: { type: "string", description: "One recording with every line of the narrator in it, in order (find_media). Pauses and what is not in the plan are left out." },
				reader: { type: "object", description: "Who reads the lines aloud when there is no recording: {voice, style, speed} as in make_voice." },
				music: { type: ["string", "object"], description: "A song under the narrator (find_media): it is already soft under the voice, and silent under a clip. Or {file, from: seconds into it, volume: dB louder or softer than that}." },
				parts: { type: "array", minItems: 1, description: "In the order they are seen. Each is a line of the narrator (say, show) or a real clip (clip, from, to).", items: { type: "object", additionalProperties: false, properties: {
					say: { type: "string", description: "The narrator's words." }, voice: { type: "string", description: "A recording of this line alone." },
					show: { type: ["string", "array", "object"], description: "What is seen meanwhile: a picture or video, or a list, each after the first with the words it comes on: [\"map.png\", {\"file\": \"castle.mp4\", \"when\": \"but then\"}].", items: { type: ["string", "object"], properties: {
						file: { type: "string", description: "A path from find_media, or a media name of the project." }, need: { type: "string", description: "Instead of file: what is still to be found, in words. Its place is kept." },
						from: { type: "number", description: "Seconds into the video." }, when: { type: ["string", "number"], description: "The words of the line it comes on." }, ...FRAMING,
					} } },
					pause: { type: "number", description: "Seconds of quiet after the line (default 0.2)." }, music: { type: ["number", "boolean"], description: "false: none under this line. A number: go on from that second of the song." },
					clip: { type: "string", description: "A video that plays with its own sound; the narrator waits." }, from: { type: "number", description: "Seconds of the video." }, to: { type: "number" },
					said: { type: "array", description: "Who says what in it, for the captions. Left out: the words heard. [] for none.", items: { type: "object", additionalProperties: false, required: ["says"], properties: {
						who: { type: "string" }, says: { type: "string" }, from: { type: "number", description: "The second of the video it starts at. Only needed when the words cannot be heard." }, to: { type: "number" },
					} } },
					volume: { type: "number", description: "dB louder or softer than bopcut makes the clip." }, ...FRAMING,
				} } },
				captions: { type: "boolean", description: "The words as they are said (default true)." },
				start: { type: "number", minimum: 0, description: "Where on the timeline (default 0)." },
				keepEdits: { type: "boolean", description: "false: made again without the changes on the earlier version. Only when the person wants them gone." },
			},
		},
		annotations: changesProject,
	},
	{
		name: "act", title: "Make characters of a 3D scene act",
		description: "Characters (GLB) that stand in a 3D scene of the timeline already act there: who does what, on which word. They talk, gesture, hand each other things, walk and breathe; their camera, lights and room stay as they are, and all of it is ordinary keyframes on their own clips. " +
			"Everybody named acts; the others stay as they are. Whatever they did before is replaced, so send everything they do each time. A time is the words said then (when: \"help me\") or seconds of the timeline. Everything wrong is told at once, with what to pick. " +
			"No scene yet? make_animation makes one with everything in it. guide act has an example. Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["projectId", "actions"],
			properties: {
				projectId: { type: "string" }, scene: { type: "string", description: "The name of the 3D scene's clip. Left out: the one these characters are in." },
				actions: { ...ACTING.actions, description: "who is the name of a character's clip in the scene. at can also be a thing that stands there, by the name of its clip; to of walk is a person, such a thing, or left, right, front, back, far-left, far-right as the camera sees it, or their own name to go back." },
				lines: { type: "array", description: "Who says what, in the order it is said in the voice on the timeline: their mouths move and the others look at them. Without a voice give from and to.", items: { type: "object", additionalProperties: false, required: ["who"], properties: {
					who: { type: "string", description: `A character, or ${NARRATOR}: heard, not seen.` }, says: { type: "string" }, from: { type: "number" }, to: { type: "number" },
				} } },
				characters: { type: "array", description: "Only for whoever needs more than their place in the scene says.", items: { type: "object", additionalProperties: false, required: ["name"], properties: {
					name: { type: "string", description: "The name of their clip." }, holds: { type: "string", description: `From the start: ${PROPS.join(", ")}, or one of your things.` }, face: { type: ["string", "object"], description: `From the start: ${FEELING_NAMES.join(", ")}.` },
					faces: { type: "string", description: `A name, or ${FACES.join(", ")}. Left out: as they stand.` }, sits: { type: "boolean", description: "They sit where they are. Left out: seen from how their legs are bent." },
					parts: { type: "object", additionalProperties: { type: "string" }, description: `Only for a GLB that names its bones otherwise: {"ArmR": "its name", …}, of ${JOINT_NAMES.join(", ")}. R is the character's own right.` },
				} } },
				things: ACTING.things, moves: ACTING.moves, alive: ACTING.alive,
			},
		},
		annotations: changesProject,
	},
	{
		name: "rig_model", title: "Give a 3D model a skeleton",
		description: "Gives a 3D model without bones (a character from an image to 3D tool, a scan, a sculpt) a skeleton and skin weights with the editor's rigging command (BOPENCUT_AUTO_RIG), " +
			"and saves models/<name>.glb under the agent files folder; the source model stays as it is. The result's asset (type model) goes into a submit_draft add op as it is, " +
			"and each name in boneNames is a part of the clip to pose and keyframe. A glTF, GLB or VRM that has a skeleton already is refused. Runs as a job like export_video.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["name"],
			properties: {
				name: { type: "string", pattern: "^[\\w-]{1,64}$", description: "Names the file: 1 to 64 letters, digits, - or _." },
				path: { type: "string", description: "A 3D model under the agent files folder (or pass projectId and media)." },
				projectId: { type: "string", description: "The project whose stored media to use, with media." },
				media: { type: "string", description: "A media name or ID of the project." },
				replace: { type: "boolean", description: "Make a name that exists again. The old file stays until the new one is done." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	},
	{
		name: "convert_video", title: "Convert a video the browser cannot play",
		description: "Converts a video under the agent files folder that the browser cannot decode (SpeedHQ from NDI recordings, ProRes, DNxHD, " +
			"QuickTime Animation, HEVC) to one it can, saved next to it, as the editor's import does: PATH.webm (VP9 with transparency) when a frame " +
			"has transparent pixels, else PATH.mp4 (H.264), every audio track kept. Call it when submit_draft or import_bundle cannot save a video asset. " +
			"A conversion newer than the file is answered as it is (converted: false). The result's asset goes into a submit_draft add op as it is. " +
			"Runs as a job like export_video; its stage gives the share encoded.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["path"],
			properties: {
				path: { type: "string", description: "A video under the agent files folder." },
				replace: { type: "boolean", description: "Convert again even when a newer conversion is there. The old one stays until the new one is done." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
	},
	{
		name: "join_recording", title: "Join a recording split into many files",
		description: "Finds the recordings among videos under the agent files folder that a recorder split into parts (a new file every few minutes, " +
			"or after a dropped NDI connection) and joins each into one video the browser plays, beside its first part: \"NAME joined.webm\" (VP9 with " +
			"transparency) when its frames have transparent pixels, else \"NAME joined.mp4\" (H.264; H.264 parts with no gaps to fill are put together in " +
			"seconds, without encoding the picture). Parts with a start timecode are joined in real time, " +
			"each where it started and the gaps transparent or black and silent, so the join stays in sync with a separate audio recording; others back to back. " +
			"Call it with plan: true first to see the recordings found. A recording ordered only by when its files were last written is not joined: pass its " +
			"paths in order with inOrder. A join newer than every part is answered as it is. Each joined asset goes into a submit_draft add op as it is. " +
			"Runs as a job like export_video; its stage gives the recording being joined and the share encoded.",
		inputSchema: {
			type: "object", additionalProperties: false,
			properties: {
				folder: { type: "string", description: "A folder under the agent files folder: its videos, not those in subfolders." },
				paths: { type: "array", items: { type: "string" }, description: "Or the videos themselves, under the agent files folder." },
				inOrder: { type: "boolean", description: "The paths are one recording in the order given: joined back to back without grouping." },
				plan: { type: "boolean", description: "Only say which recordings would be joined, and how; nothing is written." },
				replace: { type: "boolean", description: "Join again even when a newer join is there. The old one stays until the new one is done." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
	},
	{
		name: "import_bundle", title: "Make a project from a bundle",
		description: "Makes a bundle (bundle.json's format, see AGENT.md) a new project, with no editor tab open: a hidden browser imports it " +
			"as the home page's Import as a project does, media included. Pass the bundle itself or the path of a bundle file. Imports run one " +
			"at a time and each bundle waits for its turn, so several parts can be sent back to back. Runs as a job like export_video; the " +
			"result has the new projectId.",
		inputSchema: {
			type: "object", additionalProperties: false,
			properties: {
				bundle: { type: "object", description: "The bundle: {name, width, height, fps?, mode?, assets, main, audio, overlay}." },
				path: { type: "string", description: "Or a bundle file, relative to AGENT_FILES_ROOT (for example bundle/part-2.json)." },
			},
		},
		annotations: writesFiles,
	},
	{
		name: "update_project", title: "Update a project from a folder",
		description: "Brings newer versions of a project's files in from a folder: each file is compared with the project's file of the same name, and only those that changed are replaced, " +
			"in every clip that shows them (place, trim, keyframes and effects stay; one Undo step). A script.txt in the folder becomes the project's script, unless it changes the words of a line that is already recorded. " +
			"Recordings made in the editor are never touched, and running it again changes nothing. Answers what it replaced, and added: the files the project does not have. Runs as a job like export_video; check: true only says what it would do.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["projectId", "folder"],
			properties: {
				projectId,
				folder: { type: "string", description: "The folder with the newer files, relative to AGENT_FILES_ROOT." },
				check: { type: "boolean", description: "Only say what would change." },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
	},
	{
		name: "get_job", title: "Job progress",
		description: "The stage of an export, frames, voice or import job, or its result once it is done (the video's path, the frames as pictures, " +
			"the voice's file and asset, or the new project's ID). " +
			"Waits up to waitSeconds for it to finish.",
		inputSchema: {
			type: "object", additionalProperties: false, required: ["jobId"],
			properties: { jobId, waitSeconds: { type: "number", minimum: 0, maximum: MAX_JOB_WAIT_SECONDS, description: "Longest wait (default 20)." } },
		},
		annotations: readOnly,
	},
	{
		name: "cancel_job", title: "Cancel a job",
		description: "Stops a job that is still running: an export or frames job saves nothing; an import closes its hidden browser.",
		inputSchema: { type: "object", additionalProperties: false, required: ["jobId"], properties: { jobId } },
		annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
	},
] as const;

const text = (value: string, extra: Partial<ToolResult> = {}): ToolResult => ({ content: [{ type: "text", text: value }], ...extra });
const failure = (message: string) => text(message, { isError: true });
/** Whether the whole answer was asked for (detail full); short is the default (#1979). */
function wantsFull({ detail }: Args): boolean {
	if (detail !== undefined && detail !== "short" && detail !== "full") throw new Error("Pass detail as short or full.");
	return detail === "full";
}
/** A draft's answer with its result in short, unless the whole one was asked for. */
const inShort = <T extends { value: Record<string, unknown> }>(outcome: T, full: boolean): T => {
	const { result } = outcome.value;
	return full || !result || typeof result !== "object" ? outcome : { ...outcome, value: { ...outcome.value, result: shortDraftResult(result as Record<string, unknown>) } };
};
const structured = ({ value, isError, pictures = [] }: JobAnswer) => ({
	...text(JSON.stringify(value), { structuredContent: value, ...(isError && { isError }) }),
	...(pictures.length && { content: [{ type: "text" as const, text: JSON.stringify(value) },
		...pictures.map((data) => ({ type: "image" as const, data, mimeType: "image/jpeg" as const }))] }),
});

/** Drafts for a project no tab has open go to a hidden editor, unless BOPENCUT_HIDDEN_EDITOR is off. */
const hiddenEditorEnabled = () => process.env.BOPENCUT_HIDDEN_EDITOR !== "off";

/** How long submit_draft waits for the open editor to apply a draft (it looks every 2 s). */
const DRAFT_WAIT_MS = 15_000;
/** How long a render tool waits before it answers with its job: a short one is done by then. */
const JOB_WAIT_MS = 20_000;
/** few: the client asked for the everyday tools only (`/api/mcp?tools=few`), for a small model; guide names the others, which still answer. */
type ToolContext = DraftContext & JobContext & { few?: boolean };
/** The tools a small model lists with `?tools=few`: enough to read, cut, caption, look and export. */
export const FEW_TOOLS: readonly string[] = ["guide", "list_projects", "create_project", "get_brief", "look_at_media", "get_status", "get_notes", "read_transcript", "get_words", "plan_silence_cuts", "submit_draft", "get_draft_result", "export_video", "get_frames", "make_character", "make_animation", "make_story", "act", "get_job"];
export type McpOptions = Partial<Pick<ToolContext, "editorOpen" | "openHidden" | "applyOnServer" | "words" | "runner" | "waitMs" | "launch" | "jobWaitMs" | "filesRoot" | "tts" | "separate" | "cutout" | "upscale" | "imageTo3d" | "autoRig">>;

/**
 * The open tabs are known to the agent routes, so they are asked over HTTP, as the CLI asks them,
 * whichever module copy this route has.
 */
async function askEditorOpen(origin: string, projectId: string, signal: AbortSignal): Promise<boolean | null> {
	const url = new URL("/api/agent/cli/presence", origin);
	url.searchParams.set("projectId", projectId);
	try {
		const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
		const presence = await response.json();
		if (presence?.open === true) return true;
		// The server has just started: a tab with the project may still be connecting again.
		return presence?.settled === false ? null : false;
	} catch {
		return false;
	}
}

async function cli(action: string, query: Record<string, string>, workspace: string, signal: AbortSignal): Promise<ToolResult> {
	const url = new URL(`http://127.0.0.1/api/agent/cli/${action}`);
	for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
	const response = await handleCli(new Request(url, { signal }), action, workspace);
	const body = await response.text();
	if (response.headers.get("content-type")?.startsWith("text/plain")) return response.ok ? text(body) : failure(body);
	let value: unknown;
	try {
		value = JSON.parse(body);
	} catch {
		return failure(body || "The editor gave no answer.");
	}
	const error = value && typeof value === "object" && "error" in value ? String((value as { error: unknown }).error) : null;
	if (!response.ok || error) return failure(error ?? `The editor answered ${response.status}.`);
	return text(body, { structuredContent: value as Record<string, unknown> });
}

async function listProjects(): Promise<ToolResult> {
	const ids = await fs.readdir(path.join(dataRoot(), "projects")).catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return [];
		throw error;
	});
	const projects = [];
	const archived = new Set(await readArchivedProjectIds());
	for (const id of ids.filter((name) => /^[a-zA-Z0-9_-]{1,128}$/.test(name))) {
		const summary = await readProjectSummary(id).catch(() => null);
		if (!summary) continue;
		const { name, updatedAt, createdAt, mode } = summary.metadata;
		projects.push({ id, name, updatedAt, createdAt, ...(mode ? { mode } : {}), ...(archived.has(id) ? { archived: true } : {}) });
	}
	projects.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
	const result = { projects };
	return text(JSON.stringify(result), { structuredContent: result });
}

function requireProject(args: Args): string {
	const id = args.projectId;
	if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error("Pass a projectId from list_projects.");
	return id;
}

async function callTool(name: string, args: Args, context: ToolContext): Promise<ToolResult> {
	const { workspace, signal } = context;
	switch (name) {
		case "list_projects": return listProjects();
		case "create_project": return structured({ value: { ...await createProject(args) } });
		case "make_character": {
			const { path: file, look, slim, face, hide, parts } = args;
			const { replace, name, ...given } = args;
			if (slim !== undefined && typeof slim !== "boolean") return failure("Pass slim as true or false.");
			if (replace !== undefined && typeof replace !== "boolean") return failure("Pass replace as true or false.");
			if ((file !== undefined && typeof file !== "string") || (given.media !== undefined && (typeof given.media !== "string" || typeof given.projectId !== "string")) || (file !== undefined && given.media !== undefined)) {
				return failure("Pass the skin as a path under the agent files folder, or as projectId with media (a media name or ID), or pass look.");
			}
			if (face !== undefined && typeof face !== "string") return failure("Pass face as the name of a pack, such as basic.");
			if (face === undefined && (hide !== undefined || parts !== undefined)) return failure("hide and parts go with face.");
			if (hide !== undefined && !(Array.isArray(hide) && hide.every((each) => typeof each === "string"))) return failure("Pass hide as a list of names.");
			if (parts !== undefined && !(parts && typeof parts === "object" && Object.values(parts).every((each) => typeof each === "string"))) return failure('Pass parts as an object, such as {"Head": "its name"}.');
			return structured({ value: { ...await makeCharacter({
				...(face !== undefined && { face, ...(hide !== undefined && { hide: hide as string[] }), ...(parts !== undefined && { parts: parts as Record<string, string> }) }),
				name: String(name ?? ""), replace: replace === true, ...(look !== undefined && { look }), ...(slim !== undefined && { slim }),
				...(typeof file === "string" && { file }), ...(typeof given.media === "string" && { projectId: given.projectId as string, media: given.media }),
			}, context.filesRoot) } });
		}
		case "make_building": {
			const { name, path: file, replace } = args;
			if (replace !== undefined && typeof replace !== "boolean") return failure("Pass replace as true or false.");
			if (typeof file !== "string") return failure("Pass the building's path under the agent files folder; find_media with type building lists them.");
			return structured({ value: { ...await makeBuilding({ name: String(name ?? ""), replace: replace === true, file }, context.filesRoot) } });
		}
		case "act": return structured(await actJob(args, context));
		case "make_story": return structured(await makeStoryJob(args, context));
		case "make_animation": return structured(await makeAnimationJob(args, context));
		case "guide": {
			if (args.topic !== undefined && typeof args.topic !== "string") return failure("Pass topic as a word, such as cut or captions.");
			try {
				// A topic under another name (`items: ["cut"]`, `name: "cut"`) is still asked for.
				return text(await guideText(args.topic ?? Object.values(args).flat().find((value): value is string => typeof value === "string")));
			} catch (error) {
				return failure(error instanceof Error ? error.message : String(error));
			}
		}
		case "add_to_brief": {
			const id = requireProject(args);
			if (!Array.isArray(args.sources) || !args.sources.length || args.sources.length > 50) return failure("Pass sources: 1 to 50 of {kind, value, note?}.");
			if (!await readProjectSummary(id).catch(() => null)) return failure("No such project.");
			const brief = await addAgentSources(workspace, id, args.sources).catch((error: unknown) => {
				if (error instanceof BriefFullError || error instanceof BriefSourcesError) return error;
				throw error;
			});
			if (brief instanceof Error) return failure(brief.message);
			return structured({ value: { sources: brief.sources.length, added: brief.added, ...(brief.skipped && { skipped: brief.skipped }), updatedAt: brief.updatedAt } });
		}
		case "propose_candidates": {
			const id = requireProject(args);
			if (!await readProjectSummary(id).catch(() => null)) return failure("No such project.");
			const { projectId: _project, ...proposal } = args;
			if (proposal.media !== undefined) {
				if (proposal.goalId !== undefined || proposal.target !== undefined) return failure("Pass media with moments, or goalId, label and target with files, not both.");
				const moments = await proposeMoments(workspace, id, proposal, signal).catch((error: unknown) => error instanceof Error ? error : new Error(String(error)));
				return moments instanceof Error ? failure(moments.message)
					: structured({ value: { media: moments.media, moments: moments.moments.map(({ id, title, state }) => ({ id, title, state })) } });
			}
			const goal = await proposeCandidates(workspace, context.filesRoot, id, proposal).catch((error: unknown) => error instanceof Error ? error : new Error(String(error)));
			if (goal instanceof Error) return failure(goal.message);
			return structured({ value: { goalId: goal.goalId, candidates: goal.candidates.map(({ id, title, rejected }) => ({ id, title, ...(rejected && { rejected }) })) } });
		}
		case "find_media": {
			const { query, type, folder, limit } = args;
			if (query !== undefined && typeof query !== "string") return failure("query must be text.");
			if (type !== undefined && type !== "video" && type !== "image" && type !== "audio" && type !== "model" && type !== "building" && type !== "lut") return failure("type must be video, image, audio, model, building or lut.");
			if (folder !== undefined && typeof folder !== "string") return failure("folder must be a path under AGENT_FILES_ROOT.");
			if (limit !== undefined && !(Number.isInteger(limit) && (limit as number) >= 1 && (limit as number) <= MAX_RESULTS)) return failure(`limit must be a whole number from 1 to ${MAX_RESULTS}.`);
			const found = await findMedia({ filesRoot: context.filesRoot, workspace, input: { query, type, folder, limit: limit as number | undefined } })
				.catch((error: unknown) => error instanceof Error ? error : new Error(String(error)));
			return found instanceof Error ? failure(found.message) : structured({ value: found });
		}
		case "look_at_media": {
			const looked = await Promise.resolve().then(() => lookAtMedia({ input: parseLook(args), filesRoot: context.filesRoot, workspace, signal, runner: context.runner }))
				.catch((error: unknown) => error instanceof Error && !signal.aborted ? error : Promise.reject(error));
			return looked instanceof Error ? failure(looked.message) : structured({ value: looked.value, pictures: [looked.picture] });
		}
		case "list_candidates": {
			const id = requireProject(args);
			if (!await readProjectSummary(id).catch(() => null)) return failure("No such project.");
			if (args.media !== undefined) {
				if (typeof args.media !== "string" || !args.media.trim()) return failure("Pass media as a media name or ID.");
				const moments = await listMoments(workspace, id, args.media, signal).catch((error: unknown) => error instanceof Error ? error : new Error(String(error)));
				return moments instanceof Error ? failure(moments.message) : structured({ value: moments });
			}
			return structured({ value: await readCandidates(workspace, id) });
		}
		case "get_brief": {
			const brief = await projectBrief({ workspace, projectId: requireProject(args) });
			return brief ? structured({ value: brief }) : failure("No such project.");
		}
		case "get_script": {
			const id = requireProject(args);
			if (!await readProjectSummary(id).catch(() => null)) return failure("No such project.");
			const text = await readProjectScript(workspace, id);
			return structured({ value: { text, lines: text === null ? [] : scriptLines(text) } });
		}
		case "set_script": {
			const id = requireProject(args);
			const { text } = args;
			if (typeof text !== "string" || !text.trim()) return failure("Pass text: the whole script.");
			if (Buffer.byteLength(text, "utf8") > MAX_SCRIPT_BYTES) return failure(`The script is too long: at most ${MAX_SCRIPT_BYTES / 1024} KB.`);
			const duplicates = duplicateCodesError(text);
			if (duplicates) return failure(duplicates);
			if (!await readProjectSummary(id).catch(() => null)) return failure("No such project.");
			const { updatedAt } = await writeProjectScript(workspace, id, text);
			const lines = scriptLines(text);
			const coded = lines.filter((line) => line.code).length;
			return structured({ value: { lines: lines.length, coded, updatedAt, ...(!coded && /^\s*[A-Za-z]{1,3}\d+\b/m.test(text) && { note: "No line has a code: a code ends with a dot, as in \"A01. Text\"." }) } });
		}
		case "get_glossary": {
			const id = requireProject(args);
			if (!await readProjectSummary(id).catch(() => null)) return failure("No such project.");
			const text = await readGlossary(workspace, id);
			return structured({ value: { text, ...glossarySummary(text) } });
		}
		case "set_glossary": {
			const id = requireProject(args);
			const { text } = args;
			if (typeof text !== "string") return failure("Pass text: the whole glossary, or an empty text to remove it.");
			if (Buffer.byteLength(text, "utf8") > MAX_GLOSSARY_BYTES) return failure(`The glossary is too long: at most ${MAX_GLOSSARY_BYTES / 1024} KB.`);
			if (!await readProjectSummary(id).catch(() => null)) return failure("No such project.");
			await writeGlossary(workspace, id, text);
			return structured({ value: glossarySummary(text) });
		}
		case "get_status": {
			const id = requireProject(args);
			const full = wantsFull(args);
			for (const key of ["from", "to"] as const) if (args[key] !== undefined && (typeof args[key] !== "number" || !(args[key] >= 0))) return failure(`Pass ${key} as seconds.`);
			const { ids } = args;
			const ofMix = args.sceneId !== undefined;
			if (ofMix && typeof args.sceneId !== "string") return failure("Pass sceneId from list_mixes.");
			if (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 50 || ids.some((each) => typeof each !== "string"))) return failure("Pass ids as a list of 1 to 50 agent IDs or IDs.");
			const answer = await afterDraft(() => cli("status", { projectId: id }, workspace, signal), ({ structuredContent }) => (structuredContent as { snapshot?: { syncedAt?: string } } | undefined)?.snapshot?.syncedAt, { workspace, projectId: id, signal });
			if (answer.isError || (full && ids === undefined && !ofMix)) return answer;
			const synced = (answer.structuredContent as { snapshot?: Record<string, any> | null } | undefined)?.snapshot ?? null;
			const snapshot = ofMix && synced?.sceneId !== args.sceneId ? await mixStatus(id, args.sceneId as string, synced, signal) : synced;
			if (full && ids === undefined) return structured({ value: { projectId: id, snapshot } });
			if (ids !== undefined) {
				const { found, missing } = clipsNamed(snapshot, ids as string[]);
				return structured({ value: { projectId: id, syncedAt: snapshot?.syncedAt ?? null, clips: found, ...(missing.length && { missing }) } });
			}
			// The open timeline is empty and the person's or agent's clips are in another Mix: say which.
			const elsewhere = !ofMix && !(snapshot?.tracks as { elements: unknown[] }[] | undefined)?.some(({ elements }) => elements.length)
				? await emptyTimelineNote(id, signal) : undefined;
			return text((elsewhere ? `${elsewhere}\n` : "") + shortStatus(snapshot, { from: args.from as number | undefined, to: args.to as number | undefined }), { structuredContent: { projectId: id, syncedAt: snapshot?.syncedAt ?? null } });
		}
		case "get_notes": return cli("notes", { projectId: requireProject(args) }, workspace, signal);
		case "get_selection":
			return cli("selection", args.projectId === undefined ? {} : { projectId: requireProject(args) }, workspace, signal);
		case "read_transcript": {
			const query: Record<string, string> = { projectId: requireProject(args) };
			if (args.media !== undefined) {
				if (typeof args.media !== "string" || !args.media.trim()) throw new Error("Pass media as a media name or ID.");
				query.media = args.media;
			}
			for (const key of ["from", "to"] as const) {
				if (args[key] === undefined) continue;
				if (typeof args[key] !== "number") throw new Error(`Pass ${key} as seconds.`);
				query[key] = String(args[key]);
			}
			if (args.find !== undefined) {
				if (typeof args.find !== "string") throw new Error("Pass find as the words to look for.");
				query.find = args.find;
			}
			if (args.sceneId !== undefined) {
				if (typeof args.sceneId !== "string") throw new Error("Pass sceneId from list_mixes.");
				query.sceneId = args.sceneId;
			}
			if (args.sounds === true) query.sounds = "true";
			return cli("transcript-view", query, workspace, signal);
		}
		case "read_link": return structured(await readLink(args, context));
		case "get_words": return structured(args.file !== undefined ? await getFileWords(args, context) : await getWords(args, requireProject(args), context));
		case "analyze_music": {
			const query: Record<string, string> = { projectId: requireProject(args) };
			if (args.media !== undefined) {
				if (!Array.isArray(args.media) || args.media.some((entry) => typeof entry !== "string" || !entry.trim() || entry.includes(","))) {
					throw new Error("Pass media as a list of media names or IDs without commas.");
				}
				query.media = args.media.join(",");
			}
			if (typeof args.sceneId === "string") query.sceneId = args.sceneId;
			return cli("beats", query, workspace, signal);
		}
		case "plan_silence_cuts": {
			const query: Record<string, string> = { projectId: requireProject(args) };
			for (const key of ["minGap", "pad"] as const) {
				if (args[key] === undefined) continue;
				if (typeof args[key] !== "number" || !Number.isFinite(args[key])) throw new Error(`Pass ${key} as a number of seconds.`);
				query[key] = String(args[key]);
			}
			if (args.keepFillers === true) query.fillers = "0";
			if (args.keepLead === true) query.lead = "0";
			if (args.tail === true) query.tail = "1";
			if (args.audioCheck === false) query.audio = "0";
			for (const key of ["from", "to"] as const) {
				if (args[key] === undefined) continue;
				if (typeof args[key] !== "number" || !(args[key] >= 0)) throw new Error(`Pass ${key} as seconds.`);
				query[key] = String(args[key]);
			}
			if (args.ignoreMedia !== undefined) {
				if (!Array.isArray(args.ignoreMedia) || args.ignoreMedia.some((entry) => typeof entry !== "string" || entry.includes(","))) {
					throw new Error("Pass ignoreMedia as a list of media names or IDs without commas.");
				}
				query.ignore = args.ignoreMedia.join(",");
			}
			if (typeof args.sceneId === "string") query.sceneId = args.sceneId;
			return cli("silence-plan", query, workspace, signal);
		}
		case "save_takes": {
			const saved = await saveTakes({ workspace, projectId: requireProject(args) }).catch((error: unknown) => { if (error instanceof TakeFilesError) return error; throw error; });
			return saved instanceof TakeFilesError ? failure(saved.message) : structured({ value: saved });
		}
		case "save_editor_timeline": {
			if (!isEditorTarget(args.for)) throw new Error("Pass for: premiere or resolve.");
			const { saveEditorTimeline } = await import("./editor-timeline-server");
			return structured({ value: await saveEditorTimeline({
				workspace, projectId: requireProject(args), target: args.for, signal: signal ?? new AbortController().signal,
				...(typeof args.sceneId === "string" && { sceneId: args.sceneId }),
			}) });
		}
		case "plan_clean_takes": {
			const query: Record<string, string> = { projectId: requireProject(args) };
			if (args.gap !== undefined) query.gap = String(args.gap);
			if (args.track !== undefined) query.track = String(args.track);
			if (args.media !== undefined) {
				if (!Array.isArray(args.media) || args.media.some((entry) => typeof entry !== "string" || entry.includes(","))) {
					throw new Error("Pass media as a list of media names or IDs without commas.");
				}
				query.media = args.media.join(",");
			}
			if (args.takes !== undefined) {
				const takes = args.takes;
				if (!takes || typeof takes !== "object" || Array.isArray(takes) || Object.entries(takes).some(([code, reading]) => !/^[^=,\s]{1,40}$/.test(code) || !Number.isInteger(reading))) {
					throw new Error("Pass takes as {line code: reading number}, for example {\"A03\": 1}.");
				}
				if (Object.keys(takes).length) query.take = Object.entries(takes).map(([code, reading]) => `${code}=${reading}`).join(",");
			}
			if (args.noCaptions === true) query.captions = "0";
			if (args.keepLoudness === true) query.loudness = "off";
			else if (args.loudness !== undefined) query.loudness = String(args.loudness);
			if (args.breath !== undefined) {
				if (args.breath !== "keep" && args.breath !== "cut") throw new Error("Pass breath as keep or cut.");
				query.breath = args.breath;
			}
			if (args.verify === true) query.verify = "1";
			if (args.noNotes === true) query.notes = "0";
			return cli("clean-takes", query, workspace, signal);
		}
		case "submit_draft": {
			const full = wantsFull(args);
			return structured(inShort(await submitDraft(args, requireProject(args), context), full));
		}
		case "get_draft_result": {
			const full = wantsFull(args);
			return structured(inShort(await draftResult(args, requireProject(args), context), full));
		}
		case "export_video": return structured(await exportVideo(args, requireProject(args), context));
		case "get_frames": return structured(await renderFrames({ ...(args.format !== "png" && { width: args.area ? MCP_AREA_WIDTH : MCP_FRAME_WIDTH }), ...args }, requireProject(args), context));
		case "get_job": return structured(await jobStatus(args, context));
		case "cancel_job": return structured(await cancelJob(args, context));
		case "make_voice": return structured(await makeVoice(args, context));
		case "separate_voice": return structured(await separateVoice(args, context));
		case "reduce_noise": return structured(await reduceNoise(args, context));
		case "cut_out_character": return structured(await cutOutCharacter(args, context));
		case "cut_out_subject": return structured(await cutOutSubject(args, context));
		case "upscale_clip": return structured(await upscaleClip(args, context));
		case "remove_area": return structured(await removeArea(args, context));
		case "reverse_clip": return structured(await reverseClip(args, context));
		case "stabilize_clip": return structured(await stabilizeClip(args, context));
		case "image_to_3d": return structured(await imageTo3d(args, context));
		case "rig_model": return structured(await rigModel(args, context));
		case "convert_video": return structured(await convertVideoJob(args, context));
		case "join_recording": return structured(await joinRecordingJob(args, context));
		case "import_bundle": return structured(await importBundleJob(args, context));
		case "update_project": return structured(await updateProjectJob(args, requireProject(args), context));
		case "read_timeline": return structured(await readTimeline(args, requireProject(args)));
		case "list_mixes": {
			const mixes = await listMixes(requireProject(args), signal);
			return mixes ? structured({ value: mixes }) : failure("No such project.");
		}
		case "get_angles": {
			const angles = await readAngles(requireProject(args));
			return angles ? structured({ value: angles }) : failure("No such project.");
		}
		case "list_presets": {
			const [presets, chosen] = await Promise.all([readPresets(), readDefaultPreset()]);
			return structured({ value: { presets: presets.map(({ preset, pack }) => ({
				name: preset.name, ...(pack && { pack }), ...(preset.name === chosen?.name && { default: true }), style: preset.style, ...(preset.animation && { animation: preset.animation }),
			})) } });
		}
		case "check": {
			const { from, to, sceneId } = args as { from?: number; to?: number; sceneId?: string };
			return structured({ value: await checkProject(requireProject(args), { from, to, sceneId }, signal) });
		}
		case "list_templates": return structured({ value: listTemplates(args.group as string | undefined, await listOwnTemplates(context.workspace)) });
		case "list_versions": {
			const versions = await projectVersions(requireProject(args));
			return versions ? structured({ value: versions }) : failure("No such project.");
		}
		case "save_version": {
			const kept = await saveProjectVersion(requireProject(args), args.name);
			return kept ? structured({ value: kept }) : failure("No such project.");
		}
		case "apply_ops": return structured(await applyTimelineOps(args, requireProject(args)));
		case "read_changes": return structured(await readChanges(args, requireProject(args)));
		default: throw new UnknownTool(name);
	}
}

class UnknownTool extends Error {}

/** The tools offered only when the server has their command, and the setting each one needs. */
const OPTIONAL_TOOLS: Partial<Record<string, "tts" | "cutout" | "upscale" | "imageTo3d" | "autoRig">> = {
	make_voice: "tts", cut_out_subject: "cutout", upscale_clip: "upscale", image_to_3d: "imageTo3d", rig_model: "autoRig",
};

/** The timeline as small ops: only with live sync. Without it get_status reads and submit_draft changes, in far fewer words. */
const LIVE_TOOLS: readonly string[] = ["read_timeline", "apply_ops", "read_changes"];

/**
 * Arguments a tool does not have. One that picks what to work on (an ID, or a known argument's name nearly right) is
 * refused: an answer about something else than was asked for looks right. Another is left out, and the answer says so.
 */
function unknownArguments(name: string, args: Args): { refused?: string; leftOut?: string } {
	const schema = MCP_TOOLS.find((tool) => tool.name === name)?.inputSchema as { properties?: object; additionalProperties?: boolean } | undefined;
	// guide finds its topic under other names by itself; compare and state belong to the CLI, and the tools say what to do instead.
	if (!schema || schema.additionalProperties !== false || name === "guide") return {};
	const known = Object.keys(schema.properties ?? {});
	const unknown = Object.keys(args).filter((key) => !known.includes(key) && key !== "compare" && key !== "state");
	if (!unknown.length) return {};
	const near = (key: string) => known.some((other) => {
		const [a, b] = [key, other].map((each) => each.toLowerCase().replace(/[^a-z0-9]/g, ""));
		return a.length > 1 && (b.includes(a) || a.includes(b));
	});
	const takes = known.length ? `It takes ${known.join(", ")}.` : "It takes nothing.";
	const wrong = unknown.filter((key) => /ids?$/i.test(key) || near(key));
	return wrong.length ? { refused: `${name} takes no ${wrong.join(", ")}. ${takes}` } : { leftOut: `${name} takes no ${unknown.join(", ")}: left out. ${takes}` };
}

function rpcError(id: JsonRpcId, code: number, message: string) {
	return { jsonrpc: "2.0", id, error: { code, message } };
}

async function answer(message: JsonRpcMessage, context: ToolContext) {
	const id = message.id ?? null;
	if (message.jsonrpc !== "2.0" || typeof message.method !== "string") return rpcError(id, -32600, "Invalid request");
	const params = (message.params && typeof message.params === "object" ? message.params : {}) as Args;
	switch (message.method) {
		case "initialize": {
			noteMcpClient(params.clientInfo);
			const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
			return { jsonrpc: "2.0", id, result: {
				protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
				capabilities: { tools: { listChanged: false } },
				serverInfo: SERVER_INFO, instructions: liveSyncEnabled() ? INSTRUCTIONS + LIVE_INSTRUCTIONS : INSTRUCTIONS,
			} };
		}
		case "ping": return { jsonrpc: "2.0", id, result: {} };
		// Narration, voice isolation, cutout, upscaling, 3D models and skeletons each need their command; without it the tool is not offered.
		case "tools/list": return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS.filter((tool) => {
			if (context.few && !FEW_TOOLS.includes(tool.name)) return false;
			if (LIVE_TOOLS.includes(tool.name) && !liveSyncEnabled()) return false;
			const setting = OPTIONAL_TOOLS[tool.name];
			const value = setting && context[setting];
			return !setting || (typeof value === "string" ? !!value.trim() : !!value);
		}) } };
		case "tools/call": {
			const name = params.name;
			const args = (params.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Args;
			if (typeof name !== "string") return rpcError(id, -32602, "Pass the tool name.");
			noteMcpCall(name, args.projectId);
			try {
				const { refused, leftOut } = unknownArguments(name, args);
				const answered = refused ? failure(refused) : await callTool(name, args, context);
				const result = leftOut ? { ...answered, content: [...answered.content, { type: "text" as const, text: leftOut }] } : answered;
				// A confirmed change shows in the editor's indicator as applied (or not), not only as a call.
				const outcome = mcpOutcome(name, result);
				if (outcome) noteMcpCall(name, args.projectId, Date.now(), outcome);
				return { jsonrpc: "2.0", id, result };
			} catch (error) {
				if (error instanceof UnknownTool) return rpcError(id, -32602, `Unknown tool: ${name}`);
				return { jsonrpc: "2.0", id, result: failure(error instanceof Error ? error.message : String(error)) };
			}
		}
		default: return rpcError(id, -32601, `Method not found: ${message.method}`);
	}
}

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(value, { status, headers: { "Cache-Control": "no-store", ...headers } });

/**
 * Tells agents apart: the first answer gives each its own id, which it sends with every later request. Nothing is kept
 * of it here, so a client that sends none (or one from before a restart) works the same.
 */
const SESSION_HEADER = "Mcp-Session-Id";
const SESSION = /^[\w-]{1,64}$/;

export async function handleMcp(req: Request, workspace: string, options: McpOptions = {}): Promise<Response> {
	const url = new URL(req.url);
	// Local clients only, and never a web page of another origin (DNS rebinding), as for the agent CLI.
	if (!["localhost", "127.0.0.1"].includes(url.hostname) || isForeignOrigin(req) || req.headers.get("sec-fetch-site") === "cross-site") {
		return json(rpcError(null, -32000, "Use the MCP endpoint of the local editor server."), 403);
	}
	if (req.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
	// Up to 16 MB (an agent's many ops in one call), checked while it is read.
	const body = await readJsonLimited(req, 16 * 1024 * 1024);
	if (body === TOO_LARGE) return json(rpcError(null, -32600, "Request too large: send at most 16 MB at once."), 413);
	if (body === null) return json(rpcError(null, -32700, "Parse error"), 400);
	const messages = (Array.isArray(body) ? body : [body]) as JsonRpcMessage[];
	if (!messages.length || messages.some((message) => !message || typeof message !== "object")) {
		return json(rpcError(null, -32600, "Invalid request"), 400);
	}
	// Notifications and responses from the client need no answer.
	const requests = messages.filter((message) => message.id !== undefined && message.method !== undefined);
	if (!requests.length) return new Response(null, { status: 202 });
	const session = req.headers.get(SESSION_HEADER) ?? "";
	const drafts: ToolContext["drafts"] = (signal, waitMs, job): DraftContext => ({
		workspace, signal, waitMs, ...(job && { onStays: job.onStays }),
		...((job || SESSION.test(session)) && { client: `${SESSION.test(session) ? session : ""}${job ? `/${job.as}` : ""}` }),
		editorOpen: options.editorOpen ?? ((projectId) => askEditorOpen(url.origin, projectId, signal)),
		openHidden: "openHidden" in options ? options.openHidden : hiddenEditorEnabled()
			? (projectId) => openHiddenEditor({ projectId, origin: url.origin, workspace })
			: null,
		applyOnServer: "applyOnServer" in options ? options.applyOnServer : (projectId, rev) => applyPendingDraftOnServer(workspace, projectId, rev, signal),
	});
	const context: ToolContext = {
		...drafts(req.signal, options.waitMs ?? DRAFT_WAIT_MS), drafts, origin: url.origin, workspace,
		launch: options.launch ?? launchBrowser, jobWaitMs: options.jobWaitMs ?? JOB_WAIT_MS,
		filesRoot: options.filesRoot ?? path.resolve(process.env.AGENT_FILES_ROOT ?? workspace),
		tts: "tts" in options ? options.tts : voiceTool(),
		separate: "separate" in options ? options.separate : process.env.BOPENCUT_SEPARATE,
		cutout: "cutout" in options ? options.cutout : process.env.BOPENCUT_CUTOUT,
		upscale: "upscale" in options ? options.upscale : process.env.BOPENCUT_UPSCALE,
		imageTo3d: "imageTo3d" in options ? options.imageTo3d : process.env.BOPENCUT_IMAGE_TO_3D,
		autoRig: "autoRig" in options ? options.autoRig : process.env.BOPENCUT_AUTO_RIG,
		...(options.words && { words: options.words }),
		...(options.runner && { runner: options.runner }),
		few: url.searchParams.get("tools") === "few",
	};
	const answers = [];
	for (const message of requests) answers.push(await answer(message, context));
	const starts = requests.some(({ method }) => method === "initialize");
	return json(Array.isArray(body) ? answers : answers[0], 200, starts ? { [SESSION_HEADER]: randomUUID() } : {});
}
