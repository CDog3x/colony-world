// Main menu (v0.9): Continue (the most recent save), New colony, and 3 save slots with portraits, day/season/time and
// when it was saved; Delete asks first. Phone-first, same painted look as the creation screen. Resolves with
// { kind: 'load', slot } or { kind: 'new', slot }.
import { makePawn } from './sprites.js';
import { listSlots, deleteSlot, SLOTS } from './save.js';
import { audio, audioControlsHTML, bindAudioControls } from './audio.js';

const two = n => String(n).padStart(2, '0');
const clock = m => two(Math.floor(m % 1440 / 60)) + ':' + two(Math.floor(m % 60));
function ago(ts) {
  const s = (Date.now() - ts) / 1000, d = new Date(ts), t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (s < 60) return 'Saved just now'; if (s < 3600) return `Saved ${Math.round(s / 60)} min ago`;
  const today = new Date().toDateString() === d.toDateString(); return 'Saved ' + (today ? 'today ' + t : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' + t);
}
export function openMenu() {
  return new Promise(async resolve => {
    const root = document.createElement('div'); root.id = 'menu'; document.body.appendChild(root);
    let slots = await listSlots(), confirm = 0, note = '';
    const pics = new Map(); const pic = c => { const k = JSON.stringify(c.look); if (!pics.has(k)) pics.set(k, makePawn(c.look, 64).portrait); return pics.get(k); };
    const done = r => { root.classList.add('out'); setTimeout(() => root.remove(), 300); resolve(r); };
    bindAudioControls(root);
    function card(s, big) {
      const m = s.meta;
      if (!m) return `<div class="mn-slot empty" data-slot="${s.slot}"><div class="mn-info"><b>Slot ${s.slot}</b><span>Empty</span></div><button class="mn-btn" data-new="${s.slot}">Start a colony here</button></div>`;
      if (confirm === s.slot) return `<div class="mn-slot confirm" data-slot="${s.slot}"><div class="mn-info"><b>Delete ${m.colonists.map(c => c.name.split(' ')[0]).join(', ')}?</b><span>Day ${m.day}. This can't be undone.</span></div><div class="mn-row"><button class="mn-btn" data-keep="1">Keep</button><button class="mn-btn danger" data-del="${s.slot}">Delete</button></div></div>`;
      return `<div class="mn-slot${big ? ' big' : ''}" data-slot="${s.slot}">
        <div class="mn-pics">${m.colonists.map((c, i) => `<canvas width="56" height="56" data-pic="${s.slot}-${i}"></canvas>`).join('')}</div>
        <div class="mn-info"><b>${m.colonists.map(c => c.name.split(' ')[0]).join(', ')}</b><span>Day ${m.day} · ${m.season} · ${clock(m.minute)}</span><em>${ago(m.savedAt)} · slot ${s.slot}</em></div>
        ${big ? '' : `<div class="mn-row"><button class="mn-btn" data-load="${s.slot}">Load</button><button class="mn-btn icon" data-ask="${s.slot}" aria-label="Delete slot ${s.slot}">🗑</button></div>`}</div>`;
    }
    function render() {
      const used = slots.filter(s => s.meta).sort((a, b) => b.meta.savedAt - a.meta.savedAt), last = used[0];
      root.innerHTML = `<div class="mn-head"><b>Colony World</b><span>A quiet clearing by the stream.</span></div>
        <div class="mn-body">
          ${last ? `<button class="mn-continue" data-load="${last.slot}"><span class="mn-go">Continue ▶</span>${card(last, true)}</button>` : ''}
          <button class="mn-new" data-newfirst="1">＋ New colony</button>
          ${note ? `<p class="mn-note">${note}</p>` : ''}
          ${audioControlsHTML()}
          <h4>Saved colonies <small>${used.length} of ${SLOTS}</small></h4>
          <div class="mn-slots">${slots.map(s => card(s)).join('')}</div>
        </div>`;
      root.querySelectorAll('canvas[data-pic]').forEach(cv => { const [sl, i] = cv.dataset.pic.split('-').map(Number), m = slots[sl - 1].meta; const g = cv.getContext('2d'); g.drawImage(pic(m.colonists[i]), 0, 0, 56, 56); });
    }
    root.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
      if (d.load) return done({ kind: 'load', slot: +d.load });
      if (d.new) return done({ kind: 'new', slot: +d.new });
      if (d.newfirst) { const f = slots.find(s => !s.meta); if (f) return done({ kind: 'new', slot: f.slot }); note = `All ${SLOTS} slots hold a colony. Delete one below to start a new colony.`; confirm = 0; return render(); }
      if (d.ask) { confirm = +d.ask; return render(); }
      if (d.keep) { confirm = 0; return render(); }
      if (d.del) { await deleteSlot(+d.del); confirm = 0; note = ''; slots = await listSlots(); return render(); }
    });
    render();
  });
}
