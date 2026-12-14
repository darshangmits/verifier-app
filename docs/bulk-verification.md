# Bulk verification controls

Upload a CSV or paste addresses to see Total, Unique, Duplicates, Verified,
Pending, In Progress, Failed and Stopped before starting. Skipped is shown when
prechecks exclude addresses. Blank email cells are ignored and reported separately.

Duplicate matching uses the app's existing cleaned, case-insensitive email rule.
Plus aliases and dots are preserved. Each uploaded occurrence stays in the results
with its original contact columns; only the first occurrence can enter the queue.
Later occurrences have Duplicate status and consume no checks. Duplicate detection
is scoped to each list. Previously discarded duplicate rows cannot be recovered
for old lists.

## Controls

- **Pause:** prevents new claims as soon as the action commits. Checks already
  claimed finish and save their results. Failed attempts may return to Pending,
  but remain paused. Completed rows are never requeued by Resume.
- **Resume:** continues the same saved job. Deferred retry times and daily limits
  still apply. A paused list retains its pending-capacity reservation.
- **Stop:** permanently stops queued rows and retains every completed result.
  Already claimed checks may finish, but cannot retry after Stop. The list displays
  Stopped, remains downloadable, and cannot be resumed or rechecked. New verification
  creates a separate list and leaves the previous results intact.

Pause and Resume are safe to repeat while the job is active. Completed or stopped
jobs reject these actions. Controls require the same account permissions as Stop.
Pause survives closing the browser and restarting the dispatcher.

## Summary

Total = Unique + Duplicates.

Unique = Verified + Pending + In Progress + Failed + Stopped + Skipped.

Verified includes completed safe, risky, invalid and unknown verdicts. Invalid is a
verification result. Failed means verification could not finish after its allowed
attempts; it is refunded and distinct from an unknown mailbox verdict.

The progress bar measures (Verified + Failed + Skipped) / Unique. Duplicates do not
inflate progress. Stop freezes incomplete progress instead of showing 100%.
Results refresh every three seconds while the page is visible, and every fifteen
seconds in a hidden tab. Existing checks may finish shortly after Pause or Stop.

## Deployment

Deploy the website and dispatcher together. Stop all dispatcher instances and the
web process using the existing Apache/Cloudflare deployment runbook, back up the
database, run `npm run db:migrate`, build, then restart both processes.

Migration `0007_bulk_controls` adds task update timestamps and their trigger/index,
and labels historical exhausted engine failures as Failed. It does not change
usage charges. Existing stopped jobs keep their internal `cancelled` value and
display Stopped.

The old dispatcher must not run after paused jobs are introduced: its recovery
logic does not understand Paused. To roll back, drain or stop paused jobs with the
new version first. The added timestamp column can remain.

Run `npm test`, `npm run lint`, and `npm run build`. Set `TEST_DATABASE_URL` to
a dedicated local PostgreSQL instance to exercise concurrent claims, pause/resume,
stop, duplicate accounting and crash recovery. The database tests create and remove
their own randomly named databases.
