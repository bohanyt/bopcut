import type { MediaType } from "@/media/types";
import type {
	TProject,
	TProjectMetadata,
	TTimelineViewState,
} from "@/project/types";
import type { TScene } from "@/timeline";

export interface StorageAdapter<T> {
	get(key: string): Promise<T | null>;
	set(args: { key: string; value: T }): Promise<void>;
	remove(key: string): Promise<void>;
	list(): Promise<string[]>;
	clear(): Promise<void>;
}

/** A file as chosen on disk: its name, size and modification time. */
export interface ImportedFile {
	name: string;
	size: number;
	lastModified: number;
}

export interface MediaAssetData {
	id: string;
	name: string;
	fileName?: string;
	fileType?: string;
	type: MediaType;
	size: number;
	lastModified: number;
	width?: number;
	height?: number;
	duration?: number;
	fps?: number;
	hasVariableGifDelay?: boolean;
	/**
	 * The file chosen at import when the stored file is a conversion of it (a GIF stored as video):
	 * choosing that file again reuses this asset instead of converting it again.
	 */
	importedFrom?: ImportedFile;
	hasAudio?: boolean;
	ephemeral?: boolean;
	thumbnailUrl?: string;
	/**
	 * Imported by a draft that has not committed yet. Loading a project skips staged media unless
	 * the project's timeline uses them, so another tab never picks up a file a failed draft deletes.
	 */
	staged?: boolean;
	/** A relink put another file in its place on the timeline while its own was missing (see setMediaReplaced). */
	replaced?: boolean;
	/** Spoken words of the file (source seconds), for cuts that never chop a word. */
	words?: import("@/media/words").SourceWord[];
	/** The beats of its music, once a person asked to see them (see media/beats.ts). */
	beats?: import("@/media/beats").MediaBeats;
	/**
	 * The audio track that is heard (0-based among the file's audio tracks), when it is not the first:
	 * the preview, the export, waveforms, words, silences and loudness all read it (see audioTrackOf).
	 */
	audioTrack?: number;
	/** How many audio tracks the file has, when it has more than one. */
	audioTracks?: number;
	/** The licence and credit of a sound found online (Openverse), for the video's description. */
	credit?: import("@/sounds/sound-credit").MediaCredit;
	/** The file is the small copy of an online video, edited while its full quality downloads. */
	light?: import("@/media/light-version").LightVersion;
}

export type SerializedScene = Omit<TScene, "createdAt" | "updatedAt"> & {
	createdAt: string;
	updatedAt: string;
};

export type SerializedProjectMetadata = Omit<
	TProjectMetadata,
	"createdAt" | "updatedAt"
> & {
	createdAt: string;
	updatedAt: string;
};

export type SerializedProject = Omit<TProject, "metadata" | "scenes"> & {
	metadata: SerializedProjectMetadata;
	scenes: SerializedScene[];
	/** Overlay returned by disk storage. Older projects have view state inline. */
	navigation?: ProjectNavigation;
};

export type ProjectSummary = {
	metadata: Omit<SerializedProjectMetadata, "duration"> & { duration?: number };
	version: number;
};

/** A project whose file cannot be read. `versionAt`: when its latest earlier version was kept; null when it has none. */
export type DamagedProject = { id: string; name: string; versionAt: string | null };

export type ProjectNavigation = {
	currentSceneId: string;
	timelineViewState?: TTimelineViewState;
};

/**
 * Why an earlier version was kept: before an agent's draft, after an export, because the person (or their
 * agent) saved it, or before going back to another version.
 */
export type VersionKind = "draft" | "export" | "saved" | "restore";

/** An earlier version of a project, as the list shows it (see services/storage/server/versions.ts). */
export type ProjectVersion = {
	id: string;
	/** When it was kept (ISO). */
	at: string;
	kind: VersionKind;
	/** The draft's label, the exported file, or the name it was saved under. */
	label?: string;
	/** The project's length, in the timeline's ticks. */
	duration: number;
	/** Clips in all its timelines. */
	clips: number;
	/** The stored project it is a copy of. */
	revision: string;
	/** The last agent's draft that started from this copy: when it was applied, and how many changes it made. */
	draft?: { at: string; changes: number };
	/** Before an agent's draft: the notes of the edits the draft staged for the person's review, when its changes are kept too. */
	staged?: string[];
};

export interface StorageConfig {
	projectsDb: string;
	mediaDb: string;
	savedSoundsDb: string;
	version: number;
}

// TypeScript type augmentation to add async iterator methods to FileSystemDirectoryHandle
// These methods are part of the File System Access API spec but may not be in all type definitions
declare global {
	interface FileSystemDirectoryHandle {
		keys(): AsyncIterableIterator<string>;
		values(): AsyncIterableIterator<FileSystemHandle>;
		entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
	}
}
