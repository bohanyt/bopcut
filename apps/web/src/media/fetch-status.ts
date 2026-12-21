import type { FetchProgress } from "@/media/convert-progress";
import type { createTranslator } from "@/i18n/translate";
import { timeLeftMessage } from "@/utils/time-left";

type Translate = ReturnType<typeof createTranslator>;

/** What is said while something is fetched: the percent and time left once they are known, else the bytes so far. */
export function fetchStatus(t: Translate, progress: FetchProgress | null): string {
	if (progress?.fraction != null) {
		const percent = t("assets.fetchingPercent", { percent: Math.floor(progress.fraction * 100) });
		return progress.secondsLeft === null ? percent : `${percent} · ${timeLeftMessage(t, progress.secondsLeft)}`;
	}
	if (progress?.bytes) {
		const mb = progress.bytes / (1024 * 1024);
		return t("assets.fetchingBytes", { size: mb < 10 ? Math.max(0.1, Math.round(mb * 10) / 10) : Math.round(mb) });
	}
	return t("assets.fetchingSection");
}

/** Errors the Setup checklist helps with: yt-dlp or ffmpeg missing, or a site asking to sign in. */
export const needsSetup = (error: string) => /yt-dlp|ffmpeg|cookie|sign in|log ?in|confirm you.re not a bot/i.test(error);
