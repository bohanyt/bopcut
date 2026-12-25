"use client";

// The Voice tab of the sounds panel (#1716): typed words, spoken by the key saved in Setup or by the person's own
// command, laid on the timeline from the playhead.
import { useEffect, useId } from "react";
import { HOSTED_VOICES, MAX_VOICE_STYLE } from "@/agent/voice-options";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useEditor } from "@/editor/use-editor";
import { loadOwnVoices, loadReadAloud, readTyped, useOwnVoices, useReadAloud, useTypedVoice, useVoiceChoice, useVoiceText } from "@/editing/read-aloud";
import { useI18n } from "@/i18n/provider";
import { SPEECH_SERVICE_INFO } from "@/transcription/speech-services";

/** What one request takes. */
const MAX_TEXT = 5000;
/** The speeds offered for a command that takes one. */
const SPEEDS = [0.75, 0.9, 1, 1.1, 1.25, 1.5];
/** A choice needs a value: the command's own default. */
const DEFAULT_OWN = "default";

export function VoiceView() {
	const { t } = useI18n();
	const editor = useEditor();
	const { available, by } = useReadAloud();
	const { voice, style, ownVoice, speed } = useVoiceChoice();
	const { own } = useOwnVoices();
	const projectId = useEditor((editor) => editor.project.getActiveOrNull()?.metadata.id ?? null);
	const text = useVoiceText((typed) => (typed.projectId === projectId ? typed.text : ""));
	const setText = (next: string) => useVoiceText.setState({ projectId, text: next });
	const { running } = useTypedVoice();
	const id = useId();

	// Asked again when the person comes back from pasting a key in Setup.
	useEffect(() => {
		const ask = () => {
			if (useReadAloud.getState().available !== true) void loadReadAloud(fetch, { again: true });
		};
		ask();
		window.addEventListener("focus", ask);
		return () => window.removeEventListener("focus", ask);
	}, []);

	useEffect(() => {
		if (by === "command") void loadOwnVoices();
	}, [by]);

	if (available === null) return null;
	if (!available) {
		return (
			<div className="flex flex-col items-start gap-2 text-sm" data-voice-not-set-up>
				<p className="text-muted-foreground">{t("readAloud.needsKey")}</p>
				<a href="/?tab=setup" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">{t("readAloud.openSetup")}</a>
			</div>
		);
	}

	return (
		<ScrollArea className="min-h-0 flex-1">
			<form
				className="flex flex-col gap-3 p-px"
				onSubmit={(event) => {
					event.preventDefault();
					void readTyped({ editor, text });
				}}
			>
				<Textarea rows={5} className="field-sizing-content max-h-80" maxLength={MAX_TEXT} value={text} aria-label={t("readAloud.text")} placeholder={t("readAloud.textPlaceholder")} onChange={(event) => setText(event.target.value)} />
				{by !== "command" && (
					<>
						<div className="flex flex-col gap-1.5">
							<Label htmlFor={`${id}-voice`}>{t("readAloud.voice")}</Label>
							<Select value={voice} onValueChange={(next) => useVoiceChoice.setState({ voice: next })}>
								<SelectTrigger id={`${id}-voice`} className="w-full"><SelectValue /></SelectTrigger>
								<SelectContent>
									{HOSTED_VOICES.map(([name, character]) => <SelectItem key={name} value={name}>{name} · {t(`readAloud.character.${character}`)}</SelectItem>)}
								</SelectContent>
							</Select>
						</div>
						<div className="flex flex-col gap-1.5">
							<Label htmlFor={`${id}-style`}>{t("readAloud.style")}</Label>
							<Input id={`${id}-style`} value={style} maxLength={MAX_VOICE_STYLE} placeholder={t("readAloud.stylePlaceholder")} onChange={(event) => useVoiceChoice.setState({ style: event.target.value })} />
						</div>
					</>
				)}
				{by === "command" && !!own?.voices.length && (
					<div className="flex flex-col gap-1.5">
						<Label htmlFor={`${id}-own`}>{t("readAloud.voice")}</Label>
						<Select value={own.voices.some((entry) => entry.id === ownVoice) ? `v:${ownVoice}` : DEFAULT_OWN} onValueChange={(next) => useVoiceChoice.setState({ ownVoice: next === DEFAULT_OWN ? "" : next.slice(2) })}>
							<SelectTrigger id={`${id}-own`} className="w-full"><SelectValue /></SelectTrigger>
							<SelectContent>
								<SelectItem value={DEFAULT_OWN}>{t("readAloud.ownDefault")}</SelectItem>
								{own.voices.map((entry) => <SelectItem key={entry.id} value={`v:${entry.id}`}>{entry.name}</SelectItem>)}
							</SelectContent>
						</Select>
					</div>
				)}
				{by === "command" && own?.speed && (
					<div className="flex flex-col gap-1.5">
						<Label htmlFor={`${id}-speed`}>{t("readAloud.speed")}</Label>
						<Select value={String(speed)} onValueChange={(next) => useVoiceChoice.setState({ speed: Number(next) })}>
							<SelectTrigger id={`${id}-speed`} className="w-full"><SelectValue /></SelectTrigger>
							<SelectContent>
								{SPEEDS.map((value) => <SelectItem key={value} value={String(value)}>{value}×</SelectItem>)}
							</SelectContent>
						</Select>
					</div>
				)}
				<Button type="submit" disabled={running || !text.trim()}>
					{running && <Spinner className="size-4" />}
					{t(running ? "readAloud.adding" : "readAloud.add")}
				</Button>
				<p className="text-muted-foreground text-xs">
					{by === "command" || !by ? t("readAloud.usesCommand") : t("readAloud.usesKey", { service: SPEECH_SERVICE_INFO[by].name })}
				</p>
			</form>
		</ScrollArea>
	);
}
