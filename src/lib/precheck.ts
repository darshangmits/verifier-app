// Problems we can spot before spending a check. Shared by the upload preview
// (browser) and the job API (server), so both agree on what gets skipped.

export type PrecheckKind = "format" | "typo" | "disposable" | "role";
export type Precheck = { kind: PrecheckKind; reason: string; fix?: string };

export const EMAIL_RE = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

export const PRECHECK_KINDS: { kind: PrecheckKind; label: string; skipByDefault: boolean }[] = [
	{ kind: "format", label: "Invalid format", skipByDefault: true },
	{ kind: "typo", label: "Likely typos (domain can’t receive email)", skipByDefault: true },
	{ kind: "disposable", label: "Temporary (disposable) addresses", skipByDefault: true },
	{ kind: "role", label: "Shared role addresses (info@, support@…)", skipByDefault: false },
];

const POPULAR = [
	"gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "icloud.com", "aol.com", "live.com", "msn.com",
	"yahoo.co.in", "yahoo.co.uk", "hotmail.co.uk", "rediffmail.com", "protonmail.com", "proton.me", "zoho.com",
	"yandex.com", "gmx.com",
];
const REAL = new Set([
	...POPULAR, "mail.com", "ymail.com", "email.com", "me.com", "mac.com", "aim.com", "gmx.net", "gmx.de", "web.de",
	"live.in", "outlook.in", "mail.ru", "qq.com", "163.com", "126.com", "yahoo.in", "yahoo.fr", "yahoo.de", "hotmail.fr",
]);
const DISPOSABLE = new Set(
	(
		"mailinator.com guerrillamail.com guerrillamail.net guerrillamailblock.com sharklasers.com grr.la " +
		"10minutemail.com 10minutemail.net tempmail.com temp-mail.org temp-mail.io yopmail.com yopmail.fr yopmail.net " +
		"trashmail.com getnada.com nada.email dispostable.com maildrop.cc throwawaymail.com fakeinbox.com mintemail.com " +
		"mohmal.com emailondeck.com tempail.com tempr.email discard.email spamgourmet.com mailnesia.com mytemp.email " +
		"burnermail.io moakt.com tempinbox.com getairmail.com inboxkitten.com mailcatch.com mailpoof.com harakirimail.com " +
		"spam4.me pokemail.net byom.de trbvm.com emltmp.com 1secmail.com 1secmail.org 1secmail.net tmail.ws tmpmail.org " +
		"tmpmail.net minuteinbox.com mailto.plus fexpost.com fexbox.org dropmail.me 10mail.org emailfake.com " +
		"crazymailing.com tempmailo.com tempmail.dev mail.tm mail.gw"
	).split(" "),
);
const ROLES = new Set(
	(
		"info support admin administrator sales contact hello help office team marketing billing accounts accounting hr " +
		"jobs careers noreply no-reply donotreply do-not-reply postmaster webmaster hostmaster abuse enquiries enquiry " +
		"service feedback press media security legal finance orders newsletter mail"
	).split(" "),
);

/** Edit distance counting a swap of neighbours as one edit; 9 when lengths differ by more than one. */
function nearDistance(a: string, b: string): number {
	if (Math.abs(a.length - b.length) > 1) return 9;
	const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
	for (let j = 1; j <= b.length; j++) d[0][j] = j;
	for (let i = 1; i <= a.length; i++) {
		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
		}
	}
	return d[a.length][b.length];
}

/**
 * A domain one letter away from a popular provider is only a suspected typo: real
 * companies (aon.com, msc.com) and regional providers (yahoo.co.id) are one letter
 * away too. Pass `noMail` to confirm it: then it counts as a typo only when the
 * domain can't receive email.
 */
export function precheck(email: string, noMail?: (domain: string) => boolean): Precheck | null {
	if (!EMAIL_RE.test(email)) return { kind: "format", reason: "Skipped: not a valid email address format. No check used." };
	const [local, domain] = email.toLowerCase().split("@");
	if (!REAL.has(domain) && (!noMail || noMail(domain))) {
		const fix = POPULAR.find((p) => nearDistance(domain, p) === 1);
		if (fix) {
			return { kind: "typo", fix: `${email.split("@")[0]}@${fix}`, reason: `Skipped: the domain looks mistyped and can't receive email (did you mean ${fix}?). No check used.` };
		}
	}
	if (DISPOSABLE.has(domain)) return { kind: "disposable", reason: "Skipped: temporary (disposable) email service. No check used." };
	if (ROLES.has(local.replace(/[._-]?\d+$/, ""))) return { kind: "role", reason: "Skipped: shared role address (info@, support@…). No check used." };
	return null;
}

/** The domains of suspected typos among `emails`, to confirm with a mail lookup. */
export function suspectedTypoDomains(emails: Iterable<string>): Set<string> {
	const out = new Set<string>();
	for (const email of emails) {
		if (precheck(email)?.kind === "typo") out.add(email.slice(email.lastIndexOf("@") + 1).toLowerCase());
	}
	return out;
}

export function cleanEmail(s: string) {
	return String(s).trim().replace(/^mailto:/i, "").replace(/^[<"'.-]+|[>"'.-]+$/g, "");
}
