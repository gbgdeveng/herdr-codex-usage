# Codex usage

A sidebar strip for Herdr that shows your OpenAI Codex plan limits live — the
same rate-limit windows Codex prints in its TUI — plus your credit balance and,
in its Settings dialog, today's token totals across every Codex session on this
computer. Unlike a Claude usage strip, there is nothing to connect: Codex already
writes `rate_limits` and token usage to its session rollout files after every
turn, so the strip just reads the newest ones.

![Codex usage](preview.png)

## What you see

- A card in the theme's `surface` color with a 1 px `border` and 8 px corners,
  meant to sit in the sidebar (140 px is comfortable; it draws bottom-aligned so
  less room still works).
- The header is the OpenAI mark, the title "Codex usage", how long ago Codex
  last reported ("3m ago" — the timestamp of the newest rollout event, so it
  stays fresh during active use even when the coarse percent hasn't moved), a
  refresh icon, and a settings icon. In a narrow sidebar the title truncates so
  the time and icons always fit.
- The refresh icon forces a fresh report: Codex only writes `rate_limits` as a
  side effect of a turn, so while its sessions are idle the age climbs. Clicking
  refresh (or the "Refresh now" button in Settings) runs one small `codex exec`
  turn, which makes Codex write a current report; the icon spins while it runs.
  It is always user-initiated — never automatic — because a turn costs a little
  quota, takes a few seconds, and runs the account's normal Codex hooks.
- One row per active rate-limit window, shortest first. Codex reports windows by
  length, so the label is derived: `5h`, `7d` (a week), `30d` (a month), or a
  generic `Nh` / `Nd`. Each row has a 5 px bar, the percentage used, and a line
  under it with the reset time ("resets Thu 8:20am", "resets in 42m").
- A `cred` row with your credit balance when the plan has credits and isn't
  unlimited (e.g. `62,500`).
- Bar colors come from the theme: `accent` below the warn level, `working` from
  the warn level (80% by default), `blocked` from the urgent level (95%).
- After an hour with no new Codex report, the rows dim. When a refresh fails, the
  header says "couldn't refresh" in the `working` color with the error as its
  tooltip.
- Instead of the rows, the strip says what's missing:
  - "Codex isn't installed here." (no `~/.codex`)
  - "Your limits arrive after your next Codex turn." (installed, no report yet)
- In a sidebar narrower than 150 px the card becomes a compact rail: each
  window's label over its percent, bottom-aligned, with the full numbers in a
  tooltip.

## As one line

With `"props": { "bar": true }` the block draws a single status-bar line instead
of the card: the OpenAI mark, then each window's short label, a 40 px bar, the
percent and the time until it resets ("7d 4% · 2d 10h"), in the warn or urgent
color past those levels. Without numbers it says what's missing in a few words.
Hover for the reset times and when the numbers last changed; a click opens
Settings, as the card does.

## How it behaves

- A click anywhere on the strip (or the settings icon) opens the Settings dialog
  (640 × 520).
- **Where the numbers come from.** After each turn Codex appends a `token_count`
  event to its session rollout at
  `${CODEX_HOME:-~/.codex}/sessions/<YYYY>/<MM>/<DD>/rollout-*.jsonl`, carrying
  `payload.rate_limits` (account-wide `primary` / `secondary` / `individual_limit`
  windows, each `{ used_percent, window_minutes, resets_at }`, plus `credits` and
  `plan_type`) and `payload.info.total_token_usage`. The strip finds the newest
  rollout files modified in the last 3 days, reads the tail of the newest 8, and
  takes the last `rate_limits` from each.
- Every session reports the same account-wide limits, and an idle session keeps
  reporting its last turn's numbers. So for each window length the strip keeps the
  latest `resets_at`, then the highest `used_percent`.
- It refreshes every 2.5 minutes (matching the Claude usage strip), re-renders
  once a minute so the "ago" and reset countdowns stay current, and dims an hour
  after Codex last reported. The "ago" is the newest rollout event's timestamp,
  not when the displayed percent last changed — Codex's weekly percent is coarse
  and can sit on one integer for an hour of light use, which would otherwise make
  an actively-used account look stale.
- **Settings** has one page: the plan limits again with time-until-reset and the
  credit balance; "Tokens today, this computer" (sessions / input / output /
  total, summed from today's rollouts, refreshed every 5 s while open); and the
  warn / urgent alert levels with minus and plus buttons and a "Sound when
  urgent" box.
- **Alerts**: when a window crosses the warn or urgent level, a notification
  fires once per level per reset period; the urgent one plays Herdr's `blocked`
  sound when "Sound when urgent" is on. A click on it opens Settings.
- Command `codex-usage.settings` opens Settings. Only the strip handles it, so an
  open dialog never opens a second one.

## Built from

- `mods/codex-usage/`: `main.js` (the strip, the one-line bar, and the Settings
  dialog when opened as an overlay), `data.js` (reads rollouts for limits and
  token totals), an OpenAI mark and Lucide-style icons in `icons/`.
- Add it to a layout as a sidebar block: `{ "id": "codex-usage", "type": "block",
  "size": { "px": 140 }, "content": { "mod": "codex-usage" } }`, or as a status-bar
  line with `"props": { "bar": true }`.
- The refresh button runs `codex exec --skip-git-repo-check --sandbox read-only
  "Reply with exactly: ok"` via `exec`, then re-reads. Command `codex-usage.refresh`
  does the same, so it can be bound to a key.
- `herdr` functions: `exec`, `home`, `theme`, `props`, `openOverlay`,
  `closeOverlay`, `nextCommand`, `notify`, `playSound`, `shared` and `setShared`
  (`codex-usage.prefs` for the alert levels), `run`.
- gpui-kit: `View`, `div`, `svg`; `v_flex` / `h_flex` from gpui-base.
- Programs: `/bin/sh`, `find`, `xargs`, `ls`, `tail`, `grep`, `date`. No network,
  no credentials, nothing written outside the mod's own state.

## Watch out

- Codex reports windows by `window_minutes`, not by fixed names, and `secondary`
  is often `null`. Label from the minutes (300 → 5h, 10080 → 7d, 43200 → 30d) and
  render whatever windows are present rather than assuming a fixed set.
- `total_token_usage` is the session's cumulative total; `last_token_usage` is the
  last turn. "Tokens today" sums each rollout's final cumulative total, so it is a
  per-session sum, not a de-duplicated per-message count.
- `resets_at` is unix seconds. Multiply by 1000 before `new Date`.
- The newest rollout by mtime is the active session, so its last `rate_limits` is
  freshest; still merge the newest few, because the user may have a more recently
  reset window open in another session.
- `find -mtime -3` bounds the scan; a machine idle for days shows its last known
  numbers only until they age out of that window. Widen it if that matters.
- `grep -o '"total_token_usage":{[^}]*}'` relies on that object having no nested
  braces (it doesn't). `rate_limits` does nest, so that one is read by parsing the
  whole JSONL line and taking `.payload.rate_limits`.
- Needs `/bin/sh` and the usual Unix tools, so it doesn't run on Windows.
- The strip shows account-wide limits, which are the same for every session; it
  does not (yet) attribute a window to one open pane.
- The refresh button runs a real Codex turn: it costs quota (the account's
  AGENTS.md, hooks and MCP load into context, so even a one-word reply can be
  tens of thousands of tokens), takes a few seconds, and fires SessionStart/Stop
  hooks. Keep it manual; never poll it automatically. It needs
  `--skip-git-repo-check` to run outside a trusted/git directory.

## Done when

- `herdr-app check mods/codex-usage` passes.
- With no `~/.codex`, the strip says "Codex isn't installed here."
- After one Codex turn, the strip shows the same window percentages Codex prints,
  with correct reset times, and the credit balance when the plan has one.
- The one-line `bar` variant shows each window as "label pct% · time-left".
- Settings lists today's token totals, and they match a sum over today's rollouts'
  final `total_token_usage`.
- Crossing the warn level fires one notification per window per reset period.
