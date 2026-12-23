"use client";

import { useEffect, useRef, useState } from "react";
import { type AccountsStatus, COOKIE_BROWSERS, type CookieBrowser, type CookieCheck, type SpeechCheck, WORDS_LANGUAGES, wordsLanguageName } from "@/accounts/types";
import { SPEECH_SERVICE_INFO, SPEECH_SERVICES } from "@/transcription/speech-services";
import { accountsRequest as request } from "@/accounts/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { localizeErrorDetail } from "@/i18n/error-details";
import { useI18n } from "@/i18n/provider";
import type { SetupStatus } from "@/setup/setup-server";
import { SetupChecklist } from "./setup-checklist";
import { StorageCard } from "./storage-card";

const BROWSER_NAMES: Record<CookieBrowser, string> = {
	firefox: "Firefox", chrome: "Chrome", edge: "Edge", brave: "Brave", chromium: "Chromium",
	opera: "Opera", vivaldi: "Vivaldi", whale: "Whale", safari: "Safari",
};
const browserName = (browser: string) => BROWSER_NAMES[browser as CookieBrowser] ?? browser;
/** The select's value while the browser comes from .env.local. */
const FROM_ENV = "env";
const KEY_FIELD = "speech-key";

/**
 * Setup: what bopcut needs on this computer (a checklist), and the services it uses, connected once
 * instead of in `.env.local`. Read the first time the tab is shown, and again on "Check again".
 */
export function AccountsTab({ active, onSkip }: { active: boolean; onSkip?: () => void }) {
	const { t } = useI18n();
	const [status, setStatus] = useState<AccountsStatus | null>(null);
	const [setup, setSetup] = useState<SetupStatus | null>(null);
	const [checking, setChecking] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const [loaded, setLoaded] = useState(false);
	const check = () => {
		setChecking(true);
		request<SetupStatus>("/api/agent/setup").then(setSetup, () => setSetup(null)).finally(() => setChecking(false));
	};
	const load = () => {
		setLoaded(true);
		check();
		request<AccountsStatus>("/api/agent/accounts").then((next) => {
			setStatus(next);
			setFailed(null);
		}, (error) => setFailed(error instanceof Error ? error.message : String(error)));
	};
	useEffect(() => {
		if (active && !loaded) load();
	});
	// A link to the key's field (transcription/key-request.ts): shown once what stands above it is there.
	const shownField = useRef(false);
	useEffect(() => {
		if (!active || !status || checking || shownField.current || window.location.hash !== `#${KEY_FIELD}`) return;
		shownField.current = true;
		const field = document.getElementById(KEY_FIELD);
		field?.scrollIntoView({ block: "center" });
		field?.focus({ preventScroll: true });
	}, [active, status, checking]);

	if (failed !== null && !status) {
		return (
			<main role="alert" className="mx-auto flex max-w-3xl flex-col items-center gap-4 px-4 py-16 text-center">
				<h3 className="text-lg font-medium">{t("accounts.failed")}</h3>
				<details className="text-muted-foreground max-w-md break-words text-xs">
					<summary className="cursor-pointer">{t("common.errorDetails")}</summary>
					<p>{localizeErrorDetail(failed, t)}</p>
				</details>
				<Button onClick={load}>{t("common.retry")}</Button>
			</main>
		);
	}
	if (!status) return <main className="text-muted-foreground mx-auto max-w-3xl px-4 py-16 text-center text-sm" role="status">{t("accounts.loading")}</main>;
	return (
		<main className="mx-auto flex max-w-3xl flex-col gap-4 px-4 pt-4 pb-6 sm:px-8">
			{setup && <SetupChecklist status={setup} checking={checking} onRecheck={check} onSkip={onSkip} />}
			<CookieBrowserCard status={status} onChange={(next) => { setStatus(next); check(); }} />
			<SpeechCard status={status} onChange={(next) => { setStatus(next); check(); }} />
			<StorageCard />
		</main>
	);
}

function CookieBrowserCard({ status, onChange }: { status: AccountsStatus; onChange: (status: AccountsStatus) => void }) {
	const { t } = useI18n();
	const [saving, setSaving] = useState(false);
	const [saveError, setSaveError] = useState<string | null>(null);
	const [checking, setChecking] = useState(false);
	const [check, setCheck] = useState<CookieCheck | null>(null);
	const { browser, source } = status.cookies;

	const choose = async (value: string) => {
		if (value === FROM_ENV) return;
		setSaving(true);
		setSaveError(null);
		setCheck(null);
		try {
			onChange(await request<AccountsStatus>("/api/agent/accounts", { cookiesFromBrowser: value || null }));
		} catch (error) {
			setSaveError(error instanceof Error ? error.message : String(error));
		} finally {
			setSaving(false);
		}
	};
	const test = async () => {
		setChecking(true);
		setCheck(null);
		try {
			setCheck(await request<CookieCheck>("/api/agent/accounts/test", {}));
		} catch (error) {
			setCheck({ ok: false, error: error instanceof Error ? error.message : String(error) });
		} finally {
			setChecking(false);
		}
	};

	return (
		<Card>
			<CardContent className="flex flex-col gap-3 p-4">
				<div className="flex flex-col gap-1">
					<h3 className="font-medium">{t("accounts.cookiesTitle")}</h3>
					<p className="text-muted-foreground text-sm">{t("accounts.cookiesDescription")}</p>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<select
						aria-label={t("accounts.cookiesBrowser")}
						className="bg-background h-9 min-w-48 rounded border px-2 text-sm"
						value={source === "env" ? FROM_ENV : browser ?? ""}
						disabled={saving}
						onChange={(event) => void choose(event.target.value)}
					>
						{source === "env" && browser && <option value={FROM_ENV}>{t("accounts.fromEnv", { browser: browserName(browser) })}</option>}
						<option value="">{t("accounts.noBrowser")}</option>
						{COOKIE_BROWSERS.map((name) => (
							<option key={name} value={name}>{BROWSER_NAMES[name]}</option>
						))}
					</select>
					<Button variant="outline" className="h-9" disabled={checking || saving || !browser} onClick={() => void test()}>
						{checking ? t("accounts.testing") : t("accounts.test")}
					</Button>
				</div>
				{saveError !== null && (
					<p role="alert" className="text-destructive break-words text-sm">
						{t("accounts.saveFailed")}: {localizeErrorDetail(saveError, t)}
					</p>
				)}
				<CheckResult check={check} />
				<p className="text-muted-foreground text-xs">{t("accounts.cookiesWindows")}</p>
			</CardContent>
		</Card>
	);
}

function CheckResult({ check }: { check: CookieCheck | null }) {
	const { t } = useI18n();
	// One live region, so a screen reader hears each result.
	return (
		<div role="status" className="flex flex-col gap-1 text-sm">
			{check && !check.ok && (
				<>
					<p className="text-destructive">{t("accounts.cookiesFailed")}</p>
					<p className="text-muted-foreground break-words text-xs">{localizeErrorDetail(check.error, t)}</p>
				</>
			)}
			{check?.ok && (
				<p>
					{check.cookies > 0
						? t("accounts.cookiesRead", { count: check.cookies, browser: browserName(check.browser) })
						: t("accounts.cookiesNone", { browser: browserName(check.browser) })}
					{check.undecrypted > 0 && <> {t("accounts.cookiesUndecrypted", { count: check.undecrypted })}</>}
				</p>
			)}
		</div>
	);
}

function SpeechCard({ status, onChange }: { status: AccountsStatus; onChange: (status: AccountsStatus) => void }) {
	const { t, locale } = useI18n();
	const [key, setKey] = useState("");
	const [saving, setSaving] = useState(false);
	const [saveError, setSaveError] = useState<string | null>(null);
	const [checking, setChecking] = useState(false);
	const [check, setCheck] = useState<SpeechCheck | null>(null);
	const { speech } = status;
	const languages: string[] = [...WORDS_LANGUAGES];
	if (speech.language && !languages.includes(speech.language)) languages.unshift(speech.language);

	const save = async (change: { speechKey?: string | null; wordsLanguage?: string | null }) => {
		setSaving(true);
		setSaveError(null);
		setCheck(null);
		try {
			onChange(await request<AccountsStatus>("/api/agent/accounts", change));
			if ("speechKey" in change) setKey("");
		} catch (error) {
			setSaveError(error instanceof Error ? error.message : String(error));
		} finally {
			setSaving(false);
		}
	};
	const test = async () => {
		setChecking(true);
		setCheck(null);
		try {
			setCheck(await request<SpeechCheck>("/api/agent/accounts/test-speech", {}));
		} catch (error) {
			setCheck({ ok: false, error: error instanceof Error ? error.message : String(error) });
		} finally {
			setChecking(false);
		}
	};

	return (
		<Card>
			<CardContent className="flex flex-col gap-3 p-4">
				<div className="flex flex-col gap-1">
					<h3 className="font-medium">{t("accounts.speechTitle")}</h3>
					<p className="text-muted-foreground text-sm">{t("accounts.speechDescription")}</p>
				</div>
				<p className="text-sm">
					{speech.local ? t("accounts.speechLocal")
						: speech.key === "accounts" ? t("accounts.speechKeySaved", { hint: speech.hint ?? "" })
						: speech.key === "env" ? t("accounts.speechKeyEnv", { hint: speech.hint ?? "" })
						: t("accounts.speechKeyNone")}
					{speech.service && ` ${t("accounts.speechService", { service: SPEECH_SERVICE_INFO[speech.service].name })}`}
				</p>
				<form
					className="flex flex-wrap items-center gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						if (key.trim()) void save({ speechKey: key.trim() });
					}}
				>
					<input
						id={KEY_FIELD}
						type="password"
						autoComplete="off"
						spellCheck={false}
						aria-label={t("accounts.speechKey")}
						placeholder={t("accounts.speechKeyPlaceholder")}
						className="bg-background h-9 min-w-0 flex-1 rounded border px-2 text-sm sm:min-w-64"
						value={key}
						disabled={saving}
						onChange={(event) => setKey(event.target.value)}
					/>
					<Button type="submit" className="h-9" disabled={saving || !key.trim()}>{t("accounts.speechSave")}</Button>
					<Button type="button" variant="outline" className="h-9" disabled={checking || saving || (speech.key === "none" && !speech.local)} onClick={() => void test()}>
						{checking ? t("accounts.testing") : t("accounts.test")}
					</Button>
					{speech.key === "accounts" && (
						<Button type="button" variant="ghost" className="h-9" disabled={saving} onClick={() => void save({ speechKey: null })}>
							{t("accounts.speechRemove")}
						</Button>
					)}
				</form>
				<p className="text-muted-foreground text-xs">
					{t("accounts.speechGetKey")}{" "}
					{SPEECH_SERVICES.map((service, index) => (
						<span key={service}>
							{index > 0 && " · "}
							<a className="underline" href={SPEECH_SERVICE_INFO[service].keys} target="_blank" rel="noreferrer noopener">{SPEECH_SERVICE_INFO[service].name}</a>
						</span>
					))}
				</p>
				<label className="flex flex-wrap items-center gap-2 text-sm">
					<span>{t("accounts.speechLanguage")}</span>
					<select
						className="bg-background h-9 min-w-48 rounded border px-2 text-sm"
						value={speech.languageSource === "env" ? FROM_ENV : speech.language ?? ""}
						disabled={saving}
						onChange={(event) => {
							if (event.target.value !== FROM_ENV) void save({ wordsLanguage: event.target.value || null });
						}}
					>
						{speech.languageSource === "env" && speech.language && (
							<option value={FROM_ENV}>{t("accounts.languageFromEnv", { language: wordsLanguageName(speech.language, locale) })}</option>
						)}
						<option value="">{t("accounts.languageAuto")}</option>
						{languages.map((code) => <option key={code} value={code}>{wordsLanguageName(code, locale)}</option>)}
					</select>
				</label>
				{saveError !== null && (
					<p role="alert" className="text-destructive break-words text-sm">
						{t("accounts.saveFailed")}: {localizeErrorDetail(saveError, t)}
					</p>
				)}
				<div role="status" className="flex flex-col gap-1 text-sm">
					{check?.ok && <p>{t(speech.local ? "accounts.speechLocalWorks" : "accounts.speechWorks")}</p>}
					{check && !check.ok && (
						<>
							<p className="text-destructive">{t(speech.local ? "accounts.speechLocalFailed" : "accounts.speechFailed")}</p>
							<p className="text-muted-foreground break-words text-xs">{localizeErrorDetail(check.error, t)}</p>
						</>
					)}
				</div>
			</CardContent>
		</Card>
	);
}
