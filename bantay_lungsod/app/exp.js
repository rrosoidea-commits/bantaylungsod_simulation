/* ============================================================================
   exp.js - many runs of the same model: the "Number of runs" option in setup, the Experiments screen, the results
   screen with confidence intervals, validation against real data, downloads, and the single-run panel on the
   dashboard. Runs without 3D step the engine in short slices so the page stays responsive. A run watched in 3D and
   the same run without 3D (same settings, same seed) give exactly the same outbreak.
   ========================================================================== */
IC.doc = '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 12h7M9 16h7"/>'; IC.down = '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'; IC.plus = '<path d="M12 5v14M5 12h14"/>';
const EXP = { res: null, cancel: false, f: null, capture: false, keepLock: false };
const MLABEL = { mask: "Masks", shield: "Face shields", vax: "Vaccination", dist: "Distancing", iso: "Isolation", trace: "Contact tracing", guard: "Guard" };
const mval = (k, v) => k === "guard" ? `${v} ${v === 1 ? "guard" : "guards"}` : pct(v);
const VNAME = { original: "Original", alpha: "Alpha & Beta", delta: "Delta", omicron: "Omicron" };
const VAR_WAVE = { original: "first", alpha: "delta", delta: "delta", omicron: "omicron" };
const XREG = ["OWID_WRL", "OWID_AFR", "OWID_ASI", "OWID_EUR", "OWID_NAM", "OWID_OCE", "OWID_SAM", "PHL", "USA", "IND", "BRA", "GBR", "JPN", "ZAF"];

function planText(P, changes) {
  const parts = MKEYS.filter(k => P[k] > 0 && (k !== "guard" || ENVS[P.env].type === "walk")).map(k => `${MLABEL[k]} ${mval(k, P[k])}`);
  const last = {}; for (const c of changes || []) if (MKEYS.includes(c.k)) last[c.k] = c;
  for (const c of Object.values(last)) { const d = Math.floor(c.t / 24); const i = parts.findIndex(p => p.startsWith(MLABEL[c.k] + " ")); if (i >= 0) parts.splice(i, 1); parts.push(c.v > 0 ? `${MLABEL[c.k]} ${mval(c.k, c.v)} from day ${d}` : `${MLABEL[c.k]} off from day ${d}`); }
  if (P.sickOnly && (P.mask > 0 || P.shield > 0)) parts.push("masks and shields for the noticed sick only");
  return parts.join(" + ") || "No measures";
}
function recOf(s, seed) { const u = s.summary(); return { seed, attack: u.attack, peakPct: u.peakPct, peakDay: u.peakDay, deaths: u.deaths, severe: u.severe, trust: u.trust, reported: u.reported, days: u.days, curve: s.hist.slice(1).map(h => h.newInfections) }; }

/* ---------- the runner: one engine step at a time, about 40 ms per slice ---------- */
function stepSome(s, ms) { const t0 = performance.now(), q = s._sched || []; while (!s.finished() && performance.now() - t0 < ms) { while (s._q < q.length && q[s._q].t <= s.t) { s.P[q[s._q].k] = q[s._q].v; s._q++; } s.step(); } return s.finished(); }
function newSim(P, seed, sched, log) { const s = new Sim(clone(P), seed, { log: !!log }); s._q = 0; s._sched = (sched || []).slice().sort((a, b) => a.t - b.t); return s; }
function runTasks(tasks, onProg) {
  EXP.cancel = false;
  return new Promise(res => { let i = 0, s = null; const out = [];
    const tick = () => { if (EXP.cancel) return res(null); const t0 = performance.now();
      while (performance.now() - t0 < 40) { if (!s) { if (i >= tasks.length) return res(out); s = newSim(tasks[i].P, tasks[i].seed, tasks[i].sched); }
        if (stepSome(s, Math.max(4, 40 - (performance.now() - t0)))) { out.push(Object.assign(recOf(s, tasks[i].seed), { g: tasks[i].g })); s = null; i++; if (onProg) onProg(i, tasks.length); } }
      setTimeout(tick, 0); };
    tick(); });
}
function finishSim(s) { return new Promise(res => { const tick = () => { if (stepSome(s, 40)) res(s); else setTimeout(tick, 0); }; tick(); }); }
function progModal(title, sub) { modal(`<h2 style="font-size:26px">${title}</h2><p class="mute" style="margin-top:6px">${sub || ""}</p><div class="xbar"><i id="xpBar"></i></div><div class="row" style="margin-top:10px"><span class="mute" id="xpTxt">Starting…</span><span class="sp"></span><button class="btn sm" data-act="xCancel">Cancel</button></div>`); $("#modal").classList.add("busy"); }
function progSet(done, total, text) { const b = $("#xpBar"), t = $("#xpTxt"); if (b) b.style.width = (100 * done / Math.max(1, total)) + "%"; if (t) t.textContent = text; }
function progEnd() { $("#modal").classList.remove("busy"); ACT.closeModal(); }
ACT.xCancel = () => { EXP.cancel = true; progEnd(); };
{ const f = ACT.closeModal; ACT.closeModal = () => { if ($("#modal").classList.contains("busy")) return; f(); }; }

/* ---------- experiments ---------- */
async function runExperiment(x) {
  const tasks = []; x.groups.forEach((g, gi) => { for (let k = 0; k < x.N; k++) tasks.push({ P: g.P, seed: x.seed0 + k, g: gi, sched: g.sched }); });
  const unit = x.kind === "variants" ? "Variant" : x.kind === "sens" ? "Setting" : "Scenario";
  progModal("Running the experiment…", `${x.groups.length} ${x.groups.length === 1 ? unit.toLowerCase() : unit.toLowerCase() + "s"} × ${x.N} runs, without 3D. ${x.groups[0].P.population} people, ${x.groups[0].P.maxDays} days each.`);
  const t0 = performance.now();
  const out = await runTasks(tasks, (i, n) => { const gi = Math.min(x.groups.length - 1, Math.floor((i - 1) / x.N)); progSet(i, n, `${unit} ${gi + 1} of ${x.groups.length} · run ${(i - 1) % x.N + 1} of ${x.N} · ${Math.round((performance.now() - t0) / 1000)} s`); });
  if (!out) return null;
  x.groups.forEach((g, gi) => g.runs = out.filter(r => r.g === gi)); x.secs = (performance.now() - t0) / 1000; x.at = new Date().toISOString();
  progEnd(); EXP.res = x; x.val = null; go("expres"); return x;
}
const vparams = k => { const o = { variant: k }; for (const q of VARIANT_KEYS) o[q] = VARIANTS[k][q]; return o; };
function regionOver() { return DATA.profile.ageShare ? { ageShare: DATA.profile.ageShare.slice(), region: DATA.region } : {}; }

/* ---------- 1. "Number of runs" in setup, and the 3D multi-run ---------- */
App.runs = 1; App.runMode = "3d";
function runsCell() { const n = App.runs || 1;
  return `<div class="tcell"><div class="eyebrow">Number of runs</div><div class="seg wide">${[1, 5, 10, 30, 50].map(v => `<button class="${n === v ? "on" : ""}" data-act="setRuns" data-k="${v}">${v}</button>`).join("")}</div></div>` +
    (n > 1 ? `<div class="tcell"><div class="eyebrow">How to run them</div><div class="seg wide"><button class="${App.runMode === "3d" ? "on" : ""}" data-act="setRunMode" data-k="3d">Watch in 3D</button><button class="${App.runMode === "fast" ? "on" : ""}" data-act="setRunMode" data-k="fast">Without 3D (fast)</button></div></div>` : ""); }
function runsNote() { const n = App.runs || 1; if (n <= 1) return ""; return App.runMode === "fast" ? ` <b style="color:var(--ink)">${n} runs without 3D:</b> seeds ${App.seed} to ${App.seed + n - 1}, results with averages and 95% confidence intervals in about ${Math.max(1, Math.round(n * 1.3 / 60 * 10) / 10)} min. Measures stay as set for the whole run.` : ` <b style="color:var(--ink)">${n} runs in 3D, one after another</b> (seeds ${App.seed} to ${App.seed + n - 1}). Measures stay as set for the whole run. Use Finish this run or Finish all remaining to skip ahead: the results are the same.`; }
ACT.setRuns = t => { App.runs = +t.dataset.k; const sc = $("#setup .page").scrollTop; rSetup(); $("#setup .page").scrollTop = sc; };
ACT.setRunMode = t => { App.runMode = t.dataset.k; const sc = $("#setup .page").scrollTop; rSetup(); $("#setup .page").scrollTop = sc; };
const startLabel = sb => (App.runs || 1) > 1 ? `Start ${App.runs} runs` : sb ? "Start sandbox" : "Start mission";

const _startRun = startRun;
startRun = function (mode, P, seed, o) {
  if (EXP.capture) { EXP.capture = false; return multiBegin(mode, P, seed); }
  if (!EXP.keepLock) { App.locked = false; App.multi = null; App.watch = null; } EXP.keepLock = false;
  _startRun(mode, P, seed, o); document.body.classList.toggle("locked", !!App.locked); multiHud();
};
const _start = ACT.start;
ACT.start = () => { if ((App.runs || 1) > 1) EXP.capture = true; _start(); EXP.capture = false; };
function multiBegin(mode, P, seed) {
  const N = App.runs, name = planText(P);
  if (App.runMode === "fast") return runExperiment({ kind: "multi", back: "setup", title: name, N, seed0: seed, env: P.env, variant: P.variant, region: DATA.region, groups: [{ name, plan: name, P: clone(P) }] });
  App.multi = { mode, P: clone(P), seed0: seed, N, i: 0, runs: [], name }; App.locked = true; EXP.keepLock = true; startRun(mode, clone(P), seed);
}
function multiHud() { const el = $("#pMulti"); if (!el) return; const m = App.multi, w = App.watch;
  if (m) { el.style.display = "flex"; el.innerHTML = `<span><b>Run ${m.i + 1} of ${m.N}</b><small>${m.name} · seed ${m.seed0 + m.i}</small></span><button class="btn sm" data-act="mFinish">Finish this run</button><button class="btn sm go" data-act="mAll">Finish all remaining</button>`; }
  else if (w) { el.style.display = "flex"; el.innerHTML = `<span><b>Typical run · ${w.name}</b><small>seed ${w.seed} · ${f1(w.attack)}% infected in the experiment, the run closest to the average</small></span><button class="btn sm" data-go="expres">Back to results</button>`; }
  else el.style.display = "none"; }
/* called by play.js when a run ends; returns true when the multi-run takes over */
function multiEnded() { const m = App.multi; if (!m) return false; const s = App.sim; m.runs.push(recOf(s, m.seed0 + m.i)); m.i++;
  if (m.i >= m.N) { multiDone(); return true; }
  App.running = false; banner(`Run ${m.i} done`, `${f1(m.runs[m.i - 1].attack)}% infected, ${m.runs[m.i - 1].deaths} ${m.runs[m.i - 1].deaths === 1 ? "death" : "deaths"}. Starting run ${m.i + 1} of ${m.N}…`, "good", 4);
  setTimeout(() => { if (App.multi === m && App.screen === "play") { EXP.keepLock = true; startRun(m.mode, clone(m.P), m.seed0 + m.i); } }, 1800); return true; }
function multiDone() { const m = App.multi; App.multi = null; App.locked = false; document.body.classList.remove("locked"); App.running = false;
  const x = { kind: "multi", back: "setup", title: m.name, N: m.N, seed0: m.seed0, env: m.P.env, variant: m.P.variant, region: DATA.region, groups: [{ name: m.name, plan: m.name, P: m.P, runs: m.runs }], secs: null, watched: true, at: new Date().toISOString() };
  EXP.res = x; multiHud(); go("expres"); }
ACT.mFinish = async () => { const m = App.multi; if (!m) return; App.running = false; progModal("Finishing this run…", "The rest of the run is computed without 3D. The outcome is exactly the same as watching it."); EXP.cancel = false;
  await finishSim(App.sim); progEnd(); if (App.multi === m) { App.done = true; multiEnded(); } };
ACT.mAll = async () => { const m = App.multi; if (!m) return; App.running = false; progModal("Finishing all remaining runs…", `Run ${m.i + 1} is completed, then runs ${m.i + 2} to ${m.N} are computed without 3D.`);
  await finishSim(App.sim); m.runs.push(recOf(App.sim, m.seed0 + m.i)); m.i++;
  const tasks = []; for (let k = m.i; k < m.N; k++) tasks.push({ P: m.P, seed: m.seed0 + k, g: 0 });
  const out = await runTasks(tasks, (i, n) => progSet(i, n, `Run ${m.i + i} of ${m.N}`)); if (!out) return;
  out.forEach(r => m.runs.push(r)); m.i = m.N; progEnd(); multiDone(); };
const lockNote = () => banner("Plan fixed", App.multi ? "Every run in this experiment follows the same plan, so measures and settings cannot change mid-run." : "This typical run follows the experiment's plan exactly, so measures and settings cannot change.", "warn", 3);
for (const k of ["card", "drawer", "simVariant"]) { const f = ACT[k]; ACT[k] = (t, e) => App.locked ? lockNote() : f(t, e); }
{ const f = ACT.dash; ACT.dash = (t, e) => App.multi ? banner("After the last run", "The results open when every run is done. Use Finish all remaining to skip ahead.", "warn", 3) : f(t, e); }

/* ---------- 2. the Experiments screen ---------- */
const XPRE = [
  { id: "none", name: "No measures", o: {}, grp: "Baseline" },
  { id: "mask", name: "Masks 80%", o: { mask: .8 }, grp: "One measure" }, { id: "shield", name: "Face shields 80%", o: { shield: .8 }, grp: "One measure" },
  { id: "vax", name: "Vaccination 70%", o: { vax: .7 }, grp: "One measure" }, { id: "dist", name: "Distancing 60%", o: { dist: .6 }, grp: "One measure" },
  { id: "isotr", name: "Isolation + tracing 80%", o: { iso: .8, trace: .8 }, grp: "One measure" }, { id: "guard", name: "2 guards at the entrance", o: { guard: 2 }, walk: 1, grp: "One measure" },
  { id: "s2", name: "Masks + vaccination", o: { mask: .8, vax: .7 }, grp: "Step by step" },
  { id: "s3", name: "Masks + vaccination + isolation & tracing", o: { mask: .8, vax: .7, iso: .8, trace: .8 }, grp: "Step by step" },
  { id: "all", name: "Combined: masks + vaccination + isolation & tracing + distancing", o: { mask: .8, vax: .7, iso: .8, trace: .8, dist: .6 }, grp: "Combined" }];
const XQUICK = { singles: ["none", "mask", "shield", "vax", "dist", "isotr", "guard"], steps: ["none", "mask", "s2", "s3", "all"], full: ["none", "mask", "vax", "dist", "isotr", "s2", "s3", "all"] };
const SENS = [["qScale", "Virus-to-dose factor q_scale"], ["nearK", "Near-field dilution K"], ["coughRate", "Cough rate"], ["trustStart", "Starting public trust"]];
function labF() { if (!EXP.f) EXP.f = { env: "cityhall", variant: "delta", kind: "scen", picks: XQUICK.full.slice(), N: 10, seed0: 1, custom: [], plan: "none", ed: null }; return EXP.f; }
const allPlans = () => XPRE.concat(labF().custom);
const okPlan = (p, env) => !p.walk || ENVS[env].type === "walk";
function rLab() { const f = labF(), env = ENVS[f.env], walk = env.type === "walk", plans = allPlans().filter(p => okPlan(p, f.env));
  const seg = (act, cur, opts) => `<div class="seg wide">${opts.map(([k, l]) => `<button class="${cur === k ? "on" : ""}" data-act="${act}" data-k="${k}">${l}</button>`).join("")}</div>`;
  const groups = f.kind === "scen" ? plans.filter(p => f.picks.includes(p.id)).length : f.kind === "variants" ? 4 : 1 + SENS.length * 2, total = groups * f.N;
  const pop = f.env === "jeepney" ? jeepPop(DEFAULTS.loads) : env.pop, secs = total * 1.25 * (pop / 800) * (env.days / 90);
  const grpOf = g => plans.filter(p => p.grp === g);
  $("#lab").innerHTML = head("title", "Many runs, fixed plans, averages with confidence intervals", "Experiments", `${regionSel()}`) +
  `<div class="ssetup"><div class="smain xlab">
   <div class="panel"><h3 style="margin-bottom:10px">1. Setting</h3>
    <div class="eyebrow" style="color:var(--mute);margin-bottom:6px">Place</div><div class="tabs">${Object.keys(ENVS).map(k => `<button class="${k === f.env ? "on" : ""}" data-act="xEnv" data-k="${k}">${ENVS[k].name}</button>`).join("")}</div>
    <p class="mute" style="font-size:12px;font-weight:600">${f.env === "jeepney" ? `${DEFAULTS.loads} loads a day, ${pop - 1} commuters and the driver` : `${pop} people`}, ${env.days} days, the place's standard daily routine. Age profile: ${DATA.country} (${Math.round(DATA.profile.ageShare[3] * 100)}% aged 60+).</p>
    ${f.kind !== "variants" ? `<div class="eyebrow" style="color:var(--mute);margin:12px 0 6px">Variant</div>${seg("xVar", f.variant, Object.keys(VARIANTS).map(k => [k, VNAME[k]]))}` : ""}
    <div class="eyebrow" style="color:var(--mute);margin:14px 0 6px">What to compare</div>${seg("xKind", f.kind, [["scen", "Scenarios"], ["variants", "Variants"], ["sens", "Sensitivity"]])}
    <p class="mute" style="font-size:12px;font-weight:600;margin-top:6px">${f.kind === "scen" ? "Each scenario is one fixed plan: tick the ones to compare. The baseline is No measures." : f.kind === "variants" ? "One plan, run with each of the four variants." : "One plan, with each uncertain assumption moved 25% down and 25% up, one at a time."}</p>
    <div class="eyebrow" style="color:var(--mute);margin:14px 0 6px">Runs per ${f.kind === "variants" ? "variant" : f.kind === "sens" ? "setting" : "scenario"}</div>${seg("xN", String(f.N), [5, 10, 30, 50].map(v => [String(v), String(v)]))}
    <div class="row" style="gap:10px;margin-top:12px;font-size:13px">First random seed <input id="xSeed" type="number" value="${f.seed0}" class="seedin" style="width:110px"><span class="mute" style="font-size:12px">Seeds ${f.seed0} to ${f.seed0 + f.N - 1}; every ${f.kind === "variants" ? "variant" : f.kind === "sens" ? "setting" : "scenario"} uses the same seeds, so they meet the same luck.</span></div></div>
   <div class="panel"><h3 style="margin-bottom:10px">2. ${f.kind === "scen" ? "Scenarios" : "Plan"}</h3>
    ${f.kind === "scen" ? `<div class="row" style="gap:6px;margin-bottom:10px;flex-wrap:wrap"><span class="mute" style="font-size:12px">Quick pick:</span><button class="btn sm" data-act="xQuick" data-k="singles">One measure at a time</button><button class="btn sm" data-act="xQuick" data-k="steps">Step by step</button><button class="btn sm" data-act="xQuick" data-k="full">Full set</button></div>
     ${["Baseline", "One measure", "Step by step", "Combined", "Custom"].map(g => grpOf(g).length ? `<div class="eyebrow" style="color:var(--mute);margin:8px 0 4px">${g}</div><div class="xpicks">${grpOf(g).map(p => `<button class="xpick ${f.picks.includes(p.id) ? "on" : ""}" data-act="xPick" data-k="${p.id}"><i></i><span>${p.name}</span>${p.grp === "Custom" ? `<em data-act="xDel" data-k="${p.id}" title="Remove">×</em>` : ""}</button>`).join("")}</div>` : "").join("")}`
    : `<div class="eyebrow" style="color:var(--mute);margin-bottom:6px">Run every ${f.kind === "variants" ? "variant" : "setting"} with this plan</div><select class="regsel" data-act-change="xPlan" style="width:100%">${plans.map(p => `<option value="${p.id}" ${p.id === f.plan ? "selected" : ""}>${p.name}</option>`).join("")}</select>
      ${f.kind === "sens" ? `<table class="xmini" style="margin-top:12px"><tr><th>Assumption</th><th>Low (−25%)</th><th>Base</th><th>High (+25%)</th></tr>${SENS.map(([k, l]) => `<tr><td>${l}</td><td>${+(DEFAULTS[k] * .75).toFixed(3)}</td><td>${DEFAULTS[k]}</td><td>${+(DEFAULTS[k] * 1.25).toFixed(3)}</td></tr>`).join("")}</table>` : ""}`}
    <div class="xcustom">${f.ed ? customEditor(f) : `<button class="btn sm" data-act="xNew">${ic("plus", 16)}Add a custom ${f.kind === "scen" ? "scenario" : "plan"}</button><span class="mute" style="font-size:12px;margin-left:8px">Any mix of measures and coverage</span>`}</div></div></div>
   <div class="panel ssum"><div class="spic" style="background-image:url(${IMG(MISSION[f.env].img[0])})"></div><div class="eyebrow" style="color:var(--mute)">Experiment</div><h3 style="margin:2px 0 10px">${env.name}</h3>
   <dl class="schoice"><dt>Compare</dt><dd><span>${f.kind === "scen" ? groups + (groups === 1 ? " scenario" : " scenarios") : f.kind === "variants" ? "4 variants" : "Sensitivity, " + groups + " settings"}</span></dd><dt>Variant</dt><dd><span>${f.kind === "variants" ? "All four" : VNAME[f.variant]}</span></dd><dt>Ages</dt><dd><span>${DATA.country}</span></dd><dt>Runs</dt><dd><span>${f.N} each · ${total} in all</span></dd><dt>Seeds</dt><dd><span>${f.seed0} to ${f.seed0 + f.N - 1}</span></dd><dt>Time</dt><dd><span>about ${secs < 90 ? Math.max(5, Math.round(secs / 5) * 5) + " s" : Math.round(secs / 60) + " min"}, without 3D</span></dd></dl>
   <button class="btn go sstart" data-act="xRun" ${groups ? "" : "disabled"}>${ic("play")}Run experiment</button><p class="mute" style="font-size:11.5px;margin:10px 0 0;text-align:center">Results show averages with 95% confidence intervals, charts and downloads.</p></div></div></div></div>`;
  const sd = $("#xSeed"); if (sd) sd.onchange = e => { f.seed0 = Math.max(1, Math.round(+e.target.value) || 1); rLab(); };
  const pl = $("#lab select[data-act-change=xPlan]"); if (pl) pl.onchange = e => { f.plan = e.target.value; };
  $$("#lab .xed input").forEach(inp => inp.oninput = e => { const k = e.target.dataset.k; f.ed[k] = +e.target.value; e.target.style.setProperty("--p", f.ed[k] / C[k].max * 100 + "%"); e.target.nextElementSibling.textContent = mval(k, f.ed[k]); });
}
function customEditor(f) { const env = f.env, ms = measFor(env);
  return `<div class="xed"><div class="row" style="margin-bottom:8px"><b>New ${f.kind === "scen" ? "scenario" : "plan"}</b><span class="sp"></span><button class="btn sm" data-act="xEdCancel">Cancel</button><button class="btn sm" data-act="xEdSave">Add</button></div>
   ${ms.map(m => { const c = C[m.k], v = f.ed[m.k] || 0; return `<div class="xrow"><span>${MLABEL[m.k]}</span><input type="range" data-k="${m.k}" min="0" max="${c.max}" step="${c.step}" value="${v}" style="--p:${v / c.max * 100}%"><output>${mval(m.k, v)}</output></div>`; }).join("")}</div>`; }
Object.assign(ACT, {
  xEnv(t) { labF().env = t.dataset.k; rLab(); }, xVar(t) { labF().variant = t.dataset.k; rLab(); }, xKind(t) { labF().kind = t.dataset.k; rLab(); }, xN(t) { labF().N = +t.dataset.k; rLab(); },
  xQuick(t) { labF().picks = XQUICK[t.dataset.k].slice(); rLab(); },
  xPick(t, e) { if (e && e.target.closest("[data-act=xDel]")) return; const f = labF(), k = t.dataset.k; f.picks = f.picks.includes(k) ? f.picks.filter(x => x !== k) : f.picks.concat(k); rLab(); },
  xDel(t) { const f = labF(), k = t.dataset.k; f.custom = f.custom.filter(p => p.id !== k); f.picks = f.picks.filter(x => x !== k); if (f.plan === k) f.plan = "none"; rLab(); },
  xNew() { labF().ed = {}; rLab(); }, xEdCancel() { labF().ed = null; rLab(); },
  xEdSave() { const f = labF(), o = {}; for (const k in f.ed) if (f.ed[k] > 0) o[k] = f.ed[k]; const id = "c" + Date.now().toString(36), P = Object.assign({ env: f.env }, o);
    const p = { id, name: planText(P), o, grp: "Custom", walk: o.guard > 0 ? 1 : 0 }; f.custom.push(p); if (f.kind === "scen") f.picks.push(id); else f.plan = id; f.ed = null; rLab(); },
  xRun() { const f = labF(), plans = allPlans().filter(p => okPlan(p, f.env)), walk = ENVS[f.env].type === "walk";
    const mk = (o, variant) => { const q = Object.assign({ env: f.env }, vparams(variant || f.variant), regionOver(), o); if (!walk) { q.guard = 0; q.walkMode = "life"; } return makeParams(q); };
    const plan = plans.find(p => p.id === f.plan) || plans[0];
    let groups;
    if (f.kind === "scen") groups = plans.filter(p => f.picks.includes(p.id)).map(p => ({ name: p.name, plan: planText(mk(p.o)), P: mk(p.o), base: p.id === "none" }));
    else if (f.kind === "variants") groups = Object.keys(VARIANTS).map(k => ({ name: VNAME[k], plan: planText(mk(plan.o, k)), P: mk(plan.o, k), vkey: k }));
    else { const b = mk(plan.o); groups = [{ name: "Base values", plan: plan.name, P: b, base: true, par: null }]; for (const [k, l] of SENS) for (const m of [.75, 1.25]) { const P = clone(b); P[k] = +(b[k] * m).toFixed(4); groups.push({ name: `${l} ${m < 1 ? "−" : "+"}25%`, plan: plan.name, P, par: k, mult: m, label: l }); } }
    if (!groups.length) return;
    runExperiment({ kind: f.kind, back: "lab", title: f.kind === "scen" ? "Scenarios compared" : f.kind === "variants" ? `Variants compared · ${plan.name}` : `Sensitivity analysis · ${plan.name}`, N: f.N, seed0: f.seed0, env: f.env, variant: f.kind === "variants" ? null : f.variant, region: DATA.region, groups });
  },
});

/* ---------- 3. the results screen ---------- */
const sAtt = g => stats(g.runs.map(r => r.attack)), sDe = g => stats(g.runs.map(r => r.deaths));
const median = v => { const a = v.slice().sort((x, y) => x - y), n = a.length; return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2; };
const GCOL = ["--sky", "--sun", "--mint", "--violet", "--coral", "--S", "--V", "--E"];
const VCOL = { original: "--sky", alpha: "--mint", delta: "--coral", omicron: "--violet" };
const cv = v => getComputedStyle(document.body).getPropertyValue(v).trim();
function gColor(x, g, i) { if (g.vkey) return cv(VCOL[g.vkey]); if (g.base) return cv("--D"); const k = x.groups.filter(q => !q.base).indexOf(g); return cv(GCOL[k % GCOL.length]); }
function cellMean(v, unit, d) { const st = stats(v), half = st.hi - st.mean; d = d == null ? 1 : d;
  if (v.length > 1 && st.lo < 0 && st.min >= 0) return `<span class="num">${median(v).toFixed(d)}${unit}</span><span class="pm">median</span><div class="mute" style="font-size:11px">range ${st.min.toFixed(d)}–${st.max.toFixed(d)}${unit}</div>`;
  return `<span class="num">${st.mean.toFixed(d)}${unit}</span>${v.length > 1 ? `<span class="pm">± ${half.toFixed(d)}</span>` : ""}`; }
function rExpRes() { const x = EXP.res; if (!x) return go("lab"); const env = ENVS[x.env], base = x.groups.find(g => g.base), bA = base ? sAtt(base).mean : null;
  const runsTot = x.groups.reduce((a, g) => a + g.runs.length, 0), best = x.groups.slice().sort((a, b) => sAtt(a).mean - sAtt(b).mean)[0];
  const kindL = { scen: "Scenarios", variants: "Variants", sens: "Sensitivity analysis", multi: x.watched ? "Multi-run, watched in 3D" : "Multi-run, without 3D" }[x.kind];
  const eyebrow = `${kindL} · ${env.name} · ${x.variant ? VNAME[x.variant] : "all four variants"} · ${DATA.regions[x.region].name} · ${x.N} runs each`;
  const tile = (l, v, s, c) => `<div class="tile"><span>${l}</span><b style="${c ? "color:" + c : ""}">${v}</b><span>${s}</span></div>`;
  const right = `<button class="btn sm go" data-act="xReport">${ic("doc", 16)}Export report</button><button class="btn sm" data-act="xCsv">${ic("down", 16)}Table (CSV)</button><button class="btn sm" data-act="xPng">${ic("down", 16)}Charts (PNG)</button><button class="btn sm" data-act="xAgain">${ic("play", 16)}Run again</button>`;
  const one = x.groups.length === 1, g0 = x.groups[0], a0 = sAtt(g0);
  $("#expres").innerHTML = head(x.back || "lab", eyebrow, "Experiment results", `<div class="row" style="gap:8px">${right}</div>`) +
  `<div class="grid xtiles">${tile("Runs completed", `${runsTot} of ${x.groups.length * x.N}`, `${x.groups.length} × ${x.N} · seeds ${x.seed0} to ${x.seed0 + x.N - 1}`)}${x.watched ? tile("How it ran", "In 3D", "Runs watched or finished without 3D: same results") : x.secs == null ? tile("How it ran", "Without 3D", "Your plan from the dashboard, including its mid-run changes") : tile("Time taken", x.secs < 60 ? Math.round(x.secs) + " s" : Math.floor(x.secs / 60) + " min " + Math.round(x.secs % 60) + " s", "Run without 3D")}
   ${x.kind === "sens" ? tile("Base result", f1(a0.mean) + "% infected", `${f1(sDe(g0).mean)} deaths on average`) + tile("Most sensitive to", sensTop(x).label, `infections swing ${f1(sensTop(x).swing)} points between −25% and +25%`, "var(--acc)")
     : one ? tile("Average infected", f1(a0.mean) + "%", `95% CI ${f1(a0.lo)}% to ${f1(a0.hi)}%`, "var(--acc)") + tile("Spread between runs", `${f1(a0.min)}% to ${f1(a0.max)}%`, "lowest and highest run")
     : tile(x.kind === "variants" ? "Fewest infections" : "Best scenario", best.name.length > 26 ? best.name.split(":")[0] : best.name, base && best !== base ? `${Math.round(100 * (bA - sAtt(best).mean) / Math.max(1e-9, bA))}% fewer infections than no measures` : `${f1(sAtt(best).mean)}% infected`, "var(--mint)") + (base ? tile("Baseline (no measures)", f1(bA) + "% infected", `${f1(sDe(base).mean)} deaths on average`) : tile("Most infections", x.groups.slice().sort((a, b) => sAtt(b).mean - sAtt(a).mean)[0].name, f1(Math.max(...x.groups.map(g => sAtt(g).mean))) + "% infected"))}</div>
  ${x.kind === "sens" ? sensTable(x) : resTable(x, bA)}
  <div class="grid xcharts" id="xCharts">
   <div class="panel ch"><h3>${x.kind === "sens" ? "Figure 1A · Which assumption matters most" : `Figure 1A · Infections by ${x.kind === "variants" ? "variant" : one ? "run" : "scenario"}`}</h3><div class="sub">${x.kind === "sens" ? "Change in people infected (percentage points) when each assumption is 25% lower or higher, against the base" : one ? "People infected in each run; the line is the average, the band its 95% confidence interval" : `People infected by day ${env.days}, mean with 95% confidence interval`}</div><div id="xA"></div></div>
   <div class="panel ch"><h3>Figure 1B · Epidemic curve</h3><div class="sub">New infections per day. Line = average of ${x.N} runs, band = lowest to highest run</div><div class="xchips" id="xBc"></div><div id="xB" class="xhov"></div></div>
   <div class="panel ch" style="grid-column:1/-1" id="xD"></div></div>
  <p class="mute" style="margin-top:14px;font-size:12px;font-weight:600">Every run keeps its plan from the first day to the last; all ${x.kind === "variants" ? "variants" : "scenarios"} use the same seeds. “Watch typical run” replays the run closest to the average in 3D.</p></div></div>`;
  x.show = x.show || defaultShow(x); drawA(x); drawB(x); drawD(x);
}
function resTable(x, bA) { const env = ENVS[x.env];
  return `<div class="panel"><h3 style="margin-bottom:4px">Table 1 · Results by ${x.kind === "variants" ? "variant" : "scenario"}</h3><div class="mute" style="font-size:12px">Mean ± 95% confidence interval over ${x.N} runs.</div>
   <div style="overflow-x:auto"><table class="rt"><thead><tr><th>${x.kind === "variants" ? "Variant" : "Scenario"}</th><th>Infected${hq(HELP.infected)}</th><th>vs no measures${hq(HELP.reduction)}</th><th>Peak day${hq(HELP.peakDay)}</th><th>Deaths${hq(HELP.deaths)}</th><th>Severe${hq(HELP.severe)}</th><th>Final trust${hq(HELP.trust)}</th><th>Range of runs${hq(HELP.range)}</th><th></th></tr></thead><tbody>
   ${x.groups.map((g, gi) => { const a = sAtt(g), sc = v => Math.min(100, v / xmax(x) * 100), lo = Math.max(0, a.lo), hi = a.hi;
     return `<tr class="${g.base ? "base" : ""}"><td><span class="gdot" style="background:${gColor(x, g, gi)}"></span><b class="gname">${g.name}</b>${g.base ? '<div class="mute" style="font-size:11px">baseline</div>' : x.kind !== "variants" && g.plan && g.plan !== g.name && g.plan !== "No measures" ? `<div class="mute" style="font-size:11px">${g.plan}</div>` : ""}</td>
     <td>${cellMean(g.runs.map(r => r.attack), "%")}<div class="cib"><i style="left:${sc(lo)}%;width:${Math.max(.8, sc(hi) - sc(lo))}%"></i><em style="left:calc(${sc(a.mean)}% - 1px)"></em></div></td>
     <td>${g.base || bA == null ? '<span class="mute">—</span>' : (() => { const r = Math.round(100 * (bA - a.mean) / Math.max(1e-9, bA)); return `<span class="pill ${r >= 0 ? "dn" : "up"}">${r >= 0 ? "↓" : "↑"} ${Math.abs(r)}%</span>`; })()}</td>
     <td><span class="num">${Math.round(stats(g.runs.map(r => r.peakDay)).mean)}</span></td><td>${cellMean(g.runs.map(r => r.deaths), "")}</td><td><span class="num">${f1(stats(g.runs.map(r => r.severe)).mean)}</span></td>
     <td><span class="num">${Math.round(stats(g.runs.map(r => r.trust)).mean)}%</span></td><td class="mute">${f1(a.min)}% – ${f1(a.max)}%</td><td>${g.sched && g.sched.length ? "" : `<button class="watch" data-act="xWatch" data-k="${gi}">${ic("play", 14)}Watch typical run</button>`}</td></tr>`; }).join("")}
   </tbody></table></div></div>`; }
function xmax(x) { const m = Math.max(...x.groups.map(g => Math.max(sAtt(g).hi, ...g.runs.map(r => r.attack)))); return Math.max(10, Math.ceil(m / 10) * 10); }
function sensRows(x) { const b = x.groups[0], bA = sAtt(b).mean, bD = sDe(b).mean;
  return SENS.map(([k, l]) => { const lo = x.groups.find(g => g.par === k && g.mult < 1), hi = x.groups.find(g => g.par === k && g.mult > 1); const aL = sAtt(lo).mean, aH = sAtt(hi).mean;
    return { k, label: l, base: b.P[k], lo, hi, aL, aH, dL: sDe(lo).mean, dH: sDe(hi).mean, bA, bD, swing: Math.abs(aH - aL) }; }); }
function sensTop(x) { return sensRows(x).sort((a, b) => b.swing - a.swing)[0]; }
function sensTable(x) { const R = sensRows(x), b = x.groups[0], bA = sAtt(b), d = v => (v >= 0 ? "+" : "−") + f1(Math.abs(v));
  return `<div class="panel"><h3 style="margin-bottom:4px">Table 1 · Sensitivity of the results</h3><div class="mute" style="font-size:12px">Base: ${f1(bA.mean)}% infected (± ${f1(bA.hi - bA.mean)}), ${f1(sDe(b).mean)} deaths, mean of ${x.N} runs. Each assumption is moved 25% down and up on its own; the others stay at their base values.</div>
   <div style="overflow-x:auto"><table class="rt"><thead><tr><th>Assumption</th><th>Base value</th><th>Infected at −25%</th><th>Infected at +25%</th><th>Deaths at −25%</th><th>Deaths at +25%</th><th>Swing${hq(HELP.swing)}</th><th></th></tr></thead><tbody>
   <tr class="base"><td><span class="gdot" style="background:${cv("--D")}"></span><b class="gname">Base values</b></td><td class="mute">as calibrated</td><td colspan="2">${cellMean(b.runs.map(r => r.attack), "%")}</td><td colspan="2">${cellMean(b.runs.map(r => r.deaths), "")}</td><td class="mute">—</td><td><button class="watch" data-act="xWatch" data-k="0">${ic("play", 14)}Watch typical run</button></td></tr>
   ${R.sort((p, q) => q.swing - p.swing).map(r => `<tr><td><b class="gname">${r.label}</b></td><td><span class="num">${+(+r.base).toFixed(3)}</span></td><td>${cellMean(r.lo.runs.map(q => q.attack), "%")}<div class="mute" style="font-size:11px">${d(r.aL - r.bA)} points</div></td><td>${cellMean(r.hi.runs.map(q => q.attack), "%")}<div class="mute" style="font-size:11px">${d(r.aH - r.bA)} points</div></td><td><span class="num">${f1(r.dL)}</span></td><td><span class="num">${f1(r.dH)}</span></td><td><span class="pill">${f1(r.swing)} points</span></td><td></td></tr>`).join("")}
   </tbody></table></div></div>`; }

/* charts: plain SVG with the theme's colours written in, so they export to PNG unchanged */
const NS = "http://www.w3.org/2000/svg";
function svgEl(p, tag, a, txt) { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; p.appendChild(e); return e; }
function svgNew(host, w, h) { host.innerHTML = ""; const s = document.createElementNS(NS, "svg"); s.setAttribute("viewBox", `0 0 ${w} ${h}`); s.setAttribute("width", "100%"); s.setAttribute("data-w", w); s.setAttribute("data-h", h); s.style.display = "block"; s.style.fontFamily = "Nunito, sans-serif"; host.appendChild(s); return s; }
function yAxis(s, x0, y0, w, h, ymax, step, unit) { const E = cv("--edge"), M = cv("--mute"); for (let v = 0; v <= ymax + 1e-9; v += step) { const y = y0 + h - v / ymax * h; svgEl(s, "line", { x1: x0, x2: x0 + w, y1: y, y2: y, stroke: E, "stroke-width": v ? .6 : 1.2, opacity: v ? .7 : 1 }); svgEl(s, "text", { x: x0 - 8, y: y + 4, "text-anchor": "end", "font-size": 11, "font-weight": 700, fill: M }, +v.toFixed(2) + (unit || "")); } }
const niceStep = m => { const r = m / 5, p = Math.pow(10, Math.floor(Math.log10(r))), n = r / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; };
function drawA(x) { const host = $("#xA"); if (!host) return; const INK = cv("--ink"), M = cv("--mute"), E = cv("--edge");
  if (x.kind === "sens") { const R = sensRows(x).sort((a, b) => b.swing - a.swing), m = Math.max(1, ...R.map(r => Math.max(Math.abs(r.aL - r.bA), Math.abs(r.aH - r.bA)))) * 1.5, W = 640, H = 70 + R.length * 52, s = svgNew(host, W, H), x0 = 190, w = 430, cx = x0 + w / 2, X = v => cx + v / m * (w / 2);
    svgEl(s, "line", { x1: cx, x2: cx, y1: 10, y2: H - 34, stroke: INK, "stroke-width": 1.4 }); const st = niceStep(m);
    for (let v = -Math.floor(m / st) * st; v <= m; v += st) { svgEl(s, "line", { x1: X(v), x2: X(v), y1: 10, y2: H - 34, stroke: E, "stroke-width": .6, opacity: .7 }); svgEl(s, "text", { x: X(v), y: H - 16, "text-anchor": "middle", "font-size": 11, fill: M, "font-weight": 700 }, (v > 0 ? "+" : "") + +v.toFixed(1)); }
    R.forEach((r, i) => { const y = 22 + i * 52; { const words = r.label.split(' '), l1 = [], l2 = []; words.forEach(w => (l1.join(' ').length + w.length < 18 && !l2.length ? l1 : l2).push(w)); svgEl(s, "text", { x: x0 - 14, y: y + (l2.length ? 11 : 18), "text-anchor": "end", "font-size": 12.5, fill: INK, "font-weight": 700 }, l1.join(' ')); if (l2.length) svgEl(s, "text", { x: x0 - 14, y: y + 26, "text-anchor": "end", "font-size": 12.5, fill: INK, "font-weight": 700 }, l2.join(' ')); }
      [[r.aL - r.bA, cv("--sky"), "−25%"], [r.aH - r.bA, cv("--coral"), "+25%"]].forEach(([d, c, l], j) => { const a = X(Math.min(0, d)), b = X(Math.max(0, d)); const rc = svgEl(s, "rect", { x: a, y: y + j * 15, width: Math.max(2, b - a), height: 13, rx: 3, fill: c }); svgEl(rc, "title", {}, `${r.label} ${l}: ${d >= 0 ? "+" : ""}${f1(d)} points`); svgEl(s, "text", { x: d >= 0 ? b + 6 : a - 6, y: y + j * 15 + 11, "text-anchor": d >= 0 ? "start" : "end", "font-size": 11, fill: INK, "font-weight": 700 }, `${l} ${d >= 0 ? "+" : "−"}${f1(Math.abs(d))}`); }); });
    svgEl(s, "text", { x: cx, y: H - 2, "text-anchor": "middle", "font-size": 11, fill: M, "font-weight": 700 }, "change in people infected (percentage points) against the base"); return; }
  if (x.groups.length === 1) { const g = x.groups[0], rs = g.runs, a = sAtt(g), m = xmax(x), W = 640, H = 290, s = svgNew(host, W, H), x0 = 46, y0 = 12, w = 570, h = 230, Y = v => y0 + h - v / m * h, bw = Math.min(34, w / rs.length * .7);
    yAxis(s, x0, y0, w, h, m, niceStep(m), "%"); svgEl(s, "rect", { x: x0, y: Y(a.hi), width: w, height: Math.max(1, Y(Math.max(0, a.lo)) - Y(a.hi)), fill: cv("--sun"), opacity: .16 }); svgEl(s, "line", { x1: x0, x2: x0 + w, y1: Y(a.mean), y2: Y(a.mean), stroke: cv("--sun"), "stroke-width": 2, "stroke-dasharray": "6 4" });
    rs.forEach((r, i) => { const cx = x0 + w * (i + .5) / rs.length, top = Y(r.attack); const rc = svgEl(s, "rect", { x: cx - bw / 2, y: top, width: bw, height: Math.max(2, y0 + h - top), rx: 3, fill: cv("--sky") }); svgEl(rc, "title", {}, `Run ${i + 1} (seed ${r.seed}): ${f1(r.attack)}% infected, ${r.deaths} deaths`); if (rs.length <= 30 && (rs.length <= 12 || i % 5 === 0)) svgEl(s, "text", { x: cx, y: y0 + h + 16, "text-anchor": "middle", "font-size": 10.5, fill: M, "font-weight": 700 }, "#" + (i + 1)); });
    svgEl(s, "text", { x: x0 + w, y: Y(a.mean) - 6, "text-anchor": "end", "font-size": 12, fill: INK, "font-weight": 800 }, `average ${f1(a.mean)}%`); svgEl(s, "text", { x: x0 + w / 2, y: H - 4, "text-anchor": "middle", "font-size": 11, fill: M, "font-weight": 700 }, "run number"); return; }
  const G = x.groups, m = xmax(x), rh = 44, W = 640, H = 40 + G.length * rh, s = svgNew(host, W, H), x0 = 210, w = 380, X = v => x0 + v / m * w, st = niceStep(m);
  for (let v = 0; v <= m + 1e-9; v += st) { svgEl(s, "line", { x1: X(v), x2: X(v), y1: 6, y2: 10 + G.length * rh, stroke: E, "stroke-width": .6, opacity: .7 }); svgEl(s, "text", { x: X(v), y: 26 + G.length * rh, "text-anchor": "middle", "font-size": 11, fill: M, "font-weight": 700 }, +v.toFixed(1) + "%"); }
  G.forEach((g, i) => { const a = sAtt(g), y = 10 + i * rh, n0 = g.name.split(":")[0], nm = n0.length > 30 ? n0.slice(0, 29) + "…" : n0; svgEl(s, "text", { x: x0 - 12, y: y + 20, "text-anchor": "end", "font-size": 13, fill: INK, "font-weight": 700 }, nm);
    const rc = svgEl(s, "rect", { x: x0, y: y + 4, width: Math.max(3, X(a.mean) - x0), height: 24, rx: 4, fill: gColor(x, g, i) }); svgEl(rc, "title", {}, `${g.name}: ${f1(a.mean)}% (95% CI ${f1(a.lo)} to ${f1(a.hi)})`);
    if (G[i].runs.length > 1) { const l = X(Math.max(0, a.lo)), r = X(a.hi); svgEl(s, "line", { x1: l, x2: r, y1: y + 16, y2: y + 16, stroke: INK, "stroke-width": 1.6 }); [l, r].forEach(q => svgEl(s, "line", { x1: q, x2: q, y1: y + 10, y2: y + 22, stroke: INK, "stroke-width": 1.6 })); }
    svgEl(s, "text", { x: X(a.hi) + 8, y: y + 21, "font-size": 12.5, fill: INK, "font-weight": 800 }, f1(a.mean) + "%"); }); }
function defaultShow(x) { if (x.groups.length <= 4) return x.groups.map((_, i) => i); const base = x.groups.findIndex(g => g.base), order = x.groups.map((g, i) => [sAtt(g).mean, i]).sort((a, b) => a[0] - b[0]); const best = order[0][1]; return [base >= 0 ? base : order[order.length - 1][1], best]; }
function curveStats(g, L) { const C = g.runs.map(r => r.curve.concat(new Array(Math.max(0, L - r.curve.length)).fill(0)).slice(0, L)); const m = [], lo = [], hi = []; for (let d = 0; d < L; d++) { const col = C.map(c => c[d]); m.push(col.reduce((a, b) => a + b, 0) / col.length); lo.push(Math.min(...col)); hi.push(Math.max(...col)); } return { m: smooth7(m), lo: smooth7(lo), hi: smooth7(hi) }; }
function drawB(x) { const host = $("#xB"), chips = $("#xBc"); if (!host) return; const L = Math.max(...x.groups.flatMap(g => g.runs.map(r => r.curve.length))), show = x.show;
  chips.innerHTML = x.groups.length > 1 ? x.groups.map((g, i) => `<button class="xchip ${show.includes(i) ? "on" : ""}" data-act="xShow" data-k="${i}"><i style="background:${gColor(x, g, i)}"></i>${g.name.length > 28 ? g.name.split(":")[0] : g.name}</button>`).join("") : "";
  const cs = show.map(i => [i, curveStats(x.groups[i], L)]), ym0 = Math.max(1, ...cs.flatMap(([, c]) => c.hi)), st = niceStep(ym0), ym = Math.ceil(ym0 / st) * st, W = 640, H = 280, s = svgNew(host, W, H), x0 = 44, y0 = 10, w = 580, h = 232, X = d => x0 + d / Math.max(1, L - 1) * w, Y = v => y0 + h - v / ym * h, M = cv("--mute");
  yAxis(s, x0, y0, w, h, ym, st); const dt = L > 100 ? 20 : 15; for (let d = 0; d <= L; d += dt) svgEl(s, "text", { x: X(Math.min(L - 1, d)), y: y0 + h + 18, "text-anchor": d >= L - 1 ? "end" : "middle", "font-size": 11, fill: M, "font-weight": 700 }, "Day " + d);
  cs.forEach(([i, c]) => { const col = gColor(x, x.groups[i], i), n = c.m.length; svgEl(s, "path", { d: "M" + c.hi.map((v, d) => X(d) + "," + Y(v)).join("L") + "L" + c.lo.map((v, d) => [X(d), Y(v)]).reverse().map(p => p.join(",")).join("L") + "Z", fill: col, opacity: .16 }); svgEl(s, "path", { d: "M" + c.m.map((v, d) => X(d) + "," + Y(v)).join("L"), fill: "none", stroke: col, "stroke-width": 2.4, "stroke-linejoin": "round" }); });
  if (cs.length > 1 || x.groups.length > 1) cs.forEach(([i], k) => { const nm = x.groups[i].name.split(":")[0], y = y0 + 8 + k * 16; svgEl(s, "rect", { x: x0 + 12, y: y - 2, width: 14, height: 4, rx: 2, fill: gColor(x, x.groups[i], i) }); svgEl(s, "text", { x: x0 + 32, y: y + 3, "font-size": 11.5, "font-weight": 700, fill: cv("--ink") }, nm.length > 34 ? nm.slice(0, 33) + "…" : nm); });
  const tip = document.createElement("div"); tip.className = "xtip"; host.appendChild(tip); const cross = svgEl(s, "line", { x1: 0, x2: 0, y1: y0, y2: y0 + h, stroke: cv("--ink"), "stroke-width": 1, "stroke-dasharray": "3 3", opacity: 0 });
  host.onpointermove = e => { const b = s.getBoundingClientRect(), px = (e.clientX - b.left) / b.width * W, d = Math.round((px - x0) / w * (L - 1)); if (d < 0 || d >= L) { tip.style.display = "none"; cross.setAttribute("opacity", 0); return; }
    cross.setAttribute("x1", X(d)); cross.setAttribute("x2", X(d)); cross.setAttribute("opacity", .7); tip.innerHTML = `<b>Day ${d}</b>` + cs.map(([i, c]) => `<div><i style="background:${gColor(x, x.groups[i], i)}"></i>${x.groups[i].name.split(":")[0]}: ${f1(c.m[d])}/day <span class="mute">(${f1(c.lo[d])}–${f1(c.hi[d])})</span></div>`).join("");
    tip.style.display = "block"; const hb = host.getBoundingClientRect(); tip.style.left = Math.min(hb.width - tip.offsetWidth - 4, Math.max(0, e.clientX - hb.left + 14)) + "px"; tip.style.top = "30px"; };
  host.onpointerleave = () => { tip.style.display = "none"; cross.setAttribute("opacity", 0); }; }
ACT.xShow = t => { const x = EXP.res, i = +t.dataset.k; x.show = x.show.includes(i) ? (x.show.length > 1 ? x.show.filter(q => q !== i) : x.show) : x.show.concat(i).sort((a, b) => a - b); drawB(x); };

/* validation against real data: the replay of the wave that matches the variant, for the selected region or many */
function valWave(x) { const vk = x.variant || "delta"; return VAR_WAVE[vk] || "delta"; }
function drawD(x) { const el = $("#xD"); if (!el) return; const wk = valWave(x), w = DATA.regions[x.region].waves.find(q => q.key === wk), v = x.val;
  el.innerHTML = `<div class="row" style="align-items:flex-start;gap:12px;flex-wrap:wrap"><div style="flex:1;min-width:260px"><h3>Figure 1C · Validation against real data${hq(HELP.match)}${v && v.one ? ` <span class="tag">match <b style="color:var(--mint)">${Math.round(v.one.match * 100)}%</b></span>` : ""}</h3><div class="sub">The historical replay of the ${w ? w.label.toLowerCase() : "matching wave"} in ${DATA.regions[x.region].name}${x.variant === "alpha" ? " (Alpha has no separate wave, so the Delta wave is used)" : ""}: reported cases (scaled) against the simulated curve, 7-day averages. The replay runs in the City hall plaza, as on the Historical replay screen. Match score = 1 − RMSE ÷ peak height.</div></div>
   <div class="row" style="gap:8px"><button class="btn sm" data-act="xVal1" ${w ? "" : "disabled"}>${ic("check", 16)}${v && v.one ? "Run again" : "Check against " + DATA.regions[x.region].name}</button><button class="btn sm" data-act="xValAll">${ic("db", 16)}Compare across ${XREG.length} regions</button></div></div>
   <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,520px),1fr));gap:16px;margin-top:8px"><div id="xD1">${v && v.one ? "" : `<div class="mute xempty">${w ? "Press “Check against " + DATA.regions[x.region].name + "” to fit the replay (about a second)." : "No " + wk + " wave in this region's data."}</div>`}</div><div id="xD2">${v && v.all ? "" : `<div class="mute xempty">“Compare across regions” fits the same wave for the World, the six continents and seven countries and lists the match scores, about 30 s.</div>`}</div></div>`;
  if (v && v.one) { const o = v.one, n = o.target.length, W = 640, H = 270, s = svgNew($("#xD1"), W, H), x0 = 44, y0 = 10, w2 = 580, h = 220, ym0 = Math.max(...o.target, ...o.sim) * 1.1, st = niceStep(ym0), ym = Math.ceil(ym0 / st) * st, X = d => x0 + d / (n - 1) * w2, Y = q => y0 + h - q / ym * h, M = cv("--mute");
    yAxis(s, x0, y0, w2, h, ym, st); for (let d = 0; d <= n; d += 20) svgEl(s, "text", { x: X(Math.min(n - 1, d)), y: y0 + h + 18, "text-anchor": d >= n - 10 ? "end" : "middle", "font-size": 11, fill: M, "font-weight": 700 }, "Day " + d);
    svgEl(s, "path", { d: "M" + o.target.map((q, d) => X(d) + "," + Y(q)).join("L"), fill: "none", stroke: cv("--D"), "stroke-width": 3 }); svgEl(s, "path", { d: "M" + o.sim.map((q, d) => X(d) + "," + Y(q)).join("L"), fill: "none", stroke: cv("--sky"), "stroke-width": 2.2 });
    svgEl(s, "rect", { x: x0 + 10, y: y0 + 4, width: 12, height: 4, fill: cv("--D") }); svgEl(s, "text", { x: x0 + 28, y: y0 + 10, "font-size": 11.5, fill: cv("--ink"), "font-weight": 700 }, `Reported cases, ${o.name} (scaled)`); svgEl(s, "rect", { x: x0 + 10, y: y0 + 20, width: 12, height: 4, fill: cv("--sky") }); svgEl(s, "text", { x: x0 + 28, y: y0 + 26, "font-size": 11.5, fill: cv("--ink"), "font-weight": 700 }, "Simulated replay"); }
  if (v && v.all) $("#xD2").innerHTML = `<div class="eyebrow" style="color:var(--mute);margin-bottom:6px">Table 2 · Match score by region</div><table class="xmini"><tr><th>Region</th><th>Wave</th><th>Days</th><th>Match</th></tr>${v.all.map(r => `<tr><td>${r.code === x.region ? "<b>" + r.name + "</b>" : r.name}</td><td class="mute">${r.start ? dstr(r.start) + " to " + dstr(r.end) : "no wave"}</td><td>${r.days || "—"}</td><td>${r.match == null ? "—" : `<div class="row" style="gap:8px"><div class="cib" style="width:90px;margin:0"><i style="left:0;width:${r.match * 100}%;opacity:.8;background:var(--mint)"></i></div><b>${Math.round(r.match * 100)}%</b></div>`}</td></tr>`).join("")}<tr><td><b>Average</b></td><td></td><td></td><td><b>${Math.round(100 * v.all.filter(r => r.match != null).reduce((a, r) => a + r.match, 0) / Math.max(1, v.all.filter(r => r.match != null).length))}%</b></td></tr></table>`; }
function fitRegion(code, wk) { const keep = DATA.region; DATA.setRegion(code); try { const w = DATA.waves.find(q => q.key === wk); if (!w) return { code, name: DATA.country, match: null };
    const c = calibrateReplay(w, 7, regionOver()), s = runHeadless(clone(c.P), 7); return { code, name: DATA.country, wave: w.label, start: w.start, end: w.end, days: w.days, match: c.match, target: smooth7(c.target), sim: smooth7(s.hist.slice(1).map(r => r.newInfections)) }; } finally { DATA.setRegion(keep); } }
ACT.xVal1 = () => { const x = EXP.res; progModal("Fitting the replay…", "The transmission level is fitted day by day to the reported curve, then the replay is run with the fitted schedule."); setTimeout(() => { const r = fitRegion(x.region, valWave(x)); x.val = Object.assign(x.val || {}, { one: r }); progEnd(); drawD(x); }, 30); };
ACT.xValAll = () => { const x = EXP.res, wk = valWave(x), out = []; let i = 0; EXP.cancel = false; progModal("Comparing regions…", `The ${wk} wave is fitted for each region in turn.`);
  const next = () => { if (EXP.cancel) return; if (i >= XREG.length) { x.val = Object.assign(x.val || {}, { all: out }); progEnd(); drawD(x); return; } progSet(i, XREG.length, `${DATA.regions[XREG[i]].name} (${i + 1} of ${XREG.length})`); setTimeout(() => { out.push(fitRegion(XREG[i], wk)); i++; next(); }, 20); }; next(); };
ACT.xWatch = t => { const x = EXP.res, g = x.groups[+t.dataset.k], a = sAtt(g).mean, r = g.runs.slice().sort((p, q) => Math.abs(p.attack - a) - Math.abs(q.attack - a))[0];
  App.env = x.env; App.sandbox = true; App.watch = { name: g.name.split(":")[0], seed: r.seed, attack: r.attack }; App.locked = true; EXP.keepLock = true; startRun("sandbox", clone(g.P), r.seed);
  setTimeout(() => banner("Typical run", `${g.name.split(":")[0]}: this seed gave ${f1(r.attack)}% infected and ${r.deaths} ${r.deaths === 1 ? "death" : "deaths"} in the experiment. Watch it happen.`, "good", 3), 600); };
ACT.xAgain = () => { const x = EXP.res; if (x.kind === "multi") { if (x.watched) { App.runs = x.N; App.runMode = "3d"; } go("setup"); return; } x.groups.forEach(g => delete g.runs); x.show = null; runExperiment(x); };

/* downloads: CSV of the table and every run, PNG of the charts */
function download(name, blob) { try { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); banner("Downloaded", name, "good", 2); } catch (e) { banner("Download blocked", "This page cannot save files here. Open the simulator in its own tab to download.", "bad", 3); } }
const csvq = v => { v = v == null ? "" : String(v); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
function xCsvText(x) { const env = ENVS[x.env], L = [], row = a => L.push(a.map(csvq).join(","));
  row(["Bantay Lungsod experiment results"]); row(["Kind", x.kind]); row(["Place", env.name]); row(["Variant", x.variant ? VNAME[x.variant] : "all four"]); row(["Data region", DATA.regions[x.region].name]); row(["Runs per group", x.N]); row(["Seeds", `${x.seed0} to ${x.seed0 + x.N - 1}`]); row(["Run at", x.at || ""]); L.push("");
  row(["Group", "Plan", "Runs", "Infected % mean", "Infected % 95% CI low", "Infected % 95% CI high", "Infected % median", "Infected % min", "Infected % max", "Reduction vs no measures %", "Peak day mean", "Deaths mean", "Deaths 95% CI low", "Deaths 95% CI high", "Severe mean", "Final trust % mean"]);
  const base = x.groups.find(g => g.base), bA = base ? sAtt(base).mean : null;
  x.groups.forEach(g => { const a = sAtt(g), d = sDe(g); row([g.name, g.plan, g.runs.length, a.mean.toFixed(2), a.lo.toFixed(2), a.hi.toFixed(2), median(g.runs.map(r => r.attack)).toFixed(2), a.min.toFixed(2), a.max.toFixed(2), bA != null && !g.base ? (100 * (bA - a.mean) / Math.max(1e-9, bA)).toFixed(1) : "", stats(g.runs.map(r => r.peakDay)).mean.toFixed(1), d.mean.toFixed(2), d.lo.toFixed(2), d.hi.toFixed(2), stats(g.runs.map(r => r.severe)).mean.toFixed(2), stats(g.runs.map(r => r.trust)).mean.toFixed(1)]); });
  if (x.val && x.val.all) { L.push(""); row(["Validation", "Region", "Wave start", "Wave end", "Days", "Match %"]); x.val.all.forEach(r => row(["", r.name, r.start || "", r.end || "", r.days || "", r.match == null ? "" : (r.match * 100).toFixed(1)])); }
  else if (x.val && x.val.one) { L.push(""); row(["Validation", x.val.one.name, x.val.one.start, x.val.one.end, x.val.one.days, (x.val.one.match * 100).toFixed(1)]); }
  L.push(""); row(["Every run"]); row(["Group", "Seed", "Infected %", "Peak infectious %", "Peak day", "Deaths", "Severe", "Reported cases", "Final trust %", "Days"]);
  x.groups.forEach(g => g.runs.forEach(r => row([g.name, r.seed, r.attack.toFixed(2), r.peakPct.toFixed(2), r.peakDay, r.deaths, r.severe, r.reported, r.trust, r.days])));
  return L.join("\n"); }
ACT.xCsv = () => { const x = EXP.res; download(`bantay-lungsod-experiment-${x.env}-${(x.at || "").slice(0, 10)}.csv`, new Blob([xCsvText(x)], { type: "text/csv" })); };
ACT.xPng = async () => { const x = EXP.res, svgs = $$("#xCharts svg"), titles = $$("#xCharts .panel.ch h3, #xD h3").map(h => h.textContent.replace(/\s+/g, " ").trim()); if (!svgs.length) return;
  const bg = cv("--panel2"), ink = cv("--ink"), scale = 2, colW = 660, imgs = await Promise.all(svgs.map(s => new Promise(res => { const c = s.cloneNode(true), w = +s.getAttribute("data-w"), h = +s.getAttribute("data-h"); c.setAttribute("width", w); c.setAttribute("height", h); c.setAttribute("xmlns", NS); const im = new Image(); im.onload = () => res({ im, w, h }); im.onerror = () => res(null); im.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(c)); })));
  const ok = imgs.filter(Boolean), cols = 2, rows = []; for (let i = 0; i < ok.length; i += cols) rows.push(ok.slice(i, i + cols)); const head = 60, gap = 46, Hs = rows.map(r => Math.max(...r.map(q => q.h)) + gap), W = colW * cols + 40, H = head + Hs.reduce((a, b) => a + b, 0) + 20;
  const cvs = document.createElement("canvas"); cvs.width = W * scale; cvs.height = H * scale; const g = cvs.getContext("2d"); g.scale(scale, scale); g.fillStyle = bg; g.fillRect(0, 0, W, H); g.fillStyle = ink; g.font = "800 20px Nunito, sans-serif"; g.fillText(`Bantay Lungsod · ${ENVS[x.env].name} · ${x.variant ? VNAME[x.variant] : "four variants"} · ${DATA.regions[x.region].name} · ${x.N} runs each`, 20, 34);
  let y = head, k = 0; rows.forEach((r, ri) => { r.forEach((q, ci) => { g.fillStyle = ink; g.font = "800 15px Nunito, sans-serif"; g.fillText(titles[k] || "", 20 + ci * colW, y + 16); g.drawImage(q.im, 20 + ci * colW, y + 26, q.w, q.h); k++; }); y += Hs[ri]; });
  cvs.toBlob(b => download(`bantay-lungsod-charts-${x.env}-${(x.at || "").slice(0, 10)}.png`, b), "image/png"); };

/* ---------- 4. dashboard: this run as a table row, and where it sits among 30 runs of the same plan ---------- */
function drawThisRun(me) { const el = $("#xThis"); if (!el) return; const s = App.sim, plan = planText(App.P0, App.changes), c = App.cmp && App.cmp.sim === s ? App.cmp : null;
  const row = (name, sub, att, peak, de, sev, tr, extra) => `<tr><td><b class="gname">${name}</b><div class="mute" style="font-size:11px">${sub}</div></td><td>${att}</td><td><span class="num">${peak}</span></td><td>${de}</td><td><span class="num">${sev}</span></td><td><span class="num">${tr}</span></td><td>${extra || ""}</td></tr>`;
  let cmpRow = "", verdict = "";
  if (c && c.runs) { const at = c.runs.map(r => r.attack), a = stats(at), d = stats(c.runs.map(r => r.deaths)), below = at.filter(v => v < me.attack).length;
    cmpRow = row(`Typical for this plan`, `${c.runs.length} runs, seeds ${c.seed0} to ${c.seed0 + c.runs.length - 1}, same mid-run changes`, cellMean(at, "%"), Math.round(stats(c.runs.map(r => r.peakDay)).mean), cellMean(c.runs.map(r => r.deaths), ""), f1(stats(c.runs.map(r => r.severe)).mean), Math.round(stats(c.runs.map(r => r.trust)).mean) + "%", `<span class="mute">${f1(a.min)}% – ${f1(a.max)}%</span>`);
    verdict = `<div class="row" style="gap:16px;margin-top:10px;align-items:center;flex-wrap:wrap"><div id="xStrip" style="flex:1;min-width:280px"></div><div style="max-width:420px;font-size:13px;font-weight:700">Your run: <b style="color:var(--acc)">${f1(me.attack)}%</b> infected, more than ${below} of ${at.length} runs. ${me.attack > a.hi ? "That is above the typical range: an unlucky run." : me.attack < a.lo ? "That is below the typical range: a lucky run." : "That is within the typical range for this plan."} <button class="btn sm" data-act="xOpenCmp" style="margin-left:6px">Open full results</button></div></div>`; }
  el.innerHTML = `<div class="row" style="align-items:flex-start;gap:10px;flex-wrap:wrap"><div><h3>Results for this run</h3><div class="sub">One run includes luck: compare it with 30 runs of the same plan.</div></div><span class="sp"></span><button class="btn sm" data-act="xRunCsv">${ic("down", 16)}This run (CSV)</button>${App.done ? `<button class="btn sm" data-act="xCmp">${ic("chart", 16)}${c && c.runs ? "Compare again" : "Compare with 30 runs"}</button>` : `<span class="mute" style="font-size:12px">Compare is available when the run ends</span>`}</div>
   <div style="overflow-x:auto"><table class="rt"><thead><tr><th>Run</th><th>Infected${hq(HELP.infected)}</th><th>Peak day${hq(HELP.peakDay)}</th><th>Deaths${hq(HELP.deaths)}</th><th>Severe${hq(HELP.severe)}</th><th>Final trust${hq(HELP.trust)}</th><th>Range of runs${hq(HELP.range)}</th></tr></thead><tbody>${row("This run", `${plan} · seed ${App.runSeed}`, `<span class="num">${f1(me.attack)}%</span>`, s.summary().peakDay, `<span class="num">${me.deaths}</span>`, me.severe, me.trust + "%", "")}${cmpRow}</tbody></table></div>${verdict}`;
  if (c && c.runs) stripChart($("#xStrip"), c.runs.map(r => r.attack), me.attack); }
function stripChart(host, vals, mine) { const m = Math.max(10, Math.ceil(Math.max(...vals, mine) / 10) * 10), W = 640, H = 70, s = svgNew(host, W, H), x0 = 20, w = 600, X = v => x0 + v / m * w, M = cv("--mute"), a = stats(vals);
  svgEl(s, "rect", { x: X(Math.max(0, a.lo)), y: 14, width: Math.max(2, X(a.hi) - X(Math.max(0, a.lo))), height: 26, fill: cv("--sun"), opacity: .18, rx: 4 }); svgEl(s, "line", { x1: x0, x2: x0 + w, y1: 27, y2: 27, stroke: cv("--edge"), "stroke-width": 1.2 });
  vals.forEach(v => svgEl(s, "circle", { cx: X(v), cy: 27, r: 5, fill: cv("--sky"), opacity: .75 })); svgEl(s, "circle", { cx: X(mine), cy: 27, r: 8, fill: cv("--sun"), stroke: cv("--ink"), "stroke-width": 2 });
  for (let v = 0; v <= m; v += m / 5) svgEl(s, "text", { x: X(v), y: 60, "text-anchor": "middle", "font-size": 11, fill: M, "font-weight": 700 }, Math.round(v) + "%"); }
ACT.xCmp = async () => { const s = App.sim, N = 30, seed0 = App.runSeed + 1, tasks = []; for (let k = 0; k < N; k++) tasks.push({ P: App.P0, seed: seed0 + k, g: 0, sched: App.changes });
  progModal("Comparing with 30 runs…", "Your exact plan, including the days you changed measures, run 30 times with other random seeds, without 3D."); const out = await runTasks(tasks, (i, n) => progSet(i, n, `Run ${i} of ${n}`)); if (!out) return;
  App.cmp = { sim: s, runs: out, seed0 }; progEnd(); drawThisRun(App.me); };
ACT.xOpenCmp = () => { const c = App.cmp, s = App.sim; if (!c) return; const name = planText(App.P0, App.changes);
  EXP.res = { kind: "multi", back: "results", title: name, N: c.runs.length, seed0: c.seed0, env: s.P.env, variant: App.P0.variant, region: App.P0.region || DATA.region, groups: [{ name, plan: name, P: clone(App.P0), sched: App.changes.slice(), runs: c.runs }], secs: null, at: new Date().toISOString() }; go("expres"); };
ACT.xRunCsv = () => { const s = App.sim, me = App.me, h = s.hist, L = [], row = a => L.push(a.map(csvq).join(","));
  row(["Bantay Lungsod, one run"]); row(["Place", s.env.name]); row(["Plan", planText(App.P0, App.changes)]); row(["Seed", App.runSeed]); row(["Data region", DATA.regions[App.P0.region || DATA.region].name]); L.push("");
  row(["Infected %", "Peak day", "Deaths", "Severe", "Final trust %"]); row([f1(me.attack), s.summary().peakDay, me.deaths, me.severe, me.trust]); L.push("");
  row(["Day", ...STATE_NAMES, "New infections", "New reported", "Trust"]); h.forEach(r => row([r.day, ...r.c, r.newInfections, r.newReported, r.trust]));
  download(`bantay-lungsod-run-${s.P.env}-seed${App.runSeed}.csv`, new Blob([L.join("\n")], { type: "text/csv" })); };

/* ---------- a tidier play screen: fold the side panels, hide every panel with H ---------- */
const FOLDS = { pCnt: "#pCnt", pObj: "#pObj", pMap: "#pMap" };
function applyFolds() { const f = store.get("bl-fold", {}); if (f.pMap === undefined) f.pMap = true; for (const k in FOLDS) { const el = $(FOLDS[k]); if (el) el.classList.toggle("fold", !!f[k]); } }
document.addEventListener("click", e => { const h = e.target.closest && e.target.closest("#pCnt > .eyebrow:first-child, #pObj > .eyebrow:first-child, #pMap #mapT"); if (!h) return;
  const box = h.closest("#pCnt, #pObj, #pMap"), f = Object.assign({ pMap: true }, store.get("bl-fold", {})); f[box.id] = !box.classList.contains("fold"); store.set("bl-fold", f); box.classList.toggle("fold", f[box.id]); if (typeof fitLeft === "function") fitLeft(); });
ACT.cleanView = () => { const on = !document.body.classList.contains("clean"); document.body.classList.toggle("clean", on); if (on) banner("Panels hidden", "Press H or the eye button to show them again.", "good", 1); };
{ const f = startRun; startRun = function (...a) { f.apply(this, a); applyFolds(); }; }

/* ---------- export report: methods, Table 1, Figure 1A to 1C and Table 2 as one document for the paper ---------- */
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function svgPng(svg) { return new Promise(res => { const c = svg.cloneNode(true), w = +svg.getAttribute("data-w"), h = +svg.getAttribute("data-h"); c.setAttribute("width", w); c.setAttribute("height", h); c.setAttribute("xmlns", NS);
  const im = new Image(); im.onload = () => { const cv2 = document.createElement("canvas"), k = 2; cv2.width = w * k; cv2.height = h * k; const g = cv2.getContext("2d"); g.fillStyle = "#ffffff"; g.fillRect(0, 0, cv2.width, cv2.height); g.scale(k, k); g.drawImage(im, 0, 0, w, h); res({ url: cv2.toDataURL("image/png"), w, h }); }; im.onerror = () => res(null);
  im.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(c)); }); }
function reportText(x) { const env = ENVS[x.env], g0 = x.groups[0], P = g0.P, reg = DATA.regions[x.region], sh = (P.ageShare || (reg.profile.ageShare)) || [0, 0, 0, 0], base = x.groups.find(g => g.base), bA = base ? sAtt(base).mean : null;
  const vtxt = x.variant ? `the ${VNAME[x.variant]} variant` : "each of the four variants (Original, Alpha & Beta, Delta, Omicron)";
  const kind = { scen: `${x.groups.length} scenarios, each a fixed set of measures`, variants: "the four variants with the same measures", sens: `the base values and each of ${SENS.length} uncertain assumptions moved 25% down and 25% up, one at a time`, multi: "one fixed set of measures" }[x.kind];
  const methods = `The agent-based model was run in the ${env.name} (${P.population} people, ${P.maxDays} days, one step per simulated hour with 5-minute sub-steps) with ${vtxt}. The age profile was taken from the ${reg.name} data region (${Math.round(sh[0] * 100)}% aged 0–17, ${Math.round(sh[1] * 100)}% 18–39, ${Math.round(sh[2] * 100)}% 40–59, ${Math.round(sh[3] * 100)}% 60+). We compared ${kind}. Each was run ${x.N} times with random seeds ${x.seed0} to ${x.seed0 + x.N - 1}; every ${x.kind === "variants" ? "variant" : "scenario"} used the same seeds, so differences come from the settings rather than from chance. Measures stayed fixed from the first day to the last. For each output we report the mean and its 95% confidence interval, x̄ ± t·s/√n with the Student t value for n − 1 degrees of freedom; where that interval would fall below zero, the median and the range are reported instead.`;
  let results = "";
  if (x.kind === "sens") { const R = sensRows(x).sort((a, b) => b.swing - a.swing); results = `With the base values, ${f1(sAtt(g0).mean)}% of people were infected (95% CI ${f1(sAtt(g0).lo)} to ${f1(sAtt(g0).hi)}). The results were most sensitive to ${R[0].label.toLowerCase()} (a swing of ${f1(R[0].swing)} percentage points between −25% and +25%) and least sensitive to ${R[R.length - 1].label.toLowerCase()} (${f1(R[R.length - 1].swing)} points).`; }
  else if (x.groups.length === 1) { const a = sAtt(g0), d = sDe(g0); results = `Over ${x.N} runs, ${f1(a.mean)}% of people were infected on average (95% CI ${f1(Math.max(0, a.lo))} to ${f1(a.hi)}; lowest run ${f1(a.min)}%, highest ${f1(a.max)}%), with ${f1(d.mean)} deaths on average.`; }
  else { const sorted = x.groups.filter(g => !g.base).sort((a, b) => sAtt(a).mean - sAtt(b).mean), best = sorted[0], worst = sorted[sorted.length - 1], wide = x.groups.slice().sort((a, b) => (sAtt(b).hi - sAtt(b).lo) - (sAtt(a).hi - sAtt(a).lo))[0];
    results = (base ? `With no measures, ${f1(bA)}% of people were infected on average (95% CI ${f1(sAtt(base).lo)} to ${f1(sAtt(base).hi)}) and ${f1(sDe(base).mean)} died. ` : "") +
      `${base ? "Of the measures tested, the" : "The"} fewest infections came with ${esc(best.name.split(":")[0])} (${f1(sAtt(best).mean)}%${base && best !== base ? `, ${Math.round(100 * (bA - sAtt(best).mean) / Math.max(1e-9, bA))}% fewer than with no measures` : ""})${worst !== best ? ` and the most with ${esc(worst.name.split(":")[0])} (${f1(sAtt(worst).mean)}%)` : ""}. ` +
      `${esc(wide.name.split(":")[0])} varied most between runs (${f1(sAtt(wide).min)}% to ${f1(sAtt(wide).max)}%), so its average is the least certain.`; }
  if (x.val && x.val.one) results += ` The historical replay of the ${x.val.one.wave ? x.val.one.wave.toLowerCase() : "wave"} in ${x.val.one.name} matched the reported curve with a score of ${Math.round(x.val.one.match * 100)}%.`;
  if (x.val && x.val.all) { const ok = x.val.all.filter(r => r.match != null); results += ` Across ${ok.length} regions the replay matched the reported curves with an average score of ${Math.round(100 * ok.reduce((a, r) => a + r.match, 0) / ok.length)}% (lowest ${Math.round(100 * Math.min(...ok.map(r => r.match)))}%, highest ${Math.round(100 * Math.max(...ok.map(r => r.match)))}%).`; }
  return { methods, results }; }
function reportTable1(x) { const base = x.groups.find(g => g.base), bA = base ? sAtt(base).mean : null, cell = (v, u, d) => { const st = stats(v); d = d == null ? 1 : d; return v.length > 1 && st.lo < 0 && st.min >= 0 ? `${median(v).toFixed(d)}${u} (median; ${st.min.toFixed(d)}–${st.max.toFixed(d)})` : `${st.mean.toFixed(d)}${u}${v.length > 1 ? ` ± ${(st.hi - st.mean).toFixed(d)}` : ""}`; };
  if (x.kind === "sens") { const R = sensRows(x).sort((a, b) => b.swing - a.swing); return `<table><tr><th>Assumption</th><th>Base value</th><th>Infected at −25%</th><th>Infected at +25%</th><th>Deaths at −25%</th><th>Deaths at +25%</th><th>Swing (points)</th></tr><tr><td>Base values</td><td>as calibrated</td><td colspan="2">${cell(x.groups[0].runs.map(r => r.attack), "%")}</td><td colspan="2">${cell(x.groups[0].runs.map(r => r.deaths), "")}</td><td>—</td></tr>${R.map(r => `<tr><td>${esc(r.label)}</td><td>${+(+r.base).toFixed(3)}</td><td>${cell(r.lo.runs.map(q => q.attack), "%")}</td><td>${cell(r.hi.runs.map(q => q.attack), "%")}</td><td>${f1(r.dL)}</td><td>${f1(r.dH)}</td><td>${f1(r.swing)}</td></tr>`).join("")}</table>`; }
  return `<table><tr><th>${x.kind === "variants" ? "Variant" : "Scenario"}</th><th>Infected (%)</th><th>Reduction vs no measures</th><th>Peak day</th><th>Deaths</th><th>Severe</th><th>Final trust (%)</th><th>Range of runs (%)</th></tr>${x.groups.map(g => { const a = sAtt(g); return `<tr><td>${esc(g.name)}</td><td>${cell(g.runs.map(r => r.attack), "")}</td><td>${g.base || bA == null ? "—" : Math.round(100 * (bA - a.mean) / Math.max(1e-9, bA)) + "%"}</td><td>${Math.round(stats(g.runs.map(r => r.peakDay)).mean)}</td><td>${cell(g.runs.map(r => r.deaths), "")}</td><td>${f1(stats(g.runs.map(r => r.severe)).mean)}</td><td>${Math.round(stats(g.runs.map(r => r.trust)).mean)}</td><td>${f1(a.min)} – ${f1(a.max)}</td></tr>`; }).join("")}</table>`; }
async function buildReport(x) { const wasDark = !document.body.classList.contains("light"); if (wasDark) { document.body.classList.add("light"); rExpRes(); }
  const figs = []; const caps = { xA: x.kind === "sens" ? "Change in people infected (percentage points) when each assumption is 25% lower (blue) or higher (red) than its base value." : x.groups.length === 1 ? "People infected in each run; the dashed line is the average and the band its 95% confidence interval." : `People infected by day ${ENVS[x.env].days}: mean of ${x.N} runs with 95% confidence intervals.`, xB: `New infections per day: the line is the average of ${x.N} runs, the band runs from the lowest to the highest run (7-day smoothed).`, xD1: "Reported cases (grey, scaled to the simulated population) against the simulated replay (blue), 7-day averages." };
  const titles = { xA: $("#xCharts .panel.ch h3") ? $("#xCharts .panel.ch h3").textContent.replace(/\s+/g, " ").replace(/^Figure 1A · /, "") : "", xB: "Epidemic curve", xD1: "Validation against real data" };
  for (const [id, lab] of [["xA", "1A"], ["xB", "1B"], ["xD1", "1C"]]) { const s = $("#" + id + " svg"); if (!s) continue; const p = await svgPng(s); if (p) figs.push({ lab, title: titles[id], cap: caps[id], ...p }); }
  if (wasDark) { document.body.classList.remove("light"); rExpRes(); }
  const t = reportText(x), env = ENVS[x.env], reg = DATA.regions[x.region], date = new Date().toLocaleDateString("en-PH", { year: "numeric", month: "long", day: "numeric" });
  const plans = x.kind === "scen" ? `<p><b>Scenarios.</b> ${x.groups.map(g => `<i>${esc(g.name)}</i>${g.plan && g.plan !== g.name ? ": " + esc(g.plan) : ""}`).join("; ")}.</p>` : "";
  const t2 = x.val && x.val.all ? `<h3>Table 2. Match between the historical replay and reported cases, by region</h3><table><tr><th>Region</th><th>Wave window</th><th>Days</th><th>Match score</th></tr>${x.val.all.map(r => `<tr><td>${esc(r.name)}</td><td>${r.start ? dstr(r.start) + " to " + dstr(r.end) : "no wave"}</td><td>${r.days || "—"}</td><td>${r.match == null ? "—" : Math.round(r.match * 100) + "%"}</td></tr>`).join("")}</table><p class="note">Match score = 1 − RMSE ÷ peak height of the 7-day curves.</p>` : "";
  const body = `<h1>Experimental results</h1><p class="note">Bantay Lungsod COVID-19 outbreak simulator · ${esc(env.name)} · ${x.variant ? VNAME[x.variant] : "four variants"} · ${esc(reg.name)} data · ${x.N} runs each · ${date}</p>
   <h2>Method</h2><p>${t.methods}</p>${plans}<h2>Results</h2><p>${t.results}</p>
   <h3>Table 1. ${x.kind === "sens" ? "Sensitivity of the results to four assumptions" : `Results by ${x.kind === "variants" ? "variant" : "scenario"}`} (mean ± 95% confidence interval over ${x.N} runs)</h3>${reportTable1(x)}
   ${figs.map(f => `<p class="fig"><img src="${f.url}" width="${Math.round(f.w * 0.95)}" height="${Math.round(f.h * 0.95)}" alt="Figure ${f.lab}"></p><p class="cap"><b>Figure ${f.lab}. ${esc(f.title)}.</b> ${f.cap}</p>`).join("")}
   ${t2}<p class="note">Every number can be checked against the CSV exported from the same screen, which lists every run with its seed.</p>`;
  const css = `body{font-family:Calibri,Arial,sans-serif;font-size:11pt;color:#111;max-width:820px;margin:24px auto;line-height:1.45}h1{font-size:20pt;margin:0 0 4px}h2{font-size:14pt;margin:18px 0 6px}h3{font-size:11pt;margin:16px 0 6px}table{border-collapse:collapse;width:100%;font-size:10pt;margin:4px 0 10px}th,td{border:1px solid #999;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eee}.note{color:#555;font-size:9.5pt}.cap{font-size:10pt;margin-top:2px}.fig{margin:14px 0 0}`;
  return { body, css, figs }; }
function reportHtml(r) { return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Experimental results</title><style>${r.css}</style></head><body>${r.body}</body></html>`; }
function reportMht(r) { const B = "----=_bantay_" + Date.now(); let html = reportHtml(r); const parts = []; r.figs.forEach((f, i) => { const name = `figure${f.lab}.png`; html = html.replace(f.url, name); parts.push(`--${B}\r\nContent-Type: image/png\r\nContent-Transfer-Encoding: base64\r\nContent-Location: ${name}\r\n\r\n${f.url.split(",")[1].replace(/.{76}/g, "$&\r\n")}\r\n`); });
  return `MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="${B}"; type="text/html"\r\n\r\n--${B}\r\nContent-Type: text/html; charset="utf-8"\r\nContent-Transfer-Encoding: 8bit\r\nContent-Location: report.html\r\n\r\n${html}\r\n` + parts.join("") + `--${B}--\r\n`; }
ACT.xReport = () => { modal(mhead("Export report") + `<p class="mute">One document for the experimental results section of your paper: the method in words, Table 1, Figure 1A to 1C with captions${EXP.res && EXP.res.val && EXP.res.val.all ? ", Table 2 (validation by region)" : ""}, and a short results paragraph written from the numbers. Charts are drawn in light colours for print.${EXP.res && !(EXP.res.val && (EXP.res.val.one || EXP.res.val.all)) ? " Run the validation first if you want Figure 1C in it." : ""}</p>
  <div class="grid" style="grid-template-columns:1fr 1fr;gap:12px;margin-top:12px"><button class="btn" data-act="xRepDoc">${ic("doc", 18)}Word (.doc)</button><button class="btn" data-act="xRepHtml">${ic("down", 18)}Web page (.html)</button></div>
  <p class="mute" style="font-size:12px;margin-top:10px">Word opens the .doc directly. For Google Docs, upload the .html file to Drive and open it with Google Docs.</p>`); };
ACT.xRepDoc = async () => { const x = EXP.res, r = await buildReport(x); ACT.closeModal(); download(`bantay-lungsod-report-${x.env}-${(x.at || "").slice(0, 10)}.doc`, new Blob([reportMht(r)], { type: "application/msword" })); };
ACT.xRepHtml = async () => { const x = EXP.res, r = await buildReport(x); ACT.closeModal(); download(`bantay-lungsod-report-${x.env}-${(x.at || "").slice(0, 10)}.html`, new Blob([reportHtml(r)], { type: "text/html" })); };

/* dashboard: the charts of "What happened" are folded until asked for */
ACT.dashFold = () => { App.dashOpen = !App.dashOpen; const g = $("#dHap"), b = $("#dHapB"); if (g) g.classList.toggle("dclosed", !App.dashOpen); if (b) b.innerHTML = App.dashOpen ? "Hide charts" : "Show all charts"; };
