"use client";

import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/auth/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";

type Step =
	| { kind: "idle" }
	| { kind: "password"; action: "enable" | "disable" | "codes" }
	| { kind: "scan"; qr: string; secret: string; codes: string[] }
	| { kind: "codes"; codes: string[] };

function passwordError(error: { code?: string; message?: string }) {
	return error.code === "INVALID_PASSWORD" ? "Your password is wrong." : error.message || "Something went wrong. Please try again.";
}

export function TwoFactorCard({ enabled, hasPassword }: { enabled: boolean; hasPassword: boolean }) {
	const router = useRouter();
	const [step, setStep] = useState<Step>({ kind: "idle" });
	const [pending, setPending] = useState(false);

	async function submitPassword(e: React.FormEvent<HTMLFormElement>) {
		e.preventDefault();
		if (step.kind !== "password" || pending) return;
		const password = String(new FormData(e.currentTarget).get("tf-password"));
		setPending(true);
		try {
			if (step.action === "enable") {
				const { data, error } = await authClient.twoFactor.enable({ password });
				if (error || !data || !("totpURI" in data) || !data.totpURI) return void toast.error(passwordError(error ?? {}));
				const secret = new URL(data.totpURI).searchParams.get("secret") ?? "";
				const qr = await QRCode.toDataURL(data.totpURI, { margin: 1, width: 200 });
				setStep({ kind: "scan", qr, secret, codes: data.backupCodes ?? [] });
			} else if (step.action === "codes") {
				const { data, error } = await authClient.twoFactor.generateBackupCodes({ password });
				if (error || !data) return void toast.error(passwordError(error ?? {}));
				setStep({ kind: "codes", codes: data.backupCodes });
				toast.success("New backup codes created. The old ones no longer work.");
			} else {
				const { error } = await authClient.twoFactor.disable({ password });
				if (error) return void toast.error(passwordError(error));
				setStep({ kind: "idle" });
				toast.success("Two-factor authentication is off.");
				router.refresh();
			}
		} finally {
			setPending(false);
		}
	}

	async function confirmCode(e: React.FormEvent<HTMLFormElement>) {
		e.preventDefault();
		if (step.kind !== "scan" || pending) return;
		const code = String(new FormData(e.currentTarget).get("tf-code")).replace(/\s/g, "");
		setPending(true);
		const { error } = await authClient.twoFactor.verifyTotp({ code });
		if (error) {
			setPending(false);
			return void toast.error(error.code === "INVALID_CODE" ? "That code isn't right. Check the time on your phone and try the newest code." : error.message || "Could not verify the code.");
		}
		// Anyone signed in elsewhere got in without a code; sign them out.
		await authClient.revokeOtherSessions();
		setPending(false);
		setStep({ kind: "codes", codes: step.codes });
		toast.success("Two-factor authentication is on. Other devices were logged out.");
	}

	function finish() {
		setStep({ kind: "idle" });
		router.refresh();
	}

	const cancel = <Button type="button" variant="ghost" onClick={() => setStep({ kind: "idle" })} disabled={pending}>Cancel</Button>;

	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					Two-factor authentication
					{hasPassword && <Badge variant={enabled ? "default" : "secondary"}>{enabled ? "On" : "Off"}</Badge>}
				</CardTitle>
				<CardDescription>
					{!hasPassword
						? "You log in with Google, so Google protects your login. Turn on 2-Step Verification in your Google account."
						: enabled
							? "Logging in with your password also needs a code from your authenticator app."
							: "Ask for a code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…) each time you log in with your password."}
				</CardDescription>
			</CardHeader>

			{hasPassword && step.kind === "idle" && (
				<CardFooter className="flex-wrap gap-2">
					{enabled ? (
						<>
							<Button variant="outline" onClick={() => setStep({ kind: "password", action: "codes" })}>New backup codes</Button>
							<Button variant="destructive" onClick={() => setStep({ kind: "password", action: "disable" })}>Turn off</Button>
						</>
					) : (
						<Button onClick={() => setStep({ kind: "password", action: "enable" })}>Set up two-factor authentication</Button>
					)}
				</CardFooter>
			)}

			{step.kind === "password" && (
				<form onSubmit={submitPassword}>
					<CardContent>
						<Field id="tf-password" label="Confirm your current password" type="password" autoComplete="current-password" required autoFocus />
					</CardContent>
					<CardFooter className="mt-4 gap-2">
						<Button type="submit" variant={step.action === "disable" ? "destructive" : "default"} disabled={pending}>
							{pending ? "Checking…" : step.action === "enable" ? "Continue" : step.action === "codes" ? "Create new codes" : "Turn off two-factor"}
						</Button>
						{cancel}
					</CardFooter>
				</form>
			)}

			{step.kind === "scan" && (
				<form onSubmit={confirmCode}>
					<CardContent className="grid gap-4">
						<ol className="grid list-decimal gap-1 pl-5 text-sm">
							<li>Open your authenticator app and add a new account.</li>
							<li>Scan this QR code, or type the setup key.</li>
							<li>Enter the 6-digit code the app shows.</li>
						</ol>
						<div className="flex flex-wrap items-center gap-4">
							{/* eslint-disable-next-line @next/next/no-img-element -- data: URL generated in the browser */}
							<img src={step.qr} alt="QR code for your authenticator app" width={200} height={200} className="rounded-md border bg-white" />
							<div className="grid min-w-0 gap-1 text-sm">
								<span className="text-muted-foreground">Setup key</span>
								<code className="break-all rounded bg-muted px-2 py-1 font-mono">{step.secret.replace(/(.{4})/g, "$1 ").trim()}</code>
							</div>
						</div>
						<Field id="tf-code" label="Code from the app" inputMode="numeric" autoComplete="one-time-code"
							pattern="\s*(\d\s*){6}" maxLength={9} placeholder="123456" required />
					</CardContent>
					<CardFooter className="mt-4 gap-2">
						<Button type="submit" disabled={pending}>{pending ? "Checking…" : "Turn on"}</Button>
						{cancel}
					</CardFooter>
				</form>
			)}

			{step.kind === "codes" && <BackupCodes codes={step.codes} onDone={finish} />}
		</Card>
	);
}

function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
	const text = codes.join("\n");

	function download() {
		const url = URL.createObjectURL(new Blob([`Email Verifier backup codes\nEach code works once.\n\n${text}\n`], { type: "text/plain" }));
		const a = Object.assign(document.createElement("a"), { href: url, download: "email-verifier-backup-codes.txt" });
		a.click();
		URL.revokeObjectURL(url);
	}

	return (
		<>
			<CardContent className="grid gap-3">
				<p className="text-sm">
					Save these backup codes somewhere safe. If you lose your phone, each code lets you log in once. You won’t see them again.
				</p>
				<ul className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-md bg-muted p-3 font-mono text-sm sm:grid-cols-3">
					{codes.map((code) => <li key={code}>{code}</li>)}
				</ul>
			</CardContent>
			<CardFooter className="mt-4 flex-wrap gap-2">
				<Button variant="outline" onClick={() => navigator.clipboard.writeText(text).then(() => toast.success("Copied."), () => toast.error("Could not copy."))}>Copy</Button>
				<Button variant="outline" onClick={download}>Download</Button>
				<Button onClick={onDone}>I’ve saved them</Button>
			</CardFooter>
		</>
	);
}
