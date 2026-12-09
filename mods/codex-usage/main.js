import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, run, props, exec, openOverlay, closeOverlay, nextCommand, notify, playSound, shared, setShared } from "herdr";
import { limits, today, present, windowLabel, PLANS } from "./data.js";

const ICON = (name) => `mods/codex-usage/icons/${name}.svg`;
const CODEX_ICON = "icons/codex.svg"; // shipped Herdr program icon
const REFRESH_EVERY = 150000;
const TODAY_EVERY = 5000;
const DIM_AFTER = 3600000;
const PREFS = "codex-usage.prefs";
const DEFAULTS = { warn: 80, urgent: 95, sound: true };
const BAR_W = 40;
const BAR_TEXT = {
  loading: "Codex usage",
  missing: "Codex isn't installed",
  waiting: "Usage arrives with your next turn",
};
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const prefs = () => ({ ...DEFAULTS, ...(shared(PREFS) ?? {}) });

function clock(d, long = false) {
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  const ap = h < 12 ? "am" : "pm";
  if (long) return `${h % 12 || 12}:${m} ${ap}`;
  return `${h % 12 || 12}${m === "00" ? "" : `:${m}`}${ap}`;
}

function resetText(sec, long = false) {
  const at = sec * 1000;
  const leftMs = at - Date.now();
  if (leftMs <= 0) return `reset at ${clock(new Date(at), long)}`;
  if (leftMs < 3600000) return `resets in ${Math.max(1, Math.round(leftMs / 60000))}m`;
  const d = new Date(at);
  return `resets ${d.toDateString() === new Date().toDateString() ? "" : `${DAYS[d.getDay()]} `}${clock(d, long)}`;
}

function until(sec) {
  const leftMs = sec * 1000 - Date.now();
  if (leftMs < 3600000) return "";
  const h = Math.floor(leftMs / 3600000);
  const m = Math.floor((leftMs % 3600000) / 60000);
  return h < 24 ? `, in ${h}h ${m}m` : "";
}

function left(sec) {
  const ms = sec * 1000 - Date.now();
  if (ms <= 0) return null;
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

function ago(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

function count(n) {
  if (n >= 999950) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 999.5) return `${(n / 1e3).toFixed(1)}k`;
  return String(n);
}

// A balance string like "62500.0000000000" shown as "62,500".
function credits(c) {
  if (!c || c.has_credits === false) return null;
  if (c.unlimited) return "unlimited";
  const n = Number(c.balance);
  if (!Number.isFinite(n)) return null;
  return Math.round(n).toLocaleString("en-US");
}

// Windows sorted shortest-first, so 5h sits above 7d above 30d.
const sortedWindows = (windows) => Object.values(windows).sort((a, b) => a.min - b.min);

export default class CodexUsage extends View {
  init(_props, cx) {
    this.overlay = props()?.overlay ?? null;
    this.inline = Boolean(props()?.bar);
    this.data = null;
    this.today = null;
    this.present = true;
    this.failed = null;
    this.busy = {};
    this.alerted = new Set(JSON.parse(localStorage.getItem("alerted") ?? "[]"));

    cx.timer.every(REFRESH_EVERY, (cx) => this.refresh(cx));
    cx.timer.every(60000, (cx) => cx.notify());
    if (this.overlay) cx.timer.every(TODAY_EVERY, (cx) => this.refreshToday(cx));
    this.refresh(cx, true);

    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "settings" && !this.overlay) this.openSettings();
        else if (c === "refresh" && !this.overlay) this.forceReport(cx);
        cx.notify();
      }
    });
  }

  refresh(cx, first = false) {
    if (this.busy.refresh) return;
    this.busy.refresh = true;
    cx.spawn(async (cx) => {
      try {
        this.present = await present();
        this.data = this.present ? await limits() : { windows: {}, credits: null, plan: null, reportedAt: null };
        if (!this.overlay) this.alert();
        if (first && this.overlay) this.refreshToday(cx);
        this.failed = null;
      } catch (e) {
        this.failed = String(e?.message ?? e);
      } finally {
        this.busy.refresh = false;
        cx.notify();
      }
    });
  }

  refreshToday(cx) {
    if (this.busy.today) return;
    this.busy.today = true;
    cx.spawn(async (cx) => {
      try {
        this.today = await today();
      } finally {
        this.busy.today = false;
        cx.notify();
      }
    });
  }

  // Codex only writes a usage report as a side effect of a real turn, so when
  // the numbers are stale a manual refresh runs one tiny `codex exec` turn. It
  // costs a little quota and a few seconds (it loads the account's normal Codex
  // context and runs its hooks), so it is only ever user-initiated, never
  // automatic.
  forceReport(cx) {
    if (this.busy.force) return;
    this.busy.force = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await exec("codex", ["exec", "--skip-git-repo-check", "--sandbox", "read-only", "Reply with exactly: ok"]);
        if (r && r.code !== 0) this.failed = (r.stderr || r.stdout || `codex exited ${r.code}`).trim().split("\n").pop();
        else this.failed = null;
      } catch (e) {
        this.failed = String(e?.message ?? e);
      } finally {
        this.busy.force = false;
        this.refresh(cx);
      }
    });
  }

  alert() {
    const { warn, urgent, sound } = prefs();
    for (const w of sortedWindows(this.data?.windows ?? {})) {
      if (w.resets * 1000 <= Date.now()) continue;
      const level = w.used >= urgent ? "urgent" : w.used >= warn ? "warn" : null;
      if (!level) continue;
      const { long } = windowLabel(w.min);
      const key = `${w.min}:${w.resets}:${level}`;
      if (this.alerted.has(key)) continue;
      this.alerted.add(key);
      this.alerted.add(`${w.min}:${w.resets}:warn`);
      notify({
        title: `${long} Codex limit at ${Math.round(w.used)}%`,
        body: `${resetText(w.resets).replace(/^r/, "R")}.`,
        level: level === "urgent" ? "error" : "warning",
        timeout: 10000,
        action: { name: "codex-usage.settings" },
      });
      if (sound && level === "urgent") playSound("blocked");
    }
    localStorage.setItem("alerted", JSON.stringify([...this.alerted].slice(-40)));
  }

  openSettings() {
    openOverlay({ mod: "codex-usage", kind: "dialog", width: 640, height: 520, props: {} });
  }

  color(t, used) {
    const { warn, urgent } = prefs();
    return used >= urgent ? t.blocked : used >= warn ? t.working : t.accent;
  }

  icon(name, color, size = 14) {
    return svg(ICON(name)).size(size).flex_none().text_color(color);
  }

  refreshBtn(t) {
    const spinning = Boolean(this.busy.force);
    const glyph = spinning
      ? svg(ICON("refresh")).size(13).flex_none().text_color(t.muted).spin(900)
      : this.icon("refresh", t.muted, 13);
    return div().id("cx-refresh").flex_none().cursor_pointer().text_color(t.muted).hover((st) => st.text_color(t.foreground))
      .tooltip(spinning ? "Refreshing — running a quick Codex turn…" : "Refresh now (runs a quick Codex turn — uses a little quota)")
      .on_click((e, cx) => {
        cx.stop_propagation();
        this.forceReport(cx);
      })
      .child(glyph);
  }

  bar(t, used, h) {
    const pct = Math.max(0, Math.min(100, used));
    return div().flex_1().min_w(0).h(h).rounded(h / 2).bg(t.selected).overflow_hidden()
      .child(div().w(`${pct}%`).h(h).bg(this.color(t, used)));
  }

  state() {
    if (!this.present) return { kind: "missing", text: "Codex isn't installed here." };
    if (!this.data) return { kind: "loading", text: "Reading Codex sessions." };
    if (Object.keys(this.data.windows).length === 0) return { kind: "waiting", text: "Your limits arrive after your next Codex turn." };
    return { kind: "ok" };
  }

  render(cx) {
    const t = theme();
    if (this.overlay) return this.renderSettings(t);
    return this.inline ? this.renderBar(t) : this.renderStrip(t);
  }

  renderRail(t, s) {
    const rows = s.kind === "ok"
      ? sortedWindows(this.data.windows).map((w) => {
        const reset = w.resets * 1000 <= Date.now();
        return v_flex().items_center().gap(1)
          .child(div().text_size(10).text_color(t.muted).child(windowLabel(w.min).label))
          .child(div().text_size(12).font_medium().text_color(reset ? t.muted : this.color(t, w.used)).child(reset ? "--" : `${Math.round(w.used)}`));
      })
      : [this.icon("chart", t.muted, 16)];
    const tip = s.kind === "ok"
      ? sortedWindows(this.data.windows).map((w) => `${windowLabel(w.min).long}: ${Math.round(w.used)}%, ${resetText(w.resets)}`).join("\n")
      : s.text;
    return v_flex().id("cx-rail").size_full().items_center().justify_end().gap(8).pb(12).cursor_pointer()
      .tooltip(tip)
      .on_click(() => this.openSettings())
      .children(rows);
  }

  renderBar(t) {
    const s = this.state();
    const seen = { at: this.data?.reportedAt ?? null };
    const stale = Boolean(this.failed);
    const old = stale || (seen?.at && Date.now() - seen.at > DIM_AFTER);
    const shown = s.kind === "ok" ? sortedWindows(this.data.windows) : [];
    const tip = s.kind === "ok"
      ? [...shown.map((w) => `${windowLabel(w.min).long}: ${Math.round(w.used)}%, ${resetText(w.resets, true)}`), stale ? "Couldn't refresh" : seen?.at ? `Updated ${ago(Date.now() - seen.at)}` : null].filter(Boolean).join("\n")
      : s.text;
    return h_flex().id("cx-bar").size_full().px(14).gap(14).items_center().overflow_hidden()
      .bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).cursor_pointer()
      .tooltip(tip)
      .on_click(() => this.openSettings())
      .child(this.icon("codex", t.foreground, 13))
      .when(s.kind !== "ok", (el) => el.child(div().min_w(0).truncate().text_color(t.muted).child(BAR_TEXT[s.kind] ?? s.text)))
      .children(shown.map((w) => {
        const remaining = left(w.resets);
        const tone = !remaining ? t.muted : w.used >= prefs().warn ? this.color(t, w.used) : t.muted;
        return h_flex().flex_none().gap(6).items_center().when(Boolean(old), (el) => el.opacity(0.6))
          .child(div().text_color(t.dim).child(windowLabel(w.min).label))
          .child(div().w(BAR_W).flex_none().child(this.bar(t, remaining ? w.used : 0, 4)))
          .child(div().text_color(tone).child(remaining ? `${Math.round(w.used)}% · ${remaining}` : "--"));
      }));
  }

  renderStrip(t) {
    const s = this.state();
    if (this.narrow) return this.sized(this.renderRail(t, s));
    const seen = { at: this.data?.reportedAt ?? null };
    const stale = Boolean(this.failed);
    const old = stale || (seen?.at && Date.now() - seen.at > DIM_AFTER);
    const bal = s.kind === "ok" ? credits(this.data.credits) : null;
    const card = v_flex().id("cx-strip").flex_none().gap(8).px(12).pt(8).pb(9).rounded(8)
      .bg(t.surface).border_1().border_color(t.border).cursor_pointer()
      .on_click(() => this.openSettings())
      .child(h_flex().h(16).line_height("16px").items_center().gap(8)
        .child(this.icon("codex", t.muted, 13))
        .child(div().flex_1().min_w(0).truncate().text_size(11).font_medium().text_color(t.muted).child("Codex usage"))
        .when(s.kind === "ok" && stale, (el) => el.child(div().id("cx-stale").flex_none().text_size(11).text_color(t.working).tooltip(this.failed).child("couldn't refresh")))
        .when(s.kind === "ok" && !stale && Boolean(seen?.at), (el) => el.child(div().flex_none().text_size(11).text_color(t.muted).child(ago(Date.now() - seen.at))))
        .when(s.kind !== "missing", (el) => el.child(this.refreshBtn(t)))
        .child(div().id("cx-gear").flex_none().cursor_pointer().text_color(t.muted).hover((st) => st.text_color(t.foreground))
          .tooltip("Usage settings")
          .on_click((e, cx) => {
            cx.stop_propagation();
            this.openSettings();
          })
          .child(this.icon("settings", t.muted, 14))));

    if (s.kind !== "ok") {
      card.child(div().text_size(12).text_color(t.muted).child(s.text));
    } else {
      for (const w of sortedWindows(this.data.windows)) {
        const reset = w.resets * 1000 <= Date.now();
        const { label } = windowLabel(w.min);
        card.child(v_flex().gap(2).when(Boolean(old), (el) => el.opacity(0.6))
          .child(h_flex().h(16).line_height("16px").items_center().gap(8)
            .child(div().w(34).flex_none().text_size(12).text_color(t.muted).child(label))
            .child(this.bar(t, reset ? 0 : w.used, 5))
            .child(div().w(34).flex_none().text_right().text_size(12).text_color(reset ? t.muted : w.used >= prefs().warn ? this.color(t, w.used) : t.foreground).child(reset ? "--" : `${Math.round(w.used)}%`)))
          .child(div().id(`cx-reset-${w.min}`).pl(42).h(14).line_height("14px").truncate().text_size(11).text_color(t.muted)
            .tooltip(resetText(w.resets, true).replace(/^r/, "R"))
            .child(resetText(w.resets))));
      }
      if (bal) {
        card.child(h_flex().h(16).line_height("16px").items_center().gap(8).when(Boolean(old), (el) => el.opacity(0.6))
          .child(div().w(34).flex_none().text_size(12).text_color(t.muted).child("cred"))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(bal)));
      }
    }
    return this.sized(v_flex().id("cx-root").size_full().justify_end().px(10).pb(8).child(card));
  }

  sized(el) {
    return el.on_size_change((size, cx) => {
      const narrow = size.width < 150;
      if (narrow !== this.narrow) {
        this.narrow = narrow;
        cx.notify();
      }
    });
  }

  heading(t, text) {
    return div().text_size(11).font_medium().text_color(t.muted).child(text);
  }

  box(t) {
    return v_flex().gap(12).p(14).rounded(8).border_1().border_color(t.border);
  }

  button(t, id, label, onClick) {
    return div().id(id).px(12).py(5).rounded(6).flex_none().cursor_pointer().text_size(12.5).font_medium()
      .bg(t.raised).border_1().border_color(t.input).text_color(t.foreground)
      .hover((st) => st.opacity(0.85))
      .on_click((e, cx) => {
        cx.stop_propagation();
        onClick(cx);
      })
      .child(label);
  }

  renderSettings(t) {
    const s = this.state();
    const seen = { at: this.data?.reportedAt ?? null };
    const limitsBox = this.box(t);
    if (s.kind !== "ok") {
      limitsBox.child(div().text_color(t.muted).child(s.text));
    } else {
      for (const w of sortedWindows(this.data.windows)) {
        const reset = w.resets * 1000 <= Date.now();
        limitsBox.child(h_flex().items_center().gap(12)
          .child(div().w(64).flex_none().child(windowLabel(w.min).long))
          .child(this.bar(t, reset ? 0 : w.used, 6))
          .child(div().w(44).flex_none().text_right().text_color(reset ? t.muted : w.used >= prefs().warn ? this.color(t, w.used) : t.foreground).child(reset ? "--" : `${Math.round(w.used)}%`))
          .child(div().w(180).flex_none().text_color(t.muted).child(`${resetText(w.resets)}${reset ? "" : until(w.resets)}`)));
      }
      const bal = credits(this.data.credits);
      if (bal) limitsBox.child(h_flex().items_center().gap(12).child(div().w(64).flex_none().text_color(t.muted).child("Credits")).child(div().flex_1().child(bal)));
      limitsBox.child(div().text_size(12).text_color(t.muted).child(`From Codex after each turn.${this.data.plan ? ` ${PLANS[this.data.plan] ?? this.data.plan}.` : ""}${seen?.at ? ` Reported ${ago(Date.now() - seen.at)}.` : ""}`));
    }
    if (s.kind !== "missing") {
      limitsBox.child(h_flex().items_center().gap(10)
        .child(this.button(t, "cx-refresh-now", this.busy.force ? "Refreshing…" : "Refresh now", (cx) => this.forceReport(cx)))
        .child(div().flex_1().min_w(0).text_size(12).text_color(t.muted).child("Runs one quick Codex turn to update the numbers (uses a little quota).")));
    }

    const tk = this.today;
    const tokensBox = this.box(t);
    if (!tk) tokensBox.child(div().text_color(t.muted).child("Reading rollouts."));
    else if (tk.sessions === 0) tokensBox.child(div().text_color(t.muted).child("No Codex sessions today."));
    else {
      const cell = (label, value) => v_flex().gap(3).child(div().text_size(11).text_color(t.muted).child(label)).child(div().text_size(15).child(value));
      tokensBox.child(h_flex().gap(28)
        .child(cell("Sessions", String(tk.sessions)))
        .child(cell("Input", count(tk.input)))
        .child(cell("Output", count(tk.output)))
        .child(cell("Total", count(tk.total))));
    }

    const { warn, urgent, sound } = prefs();
    const set = (patch) => setShared(PREFS, { ...prefs(), ...patch });
    const stepper = (id, label, value, min, max, key) => h_flex().gap(8).items_center()
      .child(label)
      .child(this.button(t, `${id}-down`, "-", () => set({ [key]: Math.max(min, value - 5) })))
      .child(div().w(40).text_right().child(`${value}%`))
      .child(this.button(t, `${id}-up`, "+", () => set({ [key]: Math.min(max, value + 5) })));

    return v_flex().size_full().text_size(13).text_color(t.foreground).bg(t.surface)
      .child(h_flex().items_center().px(20).py(16).gap(8)
        .child(this.icon("codex", t.foreground, 16))
        .child(div().flex_1().text_size(16).font_semibold().child("Codex usage"))
        .child(div().id("cx-close").cursor_pointer().text_color(t.muted).hover((st) => st.text_color(t.foreground))
          .on_click(() => closeOverlay(this.overlay))
          .child(this.icon("x", t.muted, 14))))
      .child(v_flex().flex_1().min_w(0).px(20).pb(20).gap(18).overflow_y_scrollbar()
        .child(v_flex().gap(10).child(this.heading(t, "Plan limits")).child(limitsBox))
        .child(v_flex().gap(10).child(this.heading(t, "Tokens today, this computer")).child(tokensBox)
          .child(div().text_size(12).text_color(t.muted).child("Cumulative totals across every Codex session's rollout today.")))
        .child(v_flex().gap(10).child(this.heading(t, "Alerts"))
          .child(h_flex().gap(20).items_center().flex_wrap()
            .child(stepper("cx-warn", "Warn at", warn, 50, urgent - 5, "warn"))
            .child(stepper("cx-urgent", "Urgent at", urgent, warn + 5, 100, "urgent"))
            .child(h_flex().id("cx-sound").gap(8).items_center().cursor_pointer()
              .on_click(() => set({ sound: !sound }))
              .child(div().w(14).h(14).rounded(3).border_1().border_color(t.input).when(sound, (el) => el.bg(t.accent)))
              .child("Sound when urgent")))));
  }
}
