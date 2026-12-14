import nodemailer, { type Transporter } from "nodemailer";

let transport: Transporter | null | undefined;

/** Created on first use: the dispatcher loads its env file after its imports run. */
function getTransport() {
	if (transport === undefined) {
		transport = process.env.SMTP_USER && process.env.SMTP_PASS
			? nodemailer.createTransport({
					host: process.env.SMTP_HOST || "smtp.gmail.com",
					port: Number(process.env.SMTP_PORT || 465),
					secure: Number(process.env.SMTP_PORT || 465) === 465,
					auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
				})
			: null;
	}
	return transport;
}

function escapeHtml(s: string) {
	return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Sends a short email with one button. Without SMTP settings, prints it instead. */
export async function sendActionEmail(opts: {
	to: string;
	subject: string;
	intro: string;
	button: string;
	url: string;
	outro?: string;
}) {
	const transport = getTransport();
	if (!transport) {
		console.log(`\n[mail] SMTP not configured. Email to ${opts.to}: "${opts.subject}"\n[mail] ${opts.button}: ${opts.url}\n`);
		return;
	}
	const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1a1d23">
		<h2 style="font-size:20px;margin:0 0 12px">${escapeHtml(opts.subject)}</h2>
		<p style="margin:0 0 20px;line-height:1.5">${escapeHtml(opts.intro)}</p>
		<a href="${escapeHtml(opts.url)}" style="display:inline-block;background:#2f6fe4;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600">${escapeHtml(opts.button)}</a>
		<p style="margin:20px 0 0;color:#626b78;font-size:13px;line-height:1.5">${escapeHtml(opts.outro ?? "If you didn't ask for this, you can ignore this email.")}</p>
	</div>`;
	await transport.sendMail({
		from: process.env.MAIL_FROM || process.env.SMTP_USER,
		to: opts.to,
		subject: opts.subject,
		html,
		text: `${opts.intro}\n\n${opts.button}: ${opts.url}\n\n${opts.outro ?? ""}`,
	});
}
