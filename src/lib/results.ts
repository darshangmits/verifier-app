// Turns the engine's raw answer into what people read in the table and CSV.
// Shared by the server (row summaries, exports) and the browser.

import type { Reachable, TaskStatus } from "@/db/app-schema";

/** What a table row shows: the engine's verdict, or where the task is in its life. */
export type RowStatus = Reachable | "queued" | "running" | "skipped" | "duplicate" | "failed" | "cancelled";

type Raw = {
	error?: string;
	/** Stored for addresses skipped before checking. */
	skipped?: { kind?: string; fix?: string | null };
	syntax?: { is_valid_syntax?: boolean; suggestion?: string; username?: string; domain?: string; normalized_email?: string };
	mx?: { accepts_mail?: boolean; records?: string[]; error?: unknown };
	smtp?: {
		can_connect_smtp?: boolean;
		has_full_inbox?: boolean;
		is_catch_all?: boolean;
		is_deliverable?: boolean;
		is_disabled?: boolean;
		error?: { type?: string; message?: unknown };
		description?: string;
	};
	misc?: { is_disposable?: boolean; is_role_account?: boolean; is_b2c?: boolean };
	debug?: {
		duration?: { secs: number; nanos: number };
		smtp?: {
			verif_method?: { type?: string };
			catch_all_skipped?: boolean;
			catch_all_cached?: boolean;
			probes?: {
				attempt: number;
				stage: "catch_all" | "recipient";
				response?: { code: string; messages: string[] };
				error?: string;
			}[];
		};
	};
};

/** What to do with an address, in one phrase. */
export type NextStep = "Send" | "Send with care" | "Remove" | "Fix typo" | "Re-check later";

export const NEXT_STEP_EXPLAIN: Record<NextStep, string> = {
	"Send": "The mailbox exists. Safe to send.",
	"Send with care": "It may work, but can't be confirmed (catch-all domain or shared address). Send if the contact matters, and watch for bounces.",
	"Remove": "It will bounce or isn't a real person's inbox. Leave it out.",
	"Fix typo": "The address looks mistyped. Correct it and check it again.",
	"Re-check later": "No clear answer yet. Check it again in an hour or more.",
};

export type Summary = {
	reason: string;
	/** Null while the address hasn't been decided (pending, stopped, duplicate). */
	next: NextStep | null;
	suggestion: string | null;
	deliverable: boolean | null;
	catchAll: boolean | null;
	disposable: boolean | null;
	role: boolean | null;
	disabled: boolean | null;
	fullInbox: boolean | null;
	free: boolean | null;
	mailServer: string | null;
	seconds: number | null;
	serverReply: string | null;
};

export const STATUS_EXPLAIN: Record<Reachable, string> = {
	safe: "SMTP check passed; delivery is not guaranteed.",
	risky: "The address may work, but it is risky: a catch-all domain, disposable, shared (role) address, or full inbox.",
	invalid: "The address does not exist or cannot receive email.",
	unknown: "Could not tell. The mail server did not give a clear answer.",
};

export function rowStatus(status: TaskStatus, reachable: Reachable | null): RowStatus {
	return status === "done" ? (reachable ?? "unknown") : status;
}

/** Unknown because the mail server couldn't be reached or didn't answer: worth checking again later. */
export const REASON_NO_CONNECTION = "Could not connect to the mail server. Try again later.";
export const REASON_NO_ANSWER = "The mail server did not answer in time. Try again later.";
export const RETRY_LATER_REASONS = [REASON_NO_CONNECTION, REASON_NO_ANSWER];

export function reasonFor(status: RowStatus, raw: unknown, skipReason?: string | null): string {
	if (status === "skipped") return skipReason || "Skipped before checking. No check used.";
	if (status === "duplicate") return skipReason || "Duplicate email in this list. Only the first occurrence is checked. No check used.";
	if (status === "queued") return "Waiting in the queue.";
	if (status === "running") return "Checking now…";
	if (status === "cancelled") return "Stopped before verification completed. No check used.";
	const x = (raw ?? {}) as Raw;
	if (status === "failed") return "Verification failed after repeated attempts. No check used.";
	if (typeof x.error === "string") return "The check could not finish: " + x.error;
	if (x.syntax && x.syntax.is_valid_syntax === false) return "Not a valid email address format.";
	if (x.mx?.error || x.mx?.accepts_mail === false) return "The domain has no mail server, so it cannot receive email.";
	const s = x.smtp ?? {};
	if (s.error) {
		// A timeout's message is a duration object; judge it by its type instead.
		const m = typeof s.error.message === "string" ? s.error.message : "";
		if (s.description === "IpBlacklisted") return "The mail server blocked the checker's internet address (common for Outlook and Yahoo).";
		if (s.description === "NeedsRDNS") return "The mail server requires reverse DNS for the checker's internet address.";
		if (s.description === "SenderRejected") return "The mail server refused the checker's sender address, so it didn't say whether this mailbox exists.";
		// No conversation happened, whichever probe was due: say so rather than blame the catch-all check.
		if (/TCP connect timed out|connection refused|connection reset|unreachable|no route to host/i.test(m)) return REASON_NO_CONNECTION;
		if (s.error.type === "Timeout" || /time(d)? ?out/i.test(m)) return REASON_NO_ANSWER;
		if (x.debug?.smtp?.probes?.at(-1)?.stage === "catch_all") return "The catch-all check was inconclusive; this mailbox could not be confirmed.";
		if (/HELO|EHLO/i.test(m)) return "The mail server rejected the checker's server name.";
		if (/sender verify|sender address/i.test(m)) return "The mail server could not verify the checker's sender address.";
		if (/connect|refused|unreachable/i.test(m)) return REASON_NO_CONNECTION;
		return "The mail server gave no clear answer: " + m.slice(0, 160);
	}
	if (s.is_disabled) return "The mailbox exists but is disabled.";
	if (s.has_full_inbox) return "The mailbox exists but its inbox is full.";
	if (s.is_deliverable === false) return "The mail server rejected this recipient during the check.";
	if (s.is_catch_all) {
		return x.debug?.smtp?.catch_all_cached
			? "The domain accepts every address (found in the last day, so its server wasn't asked again); this mailbox can't be confirmed."
			: "The domain accepts every address, so this mailbox can't be confirmed.";
	}
	if (x.misc?.is_disposable) return "Temporary (disposable) address.";
	if (x.misc?.is_role_account) {
		return s.is_deliverable
			? "Shared role address (info@, support@…); initial checks passed, but delivery is not guaranteed."
			: "Shared role address (info@, support@…), usually read by a team.";
	}
	if (s.is_deliverable) {
		const method = x.debug?.smtp?.verif_method?.type;
		return method === "Api" || method === "Headless"
			? "Verification checks passed; delivery is not guaranteed."
			: STATUS_EXPLAIN.safe;
	}
	return STATUS_EXPLAIN[status as Reachable] ?? "";
}

export function nextStep(status: RowStatus, raw: unknown, suggestion: string | null): NextStep | null {
	const x = (raw ?? {}) as Raw;
	switch (status) {
		case "safe":
			return "Send";
		case "invalid":
			return suggestion ? "Fix typo" : "Remove";
		case "risky":
			if (x.misc?.is_disposable || x.smtp?.is_disabled) return "Remove";
			if (x.smtp?.has_full_inbox) return "Re-check later";
			return "Send with care";
		case "unknown":
		case "failed":
			return "Re-check later";
		case "skipped":
			if (x.skipped?.kind === "role") return "Send with care";
			return suggestion ? "Fix typo" : "Remove";
		default:
			return null;
	}
}

export function summarize(email: string, status: RowStatus, raw: unknown, skipReason?: string | null, fix?: string | null): Summary {
	const x = (raw ?? {}) as Raw;
	const lastProbe = x.debug?.smtp?.probes?.at(-1);
	const b = (v: boolean | undefined) => (v === undefined ? null : v);
	const suggestion = fix || (x.syntax?.suggestion && x.syntax.suggestion.toLowerCase() !== email.toLowerCase() ? x.syntax.suggestion : null);
	return {
		reason: reasonFor(status, raw, skipReason),
		next: nextStep(status, raw, suggestion),
		suggestion,
		deliverable: x.smtp?.is_catch_all ? null : b(x.smtp?.is_deliverable),
		catchAll: x.debug?.smtp?.catch_all_skipped ? null : b(x.smtp?.is_catch_all),
		disposable: b(x.misc?.is_disposable),
		role: b(x.misc?.is_role_account),
		disabled: b(x.smtp?.is_disabled),
		fullInbox: b(x.smtp?.has_full_inbox),
		free: b(x.misc?.is_b2c),
		mailServer: x.mx?.records?.[0]?.replace(/\.$/, "") ?? null,
		seconds: x.debug?.duration ? x.debug.duration.secs + x.debug.duration.nanos / 1e9 : null,
		serverReply: lastProbe?.response
			? `${lastProbe.response.code} ${lastProbe.response.messages.join("\n")}`
			: lastProbe?.error ?? (typeof x.smtp?.error?.message === "string" ? x.smtp.error.message : null) ?? (typeof x.error === "string" ? x.error : null),
	};
}
