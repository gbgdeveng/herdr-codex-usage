# Codex usage — a Herdr mod

Your OpenAI Codex plan limits, live in [Herdr](https://herdr.dev)'s sidebar: the
rate-limit windows Codex reports after each turn (5h / 7d / 30d, whichever are
active), your credit balance, and today's token totals. **No setup** — Codex
already writes this to its session rollout files, so the strip just reads them.

![Codex usage](preview.png)

## Install

Copy the mod into your Herdr app config, then add a block to a layout.

```sh
# from a clone of this repo
cp -R mods/codex-usage ~/.config/herdr-app/mods/codex-usage
herdr-app check ~/.config/herdr-app/mods/codex-usage
```

Add it to a layout's sidebar (`~/.config/herdr-app/layouts/<your-layout>.json`),
e.g. between the agents list and the footer:

```json
{ "id": "codex-usage", "type": "block", "size": { "px": 140 },
  "content": { "mod": "codex-usage" } }
```

Or as a one-line status bar: `"content": { "mod": "codex-usage", "props": { "bar": true } }`.

Shipped layouts are read-only — clone one first (`herdr-app do layout.clone
'{"name":"main","as":"my-layout"}'`) and edit the clone.

## What it reads

`${CODEX_HOME:-~/.codex}/sessions/**/rollout-*.jsonl` — the `rate_limits` and
`total_token_usage` Codex writes there. Local only: no network, no credentials,
nothing written outside the mod's own state. Needs `/bin/sh` and standard Unix
tools (macOS / Linux).

See [`RECIPE.md`](RECIPE.md) for the full design.

## License

MIT — see [LICENSE](LICENSE).
