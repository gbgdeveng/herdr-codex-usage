import { exec, home } from "herdr";

// Codex CLI persists everything we need to disk: after each turn it writes a
// `token_count` event to its session rollout file, carrying both `rate_limits`
// (account-wide plan windows) and cumulative token usage. So — unlike the
// Claude usage mod — there is no statusline tap to install: we just read the
// newest rollout files.

const parse = (text) => {
  if (text == null || text === "") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export async function sessionsDir() {
  const r = await exec("/bin/sh", ["-c", 'printf %s "${CODEX_HOME:-$HOME/.codex}/sessions"']).catch(() => null);
  return r?.code === 0 && r.stdout ? r.stdout : `${home()}/.codex/sessions`;
}

export async function present() {
  const r = await exec("/bin/sh", ["-c", '[ -d "${CODEX_HOME:-$HOME/.codex}" ]']).catch(() => ({ code: 1 }));
  return r.code === 0;
}

// A rate-limit window keyed by its length. Codex gives window_minutes; we turn
// that into a short label (5h, 7d, 30d) and a long one for tooltips.
export function windowLabel(min) {
  if (!Number.isFinite(min) || min <= 0) return { label: "limit", long: "Limit" };
  if (min < 60) return { label: `${min}m`, long: `${min} minutes` };
  if (min < 1440) {
    const h = Math.round(min / 60);
    return { label: `${h}h`, long: h === 1 ? "1 hour" : `${h} hours` };
  }
  const d = Math.round(min / 1440);
  if (d === 7) return { label: "7d", long: "Week" };
  if (d === 30) return { label: "30d", long: "Month" };
  return { label: `${d}d`, long: d === 1 ? "1 day" : `${d} days` };
}

// Newest rollout files from the last few days, their last `rate_limits` line.
const LIMITS_SH = [
  'dir="$1"',
  '[ -d "$dir" ] || exit 0',
  "find \"$dir\" -type f -name 'rollout-*.jsonl' -mtime -3 -print0 2>/dev/null \\",
  "  | xargs -0 ls -t 2>/dev/null | head -8 | while IFS= read -r f; do",
  '  line=$(tail -c 1048576 "$f" | grep \'"rate_limits"\' | tail -1)',
  '  [ -n "$line" ] && printf \'%s\\n\' "$line"',
  "done",
].join("\n");

// Account-wide limits: merge the newest sessions' last report, keeping, per
// window length, the latest reset (then the highest percent) — an idle session
// keeps reporting its last reply's numbers, so freshest reset wins.
export async function limits() {
  const dir = await sessionsDir();
  const r = await exec("/bin/sh", ["-c", LIMITS_SH, "sh", dir]).catch(() => null);
  const windows = {};
  let credits = null;
  let plan = null;
  // When Codex last wrote a report — used for the "age" shown in the header, so
  // it reflects real reporting activity rather than whether the coarse percent
  // happened to tick (a lightly-used weekly window can sit on one integer for
  // an hour while sessions are busy).
  let reportedAt = 0;
  for (const line of (r?.stdout ?? "").split("\n").filter(Boolean)) {
    const ev = parse(line);
    const rl = ev?.payload?.rate_limits;
    if (!rl) continue;
    const ts = Date.parse(ev.timestamp);
    if (Number.isFinite(ts)) reportedAt = Math.max(reportedAt, ts);
    if (rl.plan_type) plan = rl.plan_type;
    if (rl.credits) credits = rl.credits;
    for (const slot of ["primary", "secondary", "individual_limit"]) {
      const w = rl[slot];
      if (!w || typeof w.used_percent !== "number" || typeof w.window_minutes !== "number") continue;
      const key = String(w.window_minutes);
      const resets = typeof w.resets_at === "number" ? w.resets_at : 0;
      const best = windows[key];
      if (!best || resets > best.resets || (resets === best.resets && w.used_percent > best.used)) {
        windows[key] = { min: w.window_minutes, used: w.used_percent, resets };
      }
    }
  }
  return { windows, credits, plan, reportedAt: reportedAt || null };
}

// Today's cumulative token totals across every Codex session on this computer.
const TODAY_SH = [
  'dir="$1"',
  'd="$dir/$(date +%Y/%m/%d)"',
  '[ -d "$d" ] || exit 0',
  'for f in "$d"/rollout-*.jsonl; do',
  '  [ -f "$f" ] || continue',
  '  tail -c 1048576 "$f" | grep -o \'"total_token_usage":{[^}]*}\' | tail -1',
  "done",
].join("\n");

export async function today() {
  const dir = await sessionsDir();
  const r = await exec("/bin/sh", ["-c", TODAY_SH, "sh", dir]).catch(() => null);
  const sum = { input: 0, output: 0, total: 0, sessions: 0 };
  for (const line of (r?.stdout ?? "").split("\n").filter(Boolean)) {
    const u = parse(`{${line}}`)?.total_token_usage;
    if (!u) continue;
    sum.sessions++;
    sum.input += u.input_tokens ?? 0;
    sum.output += u.output_tokens ?? 0;
    sum.total += u.total_tokens ?? 0;
  }
  return sum;
}

export const PLANS = { pro: "ChatGPT Pro", plus: "ChatGPT Plus", team: "ChatGPT Team", enterprise: "ChatGPT Enterprise", business: "ChatGPT Business", edu: "ChatGPT Edu" };
