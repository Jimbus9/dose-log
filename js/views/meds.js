/* The Meds tab: what is being taken, when, and why - and whether a GP or pharmacist has confirmed it. */

import {state, MED_SLOTS, MED_STATUS, MED_CONFIRMED} from "../state.js";
import {esc, today} from "../util.js";
import {isAdmin, memberName, dateLabel} from "../selectors.js";

const current = m => m.status === "taking" || m.status === "reducing";
const needsCheck = m => !m.confirmed_by || m.status === "paperwork_only";

export function medsView(){
  if (!state.loaded) return `<div class="empty">Loading…</div>`;
  const tabs = `<div class="seg med-seg" role="group" aria-label="Meds view">
      <button type="button" data-act="med-tab-list" aria-pressed="${state.medTab === "list"}">Medicines</button>
      <button type="button" data-act="med-tab-log" aria-pressed="${state.medTab === "log"}">Change log</button>
    </div>`;
  return `<div class="screen">
      <div><h1>Medicines</h1><p class="date">Every medicine, when it's taken, and why. Nothing counts as confirmed until a GP or pharmacist has said so.</p></div>
      ${tabs}
      ${state.medTab === "log" ? changeLogView() : listView()}
    </div>`;
}

/* ---------- The list ---------- */

function listView(){
  if (state.medForm) return medFormView();
  const add = isAdmin() ? `<button class="primary dark" data-act="med-new">+ Add a medicine</button>` : "";
  if (!state.meds.length) return `${add}<div class="empty">No medicines yet.${isAdmin() ? " Add each one from the latest repeat slip, then mark it confirmed once the GP or pharmacist has checked it." : ""}</div>`;

  const flagged = state.meds.filter(m => m.status !== "stopped" && needsCheck(m));
  const flag = flagged.length ? `<div class="flag">${flagged.length} to check with the GP or pharmacist</div>` : "";

  // Group by time of day. A medicine taken twice a day appears in both groups.
  const shown = state.meds.filter(m => m.status !== "stopped" && m.status !== "paperwork_only");
  const groups = Object.entries(MED_SLOTS).map(([slot, label]) => {
    const list = shown.filter(m => (m.slots || []).includes(slot));
    return list.length ? `<section class="day"><h3>${label}</h3><div class="stack">${list.map(medCard).join("")}</div></section>` : "";
  }).join("");
  const noTime = shown.filter(m => !(m.slots || []).length);
  const noTimeGroup = noTime.length ? `<section class="day"><h3>Time not set</h3><div class="stack">${noTime.map(medCard).join("")}</div></section>` : "";

  const paper = state.meds.filter(m => m.status === "paperwork_only");
  const paperGroup = paper.length ? `<section class="day"><h3>On the paperwork, but not taking</h3><div class="stack">${paper.map(medCard).join("")}</div></section>` : "";

  const stopped = state.meds.filter(m => m.status === "stopped");
  const stoppedGroup = !stopped.length ? "" : state.medShowStopped
    ? `<section class="day"><h3>Stopped</h3><div class="stack">${stopped.map(medCard).join("")}</div></section>
       <button class="link" data-act="med-hide-stopped">Hide stopped medicines</button>`
    : `<button class="link" data-act="med-show-stopped">Show stopped medicines (${stopped.length})</button>`;

  return `${add}${flag}${groups}${noTimeGroup}${paperGroup}${stoppedGroup}`;
}

function medCard(m){
  const statusPill = m.status === "taking" ? "" : `<span class="pill${m.status === "reducing" ? "" : " bad"}">${MED_STATUS[m.status]}</span>`;
  const confirm = m.confirmed_by
    ? `<span class="pill ok">Confirmed by ${MED_CONFIRMED[m.confirmed_by]}${m.confirmed_on ? ", " + dateLabel(m.confirmed_on) : ""}</span>`
    : `<span class="pill bad">Not confirmed</span>`;
  const line = (label, text) => text ? `<div class="note-sec"><span class="lab">${label}</span><p>${esc(text)}</p></div>` : "";
  const when = (m.slots || []).map(s => MED_SLOTS[s]).join(", ");
  const started = [m.prescribed_by, m.started_on ? "from " + dateLabel(m.started_on) : ""].filter(Boolean).join(", ");
  let actions = "";
  if (isAdmin()){
    actions = state.confirmMed === m.id
      ? `<span>Remove from the list? (Use "Stopped" instead to keep the history.)</span><button class="link danger" data-rmmed="${m.id}">Yes, remove</button><button class="link" data-act="cancel-med">Keep</button>`
      : `<button class="link" data-editmed="${m.id}">Edit</button><button class="link" data-askmed="${m.id}">Remove</button>`;
  }
  return `<article class="note-card med-card${current(m) ? "" : " is-off"}" id="med-${m.id}">
      <header><strong>${esc(m.name)}${m.strength ? ` <span class="strength">${esc(m.strength)}</span>` : ""}</strong>
        ${m.what_for ? `<span class="for">${esc(m.what_for)}</span>` : `<span class="by">What it's for: not filled in</span>`}</header>
      <div class="pills">${statusPill}${confirm}</div>
      ${line("When", when)}${line("How", m.dose_instructions)}${line("Prescribed", started)}${line("Notes", m.notes)}
      ${actions ? `<div class="acts">${actions}</div>` : ""}
    </article>`;
}

function medFormView(){
  const f = state.medForm;
  const slots = new Set(f.slots || []);
  const opt = (obj, val, empty) => (empty ? `<option value="">${empty}</option>` : "") +
    Object.entries(obj).map(([k, v]) => `<option value="${k}"${k === val ? " selected" : ""}>${v}</option>`).join("");
  const text = (id, label, value, max, placeholder, req) => `<div class="field"><label for="${id}">${label}</label><input class="input" id="${id}" type="text" maxlength="${max}" value="${esc(value || "")}" placeholder="${placeholder}"${req ? " required" : ""}></div>`;
  return `<form class="stack appt-form" id="med-form">
      <h2>${f.id ? "Edit medicine" : "Add a medicine"}</h2>
      <div class="row2">
        ${text("m-name", "Name", f.name, 120, "e.g. Candesartan", true)}
        ${text("m-strength", "Strength", f.strength, 60, "e.g. 8mg")}
      </div>
      ${text("m-for", "What it's for (plain English)", f.what_for, 200, "e.g. Blood pressure")}
      <fieldset class="field slots"><legend>When it's taken</legend>
        ${Object.entries(MED_SLOTS).map(([k, v]) => `<label class="check"><input type="checkbox" name="m-slot" value="${k}"${slots.has(k) ? " checked" : ""}> ${v}</label>`).join("")}
      </fieldset>
      ${text("m-how", "How to take it", f.dose_instructions, 300, "e.g. One tablet. Empty stomach, 30 min before breakfast.")}
      <div class="row2">
        <div class="field"><label for="m-status">Status</label><select class="input" id="m-status">${opt(MED_STATUS, f.status || "taking")}</select></div>
        <div class="field"><label for="m-conf">Confirmed by</label><select class="input" id="m-conf">${opt(MED_CONFIRMED, f.confirmed_by, "Not confirmed")}</select></div>
      </div>
      <div class="field"><label for="m-confon">Date confirmed</label><input class="input" id="m-confon" type="date" value="${esc(f.confirmed_on || "")}"></div>
      <div class="field"><label for="m-start">Started taking it</label><input class="input" id="m-start" type="date" value="${esc(f.started_on || "")}"></div>
      ${text("m-by", "Prescribed by", f.prescribed_by, 120, "e.g. GP, stroke consultant")}
      <div class="field"><label for="m-notes">Notes</label><textarea class="input" id="m-notes" rows="3" maxlength="2000" placeholder="Side effects to watch, anything to remember">${esc(f.notes || "")}</textarea></div>
      <p class="hint">Changes to status, strength, timing or confirmation are added to the change log automatically.</p>
      <p class="err" id="m-err" hidden></p>
      <button class="primary dark" type="submit">${f.id ? "Save changes" : "Add medicine"}</button>
      <button class="link" type="button" data-act="med-cancel">Cancel</button>
    </form>`;
}

/* ---------- The change log ---------- */

function changeLogView(){
  const add = !isAdmin() ? "" : state.changeForm ? changeFormView() : `<button class="secondary" data-act="change-new">+ Add a note to the log</button>`;
  if (!state.medChanges.length) return `${add}<div class="empty">Nothing yet. Every change to a medicine is recorded here, with who made it.</div>`;
  const rows = state.medChanges.map(c => {
    const acts = !isAdmin() ? "" : state.confirmChange === c.id
      ? `<div class="acts"><span>Delete this line?</span><button class="link danger" data-rmchange="${c.id}">Yes, delete</button><button class="link" data-act="cancel-change">Keep</button></div>`
      : `<div class="acts"><button class="link" data-askchange="${c.id}">Delete</button></div>`;
    return `<article class="note-card">
        <header><span class="when">${dateLabel(c.happened_on)}</span><strong>${esc(c.medicine_name)}</strong>
          <span class="by">${[c.source ? "Source: " + esc(c.source) : "", c.written_by ? "By " + esc(memberName(c.written_by)) : ""].filter(Boolean).join(" · ")}</span></header>
        <p class="change-what">${esc(c.what)}</p>${acts}
      </article>`;
  }).join("");
  return `${add}<div class="stack">${rows}</div>`;
}

function changeFormView(){
  const f = state.changeForm;
  const options = state.meds.slice().sort((a, b) => a.name.localeCompare(b.name))
    .map(m => `<option value="${m.id}"${m.id === f.medicine_id ? " selected" : ""}>${esc(m.name)}${m.strength ? " " + esc(m.strength) : ""}</option>`).join("");
  return `<form class="stack appt-form" id="change-form">
      <h2>Add a note to the log</h2>
      <div class="field"><label for="c-med">Medicine</label><select class="input" id="c-med" required><option value="">Choose…</option>${options}</select></div>
      <div class="row2">
        <div class="field"><label for="c-date">Date</label><input class="input" id="c-date" type="date" required value="${esc(f.happened_on || today())}"></div>
        <div class="field"><label for="c-src">Source</label><input class="input" id="c-src" type="text" maxlength="120" value="${esc(f.source || "")}" placeholder="e.g. GP phone call"></div>
      </div>
      <div class="field"><label for="c-what">What happened</label><textarea class="input" id="c-what" rows="3" maxlength="1000" required placeholder="e.g. GP confirmed this stopped at the end of 2025.">${esc(f.what || "")}</textarea></div>
      <p class="err" id="c-err" hidden></p>
      <button class="primary dark" type="submit">Save note</button>
      <button class="link" type="button" data-act="change-cancel">Cancel</button>
    </form>`;
}
