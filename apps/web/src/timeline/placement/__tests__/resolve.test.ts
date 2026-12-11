import { describe, expect, test } from "bun:test";
import type {
	AudioElement,
	AudioTrack,
	GraphicElement,
	GraphicTrack,
	OverlayTrack,
	SceneTracks,
	TextElement,
	TextTrack,
	TimelineTrack,
	VideoElement,
	VideoTrack,
} from "@/timeline";
import type { Transform } from "@/rendering";
import { resolveTrackPlacement } from "@/timeline/placement";
import { emptyMainTakesDrop } from "@/timeline/placement/main-track";
import { buildMoveGroup, resolveGroupMove } from "@/timeline/group-move";
import { computeDropTarget } from "@/timeline/components/drop-target";
import { getTrackHeight } from "@/timeline/components/track-layout";
import { mediaTime, ZERO_MEDIA_TIME, TICKS_PER_SECOND } from "@/wasm";

function buildTransform(): Transform {
	return {
		scaleX: 1,
		scaleY: 1,
		position: { x: 0, y: 0 },
		rotate: 0,
	};
}

type TestElement = AudioElement | GraphicElement | TextElement | VideoElement;

function buildElement(params: {
	id: string;
	type: "audio";
	startTime: number;
	duration: number;
}): AudioElement;
function buildElement(params: {
	id: string;
	type: "graphic";
	startTime: number;
	duration: number;
}): GraphicElement;
function buildElement(params: {
	id: string;
	type: "text";
	startTime: number;
	duration: number;
}): TextElement;
function buildElement(params: {
	id: string;
	type: "video";
	startTime: number;
	duration: number;
}): VideoElement;
function buildElement({
	id,
	type,
	startTime,
	duration,
}: {
	id: string;
	type: TestElement["type"];
	startTime: number;
	duration: number;
}): TestElement {
	switch (type) {
		case "audio":
			return {
				id,
				type: "audio",
				name: id,
				startTime: mediaTime({ ticks: startTime }),
				duration: mediaTime({ ticks: duration }),
				trimStart: ZERO_MEDIA_TIME,
				trimEnd: ZERO_MEDIA_TIME,
				params: { volume: 1, muted: false },
				sourceType: "upload",
				mediaId: `media-${id}`,
			} satisfies AudioElement;
		case "graphic":
			return {
				id,
				type: "graphic",
				name: id,
				startTime: mediaTime({ ticks: startTime }),
				duration: mediaTime({ ticks: duration }),
				trimStart: ZERO_MEDIA_TIME,
				trimEnd: ZERO_MEDIA_TIME,
				definitionId: `graphic-${id}`,
				params: {
					"transform.positionX": 0,
					"transform.positionY": 0,
					"transform.scaleX": 1,
					"transform.scaleY": 1,
					"transform.rotate": 0,
					opacity: 1,
				},
			} satisfies GraphicElement;
		case "text":
			return {
				id,
				type: "text",
				name: id,
				startTime: mediaTime({ ticks: startTime }),
				duration: mediaTime({ ticks: duration }),
				trimStart: ZERO_MEDIA_TIME,
				trimEnd: ZERO_MEDIA_TIME,
				params: {
					content: id,
					fontSize: 32,
					fontFamily: "sans-serif",
					color: "#ffffff",
					"background.enabled": false,
					"background.color": "#000000",
					textAlign: "left",
					fontWeight: "normal",
					fontStyle: "normal",
					textDecoration: "none",
					"transform.positionX": 0,
					"transform.positionY": 0,
					"transform.scaleX": 1,
					"transform.scaleY": 1,
					"transform.rotate": 0,
					opacity: 1,
				},
			} satisfies TextElement;
		case "video":
			return {
				id,
				type: "video",
				name: id,
				startTime: mediaTime({ ticks: startTime }),
				duration: mediaTime({ ticks: duration }),
				trimStart: ZERO_MEDIA_TIME,
				trimEnd: ZERO_MEDIA_TIME,
				mediaId: `media-${id}`,
				params: {
					"transform.positionX": 0,
					"transform.positionY": 0,
					"transform.scaleX": 1,
					"transform.scaleY": 1,
					"transform.rotate": 0,
					opacity: 1,
				},
			} satisfies VideoElement;
	}

	throw new Error(`Unsupported test element type: ${type}`);
}

type BuildTrackParams =
	| {
			id: string;
			type: "audio";
			elements?: AudioTrack["elements"];
	  }
	| {
			id: string;
			type: "graphic";
			elements?: GraphicTrack["elements"];
	  }
	| {
			id: string;
			type: "text";
			elements?: TextTrack["elements"];
	  }
	| {
			id: string;
			type: "video";
			elements?: VideoTrack["elements"];
	  };

function buildTrack(params: {
	id: string;
	type: "audio";
	elements?: AudioTrack["elements"];
}): AudioTrack;
function buildTrack(params: {
	id: string;
	type: "graphic";
	elements?: GraphicTrack["elements"];
}): GraphicTrack;
function buildTrack(params: {
	id: string;
	type: "text";
	elements?: TextTrack["elements"];
}): TextTrack;
function buildTrack(params: {
	id: string;
	type: "video";
	elements?: VideoTrack["elements"];
}): VideoTrack;
function buildTrack(params: BuildTrackParams): TimelineTrack {
	const { id, type } = params;

	switch (type) {
		case "audio":
			return {
				id,
				type: "audio",
				name: id,
				elements: params.elements ?? [],
				muted: false,
			};
		case "graphic":
			return {
				id,
				type: "graphic",
				name: id,
				elements: params.elements ?? [],
				hidden: false,
			};
		case "text":
			return {
				id,
				type: "text",
				name: id,
				elements: params.elements ?? [],
				hidden: false,
			};
		case "video":
			return {
				id,
				type: "video",
				name: id,
				elements: params.elements ?? [],
				muted: false,
				hidden: false,
			};
	}

	throw new Error(`Unsupported test track type: ${type}`);
}

function buildTimeSpan({
	startTime,
	duration,
	excludeElementId,
}: {
	startTime: number;
	duration: number;
	excludeElementId?: string;
}) {
	return {
		startTime: mediaTime({ ticks: startTime }),
		duration: mediaTime({ ticks: duration }),
		excludeElementId,
	};
}

function buildSceneTracks({
	overlay = [],
	main,
	audio = [],
}: {
	overlay?: Array<OverlayTrack>;
	main?: VideoTrack;
	audio?: Array<AudioTrack>;
}): SceneTracks {
	return {
		overlay,
		main:
			main ??
			buildTrack({
				id: "video-main",
				type: "video",
			}),
		audio,
	};
}

test("moving two clips from the same source row keeps them together on the main track", () => {
	const elements = [
		buildElement({ id: "first", type: "video", startTime: 10, duration: 10 }),
		buildElement({ id: "second", type: "video", startTime: 25, duration: 10 }),
	];
	const tracks: SceneTracks = {
		overlay: [buildTrack({ id: "source", type: "video", elements })],
		main: buildTrack({ id: "main", type: "video", elements: [] }),
		audio: [],
	};
	const selection = elements.map(({ id }) => ({ trackId: "source", elementId: id }));
	const group = buildMoveGroup({ anchorRef: selection[1], selectedElements: selection, tracks });
	expect(group).not.toBeNull();
	const result = resolveGroupMove({
		group: group!,
		tracks,
		target: { kind: "existingTrack", anchorTargetTrackId: "main" },
		anchorStartTime: mediaTime({ ticks: 40 }),
	});
	expect(result?.createTracks).toEqual([]);
	expect(result?.moves).toEqual([
		{ sourceTrackId: "source", targetTrackId: "main", elementId: "second", newStartTime: mediaTime({ ticks: 15 }) },
		{ sourceTrackId: "source", targetTrackId: "main", elementId: "first", newStartTime: ZERO_MEDIA_TIME },
	]);
});

test("the hovered row stays available when the drag crosses another selected clip", () => {
	const duration = mediaTime({ ticks: 8000 });
	const target = computeDropTarget({
		tracks: {
			main: buildTrack({
				id: "main", type: "video",
				elements: [
					buildElement({ id: "anchor", type: "video", startTime: 0, duration }),
					buildElement({ id: "neighbor", type: "video", startTime: 2 * duration, duration }),
				],
			}),
			overlay: [],
			audio: [],
		},
		elementType: "video",
		mouseX: 0, mouseY: 10,
		playheadTime: ZERO_MEDIA_TIME,
		startTimeOverride: mediaTime({ ticks: 2 * duration }),
		elementDuration: duration,
		isExternalDrop: false,
		pixelsPerSecond: 100,
		zoomLevel: 1,
		excludeElementId: "anchor",
		excludeElementIds: new Set(["anchor", "neighbor"]),
	});
	expect(target).toMatchObject({ trackIndex: 0, isNewTrack: false });
});

describe("resolveTrackPlacement", () => {
	test("explicit insertion rechecks the actual position after drop rounding", () => {
		const track = buildTrack({ id: "occupied", type: "video", elements: [
			buildElement({ id: "existing", type: "video", startTime: 0, duration: 1100 }),
		] });
		const tracks = buildSceneTracks({ overlay: [track] });
		const insert = (ticks: number) => resolveTrackPlacement({
			tracks, elementType: "video", strategy: { type: "explicit", trackId: track.id },
			timeSpans: [{ startTime: mediaTime({ ticks }), duration: mediaTime({ ticks: 1000 }) }],
		});
		expect(insert(1000)).toBeNull();
		expect(insert(1100)).toMatchObject({ kind: "existingTrack", trackId: track.id });
	});

	test("an external file dropped between video rows creates its track in the gap", () => {
		const tracks = buildSceneTracks({ overlay: [buildTrack({ id: "upper", type: "video" }), buildTrack({ id: "lower", type: "video" })] });
		expect(computeDropTarget({ tracks, elementType: "video", mouseX: 0, mouseY: getTrackHeight({ type: "video" }),
			playheadTime: ZERO_MEDIA_TIME, isExternalDrop: true, elementDuration: mediaTime({ ticks: 1000 }), pixelsPerSecond: 100, zoomLevel: 1,
		})).toMatchObject({ trackIndex: 1, isNewTrack: true });
	});
	test("an external file lands at the pointer, not at the playhead", () => {
		const tracks = buildSceneTracks({ overlay: [buildTrack({ id: "upper", type: "video" })] });
		// 500 px at 100 px per second is 5 s; the playhead is at 0.
		expect(computeDropTarget({ tracks, elementType: "video", mouseX: 500, mouseY: 10,
			playheadTime: ZERO_MEDIA_TIME, isExternalDrop: true, elementDuration: mediaTime({ ticks: 1000 }), pixelsPerSecond: 100, zoomLevel: 1,
		}).xPosition).toBe(mediaTime({ ticks: 5 * TICKS_PER_SECOND }));
	});
	test("explicit returns the requested compatible track", () => {
		const tracks = buildSceneTracks({
			overlay: [buildTrack({ id: "text-1", type: "text" })],
		});

		expect(
			resolveTrackPlacement({
				tracks,
				elementType: "text",
				timeSpans: [buildTimeSpan({ startTime: 2, duration: 3 })],
				strategy: { type: "explicit", trackId: "text-1" },
			}),
		).toEqual({
			kind: "existingTrack",
			trackId: "text-1",
			trackIndex: 0,
			trackType: "text",
		});
	});

	test("explicit rejects missing and incompatible tracks", () => {
		const tracks = buildSceneTracks({
			main: buildTrack({ id: "video-1", type: "video" }),
		});

		expect(
			resolveTrackPlacement({
				tracks,
				elementType: "text",
				timeSpans: [buildTimeSpan({ startTime: 0, duration: 1 })],
				strategy: { type: "explicit", trackId: "missing" },
			}),
		).toBeNull();

		expect(
			resolveTrackPlacement({
				tracks,
				elementType: "text",
				timeSpans: [buildTimeSpan({ startTime: 0, duration: 1 })],
				strategy: { type: "explicit", trackId: "video-1" },
			}),
		).toBeNull();
	});

	test("firstAvailable picks the first compatible track without overlap", () => {
		const tracks = buildSceneTracks({
			overlay: [
				buildTrack({
					id: "text-1",
					type: "text",
					elements: [
						buildElement({ id: "a", type: "text", startTime: 0, duration: 5 }),
					],
				}),
				buildTrack({ id: "text-2", type: "text" }),
			],
		});

		expect(
			resolveTrackPlacement({
				tracks,
				elementType: "text",
				timeSpans: [buildTimeSpan({ startTime: 2, duration: 1 })],
				strategy: { type: "firstAvailable" },
			}),
		).toEqual({
			kind: "existingTrack",
			trackId: "text-2",
			trackIndex: 1,
			trackType: "text",
		});
	});

	test("firstAvailable creates a new track when all compatible tracks are full", () => {
		const tracks = buildSceneTracks({
			overlay: [
				buildTrack({
					id: "graphic-1",
					type: "graphic",
					elements: [
						buildElement({
							id: "a",
							type: "graphic",
							startTime: 0,
							duration: 5,
						}),
					],
				}),
			],
			main: buildTrack({
				id: "video-main",
				type: "video",
			}),
			audio: [buildTrack({ id: "audio-1", type: "audio" })],
		});

		expect(
			resolveTrackPlacement({
				tracks,
				elementType: "graphic",
				timeSpans: [buildTimeSpan({ startTime: 1, duration: 1 })],
				strategy: { type: "firstAvailable" },
			}),
		).toEqual({
			kind: "newTrack",
			trackType: "graphic",
			insertIndex: 0,
			insertPosition: null,
		});
	});

	test("preferIndex uses the preferred track when it fits", () => {
		const tracks = buildSceneTracks({
			audio: [buildTrack({ id: "audio-1", type: "audio" })],
		});

		expect(
			resolveTrackPlacement({
				tracks,
				elementType: "audio",
				timeSpans: [buildTimeSpan({ startTime: 3, duration: 2 })],
				strategy: {
					type: "preferIndex",
					trackIndex: 0,
					hoverDirection: "below",
				},
			}),
		).toEqual({
			kind: "newTrack",
			trackType: "audio",
			insertIndex: 1,
			insertPosition: "below",
		});
	});

	test("preferIndex creates a new overlay track above the main track", () => {
		const tracks = buildSceneTracks({
			main: buildTrack({ id: "video-main", type: "video" }),
			audio: [buildTrack({ id: "audio-1", type: "audio" })],
		});

		expect(
			resolveTrackPlacement({
				tracks,
				elementType: "graphic",
				timeSpans: [buildTimeSpan({ startTime: 1, duration: 2 })],
				strategy: {
					type: "preferIndex",
					trackIndex: 1,
					hoverDirection: "below",
				},
			}),
		).toEqual({
			kind: "newTrack",
			trackType: "graphic",
			insertIndex: 0,
			insertPosition: "above",
		});
	});

	test("preferIndex keeps audio tracks below the main track", () => {
		const tracks = buildSceneTracks({
			overlay: [buildTrack({ id: "text-1", type: "text" })],
			main: buildTrack({ id: "video-main", type: "video" }),
			audio: [buildTrack({ id: "audio-1", type: "audio" })],
		});

		expect(
			resolveTrackPlacement({
				tracks,
				elementType: "audio",
				timeSpans: [buildTimeSpan({ startTime: 0, duration: 1 })],
				strategy: {
					type: "preferIndex",
					trackIndex: 0,
					hoverDirection: "above",
					createNewTrackOnly: true,
				},
			}),
		).toEqual({
			kind: "newTrack",
			trackType: "audio",
			insertIndex: 2,
			insertPosition: "below",
		});
	});

	test("alwaysNew honors highest and default insertion rules", () => {
		const tracks = buildSceneTracks({
			main: buildTrack({ id: "video-main", type: "video" }),
			audio: [buildTrack({ id: "audio-1", type: "audio" })],
		});

		expect(
			resolveTrackPlacement({
				tracks,
				elementType: "audio",
				timeSpans: [],
				strategy: { type: "alwaysNew", position: "highest" },
			}),
		).toEqual({
			kind: "newTrack",
			trackType: "audio",
			insertIndex: 1,
			insertPosition: null,
		});

		expect(
			resolveTrackPlacement({
				tracks,
				elementType: "audio",
				timeSpans: [],
				strategy: { type: "alwaysNew", position: "default" },
			}),
		).toEqual({
			kind: "newTrack",
			trackType: "audio",
			insertIndex: 2,
			insertPosition: null,
		});
	});

	test("batch time spans reject tracks when any span overlaps", () => {
		const tracks = buildSceneTracks({
			audio: [
				buildTrack({
					id: "audio-1",
					type: "audio",
					elements: [
						buildElement({ id: "a", type: "audio", startTime: 0, duration: 4 }),
						buildElement({
							id: "b",
							type: "audio",
							startTime: 10,
							duration: 4,
						}),
					],
				}),
			],
		});

		expect(
			resolveTrackPlacement({
				tracks,
				elementType: "audio",
				timeSpans: [
					buildTimeSpan({ startTime: 5, duration: 2 }),
					buildTimeSpan({ startTime: 11, duration: 2 }),
				],
				strategy: { type: "firstAvailable" },
			}),
		).toEqual({
			kind: "newTrack",
			trackType: "audio",
			insertIndex: 1,
			insertPosition: null,
		});
	});

	test("handles main-only timelines, single tracks, and track-type derivation", () => {
		expect(
			resolveTrackPlacement({
				tracks: buildSceneTracks({}),
				elementType: "video",
				timeSpans: [buildTimeSpan({ startTime: 0, duration: 3 })],
				strategy: {
					type: "preferIndex",
					trackIndex: 0,
					hoverDirection: "below",
					createNewTrackOnly: true,
				},
			}),
		).toEqual({
			kind: "newTrack",
			trackType: "video",
			insertIndex: 0,
			insertPosition: "above",
		});

		expect(
			resolveTrackPlacement({
				tracks: buildSceneTracks({
					audio: [buildTrack({ id: "audio-1", type: "audio" })],
				}),
				elementType: "audio",
				timeSpans: [],
				strategy: { type: "alwaysNew", position: "default" },
			}),
		).toEqual({
			kind: "newTrack",
			trackType: "audio",
			insertIndex: 2,
			insertPosition: null,
		});
	});

	test("existingTrack on main video includes adjustedStartTime when start snaps", () => {
		const tracks = buildSceneTracks({
			main: buildTrack({
				id: "video-main",
				type: "video",
				elements: [
					buildElement({ id: "a", type: "video", startTime: 5, duration: 5 }),
				],
			}),
		});

		expect(
			resolveTrackPlacement({
				tracks,
				elementType: "video",
				timeSpans: [buildTimeSpan({ startTime: 2, duration: 2 })],
				strategy: { type: "explicit", trackId: "video-main" },
			}),
		).toEqual({
			kind: "existingTrack",
			trackId: "video-main",
			trackIndex: 0,
			trackType: "video",
			adjustedStartTime: ZERO_MEDIA_TIME,
		});
	});

	test("preferIndex uses vertical drag direction when hovered track is incompatible", () => {
		const tracks = buildSceneTracks({
			overlay: [buildTrack({ id: "text-1", type: "text" })],
			main: buildTrack({ id: "video-main", type: "video" }),
			audio: [buildTrack({ id: "audio-1", type: "audio" })],
		});

		expect(
			resolveTrackPlacement({
				tracks,
				elementType: "audio",
				timeSpans: [buildTimeSpan({ startTime: 0, duration: 1 })],
				strategy: {
					type: "preferIndex",
					trackIndex: 0,
					hoverDirection: "above",
					verticalDragDirection: "down",
				},
			}),
		).toEqual({
			kind: "newTrack",
			trackType: "audio",
			insertIndex: 2,
			insertPosition: "below",
		});
	});
});

describe("a locked track takes no clips", () => {
	const locked = <T extends TimelineTrack>(track: T): T => ({ ...track, locked: true });

	test("a drop over a locked track goes to a new track, like an occupied spot", () => {
		const tracks = buildSceneTracks({ overlay: [locked(buildTrack({ id: "locked", type: "video" }))] });
		expect(computeDropTarget({ tracks, elementType: "video", mouseX: 0, mouseY: 10,
			playheadTime: ZERO_MEDIA_TIME, isExternalDrop: true, elementDuration: mediaTime({ ticks: 1000 }), pixelsPerSecond: 100, zoomLevel: 1,
		})).toMatchObject({ isNewTrack: true });
		expect(resolveTrackPlacement({
			tracks, elementType: "video", strategy: { type: "explicit", trackId: "locked" },
			timeSpans: [buildTimeSpan({ startTime: 0, duration: 1000 })],
		})).toBeNull();
	});

	test("a file dropped on an empty, locked Main goes to a new track", () => {
		const empty = buildSceneTracks({});
		expect(emptyMainTakesDrop(empty, "video")).toBe(true);
		expect(emptyMainTakesDrop(empty, "audio")).toBe(false);
		const lockedMain = { ...empty, main: locked(empty.main as VideoTrack) };
		expect(emptyMainTakesDrop(lockedMain, "video")).toBe(false);
		expect(computeDropTarget({ tracks: lockedMain, elementType: "video", mouseX: 0, mouseY: 10,
			playheadTime: ZERO_MEDIA_TIME, isExternalDrop: true, elementDuration: mediaTime({ ticks: 1000 }), pixelsPerSecond: 100, zoomLevel: 1,
		})).toMatchObject({ isNewTrack: true });
	});

	test("the first track with room skips a locked track", () => {
		const tracks = buildSceneTracks({
			overlay: [locked(buildTrack({ id: "text-1", type: "text" })), buildTrack({ id: "text-2", type: "text" })],
		});
		expect(resolveTrackPlacement({
			tracks, elementType: "text", strategy: { type: "firstAvailable" },
			timeSpans: [buildTimeSpan({ startTime: 0, duration: 1 })],
		})).toMatchObject({ kind: "existingTrack", trackId: "text-2" });
	});

	test("clips moved onto a locked track are refused there", () => {
		const elements = [buildElement({ id: "moving", type: "video", startTime: 0, duration: 10 })];
		const tracks: SceneTracks = {
			overlay: [locked(buildTrack({ id: "locked", type: "video" })), buildTrack({ id: "source", type: "video", elements })],
			main: buildTrack({ id: "main", type: "video" }),
			audio: [],
		};
		const selection = [{ trackId: "source", elementId: "moving" }];
		const group = buildMoveGroup({ anchorRef: selection[0], selectedElements: selection, tracks });
		expect(resolveGroupMove({
			group: group!, tracks, anchorStartTime: mediaTime({ ticks: 100 }),
			target: { kind: "existingTrack", anchorTargetTrackId: "locked" },
		})).toBeNull();
		expect(resolveGroupMove({
			group: group!, tracks, anchorStartTime: mediaTime({ ticks: 100 }),
			target: { kind: "existingTrack", anchorTargetTrackId: "main" },
		})).not.toBeNull();
	});
});
