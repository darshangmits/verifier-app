import { CopyButton } from "@/components/app/copy-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

function Code({ children }: { children: string }) {
	return (
		<div className="group relative min-w-0">
			<pre className="overflow-x-auto rounded-md border bg-muted/50 p-3 pr-10 font-mono text-xs leading-relaxed">{children}</pre>
			<CopyButton text={children} label="Copy example" className="absolute top-2 right-2" />
		</div>
	);
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
	return (
		<section className="grid min-w-0 gap-2">
			<h3 className="font-semibold">{title}</h3>
			{children}
		</section>
	);
}

const ENDPOINTS: [string, string, string][] = [
	["POST", "/api/verify", "Check one address: {\"email\": \"…\"}. Returns {\"id\"}; single checks run ahead of lists."],
	["POST", "/api/jobs", "Start a list: {\"name\", \"contacts\": [{\"email\", \"contact\"?}], \"columns\"?, \"skipKinds\"?, \"reuseDays\"?, \"notifyEmail\"?}. Up to 10,000 addresses."],
	["GET", "/api/jobs", "Your latest 100 checks and lists."],
	["GET", "/api/jobs/:id", "Progress: job.status (queued, running, paused, done, cancelled) and counts per result."],
	["GET", "/api/jobs/:id/tasks", "Every address with its result. Add ?since=<ISO time> for only rows changed since."],
	["GET", "/api/jobs/:id/export", "Download: ?filter=all|usable|safe|risky|invalid|unknown and &format=csv|xlsx."],
	["POST", "/api/jobs/:id/pause | resume | cancel", "Control a running list."],
	["POST", "/api/jobs/:id/recheck", "Check results again once finished: {\"results\": [\"unknown\", \"risky\"]}."],
	["DELETE", "/api/jobs", "Delete finished lists and their results: {\"ids\": [\"…\"]}."],
	["GET", "/api/usage", "Checks used today, your daily limit and when it resets."],
];

/** How to use the API and webhooks, with examples filled in for this site. */
export function ApiDocs({ base, cap }: { base: string; cap: number }) {
	const curlSingle = `curl -s -X POST ${base}/api/verify \\
  -H "Authorization: Bearer $VERIFIER_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"email": "someone@example.com"}'
# → {"id":"7f3c…"}

curl -s ${base}/api/jobs/7f3c…/tasks -H "Authorization: Bearer $VERIFIER_KEY"
# → {"rows":[{"email":"someone@example.com","status":"safe","next":"Send",…}]}`;

	const curlList = `curl -s -X POST ${base}/api/jobs \\
  -H "Authorization: Bearer $VERIFIER_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "Newsletter signups",
    "columns": ["Name"],
    "contacts": [
      {"email": "anna@example.com", "contact": {"Name": "Anna"}},
      {"email": "raj@example.org",  "contact": {"Name": "Raj"}}
    ],
    "skipKinds": ["format", "typo", "disposable"],
    "reuseDays": 30
  }'

# When it's done (or when your webhook fires), download the usable addresses:
curl -s "${base}/api/jobs/<id>/export?filter=usable" \\
  -H "Authorization: Bearer $VERIFIER_KEY" -o usable.csv`;

	const js = `const BASE = "${base}";
const headers = { Authorization: \`Bearer \${process.env.VERIFIER_KEY}\`, "Content-Type": "application/json" };

export async function verify(email) {
  const res = await fetch(\`\${BASE}/api/verify\`, { method: "POST", headers, body: JSON.stringify({ email }) });
  if (!res.ok) throw new Error((await res.json()).error);
  const { id } = await res.json();
  // Most checks take 2–10 seconds; wait until nothing is pending.
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, i < 10 ? 1000 : 3000));
    const p = await (await fetch(\`\${BASE}/api/jobs/\${id}\`, { headers })).json();
    if (!(p.counts.queued ?? 0) && !(p.counts.running ?? 0)) break;
  }
  const { rows } = await (await fetch(\`\${BASE}/api/jobs/\${id}/tasks\`, { headers })).json();
  return rows[0]; // { email, status: "safe" | "risky" | "invalid" | "unknown" | …, next, reason, … }
}`;

	const payload = `POST <your webhook URL>
X-Verifier-Event: job.finished
X-Verifier-Timestamp: 1791234567
X-Verifier-Signature: sha256=5d41402abc4b2a76b9719d911017c592…

{
  "event": "job.finished",
  "job": {
    "id": "7f3c…", "name": "Newsletter signups", "kind": "api", "total": 2,
    "createdAt": "2026-10-05T10:00:00.000Z", "finishedAt": "2026-10-05T10:01:12.000Z",
    "counts": { "safe": 1, "invalid": 1 }, "usable": 1
  },
  "links": {
    "results": "${base}/dashboard/jobs/7f3c…",
    "rows": "${base}/api/jobs/7f3c…/tasks",
    "csv": "${base}/api/jobs/7f3c…/export?filter=all",
    "usableCsv": "${base}/api/jobs/7f3c…/export?filter=usable"
  }
}`;

	const verifySig = `import { createHmac, timingSafeEqual } from "node:crypto";

// Use the raw request body, exactly as received (before JSON parsing).
export function isFromEmailVerifier(rawBody, headers, secret) {
  const timestamp = headers["x-verifier-timestamp"];
  const signature = headers["x-verifier-signature"] ?? "";
  // Refuse old calls, so a captured one can't be replayed later.
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = "sha256=" + createHmac("sha256", secret).update(\`\${timestamp}.\${rawBody}\`).digest("hex");
  return signature.length === expected.length && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}`;

	return (
		<Card>
			<CardHeader>
				<CardTitle>Using the API</CardTitle>
				<CardDescription>
					Send your key in an <code className="font-mono text-xs">Authorization: Bearer ev_…</code> header. Requests answer in JSON;
					errors come as <code className="font-mono text-xs">{"{\"error\": \"…\"}"}</code> with a 4xx status. API checks share your{" "}
					{cap.toLocaleString("en-US")} free checks a day with the website.
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-6 *:min-w-0">
				<Section title="Check one address">
					<Code>{curlSingle}</Code>
				</Section>
				<Section title="Check a list">
					<Code>{curlList}</Code>
					<p className="text-sm text-muted-foreground">
						<code className="font-mono text-xs">skipKinds</code> leaves out addresses we can rule out for free;{" "}
						<code className="font-mono text-xs">reuseDays</code> reuses your own safe, risky and invalid results from that many days (0 to 90).
					</p>
				</Section>
				<Section title="JavaScript (Node 18+)">
					<Code>{js}</Code>
				</Section>
				<Section title="Endpoints">
					<div className="overflow-x-auto rounded-md border">
						<table className="w-full text-left text-sm">
							<tbody className="divide-y">
								{ENDPOINTS.map(([method, path, what]) => (
									<tr key={method + path} className="align-top">
										<td className="px-3 py-2 font-mono text-xs font-semibold whitespace-nowrap">{method}</td>
										<td className="px-3 py-2 font-mono text-xs whitespace-nowrap">{path}</td>
										<td className="px-3 py-2 text-muted-foreground">{what}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</Section>
				<Section title="Results">
					<p className="text-sm text-muted-foreground">
						Each row has <code className="font-mono text-xs">status</code> (safe, risky, invalid, unknown, or skipped, duplicate, failed, queued, running, cancelled),{" "}
						<code className="font-mono text-xs">next</code> (Send, Send with care, Fix typo, Re-check later, Remove), a plain-language{" "}
						<code className="font-mono text-xs">reason</code>, and details such as <code className="font-mono text-xs">catchAll</code>,{" "}
						<code className="font-mono text-xs">disposable</code>, <code className="font-mono text-xs">role</code> and{" "}
						<code className="font-mono text-xs">suggestion</code> for likely typos.
					</p>
				</Section>
				<Section title="Webhook calls">
					<Code>{payload}</Code>
					<p className="text-sm text-muted-foreground">
						Answer with any 2xx status within 10 seconds. Anything else is retried after 1, 5, 30, 120 and 360 minutes. Redirects aren&apos;t followed,
						and the URL must be public https. A re-check sends a new event when it finishes.
					</p>
				</Section>
				<Section title="Checking webhook signatures">
					<Code>{verifySig}</Code>
				</Section>
			</CardContent>
		</Card>
	);
}
