"use client";

import { ArrowDown01Icon, ArrowUp01Icon, VolumeHighIcon, VolumeOffIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { NameField } from "@/components/editor/panels/properties/components/name-field";
import { SectionField } from "@/components/section";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import { angleColor } from "@/timeline/components/theme";
import type { AudioTrack, CompoundElement, TScene, VideoTrack } from "@/timeline/types";
import { angleOf, angleTracks, hasNoPicture, heardTracks, trackHasSound } from "../angles";
import { heardTrack, movedAngle, renamedTrack } from "../edit";
import { anglesCanFill, inFrameOf, sizeAngles } from "../framing";

/** The angles and the sounds of a multicam clip, the same under every piece of it, and the angle that this piece shows. */
export function MulticamSettings({ scene, piece, trackId }: { scene: TScene; piece: CompoundElement; trackId: string }) {
	const editor = useEditor();
	const { t } = useI18n();
	const angles = angleTracks(scene);
	const change = (apply: (scene: TScene) => TScene) => editor.timeline.changeMulticam({ sceneId: scene.id, change: apply });
	const hasAudio = (mediaId: string) => editor.media.getAssets().find(({ id }) => id === mediaId)?.hasAudio !== false;
	const hasSound = (track: VideoTrack | AudioTrack) => trackHasSound(track, hasAudio);

	const speaker = (track: VideoTrack | AudioTrack) => {
		const heard = !track.muted && hasSound(track);
		return (
			<Button
				size="icon"
				variant="text"
				aria-label={t("multicam.soundOf", { name: track.name })}
				aria-pressed={heard}
				title={t(heard ? "multicam.heard" : "multicam.notHeard")}
				disabled={!hasSound(track)}
				data-heard={track.id}
				className={heard ? "shrink-0" : "text-muted-foreground shrink-0"}
				onClick={() => change((now) => heardTrack(now, track.id, !heard))}
			>
				<HugeiconsIcon icon={heard ? VolumeHighIcon : VolumeOffIcon} className="size-4" />
			</Button>
		);
	};
	const heardSounds = heardTracks(scene, hasAudio);
	const sizes = useEditor((e) => anglesCanFill(scene, inFrameOf(e))) && ([["properties.fit", "multicam.fitHint", false], ["properties.fill", "multicam.fillHint", true]] as const).map(([label, hint, fill]) => (
		<Button
			key={label}
			variant="text"
			size="text"
			className="text-muted-foreground hover:text-foreground text-xs"
			title={t(hint)}
			aria-label={`${t(label)}: ${t(hint)}`}
			data-size-angles={fill ? "fill" : "fit"}
			onClick={() => sizeAngles(editor, scene.id, fill)}
		>
			{t(label)}
		</Button>
	));

	const editSound = async () => {
		await editor.scenes.enterCompound({ trackId, elementId: piece.id });
		if (editor.scenes.getActiveScene().id !== scene.id) return;
		editor.selection.setSelectedElements({ elements: heardSounds.flatMap((track) => track.elements.map(({ id }) => ({ trackId: track.id, elementId: id }))) });
	};

	return (
		<>
			<SectionField label={t("multicam.angles")} afterLabel={sizes}>
				<ul className="flex flex-col gap-1" data-multicam-angles="">
					{angles.map((track, index) => (
						<li key={track.id} className="flex items-center gap-1">
							<span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-sm text-xs font-bold text-black tabular-nums" style={{ backgroundColor: angleColor(index + 1) }}>{index + 1}</span>
							<NameField className="min-w-0 flex-1" label={t("multicam.angleName", { number: index + 1 })} value={track.name} onRename={(name) => change((now) => renamedTrack(now, track.id, name))} />
							{speaker(track)}
							{angles.length > 1 && ([[ArrowUp01Icon, -1, "multicam.moveUp"], [ArrowDown01Icon, 1, "multicam.moveDown"]] as const).map(([icon, by, label]) => (
								<Button
									key={label}
									size="icon"
									variant="text"
									className="text-muted-foreground w-5 shrink-0"
									aria-label={t(label, { name: track.name })}
									title={t(label, { name: track.name })}
									disabled={index + by < 0 || index + by >= angles.length}
									onClick={() => change((now) => movedAngle(now, track.id, index + by))}
								>
									<HugeiconsIcon icon={icon} className="size-4" />
								</Button>
							))}
						</li>
					))}
				</ul>
			</SectionField>
			{scene.tracks.audio.length > 0 && (
				<SectionField label={t("multicam.sounds")}>
					<ul className="flex flex-col gap-1" data-multicam-sounds="">
						{scene.tracks.audio.map((track) => (
							<li key={track.id} className="flex items-center gap-1">
								<NameField className="min-w-0 flex-1" label={t("multicam.soundName")} value={track.name} onRename={(name) => change((now) => renamedTrack(now, track.id, name))} />
								{speaker(track)}
							</li>
						))}
					</ul>
				</SectionField>
			)}
			{heardSounds.filter(({ type }) => type === "video").length > 1 && <p className="text-muted-foreground text-xs" data-multicam-echo="">{t("multicam.echo")}</p>}
			{heardSounds.length > 0 && (
				<Button size="sm" variant="outline" onClick={() => void editSound()}>{t("multicam.editSound")}</Button>
			)}
			<SectionField label={t("multicam.pieceShows")}>
				<Select
					value={String(angleOf(scene, piece)?.number)}
					disabled={piece.locked}
					onValueChange={(number) => void editor.timeline.setAngle({ elements: [{ trackId, elementId: piece.id }], number: Number(number) })}
				>
					<SelectTrigger className="w-full" aria-label={t("multicam.pieceShows")}><SelectValue /></SelectTrigger>
					<SelectContent>
						{angles.map(({ id, name }, index) => (
							<SelectItem key={id} value={String(index + 1)} disabled={hasNoPicture(scene, { ...piece, angle: id })}>{t("multicam.angle", { number: index + 1, name })}</SelectItem>
						))}
					</SelectContent>
				</Select>
			</SectionField>
		</>
	);
}
