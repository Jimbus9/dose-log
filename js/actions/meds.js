/* Adding, editing and removing medicines, and notes in their change log. Admins only (the database enforces it). */

import {db} from "../client.js";
import {state} from "../state.js";
import {$, banner, errText, today} from "../util.js";
import {render} from "../render.js";
import {loadMeds} from "../data.js";

const notSetUp = e => /medicine/.test(e.message || "") && /exist|schema cache/.test(e.message || "");

function showErr(id, error){
  const el = $(id);
  el.hidden = false;
  el.textContent = notSetUp(error) ? "The Meds tab isn't set up yet. Run supabase/15-medicines.sql in Supabase."
    : /row-level security|permission/i.test(error.message || "") ? "Only an admin can change the medicines list."
    : "Couldn't save: " + errText(error);
}

function openForm(initial){
  state.medForm = initial;
  state.confirmMed = null;
  state.medTab = "list";
  render();
  setTimeout(() => { $("#med-form")?.scrollIntoView({block: "start"}); $("#m-name")?.focus({preventScroll: true}); }, 50);
}

export const newMed = () => openForm({status: "taking", slots: []});

export function editMed(id){
  const m = state.meds.find(x => x.id === id);
  if (m) openForm({...m});
}

export async function saveMed(){
  const val = id => $(id).value.trim();
  const row = {
    name: val("#m-name"),
    strength: val("#m-strength") || null,
    what_for: val("#m-for") || null,
    slots: [...document.querySelectorAll('input[name="m-slot"]:checked')].map(x => x.value),
    dose_instructions: val("#m-how") || null,
    status: $("#m-status").value,
    confirmed_by: $("#m-conf").value || null,
    confirmed_on: $("#m-confon").value || null,
    started_on: $("#m-start").value || null,
    prescribed_by: val("#m-by") || null,
    notes: val("#m-notes") || null
  };
  const err = $("#m-err");
  if (!row.name){ err.hidden = false; err.textContent = "Add the medicine's name."; return; }
  if (row.confirmed_by && !row.confirmed_on) row.confirmed_on = today();
  if (!row.confirmed_by) row.confirmed_on = null;

  const id = state.medForm.id;
  const {data, error} = id
    ? await db.from("medicines").update(row).eq("id", id).select().single()
    : await db.from("medicines").insert(row).select().single();
  if (error) return showErr("#m-err", error);
  state.medForm = null;
  await loadMeds();
  render();
  const shownId = id || data?.id;
  if (shownId) setTimeout(() => $("#med-" + shownId)?.scrollIntoView({block: "center"}), 50);
}

export async function removeMed(id){
  state.confirmMed = null;
  state.meds = state.meds.filter(m => m.id !== id);
  render();
  const {error} = await db.from("medicines").delete().eq("id", id);
  if (error) banner("Couldn't remove the medicine.");
  await loadMeds();
  render();
}

/* ---------- Change log ---------- */

export function newChange(){
  state.changeForm = {happened_on: today()};
  state.confirmChange = null;
  render();
  setTimeout(() => $("#c-med")?.focus(), 50);
}

export async function saveChange(){
  const medId = $("#c-med").value;
  const m = state.meds.find(x => x.id === medId);
  const row = {
    medicine_id: medId || null,
    medicine_name: m ? m.name + (m.strength ? " " + m.strength : "") : "",
    happened_on: $("#c-date").value,
    source: $("#c-src").value.trim() || null,
    what: $("#c-what").value.trim()
  };
  const err = $("#c-err");
  if (!m || !row.what || !row.happened_on){ err.hidden = false; err.textContent = "Choose the medicine, the date, and what happened."; return; }
  const {error} = await db.from("medicine_changes").insert(row);
  if (error) return showErr("#c-err", error);
  state.changeForm = null;
  await loadMeds();
  render();
}

export async function removeChange(id){
  state.confirmChange = null;
  state.medChanges = state.medChanges.filter(c => c.id !== id);
  render();
  const {error} = await db.from("medicine_changes").delete().eq("id", id);
  if (error){ banner("Couldn't delete that line."); await loadMeds(); render(); }
}
