/**
 * Google Sheets write-back: every SHEETS_SYNC_MS, finished rows of jobs that
 * came from a Google Sheet are written to three columns next to the data
 * (status, reason, time). Runs beside the verification pump and never blocks
 * it; a failing sheet only records an error on its job and retries later.
 */
import type { Pool } from "pg";
import type { JobSheet, Reachable, TaskStatus } from "../src/db/app-schema";
import {
	GoogleApiError,
	a1,
	batchUpdate,
	getSpreadsheet,
	getValues,
	quoteTab,
	refreshAccessToken,
	updateValues,
} from "../src/lib/google-api";
import { open } from "../src/lib/secret-box";
import { RESULT_HEADERS, STATUS_COLOURS, placeRows, resultCells, resultColumn } from "../src/lib/sheet-sync";

const SYNC_MS = Number(process.env.SHEETS_SYNC_MS || 30_000);
const WRITE_BATCH = 1000;

type Options = { pool: Pool; log: (...args: unknown[]) => void; active: () => boolean; timeZone: string };
type SheetJob = { id: string; user_id: string; sheet: JobSheet; sheet_synced_at: Date | null };

/** A problem that needs the user (deleted sheet, removed access). Retried every 10 minutes. */
class SheetProblem extends Error {}

/** One write-back round per call to `syncAll`; null when Google isn't configured. */
export function createSheetSync(opts: Options) {
	const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
	const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
	const secret = process.env.BETTER_AUTH_SECRET ?? "";
	if (!clientId || !clientSecret || !secret) return null;
	const { pool, log } = opts;
	const tokens = new Map<string, { sealed: string; token: string; expiresAt: number }>();
	let running = false;

	async function accessToken(userId: string) {
		const { rows } = await pool.query<{ refresh_token: string }>(`SELECT refresh_token FROM google_connection WHERE user_id = $1`, [userId]);
		const sealed = rows[0]?.refresh_token;
		if (!sealed) throw new SheetProblem("Google account disconnected. Connect Google again in Account to keep updating this sheet.");
		const cached = tokens.get(userId);
		if (cached && cached.sealed === sealed && cached.expiresAt > Date.now()) return cached.token;
		try {
			const t = await refreshAccessToken({ clientId: clientId!, clientSecret: clientSecret!, refreshToken: open(sealed, secret) });
			tokens.set(userId, { sealed, token: t.accessToken, expiresAt: t.expiresAt });
			return t.accessToken;
		} catch (err) {
			if (err instanceof GoogleApiError && err.reason === "invalid_grant") {
				// Access was removed in the Google account; forget this connection.
				await pool.query(`DELETE FROM google_connection WHERE user_id = $1 AND refresh_token = $2`, [userId, sealed]);
				throw new SheetProblem("Google access was removed. Connect Google again in Account to keep updating this sheet.");
			}
			throw err;
		}
	}

	async function syncJob(job: SheetJob) {
		const cursor = (await pool.query<{ now: Date }>(`SELECT clock_timestamp() AS now`)).rows[0].now;
		const { rows: tasks } = await pool.query<{
			id: string; email: string; source_row: number | null; status: TaskStatus; reachable: Reachable | null;
			result: unknown; skip_reason: string | null; finished_at: Date | null;
		}>(
			`SELECT id, email, source_row, status, reachable, result, skip_reason, finished_at FROM task
			WHERE job_id = $1 AND status NOT IN ('queued', 'running')
				AND ($2::timestamptz IS NULL OR updated_at > $2)
			ORDER BY idx`,
			[job.id, job.sheet_synced_at],
		);
		const sheet = job.sheet;
		const token = await accessToken(job.user_id);
		const { tabs } = await getSpreadsheet(sheet.spreadsheetId, token);
		const tab = tabs.find((t) => t.sheetId === sheet.sheetId);
		if (!tab) throw new SheetProblem(`The tab “${sheet.tab}” was deleted from the sheet.`);

		const header = sheet.headerRow === null ? null
			: (await getValues(sheet.spreadsheetId, `${quoteTab(tab.title)}!${sheet.headerRow + 1}:${sheet.headerRow + 1}`, token))[sheet.headerRow] ?? [];
		const { column, writeHeader } = resultColumn(header, sheet.resultColumn ?? null, sheet.width);
		const setup: unknown[] = [];
		if (column + RESULT_HEADERS.length > tab.columnCount) {
			setup.push({ appendDimension: { sheetId: tab.sheetId, dimension: "COLUMNS", length: column + RESULT_HEADERS.length - tab.columnCount } });
		}
		if (column !== sheet.resultColumn) {
			const range = { sheetId: tab.sheetId, startRowIndex: (sheet.headerRow ?? -1) + 1, startColumnIndex: column, endColumnIndex: column + 1 };
			for (const [text, color] of STATUS_COLOURS) {
				setup.push({ addConditionalFormatRule: { index: 0, rule: { ranges: [range], booleanRule: {
					condition: { type: "TEXT_EQ", values: [{ userEnteredValue: text }] },
					format: { backgroundColor: color },
				} } } });
			}
		}
		if (setup.length) await batchUpdate(sheet.spreadsheetId, setup, token);
		if (column !== sheet.resultColumn) {
			// Remember the placement at once so the colour rules are added only once.
			await pool.query(`UPDATE job SET sheet = sheet || $2::jsonb WHERE id = $1`, [job.id, { resultColumn: column }]);
		}

		const data: { range: string; values: string[][] }[] = [];
		if (writeHeader && sheet.headerRow !== null) {
			data.push({ range: a1(tab.title, column, sheet.headerRow, column + RESULT_HEADERS.length - 1, sheet.headerRow), values: [RESULT_HEADERS] });
		}
		const emailCells = (await getValues(sheet.spreadsheetId, a1(tab.title, sheet.emailColumn, 0), token)).map((r) => r[sheet.emailColumn] ?? "");
		const syncTasks = tasks.map((t) => ({
			id: Number(t.id), email: t.email, sourceRow: t.source_row, status: t.status, reachable: t.reachable,
			result: t.result, skipReason: t.skip_reason, finishedAt: t.finished_at,
		}));
		const { rows, missing } = placeRows(syncTasks, emailCells);
		for (const t of syncTasks) {
			const row = rows.get(t.id);
			if (row === undefined) continue;
			data.push({ range: a1(tab.title, column, row, column + RESULT_HEADERS.length - 1, row), values: [resultCells(t, opts.timeZone)] });
		}
		for (let i = 0; i < data.length; i += WRITE_BATCH) await updateValues(sheet.spreadsheetId, data.slice(i, i + WRITE_BATCH), token);

		await pool.query(
			`UPDATE job SET sheet = sheet || $2::jsonb, sheet_synced_at = $3 WHERE id = $1`,
			[job.id, { resultColumn: column, tab: tab.title, missing, error: null, errorAt: null }, cursor],
		);
		if (rows.size || missing) log(`sheet ${sheet.spreadsheetId}: wrote ${rows.size} row(s)${missing ? `, ${missing} not found` : ""} for job ${job.id}`);
	}

	async function recordProblem(job: SheetJob, message: string) {
		await pool.query(
			`UPDATE job SET sheet = sheet || jsonb_build_object('error', $2::text, 'errorAt', to_jsonb(now())) WHERE id = $1`,
			[job.id, message.slice(0, 300)],
		);
		log(`sheet problem for job ${job.id}: ${message}`);
	}

	async function syncAll() {
		if (running || !opts.active()) return;
		running = true;
		try {
			// One job per user per round keeps within Google's per-user request limits.
			const { rows: jobs } = await pool.query<SheetJob>(
				`SELECT DISTINCT ON (j.user_id) j.id, j.user_id, j.sheet, j.sheet_synced_at FROM job j
				WHERE j.sheet IS NOT NULL AND j.created_at > now() - interval '30 days'
					AND (j.sheet->>'errorAt' IS NULL
						OR (j.sheet->>'errorAt')::timestamptz < now() - interval '10 minutes'
						OR EXISTS (SELECT 1 FROM google_connection g WHERE g.user_id = j.user_id AND g.updated_at > (j.sheet->>'errorAt')::timestamptz))
					AND EXISTS (SELECT 1 FROM task t WHERE t.job_id = j.id AND t.status NOT IN ('queued', 'running')
						AND (j.sheet_synced_at IS NULL OR t.updated_at > j.sheet_synced_at))
				ORDER BY j.user_id, j.sheet_synced_at NULLS FIRST
				LIMIT 20`,
			);
			for (const job of jobs) {
				if (!opts.active()) break;
				try {
					await syncJob(job);
				} catch (err) {
					if (err instanceof SheetProblem) await recordProblem(job, err.message);
					else if (err instanceof GoogleApiError && err.status === 401) tokens.delete(job.user_id);
					else if (err instanceof GoogleApiError && err.status === 404) await recordProblem(job, "The sheet was deleted or can't be found.");
					else if (err instanceof GoogleApiError && err.status === 403) await recordProblem(job, `Google refused to update this sheet: ${err.message}`);
					else if (err instanceof GoogleApiError && err.status === 400) await recordProblem(job, `Google couldn't update this sheet: ${err.message}`);
					else if (err instanceof GoogleApiError && err.status === 429) { log("sheets: Google rate limit; waiting for the next round"); break; }
					else log(`sheet sync failed for job ${job.id} (will retry)`, (err as Error).message);
				}
			}
		} catch (err) {
			log("sheet sync round failed", (err as Error).message);
		} finally {
			running = false;
		}
	}

	return { syncAll };
}

export function startSheetSync(opts: Options) {
	const sync = createSheetSync(opts);
	if (!sync) {
		opts.log("Google Sheets write-back off: set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and BETTER_AUTH_SECRET to enable it");
		return;
	}
	opts.log(`Google Sheets write-back every ${SYNC_MS / 1000}s`);
	setInterval(() => void sync.syncAll(), SYNC_MS);
	void sync.syncAll();
}
