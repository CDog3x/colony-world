// Character creation (v0.8). Phone-first overlay shown before the game when the URL has ?create (or from the in-game
// "Colony" button). Three colonists: name (+ random), race, look, up to 2 traits, and 8 skill points (spec §8:
// max 4 per skill, race free level on top, Humans get a 9th point, traits cost points). Live painted preview.
// "Start" saves to localStorage and resolves; main.js then boots the sim with these colonists. No sim randomness here.
import { makePawn } from './sprites.js';
import { RACES, RACE_KEYS, RACE_ALIAS, TRAITS, TRAIT_KEYS, SKILLS, SKILL_KEYS, STYLES, DEFAULT_COLONISTS, POINT_CAP, traitCost,
  pointsBudget, pointsSpent, startLevels, workOrder, randomName, randomColonist, raceLook, fixCollar, collarKey, seededColonyName } from './people.js';

export const STORE = 'cw.colonists.v1';
const clone = o => JSON.parse(JSON.stringify(o));
export function loadColonists() { try { const a = JSON.parse(localStorage.getItem(STORE)); if (Array.isArray(a)) for (const c of a) if (c && RACE_ALIAS[c.race]) c.race = RACE_ALIAS[c.race]; if (Array.isArray(a) && a.length === 3 && a.every(c => c && c.name && RACES[c.race])) return a; } catch (e) {} return null; }
export function saveColonists(a) { try { localStorage.setItem(STORE, JSON.stringify(a)); } catch (e) {} }

export function openCreator(opts = {}) {
  return new Promise(resolve => {
    const cols = clone(loadColonists() || DEFAULT_COLONISTS); let cur = 0;
    let colonyName = (opts.colonyName && String(opts.colonyName).trim().slice(0, 24)) || seededColonyName(opts.seed || 4);
    const root = document.createElement('div'); root.id = 'create'; document.body.appendChild(root);
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const frames = new Map(); const fr = c => { const k = JSON.stringify(raceLook(c)); if (!frames.has(k)) frames.set(k, makePawn(raceLook(c), 96)); return frames.get(k); };
    const changed = c => { c.custom = true; };
    function html() {
      const c = cols[cur], R = RACES[c.race], lv = startLevels(c), left = pointsBudget(c) - pointsSpent(c);
      const sw = (list, val, key) => list.map(v => `<button class="sw${v === val ? ' on' : ''}" data-k="${key}" data-v="${v}" style="background:${v}" aria-label="${key} ${v}"></button>`).join('');
      const chip = (on, attrs, inner, dis) => `<button class="chip${on ? ' on' : ''}" ${attrs}${dis ? ' disabled' : ''}>${inner}</button>`;
      return `
      <div class="cr-head"><b>Your colonists</b><span>Three settlers make camp by the stream.</span>
      <label class="cr-row cr-colony">Colony name <input id="cr-colony" maxlength="24" value="${esc(colonyName)}" aria-label="Colony name"></label></div>
      <div class="cr-tabs">${cols.map((k, i) => `<button class="cr-tab${i === cur ? ' on' : ''}" data-tab="${i}"><canvas width="44" height="44"></canvas><span>${esc(k.name.split(' ')[0] || '—')}<em>${RACES[k.race].name}</em></span></button>`).join('')}</div>
      <div class="cr-body">
        <div class="cr-left">
          <div class="cr-preview"><canvas id="cr-big" width="300" height="250"></canvas><div class="cr-race-badge">${R.name}</div></div>
          <label class="cr-row cr-name"><input id="cr-name" maxlength="22" value="${esc(c.name)}" aria-label="Name"><button class="icon" data-act="name" title="Random name">🎲</button></label>
        </div>
        <div class="cr-right">
          <h4>Race</h4><div class="cr-races">${RACE_KEYS.map(k => chip(c.race === k, `data-race="${k}"`, `<b>${RACES[k].name}</b><small>${RACES[k].blurb}</small>`)).join('')}</div>
          <p class="cr-note">${R.short}</p>
          <h4>Look</h4>
          <div class="cr-look"><span>Skin</span><div>${sw(R.skins.includes(c.look.skin) ? R.skins : [c.look.skin, ...R.skins], c.look.skin, 'skin')}</div>
            <span>${c.race === 'fernkin' ? 'Fronds' : c.race === 'heronfolk' ? 'Plume' : 'Hair'}</span><div>${sw(R.hairs.includes(c.look.hair) ? R.hairs : [c.look.hair, ...R.hairs], c.look.hair, 'hair')}</div>
            <span>Style</span><div>${R.styles.length ? R.styles.map(k => chip((c.look.style === 'beard' ? 'short' : c.look.style) === k, `data-style="${k}"`, STYLES[k])).join('') : `<em class="fixed">${R.fixedStyle} (race)</em>`}${R.beard ? chip(!!(c.look.beard || c.look.style === 'beard'), 'data-act="beard"', 'Beard') : ''}</div>
            <span>${c.race === 'fernkin' ? 'Cloak' : 'Coat'}</span><div>${sw(R.coats.includes(c.look.coat) ? R.coats : [c.look.coat, ...R.coats], c.look.coat, 'coat')}</div>
            ${R.mantles ? `<span>${c.race === 'fernkin' ? 'Collar' : 'Mantle'}</span><div>${sw(R.mantles, c.look.mantle || R.mantles[0], 'mantle')}</div>` : ''}
            <span>Build</span><div>${Object.entries(R.builds).map(([k, v]) => chip(Math.abs((c.look.build || R.builds.average) - v) < 0.02, `data-build="${k}"`, k[0].toUpperCase() + k.slice(1))).join('')}</div></div>
          <h4>Traits <small>up to 2 · cost points</small></h4>
          <div class="cr-traits">${TRAIT_KEYS.map(k => { const T = TRAITS[k], cost = traitCost(c, k), on = c.traits.includes(k), blocked = !on && (c.traits.length >= 2 || c.traits.some(x => TRAITS[x].not === k) || cost > left);
            return chip(on, `data-trait="${k}"`, `<b>${T.name} <i>${cost > 0 ? cost + ' pt' : cost < 0 ? '+1 pt' : cost < T.cost ? 'free for ' + R.name : 'free'}</i></b><small>${T.desc}</small>`, blocked); }).join('')}</div>
          <h4>Skills <small class="${left ? 'warn' : ''}">${left} of ${pointsBudget(c)} points left</small></h4>
          <div class="cr-skills">${SKILL_KEYS.map(k => { const pts = (c.points && c.points[k]) || 0, bonus = lv[k] - pts;
            return `<div class="sk"><span class="ic">${SKILLS[k].icon}</span><span class="nm">${SKILLS[k].label}<small>${SKILLS[k].desc}</small></span><span class="dots">${Array.from({ length: 5 }, (_, i) => `<i class="${i < pts ? 'p' : i < pts + bonus ? 'b' : ''}"></i>`).join('')}</span><b>${lv[k]}</b><button class="pm" data-sk="${k}" data-d="-1" ${pts <= 0 ? 'disabled' : ''}>−</button><button class="pm" data-sk="${k}" data-d="1" ${pts >= POINT_CAP || left <= 0 ? 'disabled' : ''}>+</button></div>`; }).join('')}
          ${R.free === 'build' ? `<div class="cr-free">Race bonus level: ${['build', 'mine'].map(k => chip((c.free || 'build') === k, `data-free="${k}"`, SKILLS[k].label)).join('')}</div>` : ''}</div>
        </div>
      </div>
      <div class="cr-foot"><button class="ghost" data-act="defaults">Defaults</button><button class="ghost" data-act="random">🎲 Randomize all</button><button class="go" data-act="start" ${cols.some(k => pointsBudget(k) !== pointsSpent(k)) ? 'disabled' : ''}>Start ▶</button></div>`;
    }
    function paint() {
      const c = cols[cur], f = fr(c), cv = root.querySelector('#cr-big'), g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
      const gr = g.createRadialGradient(150, 200, 10, 150, 170, 170); gr.addColorStop(0, '#6f8a4e'); gr.addColorStop(1, 'rgba(40,56,34,0)'); g.fillStyle = gr; g.fillRect(0, 0, 300, 250);
      g.fillStyle = 'rgba(20,16,10,0.35)'; g.beginPath(); g.ellipse(120, 222, 56, 12, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(246, 214, 26, 6, 0, 0, 7); g.fill();
      const S = f.S[0], hS = 236, wS = hS * S.width / S.height; g.drawImage(S, 120 - wS / 2, 232 - hS, wS, hS);
      const E = f.E[0], hE = 110, wE = hE * E.width / E.height; g.drawImage(E, 246 - wE / 2, 220 - hE, wE, hE);
      root.querySelectorAll('.cr-tab canvas').forEach((t, i) => { const p = fr(cols[i]).portrait, tg = t.getContext('2d'); tg.clearRect(0, 0, 44, 44); tg.drawImage(p, 0, 0, 44, 44); });
    }
    function render() { const sc = root.querySelector('.cr-body')?.scrollTop || 0, wsc = root.querySelector('.cr-right')?.scrollTop || 0; root.innerHTML = html(); const b = root.querySelector('.cr-body'); if (b) b.scrollTop = sc; const r = root.querySelector('.cr-right'); if (r) r.scrollTop = wsc; paint(); }
    root.addEventListener('input', e => { if (e.target.id === 'cr-name') { cols[cur].name = e.target.value; changed(cols[cur]); root.querySelectorAll('.cr-tab span')[cur].firstChild.textContent = e.target.value.split(' ')[0] || '—'; } if (e.target.id === 'cr-colony') colonyName = e.target.value.slice(0, 24); });
    root.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return; const c = cols[cur], d = b.dataset;
      if (d.tab) cur = +d.tab;
      else if (d.race && d.race !== c.race) { const R = RACES[d.race]; c.race = d.race; const L = c.look; L.skin = R.skins[0]; L.hair = R.hairs.includes(L.hair) ? L.hair : R.hairs[0];
        if (!R.coats.includes(L.coat)) L.coat = R.coats[0]; L.coat2 = R.coat2; L.pants = R.pants.includes(L.pants) ? L.pants : R.pants[0]; L.boots = R.boots; L.mantle = R.mantles ? R.mantles[0] : undefined;
        L.build = R.builds.average; delete L.tall; if (!R.styles.includes(L.style)) L.style = R.styles[0] || 'short'; if (!R.beard) L.beard = false; if (d.race !== 'human') L.satchel = false; delete c.free;
        if (R.freeTrait && !c.traits.includes(R.freeTrait) && c.traits.length < 2 && !c.traits.some(x => TRAITS[x].not === R.freeTrait)) c.traits.unshift(R.freeTrait);
        while (pointsSpent(c) > pointsBudget(c)) { const k = SKILL_KEYS.slice().sort((a, b2) => (c.points[b2] || 0) - (c.points[a] || 0))[0]; if (!c.points[k]) { c.traits.pop(); continue; } c.points[k]--; } changed(c); }
      else if (d.k) { c.look[d.k] = d.v; if (d.k === 'skin' || d.k === collarKey(c.race)) fixCollar(c.look, c.race); changed(c); } // face/collar contrast: the cloth moves, never the skin
      else if (d.style) { c.look.style = d.style; if (d.style === 'braid') c.look.beard = false; changed(c); }
      else if (d.build) { c.look.build = RACES[c.race].builds[d.build]; changed(c); }
      else if (d.trait) { const i = c.traits.indexOf(d.trait); if (i >= 0) { c.traits.splice(i, 1); while (pointsSpent(c) > pointsBudget(c)) { const k = SKILL_KEYS.find(k2 => c.points[k2] > 0); c.points[k]--; } } else c.traits.push(d.trait); changed(c); }
      else if (d.sk) { c.points = c.points || {}; c.points[d.sk] = Math.max(0, Math.min(POINT_CAP, (c.points[d.sk] || 0) + +d.d)); changed(c); }
      else if (d.free) { c.free = d.free; changed(c); }
      else if (d.act === 'name') { c.name = randomName(); changed(c); }
      else if (d.act === 'beard') { if (c.look.style === 'beard') { c.look.style = 'short'; c.look.beard = false; } else c.look.beard = !c.look.beard; changed(c); }
      else if (d.act === 'random') { for (let i = 0; i < 3; i++) cols[i] = { ...randomColonist(), custom: true }; }
      else if (d.act === 'defaults') { cols.splice(0, 3, ...clone(DEFAULT_COLONISTS)); }
      else if (d.act === 'start') {
        const out = cols.map(k => { const o = clone(k); if (o.custom) o.work = workOrder(startLevels(o)); o.name = (o.name || '').trim() || randomName(); delete o.custom; return o; });
        saveColonists(out); out.colonyName = (colonyName || '').trim().slice(0, 24) || seededColonyName(opts.seed || 4);
        try { localStorage.setItem('cw.colonyName', out.colonyName); } catch (e) {}
        root.classList.add('out'); setTimeout(() => root.remove(), 350); resolve(out); return;
      } else return;
      render();
    });
    render();
  });
}
