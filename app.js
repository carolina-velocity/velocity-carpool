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
const roadMi = (a, b, c, d) => { if ([a, b, c, d].some(v => v == null || isNaN(v))) return null; const R = x => x * Math.PI / 180;
  const h = Math.sin(R(c - a) / 2) ** 2 + Math.cos(R(a)) * Math.cos(R(c)) * Math.sin(R(d - b) / 2) ** 2; return 1.3 * 3958.8 * 2 * Math.asin(Math.sqrt(h)); };
const PLAN = { pickup: 'Driver picks up at home', dropoff: 'We drop off at the driver’s home', meet: 'Meet at a spot' };
const kidName = t => t?.player_first_name || t?.name || '';
const DEF_NOTIFY = { remind_driver: true, remind_rider: true, remind_unfilled: true, when: 'evening', email_needed: false, app_requests: true, app_updates: true, app_chat: true };

const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
let CLUB = null, isOwner = false, adminClubs = [], clubsAll = [];
let me = null, fam = null, teams = [], isAdmin = false, isPro = false, managed = [], chatSub = null, alertSub = null, cleanups = [];
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

const TT = { slug: null, name: 'Squadpool', short_name: 'Squadpool', motto: 'Share the drive', logo_url: 'teamtrek.png', color_primary: '#0e7c86', color_dark: '#0f2740', color_accent: '#f2b632' };
const appName = () => CLUB ? `${CLUB.short_name} Carpool` : 'Squadpool';
const clubName = () => CLUB?.name || 'your club';
function applyBrand(c) {
  const b = c || TT, r = document.documentElement.style;
  r.setProperty('--accbg', b.color_dark); r.setProperty('--c1', b.color_primary); r.setProperty('--c2', b.color_dark); r.setProperty('--c3', b.color_accent);
  r.setProperty('--acc', `light-dark(${b.color_primary}, color-mix(in srgb, ${b.color_primary} 45%, white))`);
  r.setProperty('--gold', `light-dark(color-mix(in srgb, ${b.color_accent} 70%, black), ${b.color_accent})`);
  const logo = b.logo_url || 'teamtrek.png'; $('#brandLogo').src = logo; $('#brandLogo').alt = b.name + ' logo';
  $('#brandName').textContent = c ? `${c.short_name} Carpool` : 'Squadpool'; $('#brandMotto').textContent = c ? (c.motto || 'Powered by Squadpool') : 'Share the drive';
  document.title = c ? `${c.short_name} Carpool · Squadpool` : 'Squadpool · Share the drive';
  document.querySelector('meta[name=theme-color]').content = b.color_dark;
  document.querySelector('meta[name=apple-mobile-web-app-title]').content = c ? `${c.short_name} Carpool` : 'Squadpool';
  document.querySelector('link[rel=apple-touch-icon]').href = c?.logo_url || 'tt-192.png';
}
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 3500); }
const fail = (e, fallback = 'Something went wrong. Try again.') => toast((e && e.message) || fallback);
const dayName = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' });
const dayLong = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
const dateLabel = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const todayISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const teamName = id => (teams.find(t => t.id === id) || {}).name || id;
const ago = ts => { const m = Math.round((Date.now() - new Date(ts)) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' hr ago' : new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
const relDay = d => d === todayISO() ? 'Today' : d === addDays(todayISO(), 1) ? 'Tomorrow' : dayLong(d);
const proTag = '<span class="tag pro">PRO</span>';

// ---------------- boot & routing ----------------
async function boot() {
  if (!window.__sbMock && (!CFG.supabaseUrl || !CFG.supabaseAnonKey || /PASTE/.test(CFG.supabaseAnonKey))) { app.innerHTML = '<div class="card"><h2>Almost ready</h2><p class="sub">This copy of Squadpool isn’t connected to its database yet. Add the Supabase URL and anon key to <code>config.js</code>.</p></div>'; return; }
  const qp = new URLSearchParams(location.search).get('club'); if (qp) store.set('tt-club', qp.toLowerCase());
  const { data } = await sb.auth.getSession();
  me = data.session?.user || null;
  sb.auth.onAuthStateChange((_e, session) => { const was = me?.id; me = session?.user || null; if (was !== me?.id) route(); });
  window.addEventListener('hashchange', route);
  route();
}

async function loadMe() {
  const [{ data: f }, { data: ac }, { data: own }, { data: cl }] = await Promise.all([sb.from('families').select('*').eq('id', me.id).maybeSingle(), sb.rpc('my_admin_clubs'), sb.rpc('is_owner'), sb.from('clubs').select('*')]);
  fam = f || null; isOwner = own === true; clubsAll = cl || [];
  adminClubs = (ac || []).map(x => typeof x === 'string' ? x : Object.values(x)[0]); isAdmin = adminClubs.length > 0;
  if (fam) { const [{ data: t }, { data: m }] = await Promise.all([sb.from('my_teams').select('*'), sb.from('team_managers').select('team_id').eq('family_id', me.id)]); teams = t || []; managed = (m || []).map(x => x.team_id); }
  const want = store.get('tt-club');
  CLUB = clubsAll.find(c => c.id === teams[0]?.club_id) || clubsAll.find(c => adminClubs.includes(c.id) && (!want || c.slug === want)) || clubsAll.find(c => adminClubs.includes(c.id)) || clubsAll.find(c => c.slug === want && !isOwner) || null;
  isPro = !!CLUB?.pro; applyBrand(CLUB);
  $('#adminLink').hidden = !(isAdmin || isOwner); $('#adminLink').textContent = isAdmin ? 'Admin' : 'Squadpool';
  if (fam && !alertSub) alertSub = sb.channel('alerts-' + me.id).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `family_id=eq.${me.id}` }, p => {
    const n = p.new; if (n.kind === 'chat' && location.hash === '#carpools/' + n.ref) { markRead({ kind: 'chat', ref: n.ref }); return; }
    toast(n.title); refreshBadge(); if (location.hash === '#alerts') renderAlerts(); }).subscribe();
}

async function route() {
  if (chatSub) { sb.removeChannel(chatSub); chatSub = null; }
  cleanups.splice(0).forEach(f => { try { f(); } catch {} });
  if (!me) { $('#tabs').hidden = true; $('#adminLink').hidden = true; return renderLogin(); }
  await loadMe();
  const [view, arg, arg2] = (location.hash.slice(1) || 'home').split('/');
  app.onclick = null; app.onchange = null; app.onsubmit = null;
  if (view === 'help') { $('#tabs').hidden = !fam || !teams.length; renderHelp(); return window.scrollTo(0, 0); }
  if (view === 'schedule' && isAdmin && (!fam || !teams.length)) { $('#tabs').hidden = true; app.innerHTML = '<p class="loading">Loading…</p>'; return renderSchedule(arg).catch(e => fail(e)); }
  if (view === 'owner' && isOwner) { $('#tabs').hidden = !fam || !teams.length; app.innerHTML = '<p class="loading">Loading…</p>'; return renderOwner().catch(e => { app.innerHTML = `<div class="card"><p class="err">${esc(e.message)}</p></div>`; }); }
  if (!fam && !isAdmin && isOwner && view !== 'help') { location.hash = 'owner'; return; }
  if (view === 'admin' && isAdmin) { $('#tabs').hidden = !fam || !teams.length; app.innerHTML = '<p class="loading">Loading…</p>'; return renderAdmin().catch(e => fail(e)); }
  if (!fam && isAdmin && !location.hash) { location.hash = 'admin'; return; }
  if (!fam) { $('#tabs').hidden = true; return renderSetup(); }
  if (!teams.length && view !== 'admin') { $('#tabs').hidden = true; return renderJoin(true); }
  $('#tabs').hidden = false;
  const tab = { history: 'profile', join: 'profile', schedule: 'profile', track: 'home', drive: 'home' }[view] || view;
  document.querySelectorAll('#tabs a').forEach(a => a.setAttribute('aria-current', a.dataset.tab === tab ? 'page' : 'false'));
  refreshDot(); refreshBadge();
  app.innerHTML = '<p class="loading">Loading…</p>';
  try {
    if (view === 'find') await renderFind();
    else if (view === 'carpools' && arg) await renderCarpool(arg);
    else if (view === 'carpools') await renderCarpools();
    else if (view === 'alerts') await renderAlerts();
    else if (view === 'history') await renderHistory();
    else if (view === 'schedule') await renderSchedule(arg);
    else if (view === 'track') await renderTrack(arg, arg2);
    else if (view === 'drive') await renderDrive(arg);
    else if (view === 'profile') renderProfile();
    else if (view === 'join') renderJoin(false);
    else await renderHome();
  } catch (e) { app.innerHTML = `<div class="card"><p class="err">${esc(e.message || 'Could not load this page.')}</p><a class="btn" href="#home">Back to Home</a></div>`; }
  window.scrollTo(0, 0);
}
$('#adminLink').onclick = () => { location.hash = isAdmin ? 'admin' : 'owner'; };

async function refreshDot() {
  const { data } = await sb.from('connections').select('id').eq('to_family', me.id).eq('status', 'pending');
  $('#findDot').hidden = !(data && data.length);
}
async function refreshBadge() {
  const { data } = await sb.from('notifications').select('id').is('read_at', null);
  const n = (data || []).length, b = $('#alertBadge'); b.hidden = !n; b.textContent = n > 9 ? '9+' : n;
  $('#alertsTab').setAttribute('aria-label', n ? `Alerts, ${n} new` : 'Alerts');
}
async function markRead(by) {
  let q = sb.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null);
  if (by?.kind) q = q.eq('kind', by.kind); if (by?.ref) q = q.eq('ref', by.ref); if (by?.id) q = q.eq('id', by.id);
  await q; refreshBadge();
}
const proLocked = (what, why) => { app.innerHTML = `<section class="card">${proTag}<h2 style="margin-top:6px">${esc(what)}</h2><p class="sub">${esc(why || '')} This is part of Squadpool Pro. Ask your club to turn Pro on for your families.</p><a class="btn" href="#home">Back to Home</a></section>`; };

// ---------------- sign in ----------------
async function renderLogin() {
  const want = store.get('tt-club');
  if (want && CLUB?.slug !== want) { const { data } = await sb.rpc('club_public', { club_slug: want }); CLUB = data?.[0] || null; }
  applyBrand(CLUB);
  app.innerHTML = `
  <section class="hero crest"><img src="${esc(CLUB?.logo_url || 'teamtrek.png')}" alt="${esc((CLUB?.name || 'Squadpool') + ' logo')}"><div><h1>${esc(appName())}</h1><div class="motto">${esc(CLUB?.motto || (CLUB ? 'Powered by Squadpool' : 'Share the drive'))}</div><p>${CLUB ? `Share the drive to practices and games with ${esc(CLUB.name)} families on your team.` : 'Families on the same team sharing rides to practices and games.'}</p></div></section>
  <section class="card"><h2>Sign in</h2><p class="sub">Enter your email and we’ll send you a sign-in link. No password needed.</p>
  <form id="f"><label for="em">Email</label><input type="email" id="em" autocomplete="email" required placeholder="you@example.com">
  <div class="actions"><button class="btn pri wide" id="go">Email me a sign-in link</button></div><p class="err" id="err" hidden></p></form></section>
  <section class="card"><h3>How it works</h3><div class="how">
   <div><b>1</b><span>Sign in with your email and set up your family. Takes about 2 minutes.</span></div>
   <div><b>2</b><span>Join your player’s team with the code from your coach or club.</span></div>
   <div><b>3</b><span>Ask for a ride, offer your open seats, or set up a regular carpool with families near you.</span></div></div>
  <p class="sub" style="margin-top:12px">Only families on your team can see you in the app, and they never see your address. Your address and phone go only to families you choose to ride with.</p>
  <a class="btn" href="#help">Questions? Read the help</a></section>`;
  $('#f').onsubmit = async e => {
    e.preventDefault(); const b = $('#go'); b.disabled = true;
    const { error } = await sb.auth.signInWithOtp({ email: $('#em').value.trim(), options: { emailRedirectTo: location.origin + location.pathname + (CLUB?.slug ? '?club=' + encodeURIComponent(CLUB.slug) : '') } });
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
  <label for="sa">Home address</label><p class="hint">Only shared with families you ride with. Everyone else just sees about how many miles away you are.</p><input type="text" id="sa" maxlength="80" autocomplete="street-address" placeholder="Street address" value="${esc(f.street)}">
  <label for="ci">City</label><input type="text" id="ci" maxlength="40" autocomplete="address-level2" placeholder="e.g. Apex" value="${esc(f.city)}">
  <label id="ml">Usually, we…</label><div class="seg" role="group" aria-labelledby="ml" id="mode">
   <button type="button" data-m="need" aria-pressed="${!f.id || (f.needs_ride && !f.can_drive)}">Need rides</button>
   <button type="button" data-m="drive" aria-pressed="${!!(f.can_drive && !f.needs_ride)}">Can drive</button>
   <button type="button" data-m="both" aria-pressed="${!!(f.can_drive && f.needs_ride)}">Take turns</button></div>
  <p class="hint" style="margin-top:6px">Whatever you pick, you can still ask for a ride or offer seats for any single practice. <b>Take turns</b> means you drive sometimes and ride sometimes.</p>
  <div id="seatw"><div class="row2"><div><label for="st">Spare seats</label><input type="number" id="st" min="1" max="7" value="${esc(f.seats || 2)}"></div>
   <div><label for="md">How far out of your way will you go?</label><select id="md">${[5, 10, 15, 20, 30].map(m => `<option value="${m}" ${(f.max_detour_min || 15) === m ? 'selected' : ''}>Up to ${m} min</option>`).join('')}</select></div></div></div>
  <label id="nl">Nights you’d like to carpool</label><div class="chips" role="group" aria-labelledby="nl" id="nights">${NIGHTS.map(n => `<button type="button" class="chip" data-n="${n}" aria-pressed="${nights.has(n)}">${n}</button>`).join('')}</div>
  <label for="ph">Mobile number <small style="font-weight:400">(optional, only shared with families you ride with)</small></label><input type="tel" id="ph" autocomplete="tel" maxlength="20" value="${esc(f.phone)}">
  <label for="nt">Note for other families <small style="font-weight:400">(optional)</small></label><textarea id="nt" maxlength="160" placeholder="e.g. We leave Holly Springs at 4:45; can drive Thursdays">${esc(f.note)}</textarea>
  <label class="check"><input type="checkbox" id="ag" ${f.agreed_at ? 'checked' : ''} required> I understand rides are arranged between families. ${esc(clubName())} and Squadpool provide this app only and do not arrange, screen or insure drivers.</label>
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
  app.innerHTML = `<section class="hero"><h1>Welcome to ${esc(appName())}!</h1><p>Step 1 of 2: tell us about your family. Step 2: join your player’s team.</p></section><section class="card">${familyForm({})}</section>`;
  wireFamilyForm(() => { location.hash = 'join'; route(); });
}

// ---------------- join a team ----------------
function renderJoin(first) {
  app.innerHTML = `<section class="${first ? 'hero' : 'card'}"><h1>${first ? 'Step 2: join your team' : 'Join another team'}</h1><p class="${first ? '' : 'sub'}">Enter your team’s 6-character carpool code from your coach or the club email. It keeps the app to ${esc(clubName())} families only. Players on more than one team? Join each team.</p></section>
  <section class="card"><form id="jf"><label for="cd">Team code</label><input type="text" id="cd" required maxlength="10" autocapitalize="characters" placeholder="e.g. 7F3A9C" style="text-transform:uppercase;letter-spacing:.12em">
  <label for="pl">Player’s first name <small style="font-weight:400">(optional, only shown to families you ride with)</small></label><input type="text" id="pl" maxlength="30">
  <div class="actions"><button class="btn pri" id="jb">Join team</button>${first ? '' : '<a class="btn" href="#profile">Cancel</a>'}</div><p class="err" id="err" hidden></p></form></section>`;
  $('#jf').onsubmit = async e => {
    e.preventDefault(); $('#jb').disabled = true;
    const { data, error } = await sb.rpc('join_team', { code: $('#cd').value.trim(), player: $('#pl').value.trim() });
    $('#jb').disabled = false;
    if (error) { $('#err').hidden = false; $('#err').textContent = /code|found|invalid/i.test(error.message) ? 'That code didn’t work. Check it with your coach (it’s 6 letters and numbers).' : error.message; return; }
    toast(`You joined ${data?.[0]?.team_name || 'the team'}`); location.hash = 'home'; route();
  };
}

// ---------------- home ----------------
async function renderHome() {
  const from = todayISO(), to = addDays(from, 13);
  const [{ data: sess }, { data: cps }, { data: plus }, { data: reqs }, { data: dir }, { data: offers }, { data: live }] = await Promise.all([
    sb.from('sessions').select('*').in('team_id', teams.map(t => t.id)).gte('starts_on', from).lte('starts_on', to).order('starts_on').order('time_label'),
    sb.from('carpools').select('id,name,team_id'), sb.from('carpool_riders').select('*').eq('family_id', me.id),
    sb.from('ride_requests').select('*'), sb.rpc('family_directory'), sb.from('ride_offers').select('*'),
    isPro ? sb.from('trip_locations').select('session_id,driver,updated_at') : Promise.resolve({ data: [] })]);
  await loadParks();
  const cpIds = (cps || []).map(c => c.id);
  const [{ data: rides }, { data: cpSess }] = cpIds.length ? await Promise.all([sb.from('rides').select('carpool_id,session_id,driver').in('carpool_id', cpIds),
    sb.from('sessions').select('id,team_id,starts_on,field').in('team_id', [...new Set((cps || []).map(c => c.team_id))]).gte('starts_on', from).lte('starts_on', to)]) : [{ data: [] }, { data: [] }];
  const people = {}; for (const c of cps || []) { const { data } = await sb.rpc('carpool_people', { cp: c.id }); for (const p of data || []) people[p.family_id] = p.family_name; }
  const dirBy = {}; for (const f of dir || []) dirBy[f.family_id] = f;
  const nm = id => people[id] || dirBy[id]?.family_name || 'A team family';
  const sessBy = Object.fromEntries((sess || []).map(s => [s.id, s]));
  const cover = s => {
    for (const c of (cps || []).filter(c => c.team_id === s.team_id)) { const r = (rides || []).find(x => x.carpool_id === c.id && x.session_id === s.id); return { c, r }; }
    for (const p of (plus || []).filter(p => p.team_id === s.team_id)) { const c = (cps || []).find(x => x.id === p.carpool_id); if (!c) continue;
      const m = (cpSess || []).find(x => x.team_id === c.team_id && x.starts_on === s.starts_on && parkOf(x.field) === parkOf(s.field));
      if (m) return { c, r: (rides || []).find(x => x.carpool_id === c.id && x.session_id === m.id), plus: true }; }
    return null; };
  const trips = []; for (const s of sess || []) { const k = s.starts_on + '|' + parkOf(s.field); let t = trips.find(x => x.k === k); if (!t) trips.push(t = { k, day: s.starts_on, list: [] }); t.list.push(s); }
  trips.sort((x, y) => x.day < y.day ? -1 : x.day > y.day ? 1 : 0);
  const seatsLeft = o => o.seats - (reqs || []).filter(q => q.session_id === o.session_id && q.driver === o.family_id && q.status === 'taken').reduce((n, q) => n + q.riders, 0);
  const inTrip = (t, sid) => t.list.some(s => s.id === sid);
  const isLive = (sid, drv) => (live || []).find(l => l.session_id === sid && l.driver === drv);
  const info = t => {
    if (t.list.every(s => s.status === 'cancelled')) return { cls: 'none', text: 'Cancelled. No ride needed.', acts: '' };
    const covers = t.list.map(cover), d = covers.find(x => x?.r?.driver), any = covers.find(Boolean);
    const q = (reqs || []).find(x => x.family_id === me.id && inTrip(t, x.session_id));
    const mine = (offers || []).find(o => o.family_id === me.id && inTrip(t, o.session_id));
    const giving = (reqs || []).filter(x => x.driver === me.id && x.status === 'taken' && inTrip(t, x.session_id));
    const today = t.day === todayISO();
    const startBtn = sid => isPro && today ? (isLive(sid, me.id) ? `<a class="btn sm pri" href="#drive/${sid}">Sharing location · open</a>` : `<a class="btn sm pri" href="#drive/${sid}">Start trip</a>`) : '';
    const trackBtn = (sid, drv) => isPro && isLive(sid, drv) ? `<a class="btn sm pri" href="#track/${sid}/${drv}">See where they are</a>` : '';
    if (mine) { const used = mine.seats - seatsLeft(mine); return { cls: 'drive', text: `You’re driving · ${used} of ${mine.seats} open seat${mine.seats > 1 ? 's' : ''} taken`, acts: startBtn(mine.session_id) + (used ? '' : `<button class="btn sm" data-unoffer="${mine.id}">Cancel offer</button>`) }; }
    if (d && d.r.driver === me.id) return { cls: 'drive', text: `You’re driving for ${esc(d.c.name)}`, acts: startBtn(d.r.session_id) };
    if (d) return { cls: 'ok', text: `${esc(nm(d.r.driver))} is driving (${esc(d.c.name)})`, acts: trackBtn(d.r.session_id, d.r.driver) };
    if (q?.status === 'taken') return { cls: 'ok', text: `${esc(nm(q.driver))} is driving your player${q.riders > 1 ? 's' : ''}`, acts: trackBtn(q.session_id, q.driver) + `<button class="btn sm" data-rc="${q.id}">Driver’s contact</button>` };
    if (q) return { cls: 'wait', text: 'Ride requested · waiting for a driver', acts: `<button class="btn sm" data-unreq="${q.id}">Cancel request</button>` };
    if (giving.length) return { cls: 'drive', text: `You’re driving ${giving.map(x => esc(nm(x.family_id))).join(', ')}`, acts: startBtn(giving[0].session_id) };
    return { cls: 'none', text: any ? 'Your carpool hasn’t picked a driver' : 'No carpool for this one. Driving yourself? Nothing to do.',
      acts: `${any ? `<a class="btn sm" href="#carpools/${any.c.id}">Pick a driver</a>` : ''}<button class="btn sm pri" data-req="${(t.list.find(s => s.status !== 'cancelled') || t.list[0]).id}" data-n="${t.list.filter(s => s.status !== 'cancelled').length}" data-note="${esc(t.list.map(s => `${kidName(teams.find(x => x.id === s.team_id))} ${s.time_label}`).join(', '))}">Need a ride</button><button class="btn sm" data-offer="${(t.list.find(s => s.status !== 'cancelled') || t.list[0]).id}">Offer seats</button>` };
  };
  const kidsLine = t => t.list.map(s => { const tm = teams.find(x => x.id === s.team_id), off = s.status === 'cancelled';
    const what = s.kind === 'Game' ? `<span class="tag game">Game${s.home_away ? ' · ' + HA[s.home_away] : ''}</span>${s.opponent ? ' vs ' + esc(s.opponent) : ''}` : 'Practice';
    return `<div><b>${esc(kidName(tm))}</b>${tm?.player_first_name ? ` <span class="meta">${esc(tm.name)}</span>` : ''}${off ? ' <span class="tag cancel">Cancelled</span>' : ''}<div class="meta${off ? ' struck' : ''}">${what} · ${esc(s.time_label)} · ${esc(s.field)}</div>${s.note && !off ? `<div class="meta">“${esc(s.note)}”</div>` : ''}</div>`; }).join('');
  const slot = (t, i) => `<div class="slot" data-slot><p class="status ${i.cls}">${i.text}</p><div class="actions" style="margin-top:6px">${i.acts}</div><div class="rcbox"></div></div>`;
  const rows = trips.map(t => { const i = info(t);
    return `<div class="sess"><div class="when">${dayName(t.day)} ${dateLabel(t.day).split(' ')[1]}<small>${esc(t.list[0].time_label.split('–')[0])}</small></div>
    <div>${kidsLine(t)}${t.list.length > 1 ? '<span class="tag offer">One trip for both</span>' : ''}${slot(t, i)}</div></div>`; }).join('');
  const next = trips.find(t => !t.list.every(s => s.status === 'cancelled'));
  // the other families' asks and offers
  const open = (reqs || []).filter(q => q.status === 'open' && q.family_id !== me.id && sessBy[q.session_id]);
  const giving = (reqs || []).filter(q => q.driver === me.id && q.status === 'taken' && sessBy[q.session_id]);
  const myOffers = (offers || []).filter(o => o.family_id === me.id && sessBy[o.session_id]);
  const seats = (offers || []).filter(o => o.family_id !== me.id && sessBy[o.session_id] && seatsLeft(o) > 0 && !(reqs || []).some(q => q.family_id === me.id && q.session_id === o.session_id && q.status === 'taken'));
  const whenLine = s => `${relDay(s.starts_on)} · ${esc(s.time_label)} · ${esc(s.field)} · ${esc(teamName(s.team_id))}`;
  const away = id => { const f = dirBy[id] || {}; return `${f.town ? ' · ' + esc(f.town) : ''}${f.miles_apart != null ? ' · about ' + esc(f.miles_apart) + ' mi from you' : ''}`; };
  const reqCard = (q, act) => { const s = sessBy[q.session_id], f = dirBy[q.family_id] || {};
    return `<div class="item" data-slot><div><h3>${esc(f.family_name || 'A team family')}</h3><div class="meta">${whenLine(s)}</div>
     <div class="meta">${q.riders} player${q.riders > 1 ? 's' : ''}${away(q.family_id)}${f.i_drive_extra_min != null ? ' · adds about ' + esc(f.i_drive_extra_min) + ' min to your drive' : ''}</div>
     ${q.note ? `<div class="meta">“${esc(q.note)}”</div>` : ''}<div class="rcbox"></div></div><div class="actions" style="margin:0">${act}</div></div>`; };
  const kidsAt = s => trips.find(t => inTrip(t, s.id))?.list.length || 1;
  // getting started
  const didSomething = (cps || []).length || (reqs || []).some(q => q.family_id === me.id || q.driver === me.id) || (offers || []).some(o => o.family_id === me.id);
  const steps = [[true, 'Set up your family and join your team'], [!!fam.street, 'Add your home address so you can see who lives near you', '#profile'], [!!fam.phone, 'Add a mobile number so drivers can reach you', '#profile'], [!!didSomething, 'Ask for a ride, offer seats, or start a carpool', '#help']];
  const showStart = !steps.every(s => s[0]) && store.get('vc-start-hide') !== '1';
  app.innerHTML = `<section class="hero"><h1>Hi, ${esc(fam.family_name)}</h1><p>${teams.map(t => esc(t.player_first_name ? t.player_first_name + ' · ' + t.name : t.name)).join('<br>')}</p></section>
  ${managed.length ? `<a class="mgr" href="#schedule/${esc(managed[0])}"><span>📋 You’re the team manager${managed.length > 1 ? '' : ' for ' + esc(teamName(managed[0]))}</span><b>Manage games →</b></a>` : ''}
  ${showStart ? `<section class="card start"><div class="row-between"><h2>Getting started</h2><button class="link" id="hideStart">Hide</button></div>
    <div class="how"><div><b>🙋</b><span><b>Need a ride once?</b> Find the practice below and tap <b>Need a ride</b>. Families on your team get an alert.</span></div>
    <div><b>🚗</b><span><b>Driving anyway?</b> Tap <b>Offer seats</b> and teammates can ride along.</span></div>
    <div><b>🔁</b><span><b>Same nights every week?</b> Use <b>Find</b> to meet families near you, then start a carpool and take turns.</span></div></div>
    <ul class="steps">${steps.map(([ok, txt, href]) => `<li class="${ok ? 'done' : ''}">${ok ? '✓' : '○'} ${href && !ok ? `<a href="${href}">${esc(txt)}</a>` : esc(txt)}</li>`).join('')}</ul></section>` : ''}
  ${next ? `<section class="card next"><div class="kicker">Next up</div><h2>${relDay(next.day)}</h2><div style="margin-top:6px">${kidsLine(next)}</div>${slot(next, info(next))}</section>` : ''}
  ${giving.length || myOffers.length ? `<section class="card"><h2>Rides you’re giving</h2><div class="list">
    ${giving.map(q => reqCard(q, `<button class="btn sm pri" data-rc="${q.id}">Pickup details</button><button class="btn sm" data-release="${q.id}">Can’t make it</button>`)).join('')}
    ${myOffers.filter(o => seatsLeft(o) > 0).map(o => { const s = sessBy[o.session_id]; return `<div class="item"><div><h3>Your open seats</h3><div class="meta">${whenLine(s)}</div><div class="meta">${seatsLeft(o)} of ${o.seats} still open. Teammates can claim them.</div></div><div class="actions" style="margin:0">${o.seats === seatsLeft(o) ? `<button class="btn sm" data-unoffer="${o.id}">Cancel offer</button>` : ''}</div></div>`; }).join('')}</div></section>` : ''}
  ${seats.length ? `<section class="card"><h2>Open seats on your team</h2><p class="sub">These families are driving anyway and have room. Tap <b>Ride along</b> to take a seat.</p><div class="list">
    ${seats.map(o => { const s = sessBy[o.session_id]; return `<div class="item"><div><h3>${esc(nm(o.family_id))}</h3><div class="meta">${whenLine(s)}</div><div class="meta">${seatsLeft(o)} seat${seatsLeft(o) > 1 ? 's' : ''} left${away(o.family_id)}</div>${o.note ? `<div class="meta">“${esc(o.note)}”</div>` : ''}</div><button class="btn sm pri" data-claim="${o.id}" data-n="${Math.min(kidsAt(s), seatsLeft(o))}">Ride along</button></div>`; }).join('')}</div></section>` : ''}
  ${open.length ? `<section class="card"><h2>Teammates who need a ride</h2><p class="sub">Closest families first. Tap <b>I can drive</b> and you’ll both get each other’s contact details and the pickup address.</p>
   <div class="list">${open.sort((a, b) => (dirBy[a.family_id]?.miles_apart ?? 99) - (dirBy[b.family_id]?.miles_apart ?? 99)).map(q => reqCard(q, `<button class="btn sm pri" data-take="${q.id}">I can drive</button>`)).join('')}</div></section>` : ''}
  <section class="card"><h2>Your next two weeks</h2><p class="sub">Every practice and game for your players. Siblings at the same park on the same day show as one trip.</p>${rows || '<p class="empty">Nothing posted for the next two weeks yet. Practices come from the club and games from your team manager.</p>'}
   <p class="meta" style="margin-top:8px">A game missing or wrong? <a href="#help">See how games get added</a>.</p></section>
  ${(cps || []).length ? '' : '<section class="card"><h3>Start a regular carpool</h3><p class="sub">Driving the same nights every week? Find families near you on your team and take turns.</p><a class="btn pri" href="#find">Find families near me</a></section>'}
  <section class="card"><div class="row-between"><div><h3>Ride history ${isPro ? proTag : ''}</h3><p class="sub" style="margin:2px 0 0">Every drive you gave and ride you got this season.</p></div><a class="btn sm" href="#history">Open</a></div></section>`;
  $('#hideStart') && ($('#hideStart').onclick = () => { store.set('vc-start-hide', '1'); $('.start').remove(); });
  app.onclick = async e => {
    const b = e.target.closest('[data-req],[data-unreq],[data-take],[data-release],[data-rc],[data-offer],[data-postoffer],[data-unoffer],[data-claim],[data-cancelofr]'); if (!b) return;
    if (b.dataset.cancelofr) return renderHome();
    if (b.dataset.offer) { const box = b.closest('.actions'); box.innerHTML = `<label class="inline" for="os-${b.dataset.offer}">Open seats</label><select id="os-${b.dataset.offer}" style="width:auto">${[1, 2, 3, 4, 5, 6].map(n => `<option ${n === Math.max(1, fam.seats || 2) ? 'selected' : ''}>${n}</option>`).join('')}</select><button class="btn sm pri" data-postoffer="${b.dataset.offer}">Post</button><button class="btn sm" data-cancelofr="1">Cancel</button>`; return; }
    b.disabled = true;
    if (b.dataset.postoffer) { const s = sessBy[+b.dataset.postoffer];
      const { error } = await sb.from('ride_offers').insert({ session_id: s.id, family_id: me.id, team_id: s.team_id, seats: +$('#os-' + s.id).value });
      if (error) { b.disabled = false; return fail(error); } toast('Seats posted. Your team gets an alert.'); return renderHome(); }
    if (b.dataset.unoffer) { const { error } = await sb.from('ride_offers').delete().eq('id', b.dataset.unoffer); if (error) { b.disabled = false; return fail(error); } toast('Offer cancelled'); return renderHome(); }
    if (b.dataset.claim) { const { error } = await sb.rpc('claim_offer', { offer: b.dataset.claim, players: +b.dataset.n || 1 }); if (error) { b.disabled = false; return fail(error); } toast('You’re riding along! The driver’s contact is on that practice.'); return renderHome(); }
    if (b.dataset.req) { const s = sessBy[+b.dataset.req];
      const { error } = await sb.from('ride_requests').insert({ session_id: s.id, family_id: me.id, team_id: s.team_id, riders: +b.dataset.n || 1, note: b.dataset.n > 1 ? b.dataset.note : null });
      if (error) { b.disabled = false; return fail(error); } toast('Ride requested. Families on your team got an alert.'); return renderHome(); }
    if (b.dataset.unreq) { const { error } = await sb.from('ride_requests').delete().eq('id', b.dataset.unreq); if (error) return fail(error); toast('Request cancelled'); return renderHome(); }
    if (b.dataset.take) { const { error } = await sb.rpc('take_ride_request', { req: b.dataset.take }); if (error) { b.disabled = false; return fail(error); } toast('Thank you! You’re driving. Pickup details are under Rides you’re giving.'); return renderHome(); }
    if (b.dataset.release) { if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.disabled = false; b.textContent = 'Tap again to give it back'; return; }
      const { error } = await sb.rpc('release_ride_request', { req: b.dataset.release }); if (error) return fail(error); toast('The ride is open again and the family was told'); return renderHome(); }
    if (b.dataset.rc) { const { data, error } = await sb.rpc('ride_request_contact', { req: b.dataset.rc }); if (error || !data?.length) { b.disabled = false; return fail(error, 'Details not available'); }
      const c = data[0], q = (reqs || []).find(x => x.id === b.dataset.rc), s = sessBy[q.session_id], addr = c.street ? `${c.street}, ${c.city || ''}, NC ${c.zip || ''}` : '';
      const rt = c.role === 'rider' && addr && fam.street ? `<br><a href="${mapsDir(addrOf(fam), placeOfP(s.field), [addr])}" target="_blank" rel="noopener">Route: your home → pickup → field</a>` : '';
      const tel = c.phone ? `<br><a href="tel:${esc(c.phone.replace(/[^0-9+]/g, ''))}">${esc(c.phone)}</a> · <a href="sms:${esc(c.phone.replace(/[^0-9+]/g, ''))}">Text</a>` : '';
      b.closest('[data-slot]').querySelector('.rcbox').innerHTML = `<div class="contact"><b>${esc(c.family_name)}</b> (${c.role === 'driver' ? 'driving' : 'pickup'})<br><a href="mailto:${esc(c.email)}">${esc(c.email)}</a>${tel}${addr ? '<br>' + esc(addr) : ''}${rt}</div>`; b.remove(); }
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
  ${incoming.length ? `<section class="card"><h2>Carpool requests</h2><div class="list">${incoming.map(c => { const f = names[c.from_family] || {}; return `<div class="item"><div><h3>${esc(f.family_name || 'A team family')}</h3><div class="meta">${esc(teamName(c.team_id))} · ${esc(f.town || '')}</div>${c.message ? `<div class="meta">“${esc(c.message)}”</div>` : ''}${f.family_id ? dist(f) : ''}<div>${tags(f)}</div></div><div class="actions" style="margin:0"><button class="btn sm pri" data-yes="${c.id}">Accept</button><button class="btn sm" data-no="${c.id}">Decline</button></div></div>`; }).join('')}</div></section>` : ''}
  <section class="card"><h2>Find families near you</h2><p class="sub">Families on your way to practice come first, then the closest. Nobody sees your address here. Tap <b>Ask to carpool</b>; once they say yes you’ll both see each other’s contact details.</p>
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
  <div class="list">${(cps || []).map(c => `<a class="item" href="#carpools/${c.id}" style="text-decoration:none;color:inherit"><div><h3>${esc(c.name)}</h3><div class="meta">${esc(teamName(c.team_id))}</div></div><span class="btn sm">Open</span></a>`).join('') || '<div class="how"><div><b>1</b><span>On <a href="#find">Find</a>, tap <b>Ask to carpool</b> on families near you.</span></div><div><b>2</b><span>When they say yes, create a carpool below and add them.</span></div><div><b>3</b><span>Pick who drives each practice, or tap <b>Fill in turns</b> to share it evenly.</span></div></div>'}</div></section>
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
   <h3 style="margin-top:16px">Plus ones</h3><p class="sub" style="margin-bottom:8px">Bring a sibling from another team in the club along when their practice is at the same park on the same day.</p>
   ${(kids || []).filter(k => k.plus_one).map(k => `<div class="meta">+ ${esc(k.player_first_name || 'Sibling')} · ${esc(k.team_name)}${k.family_id === me.id ? ` <button class="btn sm" data-unplus="${esc(k.team_id)}">Remove</button>` : ''}</div>`).join('') || '<p class="meta">No plus ones yet.</p>'}
   ${plusTeams.length ? `<div class="send"><select id="pl1" aria-label="Sibling to add">${plusTeams.map(t => `<option value="${esc(t.id)}">${esc(kidName(t))}${t.player_first_name ? ' · ' + esc(t.name) : ''}</option>`).join('')}</select><button class="btn" id="pl1b">Add plus one</button></div>` : ''}
   ${addable.length ? `<label for="ad">Add a family you’ve connected with</label><div class="send"><select id="ad">${addable.map(f => `<option value="${f.family_id}">${esc(f.family_name)} · ${esc(f.town)}</option>`).join('')}</select><button class="btn" id="adb">Add</button></div>` : '<p class="meta" style="margin-top:10px">To add a family, connect with them on the Find tab first.</p>'}
  </section>
  <section class="card"><h2>Who drives</h2><p class="sub">Next four weeks. Plus ones ride along when they’re at the same park that day. Pick a driver, or fill the rotation in turns.</p>
   ${drivers.length > 1 ? '<div class="actions" style="margin-top:0"><button class="btn sm" id="auto">Fill in turns</button></div>' : ''}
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
  const chat = $('#chat'); chat.scrollTop = chat.scrollHeight; markRead({ kind: 'chat', ref: id });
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

// ---------------- alerts ----------------
const ICON = { request: '🙋', offer: '🚗', update: '✅', connect: '🤝', carpool: '👥', chat: '💬', trip: '📍' };
async function renderAlerts() {
  const { data } = await sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(60);
  const list = data || [];
  app.innerHTML = `<section class="card"><div class="row-between"><h2>Alerts</h2>${list.length ? '<button class="link" id="clr">Clear all</button>' : ''}</div>
  <p class="sub">Ride requests and open seats on your team, updates on your rides, and new carpool messages. Choose what you get in <a href="#profile">Family → Notifications</a>.</p>
  <div class="list">${list.map(n => `<a class="item alert ${n.read_at ? '' : 'unread'}" href="${esc(n.link || '#home')}"><div class="row-icon"><span class="ico" aria-hidden="true">${ICON[n.kind] || '🔔'}</span><div><h3>${esc(n.title)}</h3>${n.body ? `<div class="meta">${esc(n.body)}</div>` : ''}<div class="meta">${ago(n.created_at)}</div></div></div></a>`).join('') || '<p class="empty">Nothing yet. When a teammate needs a ride or someone drives your player, it shows up here.</p>'}</div></section>`;
  if (list.some(n => !n.read_at)) markRead();
  $('#clr') && ($('#clr').onclick = async () => { await sb.from('notifications').delete().eq('family_id', me.id); refreshBadge(); renderAlerts(); });
}

// ---------------- ride history (Pro) ----------------
async function renderHistory() {
  if (!isPro) return proLocked('Ride history', 'See every drive you gave and every ride your players got, with miles driven.');
  const { data, error } = await sb.rpc('my_history', { from_day: null }); if (error) throw error;
  const rows = data || [], drove = rows.filter(r => r.role === 'drove'), rode = rows.filter(r => r.role === 'rode');
  const miles = drove.reduce((n, r) => n + (+r.est_miles || 0), 0);
  const thanks = {}; rode.forEach(r => { thanks[r.other] = (thanks[r.other] || 0) + 1; });
  const months = {}; rows.forEach(r => { const k = new Date(r.day + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' }); (months[k] = months[k] || []).push(r); });
  app.innerHTML = `<p><a href="#profile" class="meta">← Family</a></p>
  <section class="card"><h2>Ride history ${proTag}</h2><p class="sub">The past 12 months. Miles are estimates for there and back from your home.</p>
   <div class="stats"><div><b>${drove.length}</b><span>drives you gave</span></div><div><b>${rode.length}</b><span>rides your players got</span></div><div><b>${Math.round(miles)}</b><span>miles driven (est.)</span></div></div>
   ${Object.keys(thanks).length ? `<p class="meta" style="margin-top:12px">Thanks to: ${Object.entries(thanks).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${esc(k)} (${v})`).join(', ')}</p>` : ''}</section>
  ${Object.entries(months).map(([m, list]) => `<section class="card"><h3>${esc(m)}</h3><div>${list.map(r => `<div class="sess"><div class="when">${dayName(r.day)} ${dateLabel(r.day).split(' ')[1]}<small>${esc((r.time_label || '').split('–')[0])}</small></div>
    <div><div>${r.role === 'drove' ? `<b>You drove</b> · ${esc(r.other)}` : `<b>${esc(r.other)}</b> drove`}</div><div class="meta">${esc(r.team)} · ${esc(r.field)}${r.est_miles ? ' · about ' + esc(r.est_miles) + ' mi' : ''}</div></div>
    <span class="tag ${r.role === 'drove' ? 'offer' : ''}">${r.how === 'carpool' ? 'Carpool' : 'One-off'}</span></div>`).join('')}</div></section>`).join('') || '<section class="card"><p class="empty">No past rides yet. After your first carpool or one-off ride, it shows up here.</p></section>'}`;
}

// ---------------- live trip: driver side (Pro) ----------------
async function renderDrive(sid) {
  if (!isPro) return proLocked('Live trip', 'Share your location with your riders while you drive.');
  const { data: s } = await sb.from('sessions').select('*').eq('id', +sid).maybeSingle(); await loadParks();
  if (!s) { app.innerHTML = '<div class="card"><p class="err">That practice isn’t available.</p><a class="btn" href="#home">Back</a></div>'; return; }
  app.innerHTML = `<p><a href="#home" class="meta">← Home</a></p><section class="card"><div class="kicker">Live trip ${proTag}</div><h1>To ${esc(s.field)}</h1><p class="sub">${relDay(s.starts_on)} · ${esc(s.time_label)} · ${esc(teamName(s.team_id))}</p>
   <div class="trip-stat" id="tstat">Starting… your phone may ask to share your location. Tap <b>Allow</b>.</div>
   <p class="sub" style="margin-top:12px">The families riding with you can see where you are while this screen stays open. If you switch apps or lock the phone, sharing pauses until you come back. Please don’t use your phone while driving: set it in a mount before you leave.</p>
   <div class="actions"><button class="btn pri wide" id="end">End trip</button></div></section>`;
  if (!navigator.geolocation) { $('#tstat').textContent = 'This phone or browser can’t share location.'; return; }
  let last = 0, wake = null, n = 0;
  const send = async p => { const now = Date.now(); if (now - last < 15000) return; last = now;
    const { error } = await sb.from('trip_locations').upsert({ session_id: +sid, driver: me.id, lat: p.coords.latitude, lng: p.coords.longitude, updated_at: new Date().toISOString() }, { onConflict: 'session_id,driver' });
    n++; $('#tstat') && ($('#tstat').innerHTML = error ? 'Couldn’t share your location: ' + esc(error.message) : `<b>Sharing your location</b><br><span class="meta">Updated ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}${n === 1 ? ' · your riders got an alert' : ''}</span>`); };
  const w = navigator.geolocation.watchPosition(send, e => { $('#tstat') && ($('#tstat').textContent = e.code === 1 ? 'Location is turned off for this app. On iPhone: Settings → Privacy → Location Services → Safari Websites → While Using. Then reopen this page.' : 'Looking for your location…'); }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
  try { wake = await navigator.wakeLock?.request('screen'); } catch {}
  cleanups.push(() => { navigator.geolocation.clearWatch(w); try { wake?.release(); } catch {} });
  $('#end').onclick = async () => { await sb.from('trip_locations').delete().eq('session_id', +sid).eq('driver', me.id); toast('Trip ended. Thanks for driving!'); location.hash = 'home'; };
}

// ---------------- live trip: rider side (Pro) ----------------
let LEAF = null;
function leaflet() {
  if (window.L) return Promise.resolve(window.L);
  return LEAF || (LEAF = new Promise((ok, no) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(l);
    const s = document.createElement('script'); s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; s.onload = () => ok(window.L); s.onerror = no; document.head.appendChild(s); }));
}
async function renderTrack(sid, drv) {
  if (!isPro) return proLocked('Live trip', 'See where your player’s driver is on the way.');
  const [{ data: s }, { data: rows }, { data: dir }] = await Promise.all([sb.from('sessions').select('*').eq('id', +sid).maybeSingle(), sb.from('trip_locations').select('*').eq('session_id', +sid).eq('driver', drv), sb.rpc('family_directory')]);
  await loadParks(); const park = s ? PARKS[parkOf(s.field)] : null, who = (dir || []).find(f => f.family_id === drv)?.family_name || 'Your driver';
  app.innerHTML = `<p><a href="#home" class="meta">← Home</a></p><section class="card"><div class="kicker">Live trip ${proTag}</div><h2>${esc(who)}</h2><p class="sub">${s ? `${relDay(s.starts_on)} · ${esc(s.time_label)} · ${esc(s.field)}` : ''}</p>
   <div id="map" class="map" role="img" aria-label="Map showing where the driver is"></div><div class="trip-stat" id="tinfo">Loading…</div></section>`;
  let L = null, map = null, car = null; try { L = await leaflet(); } catch { $('#map').remove(); }
  const show = row => {
    if (!$('#tinfo')) return;
    if (!row) { $('#tinfo').innerHTML = `<b>Not sharing right now</b><br><span class="meta">${esc(who)} hasn’t started the trip yet, or it has ended. This page updates by itself.</span>`; return; }
    const toMe = roadMi(row.lat, row.lng, fam.lat == null ? null : +fam.lat, fam.lng == null ? null : +fam.lng), toPark = park?.lat ? roadMi(row.lat, row.lng, +park.lat, +park.lng) : null;
    $('#tinfo').innerHTML = `<b>${esc(who)} is on the way</b><br>${toMe != null ? `About ${toMe.toFixed(1)} mi from your home` : ''}${toMe != null && toPark != null ? ' · ' : ''}${toPark != null ? `about ${toPark.toFixed(1)} mi from ${esc(park.name)}` : ''}<br><span class="meta">Updated ${ago(row.updated_at)}</span>`;
    if (!L || !$('#map')) return;
    if (!map) { map = L.map('map', { zoomControl: true }).setView([row.lat, row.lng], 13);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map);
      if (park?.lat) L.marker([+park.lat, +park.lng]).addTo(map).bindTooltip(park.name);
      car = L.circleMarker([row.lat, row.lng], { radius: 11, color: '#591426', fillColor: '#d4bd71', fillOpacity: 1, weight: 4 }).addTo(map).bindTooltip(who, { permanent: true, direction: 'top', offset: [0, -10] });
    } else { car.setLatLng([row.lat, row.lng]); map.panTo([row.lat, row.lng]); }
  };
  show(rows?.[0]);
  const ch = sb.channel('trip-' + sid + '-' + drv).on('postgres_changes', { event: '*', schema: 'public', table: 'trip_locations', filter: `session_id=eq.${+sid}` }, p => { const r = p.new?.driver ? p.new : p.old; if (r?.driver === drv) show(p.eventType === 'DELETE' ? null : p.new); }).subscribe();
  const poll = setInterval(async () => { const { data } = await sb.from('trip_locations').select('*').eq('session_id', +sid).eq('driver', drv); show(data?.[0]); }, 20000);
  cleanups.push(() => { sb.removeChannel(ch); clearInterval(poll); try { map?.remove(); } catch {} });
  markRead({ kind: 'trip', ref: String(sid) });
}

// ---------------- family (settings) ----------------
function renderProfile() {
  const n = { ...DEF_NOTIFY, ...(fam.notify || {}) };
  const ck = (k, label) => `<label class="check"><input type="checkbox" data-nf="${k}" ${n[k] ? 'checked' : ''}> ${label}</label>`;
  app.innerHTML = `<nav class="jump" aria-label="On this page"><a href="#ff-card" data-jump="ff-card">Family</a><a href="#nf-card" data-jump="nf-card">Notifications</a><a href="#tm-card" data-jump="tm-card">Teams</a><a href="#history">Ride history</a><a href="#help">Help</a></nav>
  <section class="card" id="ff-card"><h2>Your family</h2>${familyForm(fam)}</section>
  <section class="card" id="nf-card"><h2>Notifications ${proTag}</h2>${isPro ? `
   <h3 style="margin-top:12px">Email reminders</h3>
   ${ck('remind_driver', 'When I’m driving: who to pick up, where and their phone numbers')}
   ${ck('remind_rider', 'When someone is driving my player')}
   ${ck('remind_unfilled', 'When my ride request still has no driver')}
   <label for="nwhen">Send reminders</label><select id="nwhen"><option value="evening" ${n.when === 'evening' ? 'selected' : ''}>The evening before (about 7 PM)</option><option value="morning" ${n.when === 'morning' ? 'selected' : ''}>The morning of (about 7 AM)</option><option value="both" ${n.when === 'both' ? 'selected' : ''}>Both</option></select>
   ${ck('email_needed', 'Also email me when a teammate still needs a ride (sent with the reminders)')}
   <h3 style="margin-top:18px">Alerts in the app</h3>
   ${ck('app_requests', 'Teammates asking for a ride or offering seats')}
   ${ck('app_updates', 'Updates on my rides and carpools (a driver said yes, a ride changed, a carpool request)')}
   ${ck('app_chat', 'New carpool chat messages')}
   <div class="actions"><button class="btn pri" id="nsave">Save notifications</button></div>` : '<p class="sub">Choose which reminders and alerts you get. Part of Squadpool Pro; ask your club to turn it on.</p>'}</section>
  <section class="card" id="tm-card"><h2>Your teams</h2><div class="list">${teams.map(t => `<div class="item"><div><h3>${esc(t.name)}</h3><div class="meta">Coach ${esc(t.coach || '')}${t.player_first_name ? ' · ' + esc(t.player_first_name) : ''}${managed.includes(t.id) ? ' · <b>you’re the team manager</b>' : ''}</div></div><div class="actions" style="margin:0">${managed.includes(t.id) ? `<a class="btn sm pri" href="#schedule/${esc(t.id)}">Manage games</a>` : ''}<button class="btn sm" data-leave="${esc(t.id)}">Leave</button></div></div>`).join('')}</div>
  <div class="actions"><a class="btn" href="#join">Join another team</a></div></section>
  <section class="card"><div class="row-between"><div><h3>Ride history ${isPro ? proTag : ''}</h3><p class="sub" style="margin:2px 0 0">Drives you gave, rides you got, miles driven.</p></div><a class="btn sm" href="#history">Open</a></div></section>
  <section class="card"><h2>Account</h2><p class="sub">Signed in as ${esc(me.email)}.</p><div class="actions"><a class="btn" href="#help">Help</a><button class="btn" id="out">Sign out</button><button class="btn" id="del">Remove my family from the app</button></div></section>`;
  wireFamilyForm(async () => { toast('Saved'); await loadMe(); renderProfile(); });
  $('#nsave') && ($('#nsave').onclick = async () => { const v = { ...n, when: $('#nwhen').value }; document.querySelectorAll('[data-nf]').forEach(c => { v[c.dataset.nf] = c.checked; });
    const { error } = await sb.from('families').update({ notify: v }).eq('id', me.id); if (error) return fail(error); fam.notify = v; toast('Notification settings saved'); });
  app.onclick = async e => {
    const j = e.target.closest('[data-jump]'); if (j) { e.preventDefault(); document.getElementById(j.dataset.jump)?.scrollIntoView({ behavior: 'smooth' }); return; }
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

// ---------------- help ----------------
function renderHelp() {
  const qa = [
    ['Getting started', [
      ['What is this app?', `${esc(appName())} is ${esc(clubName())}’s carpool app, powered by Squadpool, for sharing rides to practices and games. It’s free for families and only families on your team can see you.`],
      ['How do I join my team?', 'Use the 6-character team code from your coach or the club email. Players on more than one team? Join each team from <b>Family → Join another team</b>. Practices for every player show together on Home.'],
      ['Can I put the app on my phone’s home screen?', 'Yes. iPhone: open the app in Safari, tap the Share button, then <b>Add to Home Screen</b>. Android: tap the ⋮ menu in Chrome, then <b>Add to Home screen</b>.']]],
    ['Getting a ride', [
      ['I need a ride for one practice. What do I do?', 'On <b>Home</b>, find the practice and tap <b>Need a ride</b>. Families on your team get an alert. When someone says yes, the practice shows who’s driving, and you can tap <b>Driver’s contact</b>.'],
      ['Someone offered open seats. How do I take one?', 'Open seats show on Home under <b>Open seats on your team</b>. Tap <b>Ride along</b>. The seat is yours right away.'],
      ['Plans changed and I don’t need the ride.', 'Tap <b>Cancel request</b> on that practice. If a driver had already said yes, they get an alert.']]],
    ['Driving', [
      ['I’m driving anyway and have room.', 'On Home, tap <b>Offer seats</b> on that practice and pick how many. Your team gets an alert and families can claim a seat.'],
      ['A teammate needs a ride and I can help.', 'Under <b>Teammates who need a ride</b>, tap <b>I can drive</b>. Their address, phone and a Google Maps route show under <b>Rides you’re giving</b> → <b>Pickup details</b>.'],
      ['I can’t make a ride I said yes to.', 'Under <b>Rides you’re giving</b>, tap <b>Can’t make it</b>. The ride opens again and the family gets an alert.']]],
    ['Games', [
      ['My team’s game isn’t showing (or the time is wrong).', 'Games are added by your team’s <b>team manager</b>, a parent the club picks for each team. Let your team manager know, and once they update it, everyone on the team sees the change and gets an alert.'],
      ['Who adds practices and games?', 'The club adds practices for every team. Each team manager adds, changes and cancels their own team’s games.'],
      ['A game was cancelled. What happens to my ride?', 'The game shows as <b>Cancelled</b> on Home and no ride is needed. Everyone on the team gets an alert.'],
      ['I’m the team manager. How do I add games?', 'Go to <b>Family</b>, find your team and tap <b>Manage games</b>. Add one game at a time, or paste the whole season from a spreadsheet. You can edit, cancel or delete games there too.']]],
    ['Regular carpools', [
      ['How do I set up a carpool for the same nights every week?', '1. On <b>Find</b>, tap <b>Ask to carpool</b> on families near you. 2. When they say yes, go to <b>Carpools</b> and create one. 3. Add the families and pick who drives each practice, or tap <b>Fill in turns</b>.'],
      ['How do the kids get to the driver?', 'In each carpool, every family picks: the driver picks us up, we drop off at the driver’s house, or we meet at a spot (like a store parking lot halfway).'],
      ['My kids are on different teams. Can a sibling ride along?', 'Yes. Siblings at the same park on the same day show as one trip. In a carpool, use <b>Add plus one</b> to bring a sibling from another team.'],
      ['What if a family lives out of the way?', 'Find shows about how many miles apart you are and how many minutes a pickup would add, with an <b>On the way</b> or <b>Out of the way</b> tag. For out-of-the-way families, meeting halfway works well.']]],
    ['Pro features', [
      ['What is the live trip?', 'When the driver taps <b>Start trip</b> on the day of practice, the families riding with them get an alert and can watch the car on a map. Sharing only runs while the driver keeps the app open, and it stops when they tap <b>End trip</b>.'],
      ['What reminders will I get?', 'By email, the evening before (or the morning of, your choice): drivers get who to pick up and where; families get who’s driving. Change this in <b>Family → Notifications</b>.'],
      ['Where is my ride history?', '<b>Family → Ride history</b> shows the drives you gave, the rides your players got and miles driven.']]],
    ['Privacy and safety', [
      ['Who can see my address and phone?', 'Only families you ride with: your carpool, or the one family on a single ride. Everyone else on your team sees your family name, town and about how far away you live.'],
      ['Does the club check drivers?', 'No. Rides are arranged between families, and ${esc(clubName())} and Squadpool provide the app only. Ride with families you know and are comfortable with, and follow car seat and booster rules.'],
      ['How do I leave?', '<b>Family → Remove my family from the app</b> deletes your family, requests and messages.']]]];
  app.innerHTML = `<p><a href="#home" class="meta">← Back</a></p><section class="card"><h1>Help</h1><p class="sub">Quick answers about ${esc(appName())}. Tap a question to open it.</p></section>
  ${qa.map(([h, list]) => `<section class="card"><h2>${esc(h)}</h2>${list.map(([q, a]) => `<details class="faq"><summary>${esc(q)}</summary><p>${a}</p></details>`).join('')}</section>`).join('')}`;
}

// ---------------- schedule import (practices and games), shared by club admins and team managers ----------------
const normName = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const TEMPLATE = {
  practice: 'Date\tDay\tTime\tField\tTeam\tCoach\n12/02/2026\tWed\t5:30-6:45\tPleasant Park 4\tU12 Girls Pre GA Aspire\tKupono',
  game: 'Date\tTime\tLocation\tTeam\tOpponent\tHome/Away\tNote\n12/05/2026\t10:00-11:30\tLee County 5\tU14 Boys MLS Next\tNCFC Youth\tAway\tWhite jerseys'
};
function parseSchedule(text, mode, byName, fixedTeam) {
  const lines = String(text || '').split(/\r?\n/).filter(l => l.trim()), rows = [], bad = new Set();
  if (!lines.length) return { rows, bad };
  const sep = lines[0].includes('\t') ? '\t' : ',', hn = s => s.toLowerCase().replace(/[^a-z]/g, '');
  const head = lines[0].split(sep).map(hn), hasHead = head.includes('date');
  const at = names => head.findIndex(h => names.includes(h));
  const col = hasHead ? { date: at(['date']), time: at(['time', 'start', 'starttime']), field: at(['field', 'location', 'site', 'park', 'venue']), team: at(['team']), type: at(['type', 'kind']), opp: at(['opponent', 'vs', 'against']), ha: at(['homeaway', 'ha', 'homeoraway']), note: at(['note', 'notes']) }
    : mode === 'game' ? { date: 0, time: 1, field: 2, team: 3, opp: 4, ha: 5, note: 6, type: -1 } : { date: 0, time: 2, field: 3, team: 4, type: 6, opp: -1, ha: -1, note: -1 };
  for (const line of hasHead ? lines.slice(1) : lines) {
    const c = line.split(sep).map(x => x.trim()), g = k => col[k] >= 0 ? (c[col[k]] || '') : '';
    let d = g('date'); const us = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/); if (us) d = `${us[3].length === 2 ? '20' + us[3] : us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const tid = fixedTeam || byName[normName(g('team'))]; if (!tid) { if (g('team')) bad.add(g('team')); continue; }
    const field = g('field'), time = g('time'); if (!field || !time) continue;
    const kind = mode === 'game' || /game/i.test(g('type')) ? 'Game' : 'Practice';
    const row = { team_id: tid, starts_on: d, time_label: time.replace(/\s*-\s*/, '–'), field, site: null, kind };
    if (kind === 'Game') Object.assign(row, { opponent: g('opp') || null, home_away: /^a/i.test(g('ha')) ? 'away' : /^h/i.test(g('ha')) ? 'home' : null, note: g('note') || null });
    rows.push(row);
  }
  return { rows, bad };
}
// The import box: mode switch (club admin only), template, paste, replace option
function importBox(id, { fixedTeam = null, gamesOnly = false } = {}) {
  return `<div id="${id}" class="importer">
  ${gamesOnly ? '' : '<div class="seg" role="group" aria-label="What are you importing?" data-imode><button type="button" data-m="practice" aria-pressed="true">Practices</button><button type="button" data-m="game" aria-pressed="false">Games</button></div>'}
  <ol class="mini-steps"><li>Tap <b>Copy template</b> and paste it into a Google Sheet.</li><li>Fill in one row per ${gamesOnly ? 'game' : '<span data-word>practice</span>'}${fixedTeam ? '' : ' (team names must match the app)'}.</li><li>Copy all the rows, including the header, and paste them below.</li></ol>
  <div class="actions" style="margin-top:6px"><button type="button" class="btn sm" data-tpl>Copy template</button></div>
  <textarea data-paste style="min-height:130px;margin-top:10px" aria-label="Paste the schedule here" placeholder="Paste here"></textarea>
  <label class="check" style="color:var(--ink)"><input type="checkbox" data-repl> <span data-repltxt>Replace upcoming ${gamesOnly ? 'games' : 'practices'} for the teams you paste (use after a schedule change)</span></label>
  <div class="actions"><button type="button" class="btn pri" data-imp>Import</button><span class="meta" data-msg></span></div></div>`;
}
function wireImport(id, { byName = {}, fixedTeam = null, gamesOnly = false, done } = {}) {
  const box = document.getElementById(id); if (!box) return;
  let mode = gamesOnly ? 'game' : 'practice';
  const sync = () => { box.querySelectorAll('[data-imode] button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === mode));
    box.querySelectorAll('[data-word]').forEach(w => { w.textContent = mode === 'game' ? 'game' : 'practice'; });
    box.querySelector('[data-repltxt]').textContent = `Replace upcoming ${mode === 'game' ? 'games' : 'practices'} for ${fixedTeam ? 'this team' : 'the teams you paste'} (use after a schedule change)`; };
  box.onclick = async e => {
    const m = e.target.closest('[data-imode] [data-m]'); if (m) { mode = m.dataset.m; return sync(); }
    if (e.target.closest('[data-tpl]')) { let t = TEMPLATE[mode]; if (fixedTeam) t = t.split('\n').map(l => l.split('\t').filter((_, i) => i !== 3).join('\t')).join('\n');
      try { await navigator.clipboard.writeText(t); toast('Template copied. Paste it into a Google Sheet.'); } catch { box.querySelector('[data-paste]').value = t; toast('Template added to the box. Copy it from there.'); } return; }
    const b = e.target.closest('[data-imp]'); if (!b) return;
    const { rows, bad } = parseSchedule(box.querySelector('[data-paste]').value, mode, byName, fixedTeam), msg = box.querySelector('[data-msg]');
    if (!rows.length) return toast(`No ${mode === 'game' ? 'games' : 'practices'} found. Check the dates and that you copied the header row.`);
    b.disabled = true; msg.textContent = `Importing ${rows.length}…`;
    if (box.querySelector('[data-repl]').checked) for (const t of new Set(rows.map(r => r.team_id))) await sb.from('sessions').delete().eq('team_id', t).eq('kind', mode === 'game' ? 'Game' : 'Practice').gte('starts_on', todayISO());
    let n = 0; for (let i = 0; i < rows.length; i += 400) { const { error } = await sb.from('sessions').upsert(rows.slice(i, i + 400), { onConflict: 'team_id,starts_on,time_label,field', ignoreDuplicates: true }); if (error) { b.disabled = false; msg.textContent = ''; return fail(error); } n += Math.min(400, rows.length - i); }
    b.disabled = false; msg.textContent = `Imported ${n} ${mode === 'game' ? 'game' : 'practice'}${n === 1 ? '' : 's'}${bad.size ? ` · skipped unknown teams: ${[...bad].join(', ')}` : ''}`;
    box.querySelector('[data-paste]').value = ''; done?.();
  };
  sync();
}

// ---------------- team schedule: games for one team (team managers and club admins) ----------------
const to24 = t => { const m = String(t || '').match(/(\d{1,2}):(\d{2})/); if (!m) return ''; let h = +m[1]; if (h >= 1 && h <= 7) h += 12; return String(h).padStart(2, '0') + ':' + m[2]; };
const to12 = t => { const m = String(t || '').match(/^(\d{2}):(\d{2})/); if (!m) return ''; const h = +m[1] % 12 || 12; return h + ':' + m[2]; };
const HA = { home: 'Home', away: 'Away' };
function gameForm(g = {}) {
  const [s, e] = String(g.time_label || '').split('–');
  return `<form class="gform card-in" data-gid="${g.id || ''}">
   <div class="row2"><label>Date<input type="date" name="d" required value="${esc(g.starts_on || '')}"></label><label>Opponent<input type="text" name="o" maxlength="60" placeholder="e.g. NCFC Youth" value="${esc(g.opponent)}"></label></div>
   <div class="row2"><label>Starts<input type="time" name="s" required value="${to24(s)}"></label><label>Ends<input type="time" name="e" value="${to24(e)}"></label></div>
   <label>Location and field<input type="text" name="f" list="parklist" required maxlength="80" placeholder="e.g. Lee County 5" value="${esc(g.field)}"></label>
   <label>Home or away</label><div class="seg" role="group" aria-label="Home or away" data-ha><button type="button" data-h="home" aria-pressed="${g.home_away === 'home'}">Home</button><button type="button" data-h="away" aria-pressed="${g.home_away === 'away'}">Away</button></div>
   <label>Note for families <small style="font-weight:400">(optional)</small><input type="text" name="n" maxlength="160" placeholder="e.g. Arrive 45 minutes early, white jerseys" value="${esc(g.note)}"></label>
   <div class="actions"><button class="btn pri">Save game</button><button type="button" class="btn" data-closeform>Cancel</button></div></form>`;
}
async function renderSchedule(teamId) {
  const mine = managed.includes(teamId);
  if (!mine && !isAdmin) { app.innerHTML = '<div class="card"><p class="err">Only this team’s manager can change its games.</p><a class="btn" href="#home">Back</a></div>'; return; }
  await loadParks();
  const [{ data: games }, { data: at }] = await Promise.all([
    sb.from('sessions').select('*').eq('team_id', teamId).eq('kind', 'Game').gte('starts_on', todayISO()).order('starts_on').order('time_label'),
    isAdmin ? sb.rpc('admin_teams') : Promise.resolve({ data: [] })]);
  const tname = teams.find(t => t.id === teamId)?.name || (at || []).find(t => t.id === teamId)?.name || teamId;
  app.innerHTML = `<p><a href="${mine ? '#profile' : '#admin'}" class="meta">← ${mine ? 'Family' : 'Club admin'}</a></p>
  <section class="card"><div class="kicker">Team manager</div><h1>${esc(tname)} games</h1><p class="sub">Families on the team see these on Home and can ask for rides or offer seats. When you add, change or cancel a game in the next 3 weeks, they get an alert.</p>
   <div class="actions"><button class="btn pri" id="addG">+ Add a game</button></div><div id="newG"></div></section>
  <section class="card"><h2>Upcoming games</h2><div class="list" id="glist">${(games || []).map(g => `<div class="item" data-row="${g.id}"><div>
     <h3>${relDay(g.starts_on)}${g.status === 'cancelled' ? ' <span class="tag cancel">Cancelled</span>' : ''}</h3>
     <div class="${g.status === 'cancelled' ? 'meta struck' : 'meta'}">${esc(g.time_label)} · ${esc(g.field)}${g.opponent ? ' · vs ' + esc(g.opponent) : ''}${g.home_away ? ' · ' + HA[g.home_away] : ''}</div>${g.note ? `<div class="meta">“${esc(g.note)}”</div>` : ''}<div class="editbox"></div></div>
     <div class="actions" style="margin:0"><button class="btn sm" data-edit="${g.id}">Edit</button>${g.status === 'cancelled' ? `<button class="btn sm" data-restore="${g.id}">It’s back on</button>` : `<button class="btn sm" data-cancelg="${g.id}">Cancel game</button>`}<button class="btn sm" data-delg="${g.id}">Delete</button></div></div>`).join('') || '<p class="empty">No upcoming games yet. Tap <b>Add a game</b>, or paste the whole season below.</p>'}</div>
   <p class="meta" style="margin-top:10px"><b>Cancel game</b> keeps it on the schedule as cancelled and tells families. <b>Delete</b> is for a game entered by mistake.</p></section>
  <section class="card"><details><summary class="sum-h">Paste a whole season of games</summary><p class="sub" style="margin-top:8px">Got the schedule in a spreadsheet? Add all the games at once.</p>${importBox('tmImp', { fixedTeam: teamId, gamesOnly: true })}</details></section>
  <datalist id="parklist">${Object.values(PARKS).map(p => `<option value="${esc(p.name)}">`).join('')}</datalist>`;
  wireImport('tmImp', { fixedTeam: teamId, gamesOnly: true, done: () => renderSchedule(teamId) });
  const save = async f => {
    const fd = new FormData(f), s = to12(fd.get('s')), e = to12(fd.get('e')), ha = f.querySelector('[data-ha] [aria-pressed=true]')?.dataset.h || null;
    const row = { team_id: teamId, kind: 'Game', starts_on: fd.get('d'), time_label: e ? `${s}–${e}` : s, field: String(fd.get('f')).trim(), opponent: String(fd.get('o')).trim() || null, home_away: ha, note: String(fd.get('n')).trim() || null };
    if (row.starts_on < todayISO()) return toast('Pick today or a later date.');
    const { error } = f.dataset.gid ? await sb.from('sessions').update(row).eq('id', +f.dataset.gid) : await sb.from('sessions').insert(row);
    if (error) return fail(error, /duplicate|unique/i.test(error?.message || '') ? 'That game is already on the schedule.' : undefined);
    toast(f.dataset.gid ? 'Game updated. Families were told if it’s in the next 3 weeks.' : 'Game added'); renderSchedule(teamId);
  };
  app.onsubmit = e => { const f = e.target.closest('.gform'); if (!f) return; e.preventDefault(); save(f); };
  app.onclick = async e => {
    const h = e.target.closest('[data-ha] [data-h]'); if (h) { const on = h.getAttribute('aria-pressed') !== 'true'; h.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', 'false')); h.setAttribute('aria-pressed', on); return; }
    if (e.target.closest('#addG')) { $('#newG').innerHTML = gameForm({}); $('#newG [name=d]').focus(); return; }
    if (e.target.closest('[data-closeform]')) { e.target.closest('.gform').remove(); return; }
    const b = e.target.closest('[data-edit],[data-cancelg],[data-restore],[data-delg]'); if (!b) return;
    const g = (games || []).find(x => x.id === +(b.dataset.edit || b.dataset.cancelg || b.dataset.restore || b.dataset.delg));
    if (b.dataset.edit) { const box = b.closest('[data-row]').querySelector('.editbox'); box.innerHTML = box.innerHTML ? '' : gameForm(g); return; }
    if ((b.dataset.cancelg || b.dataset.delg) && b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again'; return; }
    const q = b.dataset.delg ? sb.from('sessions').delete().eq('id', g.id) : sb.from('sessions').update({ status: b.dataset.cancelg ? 'cancelled' : 'scheduled' }).eq('id', g.id);
    const { error } = await q; if (error) return fail(error);
    toast(b.dataset.delg ? 'Game deleted' : b.dataset.cancelg ? 'Game cancelled. Families were told.' : 'Game is back on'); renderSchedule(teamId);
  };
}

// ---------------- Squadpool owner dashboard: every club, numbers only ----------------
const familyLink = slug => location.origin + location.pathname + '?club=' + encodeURIComponent(slug);
const slugify = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
// ---- logo upload and colors picked from the logo ----
const hx = n => n.toString(16).padStart(2, '0'), toHex = ([r, g, b]) => '#' + hx(r) + hx(g) + hx(b);
const fromHex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
function rgb2hsl([r, g, b]) { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h * 60, s, l]; }
function hsl2rgb([h, s, l]) { const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l), f = n => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)); return [f(0), f(8), f(4)].map(v => Math.round(v * 255)); }
const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
const contrastWhite = c => 1.05 / (lum(c) + .05);
const darkenFor = (c, min) => { let [h, s, l] = rgb2hsl(c), out = c; while (contrastWhite(out) < min && l > .04) { l -= .03; out = hsl2rgb([h, s, l]); } return out; };
function paletteFrom(img) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64; const x = cv.getContext('2d'); x.drawImage(img, 0, 0, 64, 64);
  const px = x.getImageData(0, 0, 64, 64).data, bins = {};
  for (let i = 0; i < px.length; i += 4) { if (px[i + 3] < 128) continue; const c = [px[i], px[i + 1], px[i + 2]], [, s, l] = rgb2hsl(c); if (l > .93 || (s < .12 && l > .75)) continue;
    const k = c.map(v => v >> 4).join(','); (bins[k] = bins[k] || { n: 0, r: 0, g: 0, b: 0 }); bins[k].n++; bins[k].r += c[0]; bins[k].g += c[1]; bins[k].b += c[2]; }
  const cols = Object.values(bins).map(b => { const c = [b.r / b.n, b.g / b.n, b.b / b.n].map(Math.round), [h, s, l] = rgb2hsl(c); return { c, h, s, l, n: b.n, score: b.n * (.25 + s) * (l < .2 ? .45 : l > .8 ? .6 : 1) }; }).sort((a, b) => b.score - a.score);
  if (!cols.length) return null;
  const main = cols[0], hd = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  const accOk = o => o !== main && o.s > .25 && (hd(o.h, main.h) > 35 || Math.abs(o.l - main.l) > .3) && o.l > .35;
  const acc = cols.find(o => accOk(o) && o.l < .85) || cols.find(accOk) || cols.find(o => o !== main && o.l > .45);
  const primary = darkenFor(main.c, 4.5), [h, s, pl] = rgb2hsl(primary), dark = darkenFor(hsl2rgb([h, Math.min(1, s), Math.min(.17, pl * .6)]), 9);
  let accent = acc ? acc.c : main.l < .5 ? hsl2rgb([h, Math.max(.5, s), .62]) : [242, 182, 50];
  if (contrastWhite(accent) > 3.2) { const [ah, as] = rgb2hsl(accent); accent = hsl2rgb([ah, as, .66]); }
  return { color_primary: toHex(primary), color_dark: toHex(dark), color_accent: toHex(accent) };
}
const loadImg = src => new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = no; i.src = src; });
async function uploadLogo(file, club) {
  if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) throw new Error('Pick a PNG, JPG or WebP image.');
  if (file.size > 8e6) throw new Error('That image is too big. Pick one under 8 MB.');
  const url = URL.createObjectURL(file), img = await loadImg(url); URL.revokeObjectURL(url);
  const k = Math.min(1, 512 / Math.max(img.width, img.height)), cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const path = `${club || 'owner'}/logo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.png`;
  const { error } = await sb.storage.from('club-logos').upload(path, blob, { contentType: 'image/png', upsert: false });
  if (error) throw error;
  return { url: sb.storage.from('club-logos').getPublicUrl(path).data.publicUrl, colors: paletteFrom(img) };
}
function clubForm(c = {}, { admin = false } = {}) {
  const isNew = !c.id && !admin;
  return `<form class="gform clubform" data-cid="${c.id || ''}" ${admin ? 'data-admin="1"' : ''}>
   ${admin ? '' : `<div class="row2"><label>Club name<input type="text" name="name" required maxlength="60" placeholder="e.g. Apex United SC" value="${esc(c.name)}"></label>
   <label>Short name <small style="font-weight:400">(shows as “… Carpool”)</small><input type="text" name="short_name" required maxlength="24" placeholder="e.g. Apex United" value="${esc(c.short_name)}"></label></div>`}
   ${isNew ? `<label>Web name <small style="font-weight:400">(goes in the family link, letters and dashes)</small><input type="text" name="slug" required maxlength="30" pattern="[a-z0-9-]{2,30}" placeholder="apex-united" value=""></label>` : ''}
   <label>Motto <small style="font-weight:400">(optional)</small><input type="text" name="motto" maxlength="40" placeholder="e.g. Together we rise" value="${esc(c.motto)}"></label>
   <label>Logo</label>
   <div class="logo-pick"><img data-logoimg alt="" src="${esc(c.logo_url || 'teamtrek.png')}">
     <div><label class="btn sm pri filebtn">Upload logo<input type="file" accept="image/png,image/jpeg,image/webp" data-logofile hidden></label>
     <p class="meta" style="margin:6px 0 0">PNG or JPG. We pick the club colors from it, and you can still change them.</p>
     <details class="tiny"><summary>Or paste a link to the logo</summary><input type="url" name="logo_url" maxlength="400" placeholder="https://…/logo.png" value="${esc(c.logo_url || '')}"><button type="button" class="btn sm" data-fromlink>Pick colors from this logo</button></details>
     <span class="meta" data-logomsg></span></div></div>
   <label>Colors</label>
   <div class="colors"><label>Main<input type="color" name="color_primary" value="${esc(c.color_primary || '#1f4e79')}"></label><label>Dark<input type="color" name="color_dark" value="${esc(c.color_dark || '#0f2740')}"></label><label>Accent<input type="color" name="color_accent" value="${esc(c.color_accent || '#f2b632')}"></label></div>
   <p class="meta" data-contrast style="margin:6px 0 0"></p>
   <div class="preview" aria-hidden="true"><img alt="" src="${esc(c.logo_url || 'teamtrek.png')}"><span><b>${esc(c.short_name || 'Club')} Carpool</b><small>${esc(c.motto || 'Powered by Squadpool')}</small></span><i class="pv-btn">Need a ride</i></div>
   ${admin ? '' : isNew ? `<label>Club admin’s email <small style="font-weight:400">(they sign in with this and run their club)</small><input type="email" name="contact_email" required placeholder="director@club.org"></label>
   <label class="check" style="color:var(--ink)"><input type="checkbox" name="pro"> Start them on Pro</label>` : `<label>Main contact email<input type="email" name="contact_email" value="${esc(c.contact_email)}"></label>`}
   <div class="actions"><button class="btn pri">${isNew ? 'Create club' : 'Save changes'}</button>${admin ? '' : '<button type="button" class="btn" data-closeform>Cancel</button>'}</div></form>`;
}
function wirePreview(f, short) {
  const pv = f.querySelector('.preview'), v = n => f.querySelector(`[name=${n}]`)?.value || '';
  const upd = () => {
    pv.style.background = v('color_dark'); pv.style.borderColor = v('color_accent'); pv.querySelector('b').textContent = (v('short_name') || short || 'Club') + ' Carpool';
    pv.querySelector('small').textContent = v('motto') || 'Powered by Squadpool'; pv.querySelector('small').style.color = v('color_accent');
    pv.querySelector('.pv-btn').style.background = v('color_primary');
    const l = v('logo_url'), src = /^https:\/\//.test(l) || l === 'crest.png' ? l : 'teamtrek.png'; pv.querySelector('img').src = src; f.querySelector('[data-logoimg]').src = src;
    const low = [['color_primary', 'Main'], ['color_dark', 'Dark']].filter(([k]) => contrastWhite(fromHex(v(k))) < 4.5).map(([, n]) => n);
    f.querySelector('[data-contrast]').textContent = low.length ? `⚠ White text is hard to read on the ${low.join(' and ')} color. Pick a darker shade.` : '';
    const sl = f.querySelector('[name=slug]'); if (sl && !sl.dataset.touched) sl.value = slugify(v('short_name')); };
  const setColors = c => { if (!c) return false; for (const k in c) f.querySelector(`[name=${k}]`).value = c[k]; return true; };
  const msg = t => { f.querySelector('[data-logomsg]').textContent = t; };
  f.addEventListener('input', e => { if (e.target.name === 'slug') e.target.dataset.touched = '1'; upd(); });
  f.querySelector('[data-logofile]').onchange = async e => { const file = e.target.files[0]; if (!file) return; msg('Uploading…');
    try { const r = await uploadLogo(file, f.dataset.cid || null); f.querySelector('[name=logo_url]').value = r.url;
      msg(setColors(r.colors) ? 'Logo uploaded. Colors picked from it; adjust if you like.' : 'Logo uploaded.'); upd(); }
    catch (err) { msg(''); fail(err, 'Couldn’t upload that image.'); } e.target.value = ''; };
  f.querySelector('[data-fromlink]').onclick = async () => { const l = v('logo_url'); if (!/^https:\/\//.test(l)) return toast('Paste a link that starts with https://');
    try { const c = paletteFrom(await loadImg(l)); msg(setColors(c) ? 'Colors picked from the logo.' : 'Couldn’t find colors in that logo.'); upd(); }
    catch { msg('That site doesn’t allow reading the image. Upload the logo file instead.'); } };
  upd();
}
async function renderOwner() {
  if (!isOwner) { app.innerHTML = '<div class="card"><p class="err">Only Squadpool owners can open this.</p></div>'; return; }
  applyBrand(null);
  const { data, error } = await sb.rpc('owner_clubs'); if (error) throw error;
  const clubs = data || [], act = clubs.filter(c => c.status === 'active'), sum = k => clubs.reduce((n, c) => n + Number(c[k] || 0), 0);
  app.innerHTML = `<section class="hero tt"><div class="row-between"><div><h1>Squadpool dashboard</h1><p>Every club on Squadpool. You see numbers and settings, never families’ names, addresses or kids.</p></div><img src="teamtrek.png" alt="" class="tt-mark"></div></section>
  ${isAdmin ? '<p><a class="meta" href="#admin">← Your club admin</a></p>' : ''}
  <div class="stats four"><div><b>${act.length}</b><span>active club${act.length === 1 ? '' : 's'}</span></div><div><b>${sum('families')}</b><span>families</span></div><div><b>${sum('teams')}</b><span>teams</span></div><div><b>${sum('rides_30d')}</b><span>rides, last 30 days</span></div></div>
  <section class="card"><div class="row-between"><h2>Clubs</h2><button class="btn pri" id="newClub">+ Add a club</button></div><div id="clubNew"></div>
  <div class="list" style="margin-top:12px">${clubs.map(c => `<div class="item club" data-club="${c.id}"><div>
    <div class="row-icon2"><img src="${esc(c.logo_url || 'teamtrek.png')}" alt="" class="club-logo" style="border-color:${esc(c.color_accent)}"><div><h3>${esc(c.name)}</h3>
    <div>${c.status === 'active' ? '<span class="tag offer">Active</span>' : '<span class="tag cancel">Paused</span>'}${c.pro ? ' <span class="tag pro">PRO</span>' : ' <span class="tag">Free</span>'}</div></div></div>
    <div class="meta" style="margin-top:6px">${esc(c.families)} families · ${esc(c.teams)} teams · ${esc(c.carpools)} carpools · ${esc(c.rides_30d)} rides in 30 days · ${esc(c.alerts_7d)} alerts this week</div>
    <div class="meta">Admins: ${c.admins?.length ? c.admins.map(esc).join(', ') : '<b>none yet</b>'} · ${c.last_active ? 'last active ' + ago(c.last_active) : 'no activity yet'} · since ${new Date(c.created_at).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</div>
    <div class="manage" hidden></div></div><button class="btn sm" data-manage="${c.id}">Manage</button></div>`).join('') || '<p class="empty">No clubs yet.</p>'}</div></section>
  <section class="card"><h3>How a new club gets started</h3><div class="how">
   <div><b>1</b><span>Tap <b>Add a club</b>, set their name, colors and logo, and enter the club director’s email.</span></div>
   <div><b>2</b><span>Send the director the family link. They sign in with that email and land in <b>Admin</b>, where they add teams and import practices and games.</span></div>
   <div><b>3</b><span>The director shares each team’s join code with families. Families see the club’s own colors and logo.</span></div></div></section>`;
  const manage = c => `<div class="manage-in">
    <label>Family link</label><div class="send" style="margin-top:0"><input type="text" readonly value="${esc(familyLink(c.slug))}" aria-label="Family link"><button class="btn sm" data-copy="${esc(familyLink(c.slug))}">Copy</button></div>
    <label>Club admins</label><div class="list">${(c.admins || []).map(e => `<div class="item"><div>${esc(e)}</div><button class="btn sm" data-unadmin="${esc(e)}">Remove</button></div>`).join('') || '<p class="meta">No admins yet.</p>'}</div>
    <div class="send"><input type="email" data-newadmin placeholder="Add an admin by email" aria-label="New admin email"><button class="btn sm" data-addadmin="1">Add admin</button></div>
    <div class="actions"><button class="btn sm ${c.pro ? '' : 'pri'}" data-pro="${c.pro ? 0 : 1}">${c.pro ? 'Turn Pro off' : 'Turn Pro on'}</button><button class="btn sm" data-status="${c.status === 'active' ? 'paused' : 'active'}">${c.status === 'active' ? 'Pause club' : 'Turn club back on'}</button><button class="btn sm" data-editclub="1">Edit name, colors, logo</button></div>
    <p class="meta">Pausing hides the club’s teams from its families and stops new sign-ups. Nothing is deleted.</p><div data-editbox></div></div>`;
  const save = async (id, v, msg) => { const { error } = await sb.rpc('owner_save_club', { club: id, v }); if (error) return fail(error, /unique|duplicate/i.test(error.message) ? 'That web name is taken. Try another.' : undefined); toast(msg); renderOwner(); };
  app.onsubmit = e => { const f = e.target.closest('.clubform'); if (!f) return; e.preventDefault(); const fd = new FormData(f), v = {};
    for (const k of ['name', 'short_name', 'slug', 'motto', 'logo_url', 'color_primary', 'color_dark', 'color_accent', 'contact_email']) if (fd.has(k)) v[k] = String(fd.get(k)).trim();
    if (!f.dataset.cid) v.pro = !!fd.get('pro');
    save(f.dataset.cid || null, v, f.dataset.cid ? 'Club saved' : `${v.name} is set up. Send ${v.contact_email} the family link.`); };
  app.onclick = async e => {
    if (e.target.closest('#newClub')) { $('#clubNew').innerHTML = clubForm({}); wirePreview($('#clubNew form')); $('#clubNew [name=name]').focus(); return; }
    if (e.target.closest('[data-closeform]')) { e.target.closest('form').remove(); return; }
    const m = e.target.closest('[data-manage]'); if (m) { const box = m.closest('.club').querySelector('.manage'); box.hidden = !box.hidden; if (!box.hidden) box.innerHTML = manage(clubs.find(c => c.id === m.dataset.manage)); return; }
    const row = e.target.closest('.club'); if (!row) return; const c = clubs.find(x => x.id === row.dataset.club), b = e.target.closest('button'); if (!b) return;
    if (b.dataset.copy) { try { await navigator.clipboard.writeText(b.dataset.copy); toast('Family link copied'); } catch { toast('Select the link and copy it'); } return; }
    if (b.dataset.editclub) { const box = row.querySelector('[data-editbox]'); box.innerHTML = box.innerHTML ? '' : clubForm(c); if (box.innerHTML) wirePreview(box.querySelector('form')); return; }
    if (b.dataset.addadmin) { const em = row.querySelector('[data-newadmin]').value.trim(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return toast('Enter an email address');
      const { error } = await sb.rpc('owner_club_admin', { club: c.id, admin_email: em, add: true }); if (error) return fail(error); toast(`${em} is now an admin of ${c.short_name}`); return renderOwner(); }
    if (b.dataset.unadmin) { if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again'; return; }
      const { error } = await sb.rpc('owner_club_admin', { club: c.id, admin_email: b.dataset.unadmin, add: false }); if (error) return fail(error); toast('Admin removed'); return renderOwner(); }
    if (b.dataset.pro) return save(c.id, { pro: b.dataset.pro === '1' }, b.dataset.pro === '1' ? `Pro is on for ${c.short_name}` : `Pro is off for ${c.short_name}`);
    if (b.dataset.status) { if (b.dataset.status === 'paused' && b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to pause'; return; }
      return save(c.id, { status: b.dataset.status }, b.dataset.status === 'paused' ? `${c.short_name} is paused` : `${c.short_name} is back on`); }
  };
}

// ---------------- club admin ----------------
async function renderAdmin() {
  const ss = (() => { try { return sessionStorage.getItem('tt-aclub'); } catch { return null; } })();
  const club = adminClubs.includes(ss) ? ss : CLUB && adminClubs.includes(CLUB.id) ? CLUB.id : adminClubs[0], C = clubsAll.find(c => c.id === club) || {};
  const [{ data: tsAll }, { data: parks }] = await Promise.all([sb.rpc('admin_teams'), sb.from('parks').select('*').order('name')]);
  const ts = (tsAll || []).filter(t => t.club_id === club);
  const total = (ts || []).reduce((n, t) => n + Number(t.families), 0);
  const byName = Object.fromEntries((ts || []).map(t => [normName(t.name), t.id]));
  app.innerHTML = `<section class="card club-head"><div class="row-icon2"><img src="${esc(C.logo_url || 'teamtrek.png')}" alt="" class="club-logo"><div><div class="kicker">Club admin</div><h1>${esc(C.name || 'Your club')}</h1></div></div>
   ${adminClubs.length > 1 ? `<label for="aclub">Club</label><select id="aclub">${adminClubs.map(id => `<option value="${id}" ${id === club ? 'selected' : ''}>${esc(clubsAll.find(c => c.id === id)?.name || id)}</option>`).join('')}</select>` : ''}
   <div class="actions">${isOwner ? '<a class="btn sm" href="#owner">Squadpool dashboard</a>' : ''}${C.slug ? `<button class="btn sm" id="copyFam">Copy family link</button>` : ''}</div></section>
  <nav class="jump" aria-label="On this page"><a href="#" data-jump="a-teams">Teams &amp; codes</a><a href="#" data-jump="a-imp">Practices &amp; games</a><a href="#" data-jump="a-tm">Team managers</a><a href="#" data-jump="a-parks">Parks</a><a href="#" data-jump="a-look">Look</a><a href="#" data-jump="a-pro">Pro</a></nav>
  
  <section class="card" id="a-teams"><h2>Teams &amp; join codes</h2><p class="sub">${total} team sign-ups · share each code with that team’s coach or families. Make a new code if one gets shared too widely.</p>
  <div class="scroll"><table><thead><tr><th>Team</th><th>Coach</th><th>Code</th><th class="n">Families</th><th class="n">Carpools</th><th></th></tr></thead><tbody>
  ${(ts || []).map(t => `<tr><td>${esc(t.name)}</td><td>${esc(t.coach || '')}</td><td><code>${esc(t.join_code)}</code></td><td class="n">${esc(t.families)}</td><td class="n">${esc(t.carpools)}</td><td style="white-space:nowrap"><a class="btn sm" href="#schedule/${esc(t.id)}">Games</a> <button class="btn sm" data-code="${esc(t.id)}">New code</button></td></tr>`).join('')}
  </tbody></table></div>${ts.length ? '' : '<p class="empty">No teams yet. Add your first team below.</p>'}<div class="actions"><button class="btn" id="copyCodes">Copy all codes</button></div>
  <form id="addTeam" class="gform"><div class="row2"><label>New team name<input type="text" name="tn" required maxlength="50" placeholder="e.g. U12 Girls Blue"></label><label>Coach <small style="font-weight:400">(optional)</small><input type="text" name="tc" maxlength="40" placeholder="e.g. Sam"></label></div>
  <div class="actions"><button class="btn pri">Add team</button></div></form></section>
  <section class="card" id="a-imp"><h2>Import practices and games</h2><p class="sub">Pick what you’re importing, then paste from a spreadsheet. Anything already in the app is kept; new rows are added. Practices from the Spring Practice Board (<b>Copy season for Sheets</b>) paste straight in.</p>${importBox('adImp')}</section>
  <section class="card" id="a-tm"><h2>Team managers</h2><p class="sub">Parents who can add, change and cancel <b>games</b> for their own team (not practices). They see <b>Manage games</b> on their Family tab.</p>
   <label for="tmTeam">Team</label><select id="tmTeam"><option value="">Choose a team…</option>${(ts || []).map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select><div id="tmBox"></div></section>
  <section class="card" id="a-look"><h2>Your club’s look</h2><p class="sub">Your logo, colors and motto show for every family in your club.</p>${clubForm(C, { admin: true })}</section>
  <section class="card" id="a-pro"><h2>Squadpool Pro ${proTag}</h2><p class="sub">Pro adds ride history, notification settings and live trips for every family in the club. Chat, ride requests, open seats, carpools and games are always included.</p>
  <p><b>${C.pro ? `Pro is ON for all ${esc(C.short_name || '')} families.` : 'Your club is on the free plan.'}</b></p><p class="meta">Your plan is managed by Squadpool.</p></section>
  <section class="card" id="a-parks"><h2>Parks</h2><p class="sub">Used for drive-time estimates and drivers’ routes. Field names in the schedule are matched by park name (e.g. “Middle Creek 2” → Middle Creek).</p>
  <div class="list">${(parks || []).map(p => `<div class="item"><div><h3>${esc(p.name)}</h3><div class="meta">${esc(p.address)} · ${p.lat ? `on the map (${esc(p.lat)}, ${esc(p.lng)})` : '<b>not on the map yet</b>'}</div>
    <div class="send"><input type="text" data-ll="${esc(p.key)}" placeholder="Paste location from Google Maps, e.g. 35.6653, -78.7634" aria-label="Location for ${esc(p.name)}"><button class="btn sm" data-llsave="${esc(p.key)}">Save</button></div></div></div>`).join('')}</div>
  <p class="meta" style="margin-top:8px">If a park won’t find itself: in Google Maps, right-click the fields and click the numbers at the top of the menu to copy them, then paste here.</p>
  <div class="actions"><button class="btn" id="geo">Find parks on the map</button><span class="meta" id="geom"></span></div></section>`;
  wireImport('adImp', { byName });
  const loadTM = async team => {
    const box = $('#tmBox'); if (!team) { box.innerHTML = ''; return; }
    box.innerHTML = '<p class="loading">Loading…</p>';
    const [{ data: tms }, { data: fts }] = await Promise.all([sb.from('team_managers').select('*').eq('team_id', team), sb.from('family_teams').select('family_id,player_first_name').eq('team_id', team)]);
    const ids = [...new Set((fts || []).map(f => f.family_id))];
    const { data: fams } = ids.length ? await sb.from('families').select('id,family_name,town').in('id', ids) : { data: [] };
    const nmOf = id => (fams || []).find(f => f.id === id)?.family_name || 'A family', isTM = new Set((tms || []).map(t => t.family_id));
    const others = (fams || []).filter(f => !isTM.has(f.id)).sort((a, b) => a.family_name.localeCompare(b.family_name));
    box.innerHTML = `<div class="list" style="margin-top:12px">${(tms || []).map(t => `<div class="item"><div><h3>${esc(nmOf(t.family_id))}</h3><div class="meta">Team manager</div></div><button class="btn sm" data-untm="${t.family_id}">Remove</button></div>`).join('') || '<p class="empty">No team manager yet.</p>'}</div>
     ${others.length ? `<label for="tmPick">Make a parent on this team a team manager</label><div class="send"><select id="tmPick">${others.map(f => `<option value="${f.id}">${esc(f.family_name)}${f.town ? ' · ' + esc(f.town) : ''}</option>`).join('')}</select><button class="btn" id="tmAdd">Make manager</button></div>` : `<p class="meta" style="margin-top:8px">${ids.length ? 'Everyone on this team is already a manager.' : 'No families have joined this team yet. Once a parent joins with the team code, you can pick them here.'}</p>`}`;
    $('#tmAdd') && ($('#tmAdd').onclick = async () => { const { error } = await sb.from('team_managers').insert({ team_id: team, family_id: $('#tmPick').value }); if (error) return fail(error); toast('Team manager added'); loadTM(team); });
    box.onclick = async e => { const b = e.target.closest('[data-untm]'); if (!b) return; const { error } = await sb.from('team_managers').delete().eq('team_id', team).eq('family_id', b.dataset.untm); if (error) return fail(error); toast('Removed'); loadTM(team); };
  };
  $('#tmTeam').onchange = e => loadTM(e.target.value);
  app.onclick = async e => {
    const j = e.target.closest('[data-jump]'); if (j) { e.preventDefault(); document.getElementById(j.dataset.jump)?.scrollIntoView({ behavior: 'smooth' }); return; }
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
  const lf = $('#a-look form'); wirePreview(lf, C.short_name);
  lf.onsubmit = async e => { e.preventDefault(); const fd = new FormData(lf), v = {}; for (const k of ['motto', 'logo_url', 'color_primary', 'color_dark', 'color_accent']) v[k] = String(fd.get(k) || '').trim();
    const { error } = await sb.rpc('admin_save_brand', { club, v }); if (error) return fail(error); toast('Your club’s look is saved'); await loadMe(); renderAdmin(); };
  $('#aclub') && ($('#aclub').onchange = e => { try { sessionStorage.setItem('tt-aclub', e.target.value); } catch {} renderAdmin(); });
  $('#copyFam') && ($('#copyFam').onclick = async () => { try { await navigator.clipboard.writeText(familyLink(C.slug)); toast('Family link copied'); } catch { toast(familyLink(C.slug)); } });
  $('#addTeam').onsubmit = async e => { e.preventDefault(); const fd = new FormData(e.target);
    const { error } = await sb.rpc('admin_add_team', { club, team_name: String(fd.get('tn')).trim(), coach_name: String(fd.get('tc')).trim() || null }); if (error) return fail(error);
    toast('Team added with its own join code'); renderAdmin(); };
  $('#copyCodes').onclick = async () => { try { await navigator.clipboard.writeText((ts || []).map(t => `${t.name}: ${t.join_code}`).join('\n')); toast('Codes copied'); } catch { toast('Couldn’t copy – select the table instead'); } };
}

boot();
