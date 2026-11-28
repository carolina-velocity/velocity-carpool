// Velocity Carpool – Carolina Velocity FC families sharing rides to practices and games.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';

const CFG = window.VELOCITY_CARPOOL || {};
const sb = (window.__sbMock) || createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, detectSessionInUrl: true } });

const TOWNS = ['Apex', 'Cary', 'Holly Springs', 'Fuquay-Varina', 'Morrisville', 'Raleigh', 'Garner', 'New Hill', 'Durham', 'Wake Forest', 'Clayton', 'Sanford', 'Knightdale', 'Other'];
const NIGHTS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const parkOf = f => String(f || '').replace(/\s*(field\s*)?#?\d+[a-z]?$/i, '').trim().toLowerCase();
const PLACES = { 'middle creek': 'Middle Creek Park, Apex, NC', 'pleasant park': 'Pleasant Park, Apex, NC', 'wmsp': 'WakeMed Soccer Park, Cary, NC', 'mills park': 'Mills Park, Cary, NC', 'sofive raleigh': 'SoFive Soccer Center, Raleigh, NC', 'lee county': 'Lee County Athletic Park, Sanford, NC' };
const placeOf = f => PLACES[parkOf(f)] || (String(f || '').replace(/\s*(field\s*)?#?\d+[a-z]?$/i, '') + ', NC');
const addrOf = p => p && p.street ? `${p.street}, ${p.city || p.town || ''}, NC ${p.zip || ''}`.replace(/\s+,/g, ',').trim() : '';
const mapsDir = (origin, dest, stops = []) => 'https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=' + encodeURIComponent(origin) + '&destination=' + encodeURIComponent(dest) + (stops.length ? '&waypoints=' + encodeURIComponent(stops.join('|')) : '');
let PARKS = {};
async function loadParks() { if (Object.keys(PARKS).length) return; const { data } = await sb.from('parks').select('*'); for (const p of data || []) PARKS[p.key] = p; }
const placeOfP = f => PARKS[parkOf(f)]?.address || placeOf(f);
// Free OpenStreetMap lookup, used only to estimate distances. Rounded to about 1 km before it is saved.
async function geocode(q) {
  const r1 = await geocode1(q); if (r1 || !/^\s*\d+\s/.test(q)) return r1;
  await new Promise(r => setTimeout(r, 1100)); return geocode1(q.replace(/^\s*\d+[a-z]?\s+/i, ''));
}
async function geocode1(q) {
  try { const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=' + encodeURIComponent(q), { headers: { 'Accept-Language': 'en' } });
    const j = await r.json(); if (!j[0]) return null; return { lat: +(+j[0].lat).toFixed(2), lng: +(+j[0].lon).toFixed(2), latx: +j[0].lat, lngx: +j[0].lon }; } catch { return null; }
}
const PLAN = { pickup: 'Driver picks up at home', dropoff: 'We drop off at the driver’s home', meet: 'Meet at a spot' };
const kidName = t => t?.player_first_name || t?.name || '';

const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
let me = null, fam = null, teams = [], isAdmin = false, chatSub = null;

function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 3500); }
const fail = (e, fallback = 'Something went wrong. Try again.') => toast((e && e.message) || fallback);
const dayName = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' });
const dateLabel = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const todayISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const teamName = id => (teams.find(t => t.id === id) || {}).name || id;

// ---------------- boot & routing ----------------
async function boot() {
  if (!window.__sbMock && (!CFG.supabaseUrl || !CFG.supabaseAnonKey || /PASTE/.test(CFG.supabaseAnonKey))) { app.innerHTML = '<div class="card"><h2>Almost ready</h2><p class="sub">This copy of Velocity Carpool isn’t connected to its database yet. Add the Supabase URL and anon key to <code>config.js</code>.</p></div>'; return; }
  const { data } = await sb.auth.getSession();
  me = data.session?.user || null;
  sb.auth.onAuthStateChange((_e, session) => { const was = me?.id; me = session?.user || null; if (was !== me?.id) route(); });
  window.addEventListener('hashchange', route);
  route();
}

async function loadMe() {
  const { data: f } = await sb.from('families').select('*').eq('id', me.id).maybeSingle();
  fam = f || null;
  if (fam) { const { data: t } = await sb.from('my_teams').select('*'); teams = t || []; }
  const { data: a } = await sb.rpc('admin_teams'); isAdmin = !!(a && a.length);
  $('#adminLink').hidden = !isAdmin;
}

async function route() {
  if (chatSub) { sb.removeChannel(chatSub); chatSub = null; }
  if (!me) { $('#tabs').hidden = true; $('#adminLink').hidden = true; return renderLogin(); }
  await loadMe();
  const [view, arg] = (location.hash.slice(1) || 'home').split('/');
  app.onclick = null; app.onchange = null;
  if (view === 'admin' && isAdmin) { $('#tabs').hidden = !fam || !teams.length; app.innerHTML = '<p class="loading">Loading…</p>'; return renderAdmin().catch(e => fail(e)); }
  if (!fam) { $('#tabs').hidden = true; return renderSetup(); }
  if (!teams.length && view !== 'admin') { $('#tabs').hidden = true; return renderJoin(true); }
  $('#tabs').hidden = false;
  document.querySelectorAll('#tabs a').forEach(a => a.setAttribute('aria-current', a.dataset.tab === view ? 'page' : 'false'));
  refreshDot();
  app.innerHTML = '<p class="loading">Loading…</p>';
  try {
    if (view === 'find') await renderFind();
    else if (view === 'carpools' && arg) await renderCarpool(arg);
    else if (view === 'carpools') await renderCarpools();
    else if (view === 'profile') renderProfile();
    else if (view === 'join') renderJoin(false);
    else await renderHome();
  } catch (e) { app.innerHTML = `<div class="card"><p class="err">${esc(e.message || 'Could not load this page.')}</p></div>`; }
  window.scrollTo(0, 0);
}
$('#adminLink').onclick = () => { location.hash = 'admin'; };

async function refreshDot() {
  const { data } = await sb.from('connections').select('id').eq('to_family', me.id).eq('status', 'pending');
  $('#findDot').hidden = !(data && data.length);
}

// ---------------- sign in ----------------
function renderLogin() {
  app.innerHTML = `
  <section class="hero crest"><img src="crest.png" alt="Carolina Velocity FC crest"><div><h1>Velocity Carpool</h1><div class="motto">The Velocity Way</div><p>Share the drive to practices and games with Carolina Velocity families on your team.</p></div></section>
  <section class="card"><h2>Sign in</h2><p class="sub">Enter your email and we’ll send you a sign-in link. No password needed.</p>
  <form id="f"><label for="em">Email</label><input type="email" id="em" autocomplete="email" required placeholder="you@example.com">
  <div class="actions"><button class="btn pri wide" id="go">Email me a sign-in link</button></div><p class="err" id="err" hidden></p></form></section>
  <section class="card"><h3>How it works</h3><ol class="sub" style="margin:8px 0 0;padding-left:20px">
  <li>Sign in with your email and set up your family.</li><li>Join your player’s team with the code from your coach.</li>
  <li>Find families near you on the same team, ask to carpool, and share the driving.</li></ol>
  <p class="sub">Only families on your team can see your family name, town and ride needs. Your email and phone are shared only with families you agree to carpool with.</p></section>`;
  $('#f').onsubmit = async e => {
    e.preventDefault(); const b = $('#go'); b.disabled = true;
    const { error } = await sb.auth.signInWithOtp({ email: $('#em').value.trim(), options: { emailRedirectTo: location.origin + location.pathname } });
    b.disabled = false;
    if (error) { $('#err').hidden = false; $('#err').textContent = error.message; return; }
    app.innerHTML = `<section class="card"><h2>Check your email</h2><p class="sub">We sent a sign-in link to <b>${esc($('#em')?.value || 'your email')}</b>. Open it on this phone or computer. It can take a minute; check your spam folder if it doesn’t arrive.</p><button class="btn" onclick="location.reload()">Use a different email</button></section>`;
  };
}

// ---------------- family setup / edit ----------------
function familyForm(f = {}) {
  const nights = new Set(f.nights || []);
  return `<form id="ff">
  <label for="fn">Family name</label><input type="text" id="fn" maxlength="40" required placeholder="e.g. Rivera family" value="${esc(f.family_name)}">
  <div class="row2"><div><label for="tw">Town</label><select id="tw" required><option value="">Choose…</option>${TOWNS.map(t => `<option ${t === f.town ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
  <div><label for="zp">ZIP code</label><input type="text" id="zp" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" placeholder="27539" value="${esc(f.zip)}"></div></div>
  <label for="sa">Home address <small style="font-weight:400">(only shown to families in your carpools. Other families just see about how many miles away you are. We look it up on OpenStreetMap to estimate distances)</small></label><input type="text" id="sa" maxlength="80" autocomplete="street-address" placeholder="Street address" value="${esc(f.street)}">
  <label for="ci">City</label><input type="text" id="ci" maxlength="40" autocomplete="address-level2" placeholder="e.g. Apex" value="${esc(f.city)}">
  <label id="ml">We can…</label><div class="seg" role="group" aria-labelledby="ml" id="mode">
   <button type="button" data-m="need" aria-pressed="${!f.id || (f.needs_ride && !f.can_drive)}">Need rides</button>
   <button type="button" data-m="drive" aria-pressed="${!!(f.can_drive && !f.needs_ride)}">Drive</button>
   <button type="button" data-m="both" aria-pressed="${!!(f.can_drive && f.needs_ride)}">Take turns</button></div>
  <div id="seatw"><div class="row2"><div><label for="st">Spare seats</label><input type="number" id="st" min="1" max="7" value="${esc(f.seats || 2)}"></div>
   <div><label for="md">How far out of your way will you go to pick up?</label><select id="md">${[5, 10, 15, 20, 30].map(m => `<option value="${m}" ${(f.max_detour_min || 15) === m ? 'selected' : ''}>Up to ${m} min</option>`).join('')}</select></div></div></div>
  <label id="nl">Nights you need help</label><div class="chips" role="group" aria-labelledby="nl" id="nights">${NIGHTS.map(n => `<button type="button" class="chip" data-n="${n}" aria-pressed="${nights.has(n)}">${n}</button>`).join('')}</div>
  <label for="ph">Mobile number <small style="font-weight:400">(optional, only shared with families you carpool with)</small></label><input type="tel" id="ph" autocomplete="tel" maxlength="20" value="${esc(f.phone)}">
  <label for="nt">Note for other families <small style="font-weight:400">(optional)</small></label><textarea id="nt" maxlength="160" placeholder="e.g. We leave Holly Springs at 4:45; can drive Thursdays">${esc(f.note)}</textarea>
  <label class="check"><input type="checkbox" id="ag" ${f.agreed_at ? 'checked' : ''} required> I understand rides are arranged between families. Carolina Velocity provides this app only and does not arrange, screen or insure drivers.</label>
  <div class="actions"><button class="btn pri" id="sv">${f.id ? 'Save changes' : 'Continue'}</button></div><p class="err" id="err" hidden></p></form>`;
}
function wireFamilyForm(done) {
  let mode = $('#mode [aria-pressed=true]')?.dataset.m || 'need';
  const sync = () => { $('#mode').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === mode)); $('#seatw').hidden = mode === 'need'; };
  sync();
  $('#mode').onclick = e => { const b = e.target.closest('[data-m]'); if (b) { mode = b.dataset.m; sync(); } };
  $('#nights').onclick = e => { const b = e.target.closest('[data-n]'); if (b) b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true'); };
  $('#ff').onsubmit = async e => {
    e.preventDefault();
    const row = {
      id: me.id, family_name: $('#fn').value.trim(), town: $('#tw').value, zip: $('#zp').value.trim() || null,
      can_drive: mode !== 'need', needs_ride: mode !== 'drive', seats: mode === 'need' ? 0 : Math.max(1, Math.min(7, +$('#st').value || 1)),
      nights: [...document.querySelectorAll('#nights [aria-pressed=true]')].map(b => b.dataset.n),
      street: $('#sa').value.trim() || null, city: $('#ci').value.trim() || $('#tw').value || null,
      max_detour_min: +($('#md')?.value || 15),
      phone: $('#ph').value.trim() || null, note: $('#nt').value.trim() || null, agreed_at: fam?.agreed_at || new Date().toISOString()
    };
    if (!$('#ag').checked) return;
    $('#sv').disabled = true;
    const { error } = await sb.from('families').upsert(row);
    $('#sv').disabled = false;
    if (error) { $('#err').hidden = false; $('#err').textContent = /zip/.test(error.message) ? 'ZIP code should be 5 digits.' : /phone/.test(error.message) ? 'Check the phone number.' : error.message; return; }
    const where = row.street ? `${row.street}, ${row.city || row.town}, NC ${row.zip || ''}` : `${row.zip || ''} ${row.town}, NC`;
    if (!fam || fam.lat == null || ['street', 'city', 'zip', 'town'].some(k => (fam[k] || null) !== (row[k] || null))) { const g = await geocode(where) || (row.street ? await geocode(`${row.zip || ''} ${row.town}, NC`) : null);
      await sb.from('families').update({ lat: g?.lat ?? null, lng: g?.lng ?? null }).eq('id', me.id);
      if (!g) toast('We couldn’t place that address on the map, so distances won’t show yet.'); }
    done();
  };
}
function renderSetup() {
  app.innerHTML = `<section class="hero"><h1>Welcome!</h1><p>Set up your family once. Only families on your player’s team will see your family name, town and ride needs.</p></section><section class="card">${familyForm({})}</section>`;
  wireFamilyForm(() => { location.hash = 'join'; route(); });
}

// ---------------- join a team ----------------
function renderJoin(first) {
  app.innerHTML = `<section class="${first ? 'hero' : 'card'}"><h1>${first ? 'Join your team' : 'Join another team'}</h1><p class="${first ? '' : 'sub'}">Ask your coach for your team’s 6-letter carpool code. It keeps the app to Velocity families only.</p></section>
  <section class="card"><form id="jf"><label for="cd">Team code</label><input type="text" id="cd" required maxlength="10" autocapitalize="characters" placeholder="e.g. 7F3A9C" style="text-transform:uppercase;letter-spacing:.12em">
  <label for="pl">Player’s first name <small style="font-weight:400">(optional, only shown to your carpools)</small></label><input type="text" id="pl" maxlength="30">
  <div class="actions"><button class="btn pri" id="jb">Join team</button>${first ? '' : '<a class="btn" href="#profile">Cancel</a>'}</div><p class="err" id="err" hidden></p></form></section>`;
  $('#jf').onsubmit = async e => {
    e.preventDefault(); $('#jb').disabled = true;
    const { data, error } = await sb.rpc('join_team', { code: $('#cd').value.trim(), player: $('#pl').value.trim() });
    $('#jb').disabled = false;
    if (error) { $('#err').hidden = false; $('#err').textContent = error.message; return; }
    toast(`You joined ${data?.[0]?.team_name || 'the team'}`); location.hash = 'find'; route();
  };
}

// ---------------- home: my week (siblings at the same park on the same day are one trip) ----------------
async function renderHome() {
  const from = todayISO(), to = addDays(from, 13);
  const [{ data: sess }, { data: cps }, { data: plus }, { data: reqs }, { data: dir }] = await Promise.all([
    sb.from('sessions').select('*').in('team_id', teams.map(t => t.id)).gte('starts_on', from).lte('starts_on', to).order('starts_on').order('time_label'),
    sb.from('carpools').select('id,name,team_id'), sb.from('carpool_riders').select('*').eq('family_id', me.id),
    sb.from('ride_requests').select('*'), sb.rpc('family_directory')]);
  await loadParks();
  const cpIds = (cps || []).map(c => c.id);
  const [{ data: rides }, { data: cpSess }] = cpIds.length ? await Promise.all([sb.from('rides').select('carpool_id,session_id,driver').in('carpool_id', cpIds),
    sb.from('sessions').select('id,team_id,starts_on,field').in('team_id', [...new Set((cps || []).map(c => c.team_id))]).gte('starts_on', from).lte('starts_on', to)]) : [{ data: [] }, { data: [] }];
  const people = {}; for (const c of cps || []) { const { data } = await sb.rpc('carpool_people', { cp: c.id }); for (const p of data || []) people[p.family_id] = p.family_name; }
  const dirBy = {}; for (const f of dir || []) dirBy[f.family_id] = f;
  const sessBy = Object.fromEntries((sess || []).map(s => [s.id, s]));
  const cover = s => {
    for (const c of (cps || []).filter(c => c.team_id === s.team_id)) { const r = (rides || []).find(x => x.carpool_id === c.id && x.session_id === s.id); return { c, r }; }
    for (const p of (plus || []).filter(p => p.team_id === s.team_id)) { const c = (cps || []).find(x => x.id === p.carpool_id); if (!c) continue;
      const m = (cpSess || []).find(x => x.team_id === c.team_id && x.starts_on === s.starts_on && parkOf(x.field) === parkOf(s.field));
      if (m) return { c, r: (rides || []).find(x => x.carpool_id === c.id && x.session_id === m.id), plus: true }; }
    return null; };
  const trips = []; for (const s of sess || []) { const k = s.starts_on + '|' + parkOf(s.field); let t = trips.find(x => x.k === k); if (!t) trips.push(t = { k, day: s.starts_on, list: [] }); t.list.push(s); }
  const myReq = t => (reqs || []).find(q => q.family_id === me.id && t.list.some(s => s.id === q.session_id));
  const myDrives = (rides || []).filter(r => r.driver === me.id).length + (reqs || []).filter(q => q.driver === me.id).length;
  const rows = trips.map(t => {
    const covers = t.list.map(cover), d = covers.find(x => x?.r?.driver), any = covers.find(Boolean), q = myReq(t);
    let who;
    if (d) who = d.r.driver === me.id ? '<span class="ok">You drive</span>' : `<span class="meta">${esc(people[d.r.driver] || 'Carpool')} drives</span>`;
    else if (q && q.status === 'taken') who = `<span class="ok">${esc(dirBy[q.driver]?.family_name || 'A family')} is driving</span><br><button class="btn sm" data-rc="${q.id}">Contact</button>`;
    else if (q) who = `<span class="meta">Ride requested · waiting</span><br><button class="btn sm" data-unreq="${q.id}">Cancel</button>`;
    else who = `${any ? `<a class="btn sm" href="#carpools/${any.c.id}">Pick driver</a> ` : ''}<button class="btn sm pri" data-req="${t.list[0].id}" data-n="${t.list.length}" data-note="${esc(t.list.map(s => `${kidName(teams.find(x => x.id === s.team_id))} ${s.time_label}`).join(', '))}">Need a ride</button>`;
    return `<div class="sess"><div class="when">${dayName(t.day)} ${dateLabel(t.day).split(' ')[1]}<small>${esc(t.list[0].time_label.split('–')[0])}${t.list.length > 1 ? ' + ' + (t.list.length - 1) : ''}</small></div>
    <div>${t.list.map(s => { const tm = teams.find(x => x.id === s.team_id); return `<div><b>${esc(kidName(tm))}</b>${tm?.player_first_name ? ` <span class="meta">${esc(tm.name)}</span>` : ''}<div class="meta">${esc(s.kind)} · ${esc(s.time_label)} · ${esc(s.field)}</div></div>`; }).join('')}
    ${t.list.length > 1 ? '<span class="tag offer">One trip</span>' : ''}<div id="rc-${q?.id || ''}"></div></div><div>${who}</div></div>`;
  }).join('');
  // rides other families on my teams need (next 2 weeks), and rides I'm giving
  const open = (reqs || []).filter(q => q.status === 'open' && q.family_id !== me.id && sessBy[q.session_id]);
  const giving = (reqs || []).filter(q => q.driver === me.id && sessBy[q.session_id]);
  const reqCard = (q, act) => { const s = sessBy[q.session_id], f = dirBy[q.family_id] || {};
    return `<div class="item"><div><h3>${esc(f.family_name || 'A Velocity family')}</h3><div class="meta">${dayName(s.starts_on)} ${esc(dateLabel(s.starts_on))} · ${esc(s.time_label)} · ${esc(s.field)} · ${esc(teamName(s.team_id))}</div>
     <div class="meta">${q.riders} player${q.riders > 1 ? 's' : ''}${f.town ? ' · ' + esc(f.town) : ''}${f.miles_apart != null ? ' · about ' + esc(f.miles_apart) + ' mi from you' : ''}${f.i_drive_extra_min != null ? ' · adds about ' + esc(f.i_drive_extra_min) + ' min' : ''}</div>
     ${q.note ? `<div class="meta">“${esc(q.note)}”</div>` : ''}<div id="rc-${q.id}"></div></div><div>${act}</div></div>`; };
  app.innerHTML = `<section class="hero"><h1>Hi, ${esc(fam.family_name)}</h1><p>${teams.map(t => esc(t.player_first_name ? t.player_first_name + ' · ' + t.name : t.name)).join('<br>')}${myDrives ? `<br>You’re driving ${myDrives} time${myDrives > 1 ? 's' : ''} in the next 2 weeks` : ''}</p></section>
  ${giving.length ? `<section class="card"><h2>Rides you’re giving</h2><div class="list">${giving.map(q => reqCard(q, `<div class="actions" style="margin:0"><button class="btn sm pri" data-rc="${q.id}">Pickup details</button><button class="btn sm" data-release="${q.id}">Can’t make it</button></div>`)).join('')}</div></section>` : ''}
  <section class="card"><h2>Next two weeks</h2><p class="sub">Practices and games for all your players. Siblings at the same park on the same day show as one trip. Need a ride for just one practice? Tap <b>Need a ride</b> and drivers on the team will see it.</p>${rows || '<p class="empty">No practices posted for the next two weeks yet.</p>'}</section>
  ${open.length ? `<section class="card"><h2>Rides needed on your team${teams.length > 1 ? 's' : ''}</h2><p class="sub">${fam.can_drive ? 'Tap <b>I can drive</b> to take one. You’ll both see each other’s contact details and the pickup address.' : 'Families who drive can take these. Set your family to Drive or Take turns on the Family tab to help.'}</p>
   <div class="list">${open.sort((a, b) => (dirBy[a.family_id]?.miles_apart ?? 99) - (dirBy[b.family_id]?.miles_apart ?? 99)).map(q => reqCard(q, fam.can_drive ? `<button class="btn sm pri" data-take="${q.id}">I can drive</button>` : '')).join('')}</div></section>` : ''}
  ${(cps || []).length ? '' : '<section class="card"><h3>Start a regular carpool</h3><p class="sub">For the same nights every week, find families near you and make a carpool to share the driving.</p><a class="btn pri" href="#find">Find families</a></section>'}`;
  app.onclick = async e => {
    const b = e.target.closest('[data-req],[data-unreq],[data-take],[data-release],[data-rc]'); if (!b) return; b.disabled = true;
    if (b.dataset.req) { const s = sessBy[+b.dataset.req];
      const { error } = await sb.from('ride_requests').insert({ session_id: s.id, family_id: me.id, team_id: s.team_id, riders: +b.dataset.n || 1, note: b.dataset.n > 1 ? b.dataset.note : null });
      if (error) { b.disabled = false; return fail(error); } toast('Ride requested. Drivers on the team will see it.'); return renderHome(); }
    if (b.dataset.unreq) { const { error } = await sb.from('ride_requests').delete().eq('id', b.dataset.unreq); if (error) return fail(error); toast('Request cancelled'); return renderHome(); }
    if (b.dataset.take) { const { error } = await sb.rpc('take_ride_request', { req: b.dataset.take }); if (error) { b.disabled = false; return fail(error); } toast('Thanks! You’re driving. Pickup details are at the top.'); return renderHome(); }
    if (b.dataset.release) { if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.disabled = false; b.textContent = 'Tap again to give it back'; return; }
      const { error } = await sb.rpc('release_ride_request', { req: b.dataset.release }); if (error) return fail(error); toast('The ride is open again for other drivers'); return renderHome(); }
    if (b.dataset.rc) { const { data, error } = await sb.rpc('ride_request_contact', { req: b.dataset.rc }); if (error || !data?.length) { b.disabled = false; return fail(error, 'Details not available'); }
      const c = data[0], q = (reqs || []).find(x => x.id === b.dataset.rc), s = sessBy[q.session_id], addr = c.street ? `${c.street}, ${c.city || ''}, NC ${c.zip || ''}` : '';
      const route = c.role === 'rider' && addr && fam.street ? `<br><a href="${mapsDir(addrOf(fam), placeOfP(s.field), [addr])}" target="_blank" rel="noopener">Route: your home → pickup → field</a>` : '';
      $('#rc-' + q.id).innerHTML = `<div class="contact"><b>${esc(c.family_name)}</b> (${c.role === 'driver' ? 'driving' : 'pickup'})<br>${esc(c.email)}${c.phone ? '<br>' + esc(c.phone) : ''}${addr ? '<br>' + esc(addr) : ''}${route}</div>`; b.remove(); }
  };
}

// ---------------- find families ----------------
async function renderFind() {
  const [{ data: dir }, { data: conns }] = await Promise.all([sb.rpc('family_directory'), sb.from('connections').select('*')]);
  const sel = sessionStorage.getItem('vc-team') && teams.some(t => t.id === sessionStorage.getItem('vc-team')) ? sessionStorage.getItem('vc-team') : teams[0].id;
  const myN = new Set(fam.nights || []), myZ = (fam.zip || '').slice(0, 3);
  const conn = id => (conns || []).find(c => c.team_id === sel && (c.from_family === id || c.to_family === id) && (c.from_family === me.id || c.to_family === me.id));
  const incoming = (conns || []).filter(c => c.to_family === me.id && c.status === 'pending');
  const fit = f => (fam.can_drive && f.needs_ride && f.i_drive_extra_min != null && f.i_drive_extra_min <= (fam.max_detour_min || 15)) || (f.can_drive && fam.needs_ride && f.they_drive_extra_min != null && f.they_drive_extra_min <= (f.their_max_detour || 15));
  const far = f => f.i_drive_extra_min != null && !fit(f);
  const dist = f => f.miles_apart == null ? '<div class="meta">Distance shows once both families add an address or ZIP.</div>' : `<div class="meta">About ${esc(f.miles_apart)} mi from you${f.park_name ? '' : ''}</div>
    ${fam.can_drive && f.needs_ride && f.i_drive_extra_min != null ? `<div class="meta">If you drive: picking them up adds about ${esc(f.i_drive_extra_min)} min on the way to ${esc(f.park_name || 'practice')}</div>` : ''}
    ${f.can_drive && fam.needs_ride && f.they_drive_extra_min != null ? `<div class="meta">If they drive: picking you up adds about ${esc(f.they_drive_extra_min)} min for them</div>` : ''}
    ${fit(f) ? '<span class="tag offer">On the way</span>' : far(f) ? '<span class="tag need">Out of the way · try meeting halfway</span>' : ''}`;
  const fams = (dir || []).filter(f => f.team_id === sel).map(f => ({ ...f, overlap: (f.nights || []).filter(n => myN.has(n)) }))
    .sort((a, b) => (fit(b) - fit(a)) || ((a.miles_apart ?? 999) - (b.miles_apart ?? 999)) || ((b.town === fam.town) - (a.town === fam.town)) || ((b.zip3 === myZ) - (a.zip3 === myZ)) || (b.overlap.length - a.overlap.length));
  const names = Object.fromEntries((dir || []).map(f => [f.family_id, f]));
  const tags = f => `${f.can_drive ? `<span class="tag offer">${f.needs_ride ? 'Takes turns' : 'Can drive'}${f.seats ? ' · ' + f.seats + ' seat' + (f.seats > 1 ? 's' : '') : ''}</span>` : ''}${f.needs_ride ? '<span class="tag need">Needs rides</span>' : ''}`;
  app.innerHTML = `
  ${incoming.length ? `<section class="card"><h2>Carpool requests</h2><div class="list">${incoming.map(c => { const f = names[c.from_family] || {}; return `<div class="item"><div><h3>${esc(f.family_name || 'A Velocity family')}</h3><div class="meta">${esc(teamName(c.team_id))} · ${esc(f.town || '')}</div>${c.message ? `<div class="meta">“${esc(c.message)}”</div>` : ''}${f.family_id ? dist(f) : ''}<div>${tags(f)}</div></div><div class="actions" style="margin:0"><button class="btn sm pri" data-yes="${c.id}">Accept</button><button class="btn sm" data-no="${c.id}">Decline</button></div></div>`; }).join('')}</div></section>` : ''}
  <section class="card"><h2>Families on your team</h2><p class="sub">Families on the way to practice come first, then the closest. Distances are estimates; nobody sees your address here. Contact details appear once both families agree.</p>
  ${teams.length > 1 ? `<label for="tm">Team</label><select id="tm">${teams.map(t => `<option value="${esc(t.id)}" ${t.id === sel ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>` : `<p><b>${esc(teams[0].name)}</b></p>`}
  <div class="list" id="fl" style="margin-top:12px">${fams.length ? fams.map(f => {
    const c = conn(f.family_id);
    const act = c?.status === 'accepted' ? `<button class="btn sm" data-contact="${f.family_id}">Show contact</button>` : c?.status === 'pending' ? (c.from_family === me.id ? '<span class="meta">Asked · waiting</span>' : '<span class="meta">Asked you, see above</span>') : c?.status === 'declined' ? '<span class="meta">Not this time</span>' : `<button class="btn sm pri" data-ask="${f.family_id}">Ask to carpool</button>`;
    return `<div class="item"><div><h3>${esc(f.family_name)}</h3><div class="meta">${esc(f.town)}${f.overlap.length ? ' · Both: ' + esc(f.overlap.join(', ')) : f.nights?.length ? ' · ' + esc(f.nights.join(', ')) : ''}</div>${dist(f)}<div>${tags(f)}</div>${f.note ? `<div class="meta">“${esc(f.note)}”</div>` : ''}<div id="ct-${f.family_id}"></div></div><div>${act}</div></div>`;
  }).join('') : '<p class="empty">No other families on this team yet. Share your team code in your team chat so more families join.</p>'}</div></section>`;
  $('#tm') && ($('#tm').onchange = e => { sessionStorage.setItem('vc-team', e.target.value); renderFind(); });
  app.onclick = async e => {
    const b = e.target.closest('[data-ask],[data-yes],[data-no],[data-contact]'); if (!b) return; b.disabled = true;
    if (b.dataset.ask) {
      const { error } = await sb.from('connections').insert({ from_family: me.id, to_family: b.dataset.ask, team_id: sel, message: null });
      if (error) return fail(error); toast('Request sent'); renderFind();
    } else if (b.dataset.yes || b.dataset.no) {
      const { error } = await sb.from('connections').update({ status: b.dataset.yes ? 'accepted' : 'declined', responded_at: new Date().toISOString() }).eq('id', b.dataset.yes || b.dataset.no);
      if (error) return fail(error); toast(b.dataset.yes ? 'Accepted – you can now see each other’s contact details' : 'Declined'); refreshDot(); renderFind();
    } else {
      const { data, error } = await sb.rpc('family_contact', { other: b.dataset.contact });
      if (error || !data?.length) return fail(error, 'Contact not available');
      const c = data[0]; $('#ct-' + b.dataset.contact).innerHTML = `<div class="contact">${esc(c.email)}${c.phone ? '<br>' + esc(c.phone) : ''}</div>`; b.remove();
    }
  };
}

// ---------------- carpools ----------------
async function renderCarpools() {
  const { data: cps } = await sb.from('carpools').select('*').order('created_at');
  app.innerHTML = `<section class="card"><h2>Your carpools</h2><p class="sub">A carpool is a small group of families who share the driving for one team.</p>
  <div class="list">${(cps || []).map(c => `<a class="item" href="#carpools/${c.id}" style="text-decoration:none;color:inherit"><div><h3>${esc(c.name)}</h3><div class="meta">${esc(teamName(c.team_id))}</div></div><span class="btn sm">Open</span></a>`).join('') || '<p class="empty">No carpools yet.</p>'}</div></section>
  <section class="card"><h3>Start a carpool</h3><form id="nf"><div class="row2"><div><label for="nt">Team</label><select id="nt">${teams.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select></div>
  <div><label for="nn">Name</label><input type="text" id="nn" maxlength="40" required placeholder="e.g. Holly Springs Tue/Thu"></div></div>
  <div class="actions"><button class="btn pri">Create carpool</button></div></form><p class="sub" style="margin-top:12px">Then add families you’ve connected with on the Find tab.</p></section>`;
  $('#nf').onsubmit = async e => {
    e.preventDefault();
    const { data, error } = await sb.rpc('create_carpool', { team: $('#nt').value, cp_name: $('#nn').value.trim() });
    if (error) return fail(error); location.hash = 'carpools/' + data;
  };
}

async function renderCarpool(id) {
  const { data: cp } = await sb.from('carpools').select('*').eq('id', id).maybeSingle();
  if (!cp) { app.innerHTML = '<div class="card"><p class="err">This carpool isn’t available.</p><a class="btn" href="#carpools">Back</a></div>'; return; }
  const from = todayISO(), to = addDays(from, 27); await loadParks();
  const [{ data: ppl }, { data: sess }, { data: rides }, { data: msgs }, { data: dir }, { data: conns }] = await Promise.all([
    sb.rpc('carpool_people', { cp: id }),
    sb.rpc('carpool_trips', { cp: id, from_day: from, to_day: to }),
    sb.from('rides').select('*').eq('carpool_id', id),
    sb.from('messages').select('*').eq('carpool_id', id).order('created_at', { ascending: false }).limit(60),
    sb.rpc('family_directory'), sb.from('connections').select('*').eq('status', 'accepted')]);
  const [{ data: kids }, { data: myPlus }] = await Promise.all([sb.rpc('carpool_kids', { cp: id }), sb.from('carpool_riders').select('*').eq('carpool_id', id).eq('family_id', me.id)]);
  const trip = (sess || []).map(s => ({ ...s, id: s.session_id ?? s.id })), mainSess = trip.filter(s => s.main), extra = trip.filter(s => !s.main);
  const plusTeams = teams.filter(t => t.id !== cp.team_id && !(myPlus || []).some(p => p.team_id === t.id));
  const members = ppl || [], memberIds = new Set(members.map(p => p.family_id)), nameOf = Object.fromEntries(members.map(p => [p.family_id, p.family_name]));
  const connected = new Set((conns || []).flatMap(c => [c.from_family, c.to_family]).filter(x => x !== me.id));
  const addable = (dir || []).filter(f => f.team_id === cp.team_id && connected.has(f.family_id) && !memberIds.has(f.family_id));
  const drivers = members.filter(p => p.can_drive), mine = members.find(p => p.family_id === me.id), others = members.filter(p => p.family_id !== me.id);
  const routeFor = (driverId, field) => { const d = members.find(p => p.family_id === driverId); if (!d || !addrOf(d)) return '';
    const stops = members.filter(p => p.family_id !== driverId).map(p => p.pickup_pref === 'pickup' ? addrOf(p) : p.pickup_pref === 'meet' ? (p.meet_spot || '') : '').filter(Boolean);
    return mapsDir(addrOf(d), placeOfP(field), [...new Set(stops)]); };
  const rideOf = sid => (rides || []).find(r => r.session_id === sid && r.leg === 'both');
  const kidsOn = teamId => (kids || []).filter(k => k.team_id === teamId).map(k => k.player_first_name || 'player');
  const myTurns = {}; (rides || []).forEach(r => { if (r.driver) myTurns[r.driver] = (myTurns[r.driver] || 0) + 1; });
  app.innerHTML = `<p><a href="#carpools" class="meta">← Carpools</a></p>
  <section class="card"><h1>${esc(cp.name)}</h1><p class="sub">${esc(teamName(cp.team_id))}</p>
   <div class="list">${members.map(p => `<div class="item"><div><h3>${esc(p.family_name)}${p.family_id === me.id ? ' <span class="meta">(you)</span>' : ''}</h3><div class="meta">${esc(p.town)}${p.can_drive ? ' · drives' + (p.seats ? ', ' + p.seats + ' seats' : '') : ''} · ${myTurns[p.family_id] || 0} drive${(myTurns[p.family_id] || 0) === 1 ? '' : 's'} booked</div>
     <div class="meta">${p.pickup_pref ? esc(PLAN[p.pickup_pref]) + (p.pickup_pref === 'meet' && p.meet_spot ? ': <b>' + esc(p.meet_spot) + '</b>' : '') : 'Pickup plan not set yet'}</div>
     ${addrOf(p) ? `<div class="meta">${esc(addrOf(p))}${p.family_id !== me.id && addrOf(mine) ? ` · <a href="${mapsDir(addrOf(mine), addrOf(p))}" target="_blank" rel="noopener">Directions</a>` : ''}</div>` : ''}<div id="ct-${p.family_id}"></div></div>${p.family_id === me.id ? '' : `<button class="btn sm" data-contact="${p.family_id}">Contact</button>`}</div>`).join('')}</div>
   <h3 style="margin-top:16px">How we get to the driver</h3><p class="sub" style="margin-bottom:8px">Pick what works for your family. Drivers see this on each trip.</p>
   <div class="seg" role="group" aria-label="Pickup plan" id="pp">${Object.entries(PLAN).map(([k, v]) => `<button type="button" data-pp="${k}" aria-pressed="${mine?.pickup_pref === k}">${k === 'pickup' ? 'Pick us up' : k === 'dropoff' ? 'We drop off' : 'Meet halfway'}</button>`).join('')}</div>
   <div id="meetw" ${mine?.pickup_pref === 'meet' ? '' : 'hidden'}><label for="ms">Meeting spot</label><div class="send" style="margin-top:0"><input type="text" id="ms" maxlength="120" placeholder="e.g. Harris Teeter parking lot, Ten Ten Rd" value="${esc(mine?.meet_spot)}"><button class="btn" id="msb">Save</button></div>
   ${addrOf(mine) && others.some(addrOf) ? `<p class="meta" style="margin-top:8px">Find a spot halfway: ${others.filter(addrOf).map(o => `<a href="${mapsDir(addrOf(mine), addrOf(o))}" target="_blank" rel="noopener">route to ${esc(o.family_name)}</a>`).join(' · ')}, then agree on a spot along the way.</p>` : ''}</div>
   ${addrOf(mine) ? '' : '<p class="meta" style="margin-top:8px">Add your home address on the Family tab to share it with your carpool.</p>'}
   <h3 style="margin-top:16px">Plus ones</h3><p class="sub" style="margin-bottom:8px">Bring a sibling from another Velocity team along when their practice is at the same park on the same day.</p>
   ${(kids || []).filter(k => k.plus_one).map(k => `<div class="meta">+ ${esc(k.player_first_name || 'Sibling')} · ${esc(k.team_name)}${k.family_id === me.id ? ` <button class="btn sm" data-unplus="${esc(k.team_id)}">Remove</button>` : ''}</div>`).join('') || '<p class="meta">No plus ones yet.</p>'}
   ${plusTeams.length ? `<div class="send"><select id="pl1" aria-label="Sibling to add">${plusTeams.map(t => `<option value="${esc(t.id)}">${esc(kidName(t))}${t.player_first_name ? ' · ' + esc(t.name) : ''}</option>`).join('')}</select><button class="btn" id="pl1b">Add plus one</button></div>` : ''}
   ${addable.length ? `<label for="ad">Add a family you’ve connected with</label><div class="send"><select id="ad">${addable.map(f => `<option value="${f.family_id}">${esc(f.family_name)} · ${esc(f.town)}</option>`).join('')}</select><button class="btn" id="adb">Add</button></div>` : '<p class="meta" style="margin-top:10px">To add a family, connect with them on the Find tab first.</p>'}
  </section>
  <section class="card"><h2>Who drives</h2><p class="sub">Next four weeks. Plus ones ride along when they’re at the same park that day. Pick a driver, or fill the rotation in turns.</p>
   ${drivers.length > 1 ? '<div class="actions" style="margin-top:0"><button class="btn sm" id="auto">Fill empty slots in turns</button></div>' : ''}
   <div>${mainSess.map(s => { const r = rideOf(s.id), along = extra.filter(x => x.starts_on === s.starts_on && parkOf(x.field) === parkOf(s.field));
     const riders = kidsOn(cp.team_id).concat(along.flatMap(x => kidsOn(x.team_id)));
     return `<div class="sess"><div class="when">${dayName(s.starts_on)} ${dateLabel(s.starts_on).split(' ')[1]}<small>${esc(s.time_label)}</small></div><div><div>${esc(s.field)} <span class="meta">· ${esc(s.kind)}</span></div>
     ${along.map(x => `<div class="meta">+ ${esc(kidsOn(x.team_id).join(', ') || x.team_name)} (${esc(x.team_name)}) ${esc(x.time_label)} · ${esc(x.field)}</div>`).join('')}
     <div class="meta">${riders.length} rider${riders.length === 1 ? '' : 's'}${riders.some(Boolean) ? ': ' + esc(riders.filter(n => n !== 'player').join(', ')) : ''}</div>${r?.driver && routeFor(r.driver, s.field) ? `<a class="meta" href="${routeFor(r.driver, s.field)}" target="_blank" rel="noopener">Driver’s route with pickups</a>` : ''}</div>
     <select data-sess="${s.id}" aria-label="Driver for ${esc(dayName(s.starts_on))} ${esc(dateLabel(s.starts_on))}"><option value="">Driver?</option>${members.map(p => `<option value="${p.family_id}" ${r?.driver === p.family_id ? 'selected' : ''}>${p.family_id === me.id ? 'Me' : esc(p.family_name)}</option>`).join('')}</select></div>`; }).join('') || '<p class="empty">No practices posted for the next four weeks yet.</p>'}</div>
  </section>
  <section class="card"><h2>Chat</h2><div class="chat" id="chat">${(msgs || []).slice().reverse().map(m => msgHTML(m, nameOf)).join('') || '<p class="empty" id="nochat">Say hi to your carpool.</p>'}</div>
   <form class="send" id="sf"><input type="text" id="mi" maxlength="500" placeholder="Message your carpool" aria-label="Message" autocomplete="off"><button class="btn pri">Send</button></form></section>
  <section class="card"><button class="btn" id="leave">${cp.created_by === me.id ? 'Delete carpool' : 'Leave carpool'}</button></section>`;
  const chat = $('#chat'); chat.scrollTop = chat.scrollHeight;
  app.onclick = async e => {
    const u = e.target.closest('[data-unplus]');
    if (u) { const { error } = await sb.from('carpool_riders').delete().eq('carpool_id', id).eq('family_id', me.id).eq('team_id', u.dataset.unplus); if (error) return fail(error); toast('Plus one removed'); return renderCarpool(id); }
    const b = e.target.closest('[data-contact]'); if (!b) return;
    const { data } = await sb.rpc('family_contact', { other: b.dataset.contact });
    if (!data?.length) return toast('Contact not available');
    $('#ct-' + b.dataset.contact).innerHTML = `<div class="contact">${esc(data[0].email)}${data[0].phone ? '<br>' + esc(data[0].phone) : ''}</div>`; b.remove();
  };
  app.onchange = async e => {
    const s = e.target.closest('[data-sess]'); if (!s) return;
    const { error } = await sb.from('rides').upsert({ carpool_id: id, session_id: +s.dataset.sess, leg: 'both', driver: s.value || null }, { onConflict: 'carpool_id,session_id,leg' });
    if (error) return fail(error); toast(s.value ? 'Driver saved' : 'Driver cleared');
  };
  $('#pp').onclick = async e => { const b = e.target.closest('[data-pp]'); if (!b) return;
    const { error } = await sb.from('carpool_members').update({ pickup_pref: b.dataset.pp }).eq('carpool_id', id).eq('family_id', me.id);
    if (error) return fail(error); toast('Pickup plan saved'); renderCarpool(id); };
  $('#msb') && ($('#msb').onclick = async () => { const { error } = await sb.from('carpool_members').update({ meet_spot: $('#ms').value.trim() || null }).eq('carpool_id', id).eq('family_id', me.id);
    if (error) return fail(error); toast('Meeting spot saved'); renderCarpool(id); });
  $('#pl1b') && ($('#pl1b').onclick = async () => { const t = teams.find(x => x.id === $('#pl1').value);
    const { error } = await sb.from('carpool_riders').insert({ carpool_id: id, family_id: me.id, team_id: t.id, player_first_name: t.player_first_name || null });
    if (error) return fail(error); toast(`${kidName(t)} added as a plus one`); renderCarpool(id); });
  $('#adb') && ($('#adb').onclick = async () => { const { error } = await sb.from('carpool_members').insert({ carpool_id: id, family_id: $('#ad').value }); if (error) return fail(error); toast('Family added'); renderCarpool(id); });
  $('#auto') && ($('#auto').onclick = async () => {
    const counts = Object.fromEntries(drivers.map(p => [p.family_id, myTurns[p.family_id] || 0])), up = [];
    for (const s of mainSess) { if (rideOf(s.id)?.driver) continue; const d = drivers.slice().sort((a, b) => counts[a.family_id] - counts[b.family_id])[0]; counts[d.family_id]++; up.push({ carpool_id: id, session_id: s.id, leg: 'both', driver: d.family_id }); }
    if (!up.length) return toast('Every practice already has a driver');
    const { error } = await sb.from('rides').upsert(up, { onConflict: 'carpool_id,session_id,leg' }); if (error) return fail(error);
    toast(`Filled ${up.length} drives in turns`); renderCarpool(id);
  });
  $('#sf').onsubmit = async e => { e.preventDefault(); const body = $('#mi').value.trim(); if (!body) return; $('#mi').value = '';
    const { data, error } = await sb.from('messages').insert({ carpool_id: id, family_id: me.id, body }).select().single();
    if (error) { $('#mi').value = body; return fail(error); } addMsg(data, nameOf); };
  $('#leave').onclick = async () => {
    const b = $('#leave'); if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to confirm'; return; }
    const { error } = cp.created_by === me.id ? await sb.from('carpools').delete().eq('id', id) : await sb.from('carpool_members').delete().eq('carpool_id', id).eq('family_id', me.id);
    if (error) return fail(error); location.hash = 'carpools';
  };
  chatSub = sb.channel('cp-' + id).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `carpool_id=eq.${id}` }, p => { if (p.new.family_id !== me.id) addMsg(p.new, nameOf); }).subscribe();
}
const msgHTML = (m, nameOf) => `<div class="msg ${m.family_id === me.id ? 'me' : ''}" data-id="${m.id}"><small>${esc(m.family_id === me.id ? 'You' : nameOf[m.family_id] || 'Family')} · ${new Date(m.created_at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</small>${esc(m.body)}</div>`;
function addMsg(m, nameOf) { const c = $('#chat'); if (!c || c.querySelector(`[data-id="${m.id}"]`)) return; $('#nochat')?.remove(); c.insertAdjacentHTML('beforeend', msgHTML(m, nameOf)); c.scrollTop = c.scrollHeight; }

// ---------------- profile ----------------
function renderProfile() {
  app.innerHTML = `<section class="card"><h2>Your family</h2>${familyForm(fam)}</section>
  <section class="card"><h2>Your teams</h2><div class="list">${teams.map(t => `<div class="item"><div><h3>${esc(t.name)}</h3><div class="meta">Coach ${esc(t.coach || '')}${t.player_first_name ? ' · ' + esc(t.player_first_name) : ''}</div></div><button class="btn sm" data-leave="${esc(t.id)}">Leave</button></div>`).join('')}</div>
  <div class="actions"><a class="btn" href="#join">Join another team</a></div></section>
  <section class="card"><h2>Account</h2><p class="sub">Signed in as ${esc(me.email)}.</p><div class="actions"><button class="btn" id="out">Sign out</button><button class="btn" id="del">Remove my family from the app</button></div></section>`;
  wireFamilyForm(async () => { toast('Saved'); await loadMe(); renderProfile(); });
  app.onclick = async e => {
    const b = e.target.closest('[data-leave]'); if (!b) return;
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again'; return; }
    const { error } = await sb.from('family_teams').delete().eq('family_id', me.id).eq('team_id', b.dataset.leave);
    if (error) return fail(error); toast('You left the team'); route();
  };
  $('#out').onclick = async () => { await sb.auth.signOut(); location.hash = ''; };
  $('#del').onclick = async () => {
    const b = $('#del'); if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again: this deletes your family, requests, carpools you started and messages'; return; }
    const { error } = await sb.from('families').delete().eq('id', me.id); if (error) return fail(error);
    await sb.auth.signOut(); toast('Your family was removed'); location.hash = '';
  };
}

// ---------------- club admin ----------------
async function renderAdmin() {
  const [{ data: ts }, { data: parks }] = await Promise.all([sb.rpc('admin_teams'), sb.from('parks').select('*').order('name')]);
  const total = (ts || []).reduce((n, t) => n + Number(t.families), 0);
  app.innerHTML = `<section class="card"><h2>Club admin</h2><p class="sub">${total} team sign-ups · share each code with that team’s coach. Make a new code if one gets shared too widely.</p>
  <div class="scroll"><table><thead><tr><th>Team</th><th>Coach</th><th>Code</th><th class="n">Families</th><th class="n">Carpools</th><th></th></tr></thead><tbody>
  ${(ts || []).map(t => `<tr><td>${esc(t.name)}</td><td>${esc(t.coach || '')}</td><td><code>${esc(t.join_code)}</code></td><td class="n">${esc(t.families)}</td><td class="n">${esc(t.carpools)}</td><td><button class="btn sm" data-code="${esc(t.id)}">New code</button></td></tr>`).join('')}
  </tbody></table></div><div class="actions"><button class="btn" id="copyCodes">Copy all codes</button></div></section>
  <section class="card"><h2>Parks</h2><p class="sub">Used for drive-time estimates and drivers’ routes. Field names in the schedule are matched by park name (e.g. “Middle Creek 2” → Middle Creek).</p>
  <div class="list">${(parks || []).map(p => `<div class="item"><div><h3>${esc(p.name)}</h3><div class="meta">${esc(p.address)} · ${p.lat ? `on the map (${esc(p.lat)}, ${esc(p.lng)})` : '<b>not on the map yet</b>'}</div>
    <div class="send"><input type="text" data-ll="${esc(p.key)}" placeholder="Paste location from Google Maps, e.g. 35.6653, -78.7634" aria-label="Location for ${esc(p.name)}"><button class="btn sm" data-llsave="${esc(p.key)}">Save</button></div></div></div>`).join('')}</div>
  <p class="meta" style="margin-top:8px">If a park won’t find itself: in Google Maps, right-click the fields and click the numbers at the top of the menu to copy them, then paste here.</p>
  <div class="actions"><button class="btn" id="geo">Find parks on the map</button><span class="meta" id="geom"></span></div></section>
  <section class="card"><h2>Import the practice schedule</h2><p class="sub">On the Spring Practice Board press <b>Copy season for Sheets</b> (or select rows in a sheet with columns Date, Day, Time, Field, Team, Coach, optional Type) and paste here. Existing sessions are kept; new ones are added.</p>
  <textarea id="imp" style="min-height:140px" placeholder="Date	Day	Time	Field	Team	Coach	Type
12/02/2026	Wed	5:30-6:45	Pleasant Park 4	U12 Girls Pre GA Aspire	Kupono	Practice"></textarea>
  <label class="check" style="color:var(--ink)"><input type="checkbox" id="repl"> Replace each pasted team’s future sessions (use after a schedule change)</label>
  <div class="actions"><button class="btn pri" id="impb">Import</button><span class="meta" id="impm"></span></div></section>`;
  app.onclick = async e => {
    const ls = e.target.closest('[data-llsave]');
    if (ls) { const v = (document.querySelector(`[data-ll="${ls.dataset.llsave}"]`)?.value || '').match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
      if (!v || Math.abs(+v[1]) > 90 || Math.abs(+v[2]) > 180) return toast('Paste it like 35.6653, -78.7634');
      const { error } = await sb.from('parks').update({ lat: +(+v[1]).toFixed(5), lng: +(+v[2]).toFixed(5) }).eq('key', ls.dataset.llsave);
      if (error) return fail(error); toast('Park location saved'); return renderAdmin(); }
    const b = e.target.closest('[data-code]'); if (!b) return;
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again'; return; }
    const { error } = await sb.rpc('admin_new_code', { team: b.dataset.code }); if (error) return fail(error); toast('New code made'); renderAdmin();
  };
  $('#geo').onclick = async () => { let n = 0; for (const p of (parks || []).filter(p => !p.lat)) { $('#geom').textContent = 'Looking up ' + p.name + '…'; const g = await geocode(p.address);
      if (g) { await sb.from('parks').update({ lat: +g.latx.toFixed(5), lng: +g.lngx.toFixed(5) }).eq('key', p.key); n++; } await new Promise(r => setTimeout(r, 1100)); }
    toast(n ? `Found ${n} park${n > 1 ? 's' : ''}` : 'Nothing new found'); renderAdmin(); };
  $('#copyCodes').onclick = async () => { try { await navigator.clipboard.writeText((ts || []).map(t => `${t.name}: ${t.join_code}`).join('\n')); toast('Codes copied'); } catch { toast('Couldn’t copy – select the table instead'); } };
  $('#impb').onclick = async () => {
    const byName = Object.fromEntries((ts || []).map(t => [t.name.toLowerCase().replace(/[^a-z0-9]/g, ''), t.id]));
    const rows = [], bad = new Set();
    for (const line of $('#imp').value.split(/\r?\n/)) {
      const c = line.split(line.includes('\t') ? '\t' : ',').map(x => x.trim()); if (c.length < 5) continue;
      const us = c[0].match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/); if (us) c[0] = `${us[3].length === 2 ? '20' + us[3] : us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(c[0])) continue;
      const id = byName[c[4].toLowerCase().replace(/[^a-z0-9]/g, '')]; if (!id) { bad.add(c[4]); continue; }
      rows.push({ team_id: id, starts_on: c[0], time_label: c[2].replace('-', '–'), field: c[3], site: null, kind: /game/i.test(c[6] || '') ? 'Game' : 'Practice' });
    }
    if (!rows.length) return toast('No rows found – paste the copied season');
    $('#impb').disabled = true; $('#impm').textContent = `Importing ${rows.length}…`;
    if ($('#repl').checked) { for (const t of new Set(rows.map(r => r.team_id))) await sb.from('sessions').delete().eq('team_id', t).gte('starts_on', todayISO()); }
    let n = 0; for (let i = 0; i < rows.length; i += 400) { const { error } = await sb.from('sessions').upsert(rows.slice(i, i + 400), { onConflict: 'team_id,starts_on,time_label,field', ignoreDuplicates: true }); if (error) { $('#impb').disabled = false; return fail(error); } n += Math.min(400, rows.length - i); }
    $('#impb').disabled = false; $('#impm').textContent = `Imported ${n} sessions${bad.size ? ` · skipped unknown teams: ${[...bad].join(', ')}` : ''}`;
  };
}

boot();
