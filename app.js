/* Shortcut to Size phone tracker. Offline, data stays in this browser (localStorage).
   Export format "sts-tracker-export" v1 mirrors wger's workoutsession / workoutlog fields
   and is imported by Training Hub at /training/import. */
(function () {
  "use strict";
  var P = window.STS_PROGRAM;
  var KEY = "sts.v1";
  var DAY_MS = 86400000;
  var WEIGHT_UNIT = { kg: 1, lb: 2 };       // wger weight_unit ids
  var REP_UNIT = { reps: 1, s: 3 };         // wger repetition_unit ids
  var IMPRESSION = { bad: "1", ok: "2", good: "3" }; // wger impression values

  // ------------------------------------------------------------------ storage
  var store = (function () {
    try { var t = "__t"; localStorage.setItem(t, t); localStorage.removeItem(t); return localStorage; }
    catch (e) { var mem = {}; return { getItem: function (k) { return mem[k] || null; }, setItem: function (k, v) { mem[k] = v; }, removeItem: function (k) { delete mem[k]; }, memory: true }; }
  })();
  function blank() { return { v: 1, settings: { start: null, unit: "kg", rest: P.rest_seconds || 90, lastExportAt: null, mode: "gym" }, sessions: [], draft: null, swaps: {} }; }
  function load() {
    try { var s = JSON.parse(store.getItem(KEY)); if (s && s.v === 1) { var b = blank(); s.settings = Object.assign(b.settings, s.settings || {}); s.swaps = s.swaps || {}; s.sessions = s.sessions || []; return s; } }
    catch (e) { /* fall through */ }
    return blank();
  }
  var S = load();
  function save() { store.setItem(KEY, JSON.stringify(S)); }
  if (navigator.storage && navigator.storage.persist) { navigator.storage.persist().catch(function () {}); }

  // ------------------------------------------------------------------ helpers
  function $(sel, root) { return (root || document).querySelector(sel); }
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = new Uint8Array(16); crypto.getRandomValues(b); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join("");
    return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function isoDate(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function today() { return isoDate(new Date()); }
  function hhmm(d) { return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function parseDate(s) { var p = s.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function fmtDate(s, withYear) {
    var d = parseDate(s);
    return d.toLocaleDateString(undefined, withYear ? { weekday: "short", day: "numeric", month: "short", year: "numeric" } : { weekday: "short", day: "numeric", month: "short" });
  }
  function num(v) { if (v == null) return null; var s = String(v).trim().replace(",", "."); if (s === "") return null; var n = Number(s); return isFinite(n) ? n : null; }
  function nextMonday() { var d = new Date(); d.setHours(0, 0, 0, 0); var add = (8 - d.getDay()) % 7 || 7; if (d.getDay() === 1) add = 0; return isoDate(new Date(d.getTime() + add * DAY_MS)); }
  function toast(msg) { var t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove("show"); }, 2400); }

  // ------------------------------------------------------------------ programme position
  function position(dateStr) {
    var start = S.settings.start;
    if (!start) return { phase: 1, week: 1, idx: 0, state: "unset" };
    var diff = Math.floor((parseDate(dateStr) - parseDate(start)) / DAY_MS);
    if (diff < 0) return { phase: 1, week: 1, idx: 0, state: "before", daysTo: -diff };
    var idx = Math.floor(diff / 7);
    if (idx > 11) return { phase: 3, week: 4, idx: 11, state: "after" };
    return { phase: Math.floor(idx / 4) + 1, week: (idx % 4) + 1, idx: idx, state: "on" };
  }
  function dayByOrder(o) { return P.days.filter(function (d) { return d.order === o; })[0]; }
  function repLabel(lo, hi, unit) { return unit === "s" ? lo + " s hold" : (hi ? lo + "–" + hi : lo) + " reps"; }
  function weekReps(phase, week) { var e = dayByOrder(1).phases[phase][0].weeks[week]; return repLabel(e.lo, e.hi, e.unit); }
  function sessionsFor(phase, week) { return S.sessions.filter(function (s) { return s.phase === phase && s.week === week; }); }

  // ------------------------------------------------------------------ history lookups
  function sortedSessions() { return S.sessions.slice().sort(function (a, b) { return (b.date + (b.time_start || "")).localeCompare(a.date + (a.time_start || "")); }); }
  function lastFor(name, week, exclude) {
    var best = null, any = null;
    sortedSessions().forEach(function (s) {
      if (s.uuid === exclude) return;
      s.exercises.forEach(function (e) {
        if (e.skipped || e.name.toLowerCase() !== name.toLowerCase()) return;
        var done = e.sets.filter(function (x) { return x.done; });
        if (!done.length) return;
        var hit = { date: s.date, sets: done, unit: e.unit, weight_unit: s.weight_unit || "kg" };
        if (!any) any = hit;
        if (!best && s.week === week) best = hit;
      });
    });
    return best || any;
  }
  function lastText(l) {
    if (!l) return "";
    return "Last " + fmtDate(l.date) + ": " + l.sets.map(function (x) {
      var r = x.r == null ? "–" : x.r + (l.unit === "s" ? "s" : "");
      return x.w == null ? r : x.w + "×" + r;
    }).join(", ");
  }

  // ------------------------------------------------------------------ draft lifecycle
  function newDraft(order, dateStr) {
    var pos = position(dateStr);
    return buildDraft(order, pos.phase, pos.week, dateStr, null, S.settings.mode);
  }
  function specsFor(day, phase, mode) { return mode === "home" ? day.home : day.phases[phase]; }
  function modeOf(s) { return s.mode === "home" ? "home" : "gym"; }
  function techText(week, mode) { return mode === "home" ? P.home_technique_text[week] : P.technique_text[P.technique[week]]; }
  function buildDraft(order, phase, week, dateStr, uuidKeep, mode) {
    var day = dayByOrder(order);
    mode = mode === "home" ? "home" : "gym";
    var exs = specsFor(day, phase, mode).map(function (spec) {
      var wk = spec.weeks[week];
      var swapKey = spec.key + "|" + wk.label;
      var name = S.swaps[swapKey] || wk.label;
      var last = lastFor(name, week, uuidKeep);
      var sets = [];
      for (var i = 0; i < spec.sets; i++) {
        var prev = last && last.sets[Math.min(i, last.sets.length - 1)];
        sets.push({ w: prev ? prev.w : null, r: null, done: false });
      }
      return { key: spec.key, planned: wk.label, name: name, wger_names: name === wk.label ? wk.wger_names : [name], kind: spec.kind,
        anchor: spec.anchor, unit: wk.unit, lo: wk.lo, hi: wk.hi, note: wk.note || "", sets: sets, skipped: false };
    });
    var now = new Date();
    return { uuid: uuidKeep || uuid(), date: dateStr, time_start: hhmm(now), time_end: null, phase: phase, week: week,
      day: day.name, day_order: order, mode: mode, weight_unit: S.settings.unit, notes: "", impression: null, exercises: exs, created_at: now.toISOString() };
  }
  function startSession(order) {
    if (S.draft) { confirmBox("You have an unfinished " + S.draft.day + " session.", "Discard it and start " + dayByOrder(order).name + "?", "Discard and start", function () { S.draft = newDraft(order, today()); save(); go("#/session"); }); return; }
    S.draft = newDraft(order, today()); save(); go("#/session");
  }
  function rebuildDraft(phase, week, mode) {
    var keep = S.draft;
    var nd = buildDraft(keep.day_order, phase, week, keep.date, keep.uuid, mode);
    nd.time_start = keep.time_start; nd.notes = keep.notes; nd.impression = keep.impression; nd.created_at = keep.created_at;
    var ticked = keep.exercises.some(function (e) { return e.sets.some(function (x) { return x.done; }); });
    var apply = function () { S.draft = nd; save(); render(); };
    if (ticked) confirmBox(mode !== modeOf(keep) ? "Switch to " + (mode === "home" ? "home" : "gym") + "?" : "Change programme week?", "The exercise list will be rebuilt and ticked sets cleared.", "Rebuild session", apply, true);
    else apply();
  }
  function finishDraft() {
    var d = S.draft;
    var doneSets = d.exercises.reduce(function (n, e) { return n + (e.skipped ? 0 : e.sets.filter(function (x) { return x.done; }).length); }, 0);
    if (!doneSets) { toast("Tick at least one set before saving"); return; }
    d.time_end = d.time_end || hhmm(new Date());
    d.updated_at = new Date().toISOString();
    var i = S.sessions.findIndex(function (s) { return s.uuid === d.uuid; });
    if (i >= 0) { d.exported_at = S.sessions[i].exported_at || null; S.sessions[i] = d; } else S.sessions.push(d);
    S.draft = null; save(); stopRest(); releaseWake();
    toast("Session saved"); go("#/history/" + d.uuid);
  }

  // ------------------------------------------------------------------ export (wger-shaped)
  function exportLogs(s) {
    var logs = [];
    s.exercises.forEach(function (e, ei) {
      if (e.skipped) return;
      var setNo = 0;
      e.sets.forEach(function (x) {
        if (!x.done) return;
        setNo += 1;
        logs.push({ id: s.uuid + "-" + (ei + 1) + "-" + setNo, slot: e.key, planned_exercise: e.planned, exercise: e.name,
          wger_names: e.wger_names, kind: e.kind, set: setNo, repetitions: x.r, repetition_unit: REP_UNIT[e.unit] || 1,
          weight: x.w, weight_unit: WEIGHT_UNIT[s.weight_unit || "kg"], rir: x.rir == null ? null : x.rir });
      });
    });
    return logs;
  }
  function exportPayload(list) {
    return { format: "sts-tracker-export", version: 1, exported_at: new Date().toISOString(), app: "STS Log",
      program: { name: P.name, start: S.settings.start },
      sessions: list.map(function (s) {
        return { uuid: s.uuid, date: s.date, time_start: s.time_start, time_end: s.time_end, routine: "Shortcut to Size P" + s.phase + (modeOf(s) === "home" ? " (home)" : ""),
          location: modeOf(s), phase: s.phase, week: s.week, iteration: s.week, day: s.day, day_order: s.day_order,
          impression: s.impression ? IMPRESSION[s.impression] : null, notes: s.notes || "", updated_at: s.updated_at || null, logs: exportLogs(s) };
      }) };
  }
  function csvOf(payload) {
    var rows = [["date", "day", "location", "phase", "week", "exercise", "planned_exercise", "set", "repetitions", "repetition_unit", "weight", "weight_unit", "session_uuid"]];
    payload.sessions.forEach(function (s) {
      s.logs.forEach(function (l) {
        rows.push([s.date, s.day, s.location, s.phase, s.week, l.exercise, l.planned_exercise, l.set, l.repetitions, l.repetition_unit === 3 ? "seconds" : "reps", l.weight, l.weight_unit === 2 ? "lb" : "kg", s.uuid]);
      });
    });
    return rows.map(function (r) { return r.map(function (v) { v = v == null ? "" : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(","); }).join("\n") + "\n";
  }
  function unexported() { return S.sessions.filter(function (s) { return !s.exported_at || (s.updated_at && s.updated_at > s.exported_at); }); }
  function markExported(list) { var t = new Date().toISOString(); list.forEach(function (s) { s.exported_at = t; }); S.settings.lastExportAt = t; save(); }
  function makeFile(which, kind) {
    var list = which === "new" ? unexported() : S.sessions.slice();
    list.sort(function (a, b) { return a.date.localeCompare(b.date); });
    var payload = exportPayload(list);
    var stamp = today();
    var body = kind === "csv" ? csvOf(payload) : JSON.stringify(payload, null, 1);
    var type = kind === "csv" ? "text/csv" : "application/json";
    var name = "sts-sessions-" + stamp + (which === "new" ? "-new" : "") + "." + kind;
    return { list: list, name: name, blob: new Blob([body], { type: type }), type: type, count: list.length };
  }
  function download(which, kind) {
    var f = makeFile(which, kind);
    if (!f.count) { toast("Nothing to export"); return; }
    var url = URL.createObjectURL(f.blob);
    var a = document.createElement("a"); a.href = url; a.download = f.name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
    if (kind === "json") markExported(f.list);
    toast("Exported " + f.count + " session" + (f.count === 1 ? "" : "s")); render();
  }
  function share(which) {
    var f = makeFile(which, "json");
    if (!f.count) { toast("Nothing to export"); return; }
    var file = new File([f.blob], f.name, { type: f.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: f.name }).then(function () { markExported(f.list); toast("Shared " + f.count + " sessions"); render(); })
        .catch(function (e) { if (e && e.name !== "AbortError") toast("Sharing failed, use Download instead"); });
    } else { toast("Sharing files is not supported here, use Download"); }
  }
  function importFile(file) {
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var data = JSON.parse(rd.result);
        var incoming = data.format === "sts-tracker-backup" ? data.sessions : null;
        if (!incoming) throw new Error("Choose a backup file made with 'Back up everything'.");
        var added = 0, updated = 0;
        incoming.forEach(function (s) {
          var i = S.sessions.findIndex(function (x) { return x.uuid === s.uuid; });
          if (i < 0) { S.sessions.push(s); added++; }
          else if ((s.updated_at || "") > (S.sessions[i].updated_at || "")) { S.sessions[i] = s; updated++; }
        });
        if (data.settings && !S.settings.start) S.settings.start = data.settings.start;
        if (data.swaps) S.swaps = Object.assign({}, data.swaps, S.swaps);
        save(); toast("Restored: " + added + " new, " + updated + " updated"); render();
      } catch (e) { toast(e.message || "Could not read that file"); }
    };
    rd.readAsText(file);
  }
  function backup() {
    var body = JSON.stringify({ format: "sts-tracker-backup", version: 1, saved_at: new Date().toISOString(), settings: S.settings, swaps: S.swaps, sessions: S.sessions });
    var url = URL.createObjectURL(new Blob([body], { type: "application/json" }));
    var a = document.createElement("a"); a.href = url; a.download = "sts-backup-" + today() + ".json"; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
  }

  // ------------------------------------------------------------------ rest timer + wake lock
  var restEnd = null, restTotal = 0, restTick = null, buzzed = false;
  function startRest(sec) {
    restTotal = sec; restEnd = Date.now() + sec * 1000; buzzed = false;
    clearInterval(restTick); restTick = setInterval(drawRest, 250); drawRest();
  }
  function stopRest() { clearInterval(restTick); restEnd = null; var el = $("#rest"); el.hidden = true; el.innerHTML = ""; }
  function drawRest() {
    var el = $("#rest"); if (!restEnd) return;
    var left = Math.round((restEnd - Date.now()) / 1000);
    var over = left <= 0;
    if (over && !buzzed) { buzzed = true; if (navigator.vibrate) navigator.vibrate([200, 100, 200]); }
    var a = Math.abs(left), txt = (over ? "+" : "") + Math.floor(a / 60) + ":" + pad(a % 60);
    var pct = Math.max(0, Math.min(100, 100 - (left / restTotal) * 100));
    el.hidden = false; el.className = "rest" + (over ? " over" : "");
    if (!el.querySelector(".clock")) {
      el.innerHTML = '<div class="bar"></div><div><div class="small muted rlabel"></div><div class="clock"></div></div>' +
        '<div class="row"><button class="sm" data-act="rest-add">+30 s</button><button class="sm" data-act="rest-stop">Close</button></div>';
    }
    el.querySelector(".rlabel").textContent = over ? "Rest done, go" : "Rest";
    el.querySelector(".clock").textContent = txt;
    el.querySelector(".bar").style.width = pct + "%";
  }
  var wake = null;
  function requestWake() { if (navigator.wakeLock && !wake) navigator.wakeLock.request("screen").then(function (w) { wake = w; w.addEventListener("release", function () { wake = null; }); }).catch(function () {}); }
  function releaseWake() { if (wake) { wake.release().catch(function () {}); wake = null; } }
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && S.draft && location.hash === "#/session") requestWake(); });

  // ------------------------------------------------------------------ modal
  function modal(html) { var m = $("#modal"); m.innerHTML = '<div class="card" role="dialog" aria-modal="true">' + html + "</div>"; m.hidden = false; var f = m.querySelector("input, button"); if (f) f.focus(); }
  function closeModal() { var m = $("#modal"); m.hidden = true; m.innerHTML = ""; modal.onok = null; }
  function confirmBox(title, body, ok, fn, danger) {
    modal("<h2>" + esc(title) + '</h2><p class="muted">' + esc(body) + '</p><div class="row"><button data-act="modal-ok" class="' + (danger ? "danger" : "primary") + '">' + esc(ok) + '</button><button data-act="modal-cancel" class="ghost">Cancel</button></div>');
    modal.onok = fn;
  }

  // ------------------------------------------------------------------ views
  function go(h) { if (location.hash === h) render(); else location.hash = h; }
  function setTab(t) { document.querySelectorAll(".tabs a").forEach(function (a) { a.classList.toggle("on", a.getAttribute("data-tab") === t); }); }

  function viewSetup() {
    return '<section class="card"><h1>Shortcut to Size</h1><p class="muted">12 weeks, 4 days a week. Reps fall each week (12–15, 9–11, 6–8, 3–5), then the cycle repeats with new exercises in each 4-week phase. Calves and abs are included.</p>' +
      '<label>Programme start (week 1, day 1)<input type="date" id="start" value="' + nextMonday() + '"></label>' +
      '<label>Weight unit<select id="unit"><option value="kg">kg</option><option value="lb">lb</option></select></label>' +
      '<button class="primary" data-act="save-start">Save start date</button>' +
      '<p class="small faint">Everything you log stays in this browser on this phone. Export from the Export tab to load sessions into Training Hub.</p></section>';
  }

  function viewToday() {
    if (!S.settings.start) return viewSetup();
    var t = today(), pos = position(t), html = "";
    if (S.draft) {
      var d = S.draft, n = d.exercises.reduce(function (a, e) { return a + e.sets.filter(function (x) { return x.done; }).length; }, 0);
      html += '<section class="card banner"><div class="row between"><div><h2>' + esc(d.day) + ' in progress</h2><p class="small muted">' + n + " sets ticked · started " + esc(d.time_start) + '</p></div><a class="btn primary" href="#/session">Resume</a></div></section>';
    }
    var head;
    if (pos.state === "before") head = "<h1>Starts " + esc(fmtDate(S.settings.start)) + '</h1><p class="muted">' + pos.daysTo + " day" + (pos.daysTo === 1 ? "" : "s") + " to go. Sessions logged before then count as phase 1, week 1.</p>";
    else if (pos.state === "after") head = '<h1>Programme complete</h1><p class="muted">12 weeks done. Sessions now log as phase 3, week 4. Change the start date in Export to run it again.</p>';
    else head = "<h1>Phase " + pos.phase + " · Week " + pos.week + '</h1><p class="muted">Main lifts ' + weekReps(pos.phase, pos.week) + " · last set " + esc(P.technique[pos.week]) + " · week " + (pos.idx + 1) + " of 12</p>";
    var doneOrders = sessionsFor(pos.phase, pos.week).map(function (s) { return s.day_order; });
    var mode = S.settings.mode === "home" ? "home" : "gym";
    var next = [1, 2, 3, 4].filter(function (o) { return doneOrders.indexOf(o) < 0; })[0];
    html += '<section class="card status">' + head + "</section>";
    html += '<section class="stack"><div class="row between"><h2>Start a session</h2>' + modeSwitch(mode, "mode") + '</div>' +
      (mode === "home" ? '<p class="small muted">Kettlebell version. Counts as that day for the week. Weeks 3–4: 6–10 reps with a 3 s lowering.</p>' : "") +
      '<div class="days">' + P.days.map(function (d) {
      var done = doneOrders.indexOf(d.order) >= 0, exs = specsFor(d, pos.phase, mode);
      var extra = exs.filter(function (e) { return e.kind !== "main"; }).length ? " + " + (exs.some(function (e) { return e.kind === "calf"; }) ? "calves" : "abs") : "";
      return '<button class="day' + (done ? " done" : "") + (d.order === next ? " next" : "") + '" data-act="start" data-order="' + d.order + '">' +
        '<span class="n">Day ' + d.order + (done ? " · done this week" : d.order === next ? " · up next" : "") + "</span><b>" + esc(d.name) + "</b>" +
        '<span class="small muted">' + exs.filter(function (e) { return e.kind === "main"; }).length + " lifts" + extra + "</span></button>";
    }).join("") + "</div></section>";
    var ux = unexported().length;
    if (ux) html += '<section class="card"><div class="row between"><p>' + ux + " session" + (ux === 1 ? "" : "s") + ' not exported yet</p><a class="btn sm" href="#/data">Export</a></div></section>';
    if (store.memory) html += '<section class="card"><p class="danger">This browser is blocking storage, so sessions will be lost when you close the tab. Open the app in Safari or Chrome directly.</p></section>';
    return html;
  }

  function viewSession() {
    var d = S.draft;
    if (!d) return '<section class="card"><h2>No session in progress</h2><a class="btn primary" href="#/">Pick a day</a></section>';
    requestWake();
    var tech = P.technique[d.week], dm = modeOf(d);
    var html = '<section class="card sess-head"><div class="row between"><h1>' + esc(d.day) + '</h1><span class="row"><span class="pill' + (dm === "home" ? " acc" : "") + '">' + (dm === "home" ? "Home" : "Gym") + '</span><span class="pill acc">P' + d.phase + " · W" + d.week + "</span></span></div>" +
      '<p class="muted small">' + esc(techText(d.week, dm)) + " Rest about " + S.settings.rest + ' s between sets.</p>' +
      '<div class="row between"><span class="small muted">Where</span>' + modeSwitch(dm, "draft-mode") + "</div>" +
      '<div class="pair"><label>Date<input type="date" data-act="draft-date" value="' + esc(d.date) + '"></label>' +
      '<label>Programme week<select data-act="draft-week">' + weekOptions(d.phase, d.week) + "</select></label></div></section>";
    d.exercises.forEach(function (e, i) {
      var last = lastFor(e.name, d.week, d.uuid);
      var target = e.sets.length + " × " + repLabel(e.lo, e.hi, e.unit);
      var tag = e.kind === "main" ? (e.anchor ? "Main lift" : "Lift") : e.kind === "calf" ? "Calves" : "Abs";
      var techNote = (e.kind === "main" || e.kind === "calf") ? '<span class="pill">last set ' + esc(tech) + "</span>" : "";
      html += '<section class="card ex' + (e.skipped ? " skipped" : "") + '" data-ex="' + i + '">' +
        '<div class="row between"><div class="stack tight"><span class="small faint">' + tag + '</span><span class="exname">' + esc(e.name) + "</span>" +
        (e.name !== e.planned ? '<span class="small faint">Swapped from ' + esc(e.planned) + "</span>" : "") +
        (e.note && e.name === e.planned ? '<span class="small muted note">' + esc(e.note) + "</span>" : "") + "</div>" +
        '<div class="exacts"><button class="sm ghost" data-act="swap" data-ex="' + i + '">Swap</button><button class="sm ghost" data-act="skip" data-ex="' + i + '">' + (e.skipped ? "Unskip" : "Skip") + "</button></div></div>" +
        '<div class="row exmeta"><span class="target">' + esc(target) + "</span>" + techNote + "</div>" +
        (last ? '<p class="last exmeta">' + esc(lastText(last)) + "</p>" : "") +
        '<div class="sets"><div class="sethead"><span>Set</span><span>' + esc(d.weight_unit) + "</span><span>" + (e.unit === "s" ? "Seconds" : "Reps") + "</span><span></span></div>" +
        e.sets.map(function (x, j) {
          var ph = e.unit === "s" ? String(e.lo) : e.hi ? e.lo + "–" + e.hi : String(e.lo);
          return '<div class="set' + (x.done ? " done" : "") + '"><span class="k">' + (j + 1) + "</span>" +
            '<input inputmode="decimal" autocomplete="off" aria-label="' + esc(e.name) + " set " + (j + 1) + ' weight" placeholder="' + (e.kind === "abs" ? "BW" : "–") + '" data-f="w" data-ex="' + i + '" data-set="' + j + '" value="' + (x.w == null ? "" : x.w) + '">' +
            '<input inputmode="numeric" autocomplete="off" aria-label="' + esc(e.name) + " set " + (j + 1) + ' reps" placeholder="' + ph + '" data-f="r" data-ex="' + i + '" data-set="' + j + '" value="' + (x.r == null ? "" : x.r) + '">' +
            '<button class="tick" data-act="tick" data-ex="' + i + '" data-set="' + j + '" aria-pressed="' + x.done + '" aria-label="Set ' + (j + 1) + ' done">✓</button></div>';
        }).join("") +
        '<div class="row"><button class="sm ghost" data-act="add-set" data-ex="' + i + '">+ Set</button>' + (e.sets.length > 1 ? '<button class="sm ghost" data-act="del-set" data-ex="' + i + '">− Set</button>' : "") + "</div></div></section>";
    });
    html += '<section class="card"><h2>Finish</h2><div class="imp">' + ["bad", "ok", "good"].map(function (k) {
      return '<button data-act="imp" data-v="' + k + '" class="' + (d.impression === k ? "on" : "") + '">' + { bad: "Rough", ok: "OK", good: "Strong" }[k] + "</button>";
    }).join("") + '</div><label>Notes<textarea data-act="notes" placeholder="Equipment, pain, sleep…">' + esc(d.notes) + "</textarea></label>" +
      '<button class="primary block" data-act="finish">Save session</button><button class="ghost danger block" data-act="discard">Discard session</button></section>';
    return html;
  }
  function modeSwitch(mode, act) {
    return '<div class="seg" role="group" aria-label="Gym or home">' + ["gym", "home"].map(function (m) {
      return '<button class="sm' + (mode === m ? " on" : "") + '" data-act="' + act + '" data-v="' + m + '" aria-pressed="' + (mode === m) + '">' + (m === "gym" ? "Gym" : "Home") + "</button>";
    }).join("") + "</div>";
  }
  function weekOptions(phase, week) {
    var o = "";
    for (var p = 1; p <= 3; p++) for (var w = 1; w <= 4; w++) o += '<option value="' + p + "-" + w + '"' + (p === phase && w === week ? " selected" : "") + ">P" + p + " W" + w + " · " + weekReps(p, w) + "</option>";
    return o;
  }

  function viewHistory() {
    var list = sortedSessions();
    if (!list.length) return '<section class="card"><h2>No sessions yet</h2><p class="muted">Finished sessions show up here.</p><a class="btn primary" href="#/">Start one</a></section>';
    return '<section class="stack"><h1>History</h1><div class="hist">' + list.map(function (s) {
      var sets = 0, vol = 0;
      s.exercises.forEach(function (e) { if (e.skipped) return; e.sets.forEach(function (x) { if (x.done) { sets++; if (e.unit !== "s" && x.w && x.r) vol += x.w * x.r; } }); });
      var exp = s.exported_at && !(s.updated_at > s.exported_at);
      return '<a class="hitem" href="#/history/' + esc(s.uuid) + '"><span><b>' + esc(s.day) + '</b>' + (modeOf(s) === "home" ? ' <span class="pill acc">Home</span>' : "") + '<br><span class="small muted">' + esc(fmtDate(s.date, true)) + " · P" + s.phase + " W" + s.week + "</span></span>" +
        '<span class="right"><span class="small">' + sets + " sets</span><br>" + (exp ? '<span class="pill ok">exported</span>' : '<span class="pill">not exported</span>') + "</span></a>";
    }).join("") + "</div></section>";
  }
  function viewDetail(id) {
    var s = S.sessions.filter(function (x) { return x.uuid === id; })[0];
    if (!s) return '<section class="card"><h2>Session not found</h2><a href="#/history">Back to history</a></section>';
    var rows = "";
    s.exercises.forEach(function (e) {
      if (e.skipped) { rows += '<tr><td>' + esc(e.name) + '</td><td colspan="3" class="faint">skipped</td></tr>'; return; }
      e.sets.forEach(function (x, j) {
        if (!x.done) return;
        rows += "<tr><td>" + (j === 0 ? esc(e.name) : "") + '</td><td class="num">' + (j + 1) + '</td><td class="num">' + (x.w == null ? (e.kind === "abs" ? "BW" : "–") : x.w + " " + esc(s.weight_unit)) + '</td><td class="num">' + (x.r == null ? "–" : x.r + (e.unit === "s" ? " s" : "")) + "</td></tr>";
      });
    });
    return '<section class="card"><div class="row between"><h1>' + esc(s.day) + '</h1><span class="row"><span class="pill' + (modeOf(s) === "home" ? " acc" : "") + '">' + (modeOf(s) === "home" ? "Home" : "Gym") + '</span><span class="pill acc">P' + s.phase + " · W" + s.week + "</span></span></div>" +
      '<p class="muted">' + esc(fmtDate(s.date, true)) + " · " + esc(s.time_start || "") + (s.time_end ? "–" + esc(s.time_end) : "") + (s.impression ? " · felt " + { bad: "rough", ok: "OK", good: "strong" }[s.impression] : "") + "</p>" +
      (s.notes ? "<p>" + esc(s.notes) + "</p>" : "") +
      '<table><thead><tr><th>Exercise</th><th class="num">Set</th><th class="num">Weight</th><th class="num">Reps</th></tr></thead><tbody>' + rows + "</tbody></table>" +
      '<div class="row"><button data-act="edit" data-id="' + esc(s.uuid) + '">Edit</button><button class="ghost danger" data-act="delete" data-id="' + esc(s.uuid) + '">Delete</button></div></section>';
  }

  function viewData() {
    var ux = unexported().length, all = S.sessions.length, last = S.settings.lastExportAt;
    return '<section class="card"><h1>Export to Training Hub</h1><p class="muted">' + all + " session" + (all === 1 ? "" : "s") + " on this phone, " + ux + " not exported yet." + (last ? " Last export " + esc(new Date(last).toLocaleString()) + "." : "") + "</p>" +
      '<div class="stack"><button class="primary" data-act="share" data-which="new">Share new sessions (' + ux + ")</button>" +
      '<button data-act="dl" data-which="new" data-kind="json">Download new sessions (JSON)</button>' +
      '<button data-act="dl" data-which="all" data-kind="json">Download all sessions (JSON)</button>' +
      '<button class="ghost" data-act="dl" data-which="all" data-kind="csv">Download all as CSV (spreadsheet)</button></div>' +
      '<p class="small faint">In Training Hub open Training, then Import phone sessions, and pick the JSON file. Re-importing the same file is safe: sessions are matched by ID.</p></section>' +
      '<section class="card"><h2>Back up or move phones</h2><p class="muted small">A backup holds everything, including swaps and settings. Restoring merges by session ID and keeps the newest edit.</p>' +
      '<div class="row"><button data-act="backup">Back up everything</button><label class="btn filebtn">Restore backup<input type="file" accept="application/json,.json" data-act="restore" hidden></label></div></section>' +
      '<section class="card"><h2>Settings</h2><label>Programme start<input type="date" data-act="set-start" value="' + esc(S.settings.start || "") + '"></label>' +
      '<label>Weight unit for new sessions<select data-act="set-unit"><option value="kg"' + (S.settings.unit === "kg" ? " selected" : "") + '>kg</option><option value="lb"' + (S.settings.unit === "lb" ? " selected" : "") + ">lb</option></select></label>" +
      '<label>Rest timer (seconds)<input inputmode="numeric" data-act="set-rest" value="' + S.settings.rest + '"></label>' +
      (Object.keys(S.swaps).length ? '<div class="stack"><p class="small muted">Saved swaps</p>' + Object.keys(S.swaps).map(function (k) { var p = k.split("|"); return '<div class="row between"><span class="small">' + esc(p[p.length - 1]) + " → " + esc(S.swaps[k]) + '</span><button class="sm ghost" data-act="unswap" data-k="' + esc(k) + '">Remove</button></div>'; }).join("") + "</div>" : "") +
      "</section>";
  }

  function render() {
    var h = location.hash || "#/", v = $("#view"), html, tab = "today";
    if (h === "#/session") html = viewSession();
    else if (h === "#/history") { html = viewHistory(); tab = "history"; }
    else if (h.indexOf("#/history/") === 0) { html = viewDetail(decodeURIComponent(h.slice(10))); tab = "history"; }
    else if (h === "#/data") { html = viewData(); tab = "data"; }
    else html = viewToday();
    v.innerHTML = html; setTab(tab);
    if (h !== "#/session") releaseWake();
  }

  // ------------------------------------------------------------------ events
  document.addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-act]"); if (!b || b.tagName === "INPUT" || b.tagName === "SELECT" || b.tagName === "TEXTAREA") return;
    var act = b.getAttribute("data-act"), d = S.draft, ei = +b.getAttribute("data-ex"), si = +b.getAttribute("data-set");
    switch (act) {
      case "save-start": S.settings.start = $("#start").value || nextMonday(); S.settings.unit = $("#unit").value; save(); render(); break;
      case "start": startSession(+b.getAttribute("data-order")); break;
      case "mode": S.settings.mode = b.getAttribute("data-v"); save(); render(); break;
      case "draft-mode": if (modeOf(d) !== b.getAttribute("data-v")) rebuildDraft(d.phase, d.week, b.getAttribute("data-v")); break;
      case "tick": {
        var x = d.exercises[ei].sets[si]; x.done = !x.done;
        if (x.done && x.r == null) { var e = d.exercises[ei]; x.r = e.unit === "s" ? e.lo : (e.hi || e.lo); }
        save(); render();
        if (x.done) { var more = d.exercises[ei].sets.some(function (y) { return !y.done; }) || d.exercises.slice(ei + 1).some(function (e2) { return !e2.skipped; }); if (more) startRest(S.settings.rest); }
        break;
      }
      case "add-set": { var ex = d.exercises[ei], lastSet = ex.sets[ex.sets.length - 1]; ex.sets.push({ w: lastSet ? lastSet.w : null, r: null, done: false }); save(); render(); break; }
      case "del-set": d.exercises[ei].sets.pop(); save(); render(); break;
      case "skip": d.exercises[ei].skipped = !d.exercises[ei].skipped; save(); render(); break;
      case "swap": {
        var e3 = d.exercises[ei];
        modal('<h2>Swap exercise</h2><p class="muted small">Planned: ' + esc(e3.planned) + '</p><label>Do this instead<input id="swapname" value="' + esc(e3.name) + '" autocomplete="off"></label>' +
          '<label class="row check"><input type="checkbox" id="swapkeep" checked> Use for future sessions too</label>' +
          '<div class="row"><button class="primary" data-act="modal-ok">Swap</button>' + (e3.name !== e3.planned ? '<button data-act="swap-reset" data-ex="' + ei + '">Back to planned</button>' : "") + '<button class="ghost" data-act="modal-cancel">Cancel</button></div>');
        modal.onok = function () {
          var nm = ($("#swapname").value || "").trim(); if (!nm) return;
          e3.name = nm; e3.wger_names = nm === e3.planned ? e3.wger_names : [nm];
          if ($("#swapkeep").checked) S.swaps[e3.key + "|" + e3.planned] = nm;
          save(); render();
        };
        break;
      }
      case "swap-reset": { var e4 = d.exercises[ei]; delete S.swaps[e4.key + "|" + e4.planned]; var spec = specsFor(dayByOrder(d.day_order), d.phase, modeOf(d)).filter(function (s) { return s.key === e4.key; })[0]; e4.name = e4.planned; e4.wger_names = spec ? spec.weeks[d.week].wger_names : [e4.planned]; save(); closeModal(); render(); break; }
      case "modal-ok": { var fn = modal.onok; if (fn) fn(); closeModal(); break; }
      case "modal-cancel": closeModal(); break;
      case "imp": d.impression = d.impression === b.getAttribute("data-v") ? null : b.getAttribute("data-v"); save(); render(); break;
      case "finish": finishDraft(); break;
      case "discard": confirmBox("Discard this session?", "Nothing from it will be saved.", "Discard", function () { S.draft = null; save(); stopRest(); go("#/"); }, true); break;
      case "rest-add": restEnd += 30000; restTotal += 30; buzzed = false; drawRest(); break;
      case "rest-stop": stopRest(); break;
      case "edit": {
        var id = b.getAttribute("data-id"), s = S.sessions.filter(function (q) { return q.uuid === id; })[0];
        var doit = function () { S.draft = JSON.parse(JSON.stringify(s)); save(); go("#/session"); };
        if (S.draft && S.draft.uuid !== id) confirmBox("Replace the session in progress?", "Your unfinished " + S.draft.day + " session will be discarded.", "Replace", doit, true); else doit();
        break;
      }
      case "delete": { var id2 = b.getAttribute("data-id"); confirmBox("Delete this session?", "If you already imported it into Training Hub, delete it there too.", "Delete", function () { S.sessions = S.sessions.filter(function (q) { return q.uuid !== id2; }); save(); go("#/history"); }, true); break; }
      case "dl": download(b.getAttribute("data-which"), b.getAttribute("data-kind")); break;
      case "share": share(b.getAttribute("data-which")); break;
      case "backup": backup(); break;
      case "unswap": delete S.swaps[b.getAttribute("data-k")]; save(); render(); break;
    }
  });
  document.addEventListener("input", function (ev) {
    var t = ev.target, d = S.draft;
    if (t.hasAttribute("data-f") && d) { var x = d.exercises[+t.getAttribute("data-ex")].sets[+t.getAttribute("data-set")]; x[t.getAttribute("data-f")] = num(t.value); save(); return; }
    var act = t.getAttribute("data-act");
    if (act === "notes" && d) { d.notes = t.value; save(); }
    if (act === "set-rest") { var n = num(t.value); if (n && n > 0) { S.settings.rest = Math.round(n); save(); } }
  });
  document.addEventListener("change", function (ev) {
    var t = ev.target, act = t.getAttribute("data-act"), d = S.draft;
    if (act === "draft-date" && d && t.value) { d.date = t.value; save(); }
    if (act === "draft-week" && d) {
      var pw = t.value.split("-").map(Number);
      t.value = d.phase + "-" + d.week; // re-rendered on apply
      rebuildDraft(pw[0], pw[1], modeOf(d));
    }
    if (act === "set-start" && t.value) { S.settings.start = t.value; save(); toast("Start date saved"); }
    if (act === "set-unit") { S.settings.unit = t.value; save(); }
    if (act === "restore" && t.files && t.files[0]) importFile(t.files[0]);
  });
  $("#modal").addEventListener("click", function (ev) { if (ev.target.id === "modal") closeModal(); });
  window.addEventListener("hashchange", function () { render(); window.scrollTo(0, 0); });
  window.addEventListener("storage", function (ev) { if (ev.key === KEY) { S = load(); render(); } });

  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(function () {});
  window.STS = { state: function () { return S; }, exportPayload: exportPayload, position: position }; // test hook
  render();
})();
