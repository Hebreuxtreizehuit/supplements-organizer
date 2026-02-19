/* Supplements Organizer (offline PWA)
   - Supplements library with photo, notes, tags
   - Daily planner with time slots
   - Rule-based “take together” checker (user-defined, non-medical)
   - Export / Import JSON backups
*/

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const STORE_KEY = "supporg.v1";

const state = loadState();

function uid(prefix="id"){
  return `${prefix}_${Math.random().toString(16).slice(2)}_${Date.now().toString(16)}`;
}

function todayISO(){
  const d = new Date();
  const pad = (n)=>String(n).padStart(2,"0");
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
}

function loadState(){
  const raw = localStorage.getItem(STORE_KEY);
  if(raw){
    try { return JSON.parse(raw); } catch(e){}
  }
  return {
    supplements: [], // {id,name,dose,form,notes,tags[],photoDataUrl, defaultSlot, freq}
    slots: [
      {id: uid("slot"), name:"Morning"},
      {id: uid("slot"), name:"Midday"},
      {id: uid("slot"), name:"Evening"},
      {id: uid("slot"), name:"Bedtime"},
    ],
    plans: {
      // dateISO: { slotId: [suppId,...] }
    },
    rules: [
      // {id,aId,bId,type,text,createdAt}
    ]
  };
}

function saveState(){
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
}

function ensurePlan(dateISO){
  if(!state.plans[dateISO]) state.plans[dateISO] = {};
  for(const s of state.slots){
    if(!state.plans[dateISO][s.id]) state.plans[dateISO][s.id] = [];
  }
}

let currentDate = todayISO();
let selectedSlotId = null;
let editingSuppId = null;
let deferredPrompt = null;

// ---- Network badge + install
function refreshNetBadge(){
  const badge = $("#netBadge");
  const on = navigator.onLine;
  badge.textContent = on ? "Online" : "Offline";
  badge.style.borderColor = on ? "rgba(53,208,127,.45)" : "rgba(159,176,194,.35)";
}

window.addEventListener("online", refreshNetBadge);
window.addEventListener("offline", refreshNetBadge);

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  $("#installBtn").classList.remove("hidden");
});

$("#installBtn").addEventListener("click", async () => {
  if(!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice;
  deferredPrompt = null;
  $("#installBtn").classList.add("hidden");
});

// ---- Tabs
$$(".tab").forEach(btn=>{
  btn.addEventListener("click", ()=>{
    $$(".tab").forEach(b=>b.classList.remove("active"));
    $$(".tabPane").forEach(p=>p.classList.remove("active"));
    btn.classList.add("active");
    $(`#tab-${btn.dataset.tab}`).classList.add("active");
  });
});

// ---- Date picker
$("#datePick").value = currentDate;
$("#datePick").addEventListener("change", (e)=>{
  currentDate = e.target.value || todayISO();
  ensurePlan(currentDate);
  selectedSlotId = null;
  renderAll();
});

// ---- Print
$("#printBtn").addEventListener("click", ()=> window.print());

// ---- Export / Import
$("#exportBtn").addEventListener("click", ()=>{
  const blob = new Blob([JSON.stringify(state, null, 2)], {type:"application/json"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `supplements-organizer-backup_${todayISO()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

$("#importInput").addEventListener("change", async (e)=>{
  const file = e.target.files?.[0];
  if(!file) return;
  try{
    const text = await file.text();
    const obj = JSON.parse(text);

    // light validation
    if(!obj || !Array.isArray(obj.supplements) || !Array.isArray(obj.slots) || !obj.plans || !Array.isArray(obj.rules)){
      alert("That file doesn't look like a valid backup for this app.");
      e.target.value = "";
      return;
    }

    // replace state in-place
    state.supplements = obj.supplements;
    state.slots = obj.slots;
    state.plans = obj.plans;
    state.rules = obj.rules;

    ensurePlan(currentDate);
    saveState();
    renderAll();
    alert("Import complete.");
  }catch(err){
    alert("Import failed. Make sure you selected a valid JSON backup.");
  }finally{
    e.target.value = "";
  }
});

// ---- Supplements list search + add
$("#search").addEventListener("input", renderSuppList);
$("#newBtn").addEventListener("click", ()=> openModal(null));

// ---- Slots
$("#addSlotBtn").addEventListener("click", ()=>{
  const name = prompt("Name of the new time slot (e.g., After School):");
  if(!name) return;
  state.slots.push({id: uid("slot"), name: name.trim()});
  ensurePlan(currentDate);
  saveState();
  renderAll();
});

function slotName(id){
  return state.slots.find(s=>s.id===id)?.name || "Slot";
}

function suppById(id){
  return state.supplements.find(s=>s.id===id) || null;
}

function renderSlots(){
  ensurePlan(currentDate);
  const box = $("#slotsList");
  box.innerHTML = "";

  for(const s of state.slots){
    const count = state.plans[currentDate][s.id]?.length || 0;
    const el = document.createElement("div");
    el.className = "item";
    el.innerHTML = `
      <div>
        <strong>${escapeHTML(s.name)}</strong>
        <div class="meta">${count} item(s)</div>
      </div>
      <div class="right">
        <button class="btnSmall" data-act="select">Open</button>
        <button class="btnSmall" data-act="rename">Rename</button>
        <button class="btnSmall dangerBtn" data-act="delete">Delete</button>
      </div>
    `;

    el.querySelector('[data-act="select"]').addEventListener("click", ()=>{
      selectedSlotId = s.id;
      renderSlotDetails();
    });

    el.querySelector('[data-act="rename"]').addEventListener("click", ()=>{
      const name = prompt("Rename slot:", s.name);
      if(!name) return;
      s.name = name.trim();
      saveState();
      renderSlots();
      if(selectedSlotId===s.id) renderSlotDetails();
    });

    el.querySelector('[data-act="delete"]').addEventListener("click", ()=>{
      if(!confirm(`Delete slot "${s.name}"? (Items inside will be removed from daily plans, but supplements remain.)`)) return;

      // remove slot
      state.slots = state.slots.filter(x=>x.id!==s.id);

      // remove from all date plans
      for(const d of Object.keys(state.plans)){
        if(state.plans[d] && state.plans[d][s.id]) delete state.plans[d][s.id];
      }

      if(selectedSlotId===s.id) selectedSlotId = null;
      ensurePlan(currentDate);
      saveState();
      renderAll();
    });

    box.appendChild(el);
  }
}

function renderSlotDetails(){
  const meta = $("#slotMeta");
  const panel = $("#slotDetails");

  if(!selectedSlotId){
    meta.textContent = "Select a slot";
    panel.classList.add("empty");
    panel.innerHTML = `<div class="muted">Choose a slot on the left to add supplements into it.</div>`;
    return;
  }

  panel.classList.remove("empty");
  meta.textContent = `${slotName(selectedSlotId)} • ${currentDate}`;

  ensurePlan(currentDate);
  const chosenIds = state.plans[currentDate][selectedSlotId] || [];

  const available = state.supplements.slice().sort((a,b)=>a.name.localeCompare(b.name));

  panel.innerHTML = `
    <div class="formRow">
      <label class="label">Add supplement to this slot</label>
      <select id="slotAddSelect" class="input"></select>
    </div>
    <div class="row gap">
      <button id="slotAddBtn" class="btnSmall">Add</button>
      <button id="slotClearBtn" class="ghost btnSmall">Clear Slot</button>
    </div>
    <div class="divider"></div>
    <div id="slotItems" class="list"></div>
  `;

  const sel = panel.querySelector("#slotAddSelect");
  sel.innerHTML = `<option value="">— choose —</option>` + available.map(s=>`<option value="${s.id}">${escapeHTML(s.name)}</option>`).join("");

  panel.querySelector("#slotAddBtn").addEventListener("click", ()=>{
    const id = sel.value;
    if(!id) return;
    ensurePlan(currentDate);
    const arr = state.plans[currentDate][selectedSlotId];
    if(!arr.includes(id)) arr.push(id);
    saveState();
    renderSlots();
    renderSlotDetails();
  });

  panel.querySelector("#slotClearBtn").addEventListener("click", ()=>{
    if(!confirm("Clear all items from this slot for this date?")) return;
    ensurePlan(currentDate);
    state.plans[currentDate][selectedSlotId] = [];
    saveState();
    renderSlots();
    renderSlotDetails();
  });

  const itemsBox = panel.querySelector("#slotItems");
  if(chosenIds.length===0){
    itemsBox.innerHTML = `<div class="muted">No supplements added to this slot yet.</div>`;
    return;
  }

  for(const id of chosenIds){
    const s = suppById(id);
    if(!s) continue;

    const el = document.createElement("div");
    el.className = "item";
    el.innerHTML = `
      <div>
        <strong>${escapeHTML(s.name)}</strong>
        <div class="meta">${escapeHTML([s.dose, s.form].filter(Boolean).join(" • "))}</div>
      </div>
      <div class="right">
        <button class="btnSmall" data-act="edit">Edit</button>
        <button class="btnSmall dangerBtn" data-act="remove">Remove</button>
      </div>
    `;

    el.querySelector('[data-act="edit"]').addEventListener("click", ()=> openModal(s.id));
    el.querySelector('[data-act="remove"]').addEventListener("click", ()=>{
      ensurePlan(currentDate);
      state.plans[currentDate][selectedSlotId] = state.plans[currentDate][selectedSlotId].filter(x=>x!==id);
      saveState();
      renderSlots();
      renderSlotDetails();
    });

    itemsBox.appendChild(el);
  }
}

// ---- Supplements library
function renderSuppList(){
  const q = ($("#search").value || "").trim().toLowerCase();
  const box = $("#suppList");
  box.innerHTML = "";

  const list = state.supplements
    .filter(s=>{
      if(!q) return true;
      const hay = [s.name,s.dose,s.form,(s.notes||""),(s.tags||[]).join(",")].join(" ").toLowerCase();
      return hay.includes(q);
    })
    .sort((a,b)=>a.name.localeCompare(b.name));

  if(list.length===0){
    box.innerHTML = `<div class="muted">No supplements found. Click “+ Add” to create one.</div>`;
    renderRulePickers();
    renderCheckPicker();
    return;
  }

  for(const s of list){
    const card = document.createElement("div");
    card.className = "suppCard";

    const initials = (s.name || "?").split(/\s+/).slice(0,2).map(x=>x[0]?.toUpperCase()||"").join("");
    card.innerHTML = `
      <div class="thumb">${s.photoDataUrl ? `<img alt="" src="${s.photoDataUrl}">` : escapeHTML(initials)}</div>
      <div>
        <div class="suppTitle">${escapeHTML(s.name)}</div>
        <div class="suppSub">${escapeHTML([s.dose, s.form].filter(Boolean).join(" • "))}</div>
        <div class="tagline">${escapeHTML(renderTagsLine(s))}</div>
      </div>
      <div class="suppActions">
        <button class="btnSmall" data-act="addToDefault">Add to Slot</button>
        <button class="btnSmall" data-act="edit">Edit</button>
      </div>
    `;

    card.querySelector('[data-act="edit"]').addEventListener("click", ()=> openModal(s.id));

    card.querySelector('[data-act="addToDefault"]').addEventListener("click", ()=>{
      const slot = state.slots.find(x=>x.name===s.defaultSlot) || state.slots[0];
      if(!slot){ alert("Create a slot first."); return; }
      ensurePlan(currentDate);
      const arr = state.plans[currentDate][slot.id];
      if(!arr.includes(s.id)) arr.push(s.id);
      saveState();
      renderSlots();
      if(selectedSlotId===slot.id) renderSlotDetails();
      alert(`Added to ${slot.name} for ${currentDate}.`);
    });

    box.appendChild(card);
  }

  renderRulePickers();
  renderCheckPicker();
}

function renderTagsLine(s){
  const parts = [];
  if(s.defaultSlot) parts.push(`Default: ${s.defaultSlot}`);
  if(s.freq) parts.push(`Freq: ${s.freq}`);
  if((s.tags||[]).length) parts.push(`Tags: ${(s.tags||[]).join(", ")}`);
  return parts.length ? parts.join(" • ") : "—";
}

// ---- Modal add/edit supplement
const modal = $("#modal");
$("#closeModal").addEventListener("click", closeModal);
$("#cancelBtn").addEventListener("click", closeModal);

$("#m_photo").addEventListener("change", async (e)=>{
  const file = e.target.files?.[0];
  if(!file) return;
  const dataUrl = await fileToDataURL(file);
  $("#m_preview").src = dataUrl;
  $("#m_preview").classList.remove("hidden");
  $("#m_previewEmpty").classList.add("hidden");
  $("#m_preview").dataset.dataUrl = dataUrl;
});

$("#saveBtn").addEventListener("click", saveModal);
$("#deleteBtn").addEventListener("click", deleteModal);

function openModal(suppId){
  editingSuppId = suppId;
  const isEdit = !!suppId;
  $("#modalTitle").textContent = isEdit ? "Edit Supplement" : "Add Supplement";
  $("#deleteBtn").classList.toggle("hidden", !isEdit);

  const s = isEdit ? suppById(suppId) : null;

  $("#m_name").value = s?.name || "";
  $("#m_dose").value = s?.dose || "";
  $("#m_form").value = s?.form || "";
  $("#m_notes").value = s?.notes || "";
  $("#m_tags").value = (s?.tags || []).join(", ");
  $("#m_defaultSlot").value = s?.defaultSlot || "";
  $("#m_freq").value = s?.freq || "daily";

  $("#m_photo").value = "";

  if(s?.photoDataUrl){
    $("#m_preview").src = s.photoDataUrl;
    $("#m_preview").classList.remove("hidden");
    $("#m_previewEmpty").classList.add("hidden");
    $("#m_preview").dataset.dataUrl = s.photoDataUrl;
  }else{
    $("#m_preview").classList.add("hidden");
    $("#m_previewEmpty").classList.remove("hidden");
    $("#m_preview").dataset.dataUrl = "";
  }

  modal.classList.remove("hidden");
}

function closeModal(){
  modal.classList.add("hidden");
  editingSuppId = null;
}

function saveModal(){
  const name = $("#m_name").value.trim();
  if(!name){
    alert("Name is required.");
    return;
  }

  const obj = {
    id: editingSuppId || uid("supp"),
    name,
    dose: $("#m_dose").value.trim(),
    form: $("#m_form").value.trim(),
    notes: $("#m_notes").value.trim(),
    tags: ($("#m_tags").value || "")
      .split(",")
      .map(x=>x.trim())
      .filter(Boolean),
    photoDataUrl: $("#m_preview").dataset.dataUrl || "",
    defaultSlot: $("#m_defaultSlot").value || "",
    freq: $("#m_freq").value || "daily"
  };

  if(editingSuppId){
    const idx = state.supplements.findIndex(x=>x.id===editingSuppId);
    if(idx>=0) state.supplements[idx] = obj;
  }else{
    state.supplements.push(obj);
    // optional: auto-add to today's plan if default slot is set
    if(obj.defaultSlot){
      const slot = state.slots.find(x=>x.name===obj.defaultSlot);
      if(slot){
        ensurePlan(currentDate);
        const arr = state.plans[currentDate][slot.id];
        if(!arr.includes(obj.id)) arr.push(obj.id);
      }
    }
  }

  saveState();
  closeModal();
  renderAll();
}

function deleteModal(){
  if(!editingSuppId) return;
  const s = suppById(editingSuppId);
  if(!s) return;
  if(!confirm(`Delete "${s.name}"?`)) return;

  // remove supplement
  state.supplements = state.supplements.filter(x=>x.id!==editingSuppId);

  // remove from all plans
  for(const d of Object.keys(state.plans)){
    for(const slotId of Object.keys(state.plans[d] || {})){
      state.plans[d][slotId] = (state.plans[d][slotId] || []).filter(x=>x!==editingSuppId);
    }
  }

  // remove any rules involving it
  state.rules = state.rules.filter(r => r.aId!==editingSuppId && r.bId!==editingSuppId);

  saveState();
  closeModal();
  renderAll();
}

// ---- Rules
function renderRulePickers(){
  const a = $("#ruleA");
  const b = $("#ruleB");
  if(!a || !b) return;

  const opts = state.supplements.slice().sort((x,y)=>x.name.localeCompare(y.name))
    .map(s=>`<option value="${s.id}">${escapeHTML(s.name)}</option>`).join("");

  a.innerHTML = `<option value="">— choose —</option>` + opts;
  b.innerHTML = `<option value="">— choose —</option>` + opts;
}

$("#addRuleBtn").addEventListener("click", ()=>{
  const aId = $("#ruleA").value;
  const bId = $("#ruleB").value;
  const type = $("#ruleType").value;
  const text = $("#ruleText").value.trim();

  if(!aId || !bId){
    alert("Pick both supplements.");
    return;
  }
  if(aId === bId){
    alert("Pick two different supplements.");
    return;
  }
  if(!text){
    alert("Add details (e.g., spacing time or note).");
    return;
  }

  // normalize pair order so A-B and B-A are the same
  const [x,y] = aId < bId ? [aId,bId] : [bId,aId];

  state.rules.push({
    id: uid("rule"),
    aId: x,
    bId: y,
    type,
    text,
    createdAt: Date.now()
  });

  $("#ruleText").value = "";
  saveState();
  renderRulesList();
  renderCheckResults(); // update if currently selected
});

$("#clearRulesBtn").addEventListener("click", ()=>{
  if(!confirm("Delete ALL rules?")) return;
  state.rules = [];
  saveState();
  renderRulesList();
  renderCheckResults();
});

function renderRulesList(){
  const box = $("#rulesList");
  if(!box) return;
  box.innerHTML = "";

  const list = state.rules.slice().sort((a,b)=>b.createdAt-a.createdAt);
  if(list.length===0){
    box.innerHTML = `<div class="muted">No rules saved yet.</div>`;
    return;
  }

  for(const r of list){
    const A = suppById(r.aId)?.name || "Unknown";
    const B = suppById(r.bId)?.name || "Unknown";
    const label = r.type === "avoid" ? "Do not combine" : (r.type === "space" ? "Space apart" : "Note");

    const el = document.createElement("div");
    el.className = "item";
    el.innerHTML = `
      <div>
        <strong>${escapeHTML(A)} ↔ ${escapeHTML(B)}</strong>
        <div class="meta">${escapeHTML(label)} • ${escapeHTML(r.text)}</div>
      </div>
      <div class="right">
        <button class="btnSmall dangerBtn">Delete</button>
      </div>
    `;

    el.querySelector("button").addEventListener("click", ()=>{
      state.rules = state.rules.filter(x=>x.id!==r.id);
      saveState();
      renderRulesList();
      renderCheckResults();
    });

    box.appendChild(el);
  }
}

// ---- Checker
let checkSelected = new Set();

$("#clearCheckBtn").addEventListener("click", ()=>{
  checkSelected = new Set();
  renderCheckPicker();
  renderCheckResults();
});

function renderCheckPicker(){
  const box = $("#checkPicker");
  if(!box) return;
  box.innerHTML = "";

  const list = state.supplements.slice().sort((a,b)=>a.name.localeCompare(b.name));
  if(list.length===0){
    box.innerHTML = `<div class="muted">Add supplements first, then you can check rules.</div>`;
    return;
  }

  for(const s of list){
    const pill = document.createElement("div");
    pill.className = "pill" + (checkSelected.has(s.id) ? " on" : "");
    pill.textContent = s.name;
    pill.addEventListener("click", ()=>{
      if(checkSelected.has(s.id)) checkSelected.delete(s.id);
      else checkSelected.add(s.id);
      renderCheckPicker();
      renderCheckResults();
    });
    box.appendChild(pill);
  }
}

function pairKey(aId,bId){
  const [x,y] = aId < bId ? [aId,bId] : [bId,aId];
  return `${x}__${y}`;
}

function renderCheckResults(){
  const box = $("#checkResults");
  if(!box) return;

  const ids = Array.from(checkSelected);
  if(ids.length < 2){
    box.classList.add("muted");
    box.innerHTML = `Select at least <strong>two</strong> supplements to see rule-based notes.`;
    return;
  }

  const found = [];
  for(let i=0;i<ids.length;i++){
    for(let j=i+1;j<ids.length;j++){
      const aId = ids[i], bId = ids[j];
      const [x,y] = aId < bId ? [aId,bId] : [bId,aId];
      const rule = state.rules.filter(r => r.aId===x && r.bId===y);
      if(rule.length){
        for(const r of rule) found.push(r);
      }
    }
  }

  if(found.length===0){
    box.classList.add("muted");
    box.innerHTML = `
      <div><strong>No saved rules matched</strong> for this selection.</div>
      <div class="small muted">If you have pharmacist/doctor guidance, add it under the Rules tab.</div>
    `;
    return;
  }

  box.classList.remove("muted");
  const lines = found
    .sort((a,b)=> (a.type>b.type?1:-1))
    .map(r=>{
      const A = suppById(r.aId)?.name || "Unknown";
      const B = suppById(r.bId)?.name || "Unknown";
      const badge = r.type==="avoid" ? "⛔ Do not combine" : (r.type==="space" ? "⏱ Space apart" : "📝 Note");
      return `<li><strong>${escapeHTML(A)} ↔ ${escapeHTML(B)}</strong>: ${escapeHTML(badge)} — ${escapeHTML(r.text)}</li>`;
    }).join("");

  box.innerHTML = `<ul style="margin:0; padding-left:18px">${lines}</ul>`;
}

// ---- Utils
function escapeHTML(str){
  return String(str ?? "")
    .replaceAll("&","&amp;")
    .replaceAll("<","&lt;")
    .replaceAll(">","&gt;")
    .replaceAll('"',"&quot;")
    .replaceAll("'","&#039;");
}

function fileToDataURL(file){
  return new Promise((resolve,reject)=>{
    const r = new FileReader();
    r.onload = ()=>resolve(String(r.result));
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

function renderAll(){
  refreshNetBadge();
  ensurePlan(currentDate);
  renderSlots();
  renderSlotDetails();
  renderSuppList();
  renderRulesList();
  renderCheckPicker();
  renderCheckResults();
}

function init(){
  refreshNetBadge();
  ensurePlan(currentDate);
  renderAll();
  registerSW();
}

async function registerSW(){
  if(!("serviceWorker" in navigator)) return;
  try{
    await navigator.serviceWorker.register("./sw.js");
  }catch(e){
    // silent
  }
}

init();
