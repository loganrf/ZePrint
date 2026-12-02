/* ZePrint web UI - plain JS, no build step. All URLs are relative so the UI
   also works behind a reverse proxy sub-path. The look is the SIGE design
   system: see sige/ and style.css. */
"use strict";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid);
  return n;
};

const state = { labels: [], printers: [], settings: null, info: null, current: null, size: null };

/* ------------------------------------------------------- SIGE elements */

const SVG_NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}) => {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};

// an icon from the SIGE sprite (sige/icons.svg); it draws in currentColor
function icon(name, cls = "i") {
  const s = svg("svg", { class: cls, "aria-hidden": "true" });
  s.append(svg("use", { href: `sige/icons.svg#sige-${name}` }));
  return s;
}

// the AlertStates shapes: normal circle, caution diamond, warning triangle, alarm square
const SHAPES = {
  normal: ["circle", { cx: 8, cy: 8, r: 7.5 }],
  caution: ["polygon", { points: "8,0.5 15.5,8 8,15.5 0.5,8" }],
  warning: ["polygon", { points: "8,0.5 15.5,15.5 0.5,15.5" }],
  alarm: ["rect", { x: 0.5, y: 0.5, width: 15, height: 15 }],
};
function shape(level) {
  const [tag, attrs] = SHAPES[level];
  const s = svg("svg", { viewBox: "0 0 16 16", "aria-hidden": "true" });
  s.append(svg(tag, { ...attrs, class: `shape ${level}` }));
  return s;
}

// Status: the shape and its word. No level: a neutral word in ink-muted.
const statusEl = (level, word) =>
  el("span", { class: level ? "status" : "status plain" }, level ? shape(level) : null, word);

// label id -> SIGE icon; a plugin label gets "file"
const LABEL_ICONS = {
  satellite: "satellite", tides: "tide", topo: "chart", weather: "cloud",
  address: "mail", image: "image", test: "ruler",
};

/* ---------------------------------------------------------------- api */

function token() { try { return localStorage.getItem("zeprint-token") || ""; } catch { return ""; } }
function setToken(t) { try { localStorage.setItem("zeprint-token", t); } catch { /* private mode */ } }

async function api(path, { method = "GET", json, body, raw = false } = {}) {
  const headers = {};
  if (token()) headers.Authorization = `Bearer ${token()}`;
  if (json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(json); }
  const res = await fetch(`api/${path}`, { method, headers, body });
  if (res.status === 401) {
    await askToken();
    return api(path, { method, json, body, raw });
  }
  if (raw) {
    if (!res.ok) throw new Error(await errorText(res));
    return res;
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok && !(res.status === 502 && data && data.status === "error")) {
    throw new Error(detail(data) || `${res.status} ${res.statusText}`);
  }
  return data;
}

function detail(data) {
  if (!data) return "";
  if (typeof data.detail === "string") return data.detail;
  if (Array.isArray(data.detail)) return data.detail.map(d => `${(d.loc || []).slice(1).join(".")}: ${d.msg}`).join("; ");
  return "";
}
async function errorText(res) {
  try { return detail(await res.json()) || res.statusText; } catch { return res.statusText; }
}

function askToken() {
  const dlg = $("#token-dialog");
  return new Promise((resolve, reject) => {
    let submitted = false;
    $("#token-dialog-form").onsubmit = () => { submitted = true; setToken($("#token-dialog-input").value.trim()); };
    // fires for submit, the close button and Esc; a cancel must not leave the caller hanging
    dlg.onclose = () => (submitted ? resolve() : reject(new Error("an API token is required")));
    if (!dlg.open) dlg.showModal();
  });
}

// Notice, top right: DONE and NOTE close after 6 s, ERROR stays until closed
const NOTICES = { "": [null, "NOTE"], ok: ["normal", "DONE"], bad: ["alarm", "ERROR"] };
function toast(msg, kind = "") {
  const [level, word] = NOTICES[kind] || NOTICES[""];
  const close = el("button", { type: "button", class: "x", "aria-label": "Dismiss" }, icon("close", ""));
  const n = el("div", { class: "notice", role: kind === "bad" ? "alert" : "status" },
    level ? shape(level) : icon("info", ""), el("span", { class: "word", text: word }),
    el("p", { class: "msg", text: msg }), close);
  close.addEventListener("click", () => n.remove());
  $("#notices").append(n);
  if (kind !== "bad") setTimeout(() => n.remove(), 6000);
}

async function busy(btn, fn) {
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  try { return await fn(); } catch (e) { toast(e.message, "bad"); } finally {
    btn.disabled = false;
    btn.removeAttribute("aria-busy");
  }
}

// Dialog for a confirmation. A destructive one has no primary button: its
// action stays disabled until the user types `key`.
function confirmDialog({ title, body, action, actionIcon = null, destructive = false, key = null, keyLabel = "" }) {
  const dlg = $("#confirm-dialog"), ok = $("#confirm-ok"), keyInput = $("#confirm-key");
  dlg.setAttribute("role", destructive ? "alertdialog" : "dialog");
  $("#confirm-title").textContent = title;
  $("#confirm-body").replaceChildren(...[destructive ? shape("alarm") : null, el("span", { text: body })].filter(Boolean));
  ok.className = `btn ${destructive ? "secondary" : "primary"}`;
  ok.replaceChildren(...[actionIcon ? icon(actionIcon) : null, action].filter(Boolean));
  $("#confirm-key-field").hidden = !key;
  // the key keeps its case: it must be typed exactly
  $("#confirm-key-label").replaceChildren(...(key ? [`${keyLabel} `, el("span", { class: "key", text: key })] : []));
  keyInput.value = "";
  ok.disabled = !!key;
  keyInput.oninput = () => { ok.disabled = keyInput.value.trim() !== key; };
  return new Promise(resolve => {
    dlg.returnValue = "";
    dlg.onclose = () => resolve(dlg.returnValue === "ok");
    dlg.showModal();
  });
}

/* ------------------------------------------------------------- views */

const VIEWS = ["labels", "printers", "jobs", "zpl", "settings"];
const viewFromHash = () => (VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "labels");

function show(view) {
  $$(".app-nav a").forEach(a => {
    if (a.dataset.view === view) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  $$(".view").forEach(v => v.classList.toggle("active", v.id === `view-${view}`));
  setNav(false);
  if (view === "jobs") refreshJobs();
}

// phones: the main nav sits behind the menu button
function setNav(open) {
  $("#app-nav").classList.toggle("open", open);
  $("#nav-toggle").setAttribute("aria-expanded", String(open));
}

/* -------------------------------------------------------- label forms */

function resolveProp(prop) {
  if (prop.anyOf) {
    const real = prop.anyOf.find(p => p.type !== "null") || {};
    return { ...prop, ...real, nullable: prop.anyOf.some(p => p.type === "null") };
  }
  return { ...prop, nullable: false };
}

// JSON-schema regex -> HTML pattern attribute (compiled with the "v" flag; skip if it won't)
function htmlPattern(re) {
  if (!re) return null;
  const pat = re.replace(/^\^/, "").replace(/\$$/, "");
  try { new RegExp(pat, "v"); return pat; } catch { return null; }
}

const fieldLabel = (text, attrs = {}) => el("span", { class: "field-label", text, ...attrs });
const selectWrap = select => el("span", { class: "select" }, select, icon("chevron-down", ""));

function paramField(name, raw, value) {
  const p = resolveProp(raw);
  const title = p.title || name;
  const help = p.description ? el("span", { class: "help", text: p.description }) : null;
  let input, control;
  if (p.format === "textarea") {
    input = el("textarea", { name, rows: 4, maxlength: p.maxLength, placeholder: "One line per row" });
    input.value = value ?? "";
    input.dataset.kind = "string";
    return el("label", { class: "field wide" }, fieldLabel(title), input, help);
  }
  if (p.format === "zeprint-file") return fileField(name, title, value, help);
  if (p.enum) {
    input = el("select", { name }, p.nullable ? el("option", { value: "", text: "(default)" }) : null,
      p.enum.map(v => el("option", { value: v, text: v })));
    input.value = value ?? "";
    control = selectWrap(input);
  } else if (p.type === "boolean") {
    input = el("input", { type: "checkbox", name });
    input.checked = !!value;
    const check = el("label", { class: "check" }, input,
      el("span", { class: "box", "aria-hidden": "true" }, icon("check", "")), title);
    return help ? el("div", { class: "field" }, check, help) : check;
  } else if (p.type === "integer" || p.type === "number") {
    input = el("input", {
      type: "number", name, step: p.type === "integer" ? "1" : "any",
      min: p.minimum ?? p.exclusiveMinimum, max: p.maximum ?? p.exclusiveMaximum,
      placeholder: p.nullable ? "Auto" : "",
    });
    input.value = value ?? "";
  } else {
    input = el("input", {
      type: p.format === "date" ? "date" : "text", name,
      maxlength: p.maxLength, pattern: htmlPattern(p.pattern),
      placeholder: p.nullable ? (p.format === "date" ? "" : "Optional") : " ",
    });
    input.value = value ?? "";
  }
  input.dataset.kind = p.type || "string";
  input.dataset.nullable = p.nullable ? "1" : "";
  return el("label", { class: "field" }, fieldLabel(title), control || input, help);
}

// file parameter: pick a file (uploaded to the server, its id fills the field) or paste a URL
function fileField(name, title, value, help) {
  const id = `lf-param-${name}`;
  const input = el("input", { type: "text", id, name, placeholder: "Upload a file, or paste an http(s) URL" });
  input.value = value ?? "";
  input.dataset.kind = "string";
  const status = el("span", { class: "help" });
  const picker = el("input", { type: "file", accept: "application/pdf,image/*", "aria-label": `${title}: choose a file` });
  picker.addEventListener("change", () => busy(picker, async () => {
    const file = picker.files[0];
    if (!file) return;
    status.textContent = `Uploading ${file.name}...`;
    try {
      const meta = await api(`uploads?filename=${encodeURIComponent(file.name)}`, { method: "POST", body: file });
      input.value = meta.id;
      status.textContent = `${meta.filename || "file"} · ${meta.pages ? `${meta.pages} page${meta.pages > 1 ? "s" : ""}` : meta.content_type}`;
      await previewLabel();
    } catch (e) {
      status.textContent = "";
      throw e;
    }
  }));
  return el("div", { class: "field wide" },
    el("label", { class: "field-label", for: id, text: title }),
    el("div", { class: "file-row" }, picker, input), status, help);
}

function collectParams() {
  const out = {};
  $$("#lf-params [name]").forEach(inp => {
    const kind = inp.dataset.kind;
    if (inp.type === "checkbox") { out[inp.name] = inp.checked; return; }
    const v = inp.value.trim();
    if (v === "") { if (inp.dataset.nullable) out[inp.name] = null; return; }
    out[inp.name] = kind === "integer" ? parseInt(v, 10) : kind === "number" ? parseFloat(v) : v;
  });
  return out;
}

function selectLabel(id) {
  const label = state.labels.find(l => l.id === id) || state.labels[0];
  if (!label) return;
  state.current = label;
  $$(".label-item").forEach(b => {
    if (b.dataset.id === label.id) b.setAttribute("aria-current", "true");
    else b.removeAttribute("aria-current");
  });
  $("#label-title").textContent = label.name;
  $("#label-desc").textContent = label.description;
  renderParams(label.effective_defaults || {});
  renderSizes();
  clearPreview();
  try { localStorage.setItem("zeprint-label", label.id); } catch { /* ignore */ }
}

function renderParams(values) {
  const props = state.current.schema.properties || {};
  $("#lf-params").replaceChildren(...Object.entries(props).map(([n, p]) => paramField(n, p, values[n])));
}

function currentPrinter() {
  const id = $("#lf-printer").value;
  return state.printers.find(p => p.id === id) || null;
}

// label size: a SegmentedControl of radio inputs
function renderSizes() {
  const label = state.current;
  if (!label) return;
  const p = currentPrinter();
  const preferred = p ? p.label_size : "4x6";
  if (!state.size || !label.sizes.includes(state.size)) {
    state.size = label.sizes.includes(preferred) ? preferred : label.sizes[0];
  }
  $("#lf-size").replaceChildren(...state.info.sizes.flatMap(s => {
    const id = `lf-size-${s.id}`;
    const input = el("input", {
      type: "radio", name: "lf-size", id, value: s.id,
      checked: s.id === state.size, disabled: !label.sizes.includes(s.id),
      onchange: () => { state.size = s.id; },
    });
    return [input, el("label", { for: id, title: s.description, text: s.id })];
  }));
}

function labelRequest() {
  return {
    params: collectParams(),
    printer: $("#lf-printer").value || null,
    size: state.size,
    copies: parseInt($("#lf-copies").value, 10) || 1,
  };
}

function clearPreview() {
  $("#preview-box").replaceChildren(el("p", { class: "muted", text: "The preview shows here. Nothing prints." }));
  $("#preview-meta").textContent = "";
  $("#report-box").hidden = $("#data-box").hidden = true;
}

async function previewLabel() {
  const box = $("#preview-box");
  box.classList.add("loading");
  try {
    const req = labelRequest();
    const r = await api(`labels/${state.current.id}/render?preview=true`, { method: "POST", json: req });
    const p = currentPrinter();
    box.replaceChildren(el("img", { src: `data:image/png;base64,${r.preview_png}`, alt: `${state.current.name} preview` }));
    $("#preview-meta").textContent = `${req.size} · ${p ? p.dpi : 300} dpi · ${Math.round(r.zpl.length / 1024)} KiB ZPL`;
    $("#report-box").hidden = !r.report;
    $("#report").textContent = r.report || "";
    const hasData = r.data && Object.keys(r.data).length;
    $("#data-box").hidden = !hasData;
    $("#data").textContent = hasData ? JSON.stringify(r.data, null, 2) : "";
  } finally {
    box.classList.remove("loading");
  }
}

async function printLabel() {
  const job = await api(`labels/${state.current.id}/print`, { method: "POST", json: labelRequest() });
  toast(`Queued ${job.title} on ${job.printer}.`);
  followJob(job.id);
}

async function followJob(id) {
  for (let i = 0; i < 120; i++) {
    const job = await api(`jobs/${id}?wait=5`).catch(() => null);
    if (!job) return;
    if (job.status === "done") { toast(`Printed ${job.title} (${Math.round(job.bytes / 1024)} KiB).`, "ok"); refreshJobs(); return; }
    if (job.status === "error") { toast(`${job.title} did not print: ${job.error}`, "bad"); refreshJobs(); return; }
  }
}

/* ----------------------------------------------------------- printers */

function printerOptions(select) {
  const keep = select.value;
  select.replaceChildren(
    ...state.printers.map(p => el("option", { value: p.id, text: p.default ? `${p.name} (default)` : p.name })));
  if (!state.printers.length) select.append(el("option", { value: "", text: "No printer configured" }));
  const def = state.printers.find(p => p.default);
  select.value = state.printers.some(p => p.id === keep) ? keep : (def ? def.id : "");
}

function renderPrinters() {
  printerOptions($("#lf-printer"));
  printerOptions($("#zpl-printer"));
  printerOptions($("#set-default"));
  const def = state.printers.find(p => p.default);
  $("#default-printer").replaceChildren(...(def ? [
    icon("printer", ""),
    el("span", { class: "name", text: def.name }),
    el("span", { class: "data muted meta", text: `${def.label_size} · ${def.dpi} dpi` }),
    el("span", { id: "default-status" }),
  ] : [el("span", { class: "muted", text: "No printer configured" })]));

  const list = $("#printer-list");
  if (!state.printers.length) {
    list.replaceChildren(el("div", { class: "panel empty" },
      el("p", { text: "No printers yet." }),
      el("p", { class: "muted", text: "Add your Zebra by network address (tcp://ip:9100), USB device (usb:///dev/usb/lp0) or a CUPS queue (ipp://host:631/printers/NAME)." })));
    return;
  }
  list.replaceChildren(...state.printers.map(p => {
    const status = el("div", { class: "status-line" }, statusEl(null, "Not checked"));
    return el("div", { class: "panel printer-card" },
      el("div", { class: "card-head" }, el("h2", { text: p.name }),
        p.default ? el("span", { class: "field-label", text: "Default" }) : null),
      el("dl", { class: "facts" },
        el("dt", { text: "ID" }), el("dd", { text: p.id }),
        el("dt", { text: "Connection" }), el("dd", { text: p.uri }),
        el("dt", { text: "Labels" }), el("dd", { text: `${p.label_size} · ${p.dpi} dpi · ${p.media === "ribbon" ? "ribbon" : "direct thermal"}` }),
        el("dt", { text: "Darkness" }), el("dd", { text: `${p.darkness}` }),
        el("dt", { text: "Speed" }), el("dd", { text: `${p.speed} ips` })),
      status,
      el("div", { class: "actions" },
        el("button", { type: "button", class: "btn secondary compact", onclick: e => busy(e.currentTarget, () => checkStatus(p, status)) },
          icon("refresh"), "Check status"),
        el("button", { type: "button", class: "btn secondary compact", onclick: e => busy(e.currentTarget, async () => {
          const job = await api(`printers/${p.id}/test`, { method: "POST" }); toast(`Test label queued on ${p.name}.`); followJob(job.id);
        }) }, icon("printer"), "Print test label"),
        el("button", { type: "button", class: "btn secondary compact", title: "Save the media size and run the gap calibration (feeds a few labels)",
          onclick: e => busy(e.currentTarget, async () => {
            const ok = await confirmDialog({
              title: "Calibrate printer",
              body: `ZePrint saves ${p.label_size} as the media size on ${p.name}, then runs the gap calibration. The printer feeds a few blank labels.`,
              action: "Calibrate printer",
            });
            if (!ok) return;
            const job = await api(`printers/${p.id}/calibrate`, { method: "POST" }); followJob(job.id);
          }) }, "Calibrate")),
      el("div", { class: "actions" },
        p.default ? null : el("button", { type: "button", class: "btn quiet compact", text: "Make default", onclick: e => busy(e.currentTarget, async () => {
          await api("settings", { method: "PATCH", json: { default_printer: p.id } }); await loadPrinters();
        }) }),
        el("button", { type: "button", class: "btn quiet compact", onclick: () => openPrinterDialog(p) }, icon("edit"), "Edit"),
        el("span", { class: "spacer" }),
        el("button", { type: "button", class: "btn secondary compact", onclick: e => busy(e.currentTarget, async () => {
          const ok = await confirmDialog({
            title: "Delete printer",
            body: `This deletes ${p.name} and its settings. The job history stays. You cannot undo it.`,
            action: "Delete printer", actionIcon: "trash", destructive: true,
            key: p.id, keyLabel: "Type the printer ID,",
          });
          if (!ok) return;
          await api(`printers/${p.id}`, { method: "DELETE" });
          toast(`Deleted ${p.name}.`, "ok");
          await loadPrinters();
        }) }, icon("trash"), "Delete printer")));
  }));
}

// printer state -> AlertStates level and the Status word
const PRINTER_STATES = {
  ready: ["normal", "Ready"], printing: ["normal", "Printing"],
  paper_out: ["warning", "Paper out"], head_open: ["warning", "Head open"], ribbon_out: ["warning", "Ribbon out"],
  paused: ["warning", "Paused"], buffer_full: ["warning", "Buffer full"],
  under_temperature: ["caution", "Head cold"], over_temperature: ["alarm", "Head hot"],
  offline: ["alarm", "Offline"], error: ["alarm", "Error"], unknown: [null, "Unknown"],
};

async function checkStatus(p, line) {
  const s = await api(`printers/${p.id}/status`);
  let [level, word] = PRINTER_STATES[s.state] || [null, s.state];
  if (s.online === null && level !== "normal") level = null;    // the transport can't tell
  const bits = [];
  if (s.identity && s.identity.model) bits.push(`${s.identity.model} (${s.identity.firmware || "?"})`);
  if (s.identity && s.identity.dpi && s.identity.dpi !== p.dpi) bits.push(`reports ${s.identity.dpi} dpi - check the DPI setting`);
  if (s.error) bits.push(s.error);
  line.replaceChildren(...[statusEl(level, word), bits.length ? el("span", { class: "detail", text: bits.join(" · ") }) : null].filter(Boolean));
  const head = $("#default-status");
  if (p.default && head) head.replaceChildren(statusEl(level, word));
}

// form.id / form.name are the <form>'s own attributes, so look inputs up explicitly
const field = name => $("#printer-form").elements.namedItem(name);
// DPI, loaded labels and media are SegmentedControls (radio groups)
const radioValue = name => ($(`#printer-form input[name="${name}"]:checked`) || {}).value || "";
const setRadio = (name, value) =>
  $$(`#printer-form input[name="${name}"]`).forEach(r => { r.checked = r.value === String(value); });

function openPrinterDialog(p) {
  const f = $("#printer-form");
  f.reset();
  $("#printer-error").hidden = true;
  $("#pd-sizes").replaceChildren(...state.info.sizes.flatMap(s => [
    el("input", { type: "radio", name: "label_size", id: `pd-size-${s.id}`, value: s.id }),
    el("label", { for: `pd-size-${s.id}`, title: s.description, text: s.id }),
  ]));
  $("#printer-dialog-title").textContent = p ? `Edit ${p.name}` : "Add printer";
  f.dataset.editing = p ? p.id : "";
  const v = p || { name: "", id: state.printers.length ? "" : "zebra", uri: "", dpi: 300, label_size: "4x6", media: "direct", darkness: 22, speed: 2, default: !state.printers.length };
  for (const k of ["name", "id", "uri", "darkness", "speed"]) field(k).value = v[k];
  for (const k of ["dpi", "label_size", "media"]) setRadio(k, v[k]);
  field("default").checked = !!v.default;
  $("#darkness-out").textContent = v.darkness;
  $("#printer-dialog").showModal();
}

async function savePrinter(ev) {
  ev.preventDefault();
  const f = $("#printer-form");
  const body = {
    name: field("name").value.trim(), id: field("id").value.trim(), uri: field("uri").value.trim(),
    dpi: parseInt(radioValue("dpi"), 10), label_size: radioValue("label_size"), media: radioValue("media"),
    darkness: parseInt(field("darkness").value, 10), speed: parseInt(field("speed").value, 10),
    default: field("default").checked,
  };
  const editing = f.dataset.editing;
  try {
    await api(editing ? `printers/${editing}` : "printers", { method: editing ? "PATCH" : "POST", json: body });
    $("#printer-dialog").close();
    toast(`Saved ${body.name}.`, "ok");
    await loadPrinters();
  } catch (e) {
    $("#printer-error .msg").textContent = e.message;
    $("#printer-error").hidden = false;
  }
}

/* --------------------------------------------------------------- jobs */

// job status -> Status; in-progress states are neutral words
const JOB_STATES = { done: ["normal", "Done"], error: ["alarm", "Error"] };

let jobsTimer = null;
let jobsLoading = false;
async function refreshJobs() {
  clearTimeout(jobsTimer);
  if (jobsLoading) return;           // one poll loop, however often this is called
  jobsLoading = true;
  const rows = $("#job-rows");
  try {
    const jobs = await api("jobs?limit=50");
    rows.replaceChildren(...(jobs.length ? jobs.map(j => el("tr", {},
      el("td", { class: "data", text: new Date(j.created).toLocaleString() }),
      el("td", {}, el("span", { class: "strong", text: j.title || j.label || j.kind }), el("span", { class: "sub", text: j.source })),
      el("td", { text: j.printer }),
      el("td", { class: "data", text: j.size || "" }),
      el("td", {}, statusEl(...(JOB_STATES[j.status] || [null, j.status]))),
      el("td", { class: j.error ? "" : "data muted", text: j.error || (j.bytes ? `${Math.round(j.bytes / 1024)} KiB` : "") }),
    )) : [el("tr", {}, el("td", { colspan: 6, class: "empty", text: "No jobs yet." }))]));
  } catch (e) { /* keep last view */ } finally { jobsLoading = false; }
  clearTimeout(jobsTimer);
  if ($("#view-jobs").classList.contains("active")) jobsTimer = setTimeout(refreshJobs, 3000);
}

/* ---------------------------------------------------------------- zpl */

async function zplPreview() {
  const p = state.printers.find(x => x.id === $("#zpl-printer").value);
  const q = p ? `?size=${p.label_size}&dpi=${p.dpi}` : "";
  const res = await api(`zpl/preview${q}`, { method: "POST", body: $("#zpl-text").value, raw: true });
  const url = URL.createObjectURL(await res.blob());
  $("#zpl-preview").replaceChildren(el("img", { src: url, alt: "ZPL preview" }));
}

async function zplSend() {
  const id = $("#zpl-printer").value;
  if (!id) throw new Error("Add a printer first.");
  const job = await api(`printers/${id}/raw`, { method: "POST", body: $("#zpl-text").value });
  toast(`Sent raw ZPL to ${job.printer}.`);
  followJob(job.id);
}

/* ----------------------------------------------------------- settings */

function renderSettings() {
  const s = state.settings, i = state.info;
  $("#set-tz").value = s.timezone || "";
  $("#set-tz-effective").textContent = `In effect: ${s.effective_timezone}`;
  $("#about").replaceChildren(
    el("dt", { text: "Version" }), el("dd", { text: i.version }),
    el("dt", { text: "Labels" }), el("dd", { text: i.labels.join(", ") }),
    el("dt", { text: "Plugins" }), el("dd", { text: i.plugins.length ? i.plugins.join(", ") : "none" }),
    el("dt", { text: "Integrations" }), el("dd", { text: i.integrations.length ? i.integrations.join(", ") : "none (set MQTT_HOST for Home Assistant)" }),
    el("dt", { text: "API auth" }), el("dd", { text: i.auth ? "token required" : "open" }));
  try {
    const zones = Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : [];
    $("#tz-list").replaceChildren(...zones.map(z => el("option", { value: z })));
  } catch { /* old browser */ }
}

async function saveSettings(ev) {
  ev.preventDefault();
  await busy(ev.submitter || $("#settings-form button"), async () => {
    state.settings = await api("settings", {
      method: "PATCH", json: { default_printer: $("#set-default").value || null, timezone: $("#set-tz").value.trim() },
    });
    toast("Settings saved.", "ok");
    await loadPrinters();
    renderSettings();
  });
}

// Theme: System (no data-theme, follows the device), Paper or Night. Per browser.
function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === "light" || theme === "dark") root.dataset.theme = theme;
  else delete root.dataset.theme;
  try {
    if (theme === "light" || theme === "dark") localStorage.setItem("zeprint-theme", theme);
    else localStorage.removeItem("zeprint-theme");
  } catch { /* storage blocked: the choice lasts for this page only */ }
}

function initTheme() {
  const current = document.documentElement.dataset.theme || "system";
  ($(`#theme-${current}`) || $("#theme-system")).checked = true;
  $$('input[name="theme"]').forEach(r => r.addEventListener("change", () => applyTheme(r.value)));
}

/* ------------------------------------------------------------- boot */

async function loadPrinters() {
  state.printers = await api("printers");
  renderPrinters();
  renderSizes();
}

async function loadLabels() {
  state.labels = await api("labels");
  $("#label-list").replaceChildren(...state.labels.map(l => el("button", {
    type: "button", class: "label-item", "data-id": l.id, onclick: () => selectLabel(l.id),
  }, icon(LABEL_ICONS[l.id] || "file"),
  el("span", {}, el("strong", { text: l.name }), el("span", { class: "data", text: l.sizes.join(" · ") })))));
  let last = null;
  try { last = localStorage.getItem("zeprint-label"); } catch { /* ignore */ }
  selectLabel(last && state.labels.some(l => l.id === last) ? last : (state.labels.find(l => l.id !== "test") || state.labels[0]).id);
}

async function boot() {
  window.addEventListener("hashchange", () => show(viewFromHash()));
  $("#nav-toggle").addEventListener("click", () => setNav($("#nav-toggle").getAttribute("aria-expanded") !== "true"));
  document.addEventListener("click", ev => {
    if (!ev.target.closest("#app-nav, #nav-toggle")) setNav(false);
  });
  document.addEventListener("keydown", ev => {
    if (ev.key === "Escape" && $("#app-nav").classList.contains("open")) { setNav(false); $("#nav-toggle").focus(); }
  });
  $$("[data-close]").forEach(b => b.addEventListener("click", () => b.closest("dialog").close()));

  $("#label-form").addEventListener("submit", ev => { ev.preventDefault(); busy($("#btn-print"), printLabel); });
  $("#btn-preview").addEventListener("click", ev => busy(ev.currentTarget, previewLabel));
  $("#btn-reset").addEventListener("click", () => {
    const props = state.current.schema.properties || {};
    renderParams(Object.fromEntries(Object.entries(props).map(([k, p]) => [k, p.default])));
  });
  $("#btn-save-defaults").addEventListener("click", ev => busy(ev.currentTarget, async () => {
    const params = Object.fromEntries(Object.entries(collectParams()).filter(([, v]) => v !== null));
    await api(`labels/${state.current.id}/defaults`, { method: "PUT", json: params });
    toast(`Saved defaults for ${state.current.name}.`, "ok");
    const id = state.current.id;
    await loadLabels();
    selectLabel(id);
  }));
  $("#lf-printer").addEventListener("change", () => { state.size = null; renderSizes(); });
  $("#btn-add-printer").addEventListener("click", () => openPrinterDialog(null));
  $("#printer-form").addEventListener("submit", savePrinter);
  field("darkness").addEventListener("input", e => { $("#darkness-out").textContent = e.target.value; });
  $("#btn-zpl-preview").addEventListener("click", ev => busy(ev.currentTarget, zplPreview));
  $("#btn-zpl-send").addEventListener("click", ev => busy(ev.currentTarget, zplSend));
  $("#settings-form").addEventListener("submit", saveSettings);
  $("#token-form").addEventListener("submit", ev => { ev.preventDefault(); setToken($("#token-input").value.trim()); toast("Token saved.", "ok"); });
  initTheme();
  show(viewFromHash());

  try {
    state.info = await api("info");
    state.settings = await api("settings");
    await loadPrinters();
    await loadLabels();
    renderSettings();
    const def = state.printers.find(p => p.default);
    if (def) checkStatus(def, el("p")).catch(() => {});
  } catch (e) {
    toast(`Could not load: ${e.message}`, "bad");
  }
}

boot();
