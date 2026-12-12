/* BlazeOS — browser desktop environment */
(() => {
"use strict";
const $ = (s, r=document) => r.querySelector(s);
const $$ = (s, r=document) => [...r.querySelectorAll(s)];
const uid = (p='id') => p + '-' + Math.random().toString(36).slice(2,9);
const esc = s => String(s??'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp = (n,a,b) => Math.min(b, Math.max(a,n));
const fmtTime = d => d.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
const fmtDate = d => d.toLocaleDateString([], {day:'2-digit', month:'2-digit', year:'numeric'});
const fmtDateTime = d => new Date(d).toLocaleString([], {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'});

const LS_KEY = 'clouddesk.settings.v1';
const DEFAULT_SETTINGS = {
  theme:'light', accent:'#0078d4', wallpaper:'default', iconSize:76, textScale:100,
  highContrast:false, reducedMotion:false, compact:false, taskbarPos:'bottom', autoHide:false,
  smallIcons:false, showSearch:true, showTaskView:true, lockTaskbar:false,
  userName:'Ade', avatar:'A', installed:['files','browser','terminal','settings','calc','notes','calendar','clock','photos','media','sysinfo','store','recycle','editor'],
  pinned:['files','browser','terminal','notes','settings','calc'],
  startPinned:['files','browser','store','settings','calc','notes','calendar','clock','photos','media','terminal','editor'],
  bookmarks:[], history:[], brightness:100, volume:65, notifications:true, focus:false,
  widgets:false, windowLayout:{}, desktopApps:['thispc','recycle','files','browser','store','notes','terminal'], webApps:[], labels:{}, hideIcons:false, muted:false
};
let settings = {...DEFAULT_SETTINGS};
try { settings = {...settings, ...JSON.parse(localStorage.getItem(LS_KEY)||'{}')}; } catch(e) {}
if(!settings.installed.includes('thispc')) settings.installed.push('thispc');
if(!settings.desktopApps.includes('thispc') && !settings.thispcSeen){ settings.desktopApps.unshift('thispc'); settings.thispcSeen=true; }
const saveSettings = () => { try{ localStorage.setItem(LS_KEY, JSON.stringify(settings)); }catch(e){} if(backend) dbSet('settings', settings); };

/* ---------- IndexedDB storage ---------- */
let idb = null;
function openDB(){
  return new Promise((res, rej) => {
    if(!('indexedDB' in window)) return res(null);
    const rq = indexedDB.open('clouddesk', 1);
    rq.onupgradeneeded = () => { if(!rq.result.objectStoreNames.contains('kv')) rq.result.createObjectStore('kv'); };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => res(null);
  });
}
let backend = false; const pendingWrites = {};
async function detectBackend(){
  if(!/^https?:$/.test(location.protocol)) return false;
  try{ const r = await fetch('/api/health',{cache:'no-store'}); const j = await r.json(); return !!j.ok; }catch(e){ return false; }
}
function idbGet(key){
  return new Promise(res => {
    if(!idb) return res(null);
    const tx = idb.transaction('kv','readonly').objectStore('kv').get(key);
    tx.onsuccess = () => res(tx.result ?? null); tx.onerror = () => res(null);
  });
}
function idbPut(key, val){
  if(!idb) { try{localStorage.setItem('clouddesk.'+key, JSON.stringify(val));}catch(e){} return; }
  try { idb.transaction('kv','readwrite').objectStore('kv').put(val, key); } catch(e){}
}
async function dbGet(key){
  if(backend){
    try{ const r = await fetch('/api/kv/'+key,{cache:'no-store'}); if(r.ok) return await r.json(); if(r.status===404) return null; }catch(e){}
  }
  return idbGet(key);
}
function dbSet(key, val){
  idbPut(key, val);
  if(backend){
    clearTimeout(pendingWrites[key]);
    pendingWrites[key] = setTimeout(() => fetch('/api/kv/'+key,{method:'PUT',headers:{'Content-Type':'application/json','X-BlazeOS':'1'},body:JSON.stringify(val)}).catch(()=>{}), 200);
  }
}

/* ---------- Data ---------- */
let files = [], notes = [], events = [], notifications = [];
let openWindows = [], zCounter = 100, winCounter = 0;
let activeWindowId = null, fileClipboard = null, desktopSelection = new Set();
let altIndex = 0, altWindows = [];

const iconPaths = {
  files:'<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z" fill="#f7c948" stroke="#d59b00"/><path d="M3 9h18" stroke="#d59b00"/>',
  browser:'<circle cx="12" cy="12" r="9" fill="#1e9be9" stroke="#0874b5"/><path d="M3 12h18M12 3c2.7 3 2.7 15 0 18M12 3c-2.7 3-2.7 15 0 18" fill="none" stroke="#d9f2ff"/>',
  terminal:'<rect x="3" y="4" width="18" height="16" rx="2" fill="#1d232b" stroke="#535b66"/><path d="m6.5 9 3 3-3 3M11 15h5" fill="none" stroke="#51d88a" stroke-width="1.8"/>',
  settings:'<circle cx="12" cy="12" r="3.2" fill="none" stroke="#59636e" stroke-width="1.8"/><path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M18.5 5.5l-1.4 1.4M6.9 17.1l-1.4 1.4" stroke="#59636e" stroke-width="1.8" stroke-linecap="round"/>',
  calc:'<rect x="4" y="2.8" width="16" height="18.4" rx="2" fill="#4b5663" stroke="#313943"/><rect x="6.8" y="5.2" width="10.4" height="3.2" rx=".6" fill="#d9e6a5"/><g fill="#dfe6ed"><rect x="7" y="10.4" width="2.3" height="2.3" rx=".3"/><rect x="10.8" y="10.4" width="2.3" height="2.3" rx=".3"/><rect x="14.6" y="10.4" width="2.3" height="2.3" rx=".3"/><rect x="7" y="14" width="2.3" height="2.3" rx=".3"/><rect x="10.8" y="14" width="2.3" height="2.3" rx=".3"/><rect x="14.6" y="14" width="2.3" height="2.3" rx=".3"/><rect x="7" y="17.6" width="6.1" height="1.8" rx=".3"/><rect x="14.6" y="17.6" width="2.3" height="1.8" rx=".3"/></g>',
  notes:'<rect x="3.5" y="3" width="17" height="18" rx="1.8" fill="#fff8c5" stroke="#c4ae51"/><path d="M7 8h10M7 12h10M7 16h7" stroke="#b59d3a" stroke-width="1.4"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="1.5" fill="#f6f8fb" stroke="#365f91"/><path d="M3 9h18" stroke="#365f91"/><path d="M7 3v4M17 3v4" stroke="#365f91" stroke-width="2"/><text x="12" y="17" text-anchor="middle" font-size="7" fill="#0078d4" font-family="Arial">12</text>',
  clock:'<circle cx="12" cy="12" r="9" fill="#f3f7fb" stroke="#44769a"/><path d="M12 7v5l3.5 2" fill="none" stroke="#1f5f88" stroke-width="1.7" stroke-linecap="round"/>',
  photos:'<rect x="3" y="4" width="18" height="16" rx="2" fill="#e9f5ff" stroke="#4585b4"/><circle cx="8" cy="9" r="1.6" fill="#f7c948"/><path d="m4 18 5-5 4 4 2-2 5 3" fill="#72c472" stroke="#3f8b41"/>',
  media:'<rect x="3" y="4" width="18" height="16" rx="2" fill="#292f3a" stroke="#545d6c"/><path d="m10 9 5 3-5 3z" fill="#73c9ff"/>',
  sysinfo:'<rect x="2.5" y="4" width="19" height="13" rx="1.5" fill="#28303a" stroke="#566170"/><path d="M8 21h8M12 17v4" stroke="#566170" stroke-width="1.5"/><rect x="5" y="6.5" width="14" height="8" fill="#d9ecff"/>',
  store:'<path d="M4 8h16l-1.2 12H5.2z" fill="#2e9de0" stroke="#1a74ad"/><path d="M8 9V6.5a4 4 0 0 1 8 0V9" fill="none" stroke="#ffd166" stroke-width="2"/>',
  recycle:'<path d="M6 7h12l-1 13H7z" fill="#dce7ee" stroke="#6d7c88"/><path d="M4 7h16M9 7V4h6v3M10 11v5M14 11v5" fill="none" stroke="#6d7c88" stroke-width="1.4"/>',
  editor:'<path d="M5 2.8h9l5 5v13.4H5z" fill="#f5f8fb" stroke="#73808c"/><path d="M14 3v5h5" fill="#dce6ee" stroke="#73808c"/><path d="M8 12h8M8 15h8M8 18h5" stroke="#5c7c9b"/>',
  text:'<path d="M5 2.8h9l5 5v13.4H5z" fill="#f5f8fb" stroke="#73808c"/><path d="M14 3v5h5" fill="#dce6ee" stroke="#73808c"/><path d="M8 12h8M8 15h8M8 18h5" stroke="#5c7c9b"/>',
  image:'<rect x="3" y="4" width="18" height="16" rx="2" fill="#e9f5ff" stroke="#4585b4"/><circle cx="8" cy="9" r="1.6" fill="#f7c948"/><path d="m4 18 5-5 4 4 2-2 5 3" fill="#72c472" stroke="#3f8b41"/>',
  audio:'<path d="M9 18V6l9-2v12" fill="none" stroke="#53718a" stroke-width="1.6"/><circle cx="6.8" cy="18" r="2.5" fill="#53718a"/><circle cx="15.8" cy="16" r="2.5" fill="#53718a"/>',
  video:'<rect x="3" y="4" width="18" height="16" rx="2" fill="#292f3a" stroke="#545d6c"/><path d="m10 9 5 3-5 3z" fill="#73c9ff"/>',
  folder:'<path d="M2.5 5h6.2l2 2H21.5v12h-19z" fill="#e0a800"/><path d="M2.5 9h19v10h-19z" fill="#ffd45e"/>',
  file:'<path d="M5 2.8h9l5 5v13.4H5z" fill="#f5f8fb" stroke="#73808c"/><path d="M14 3v5h5" fill="#dce6ee" stroke="#73808c"/>'
};
const LIB_GLYPHS={desktop:'<rect x="8.5" y="11.5" width="7" height="5" fill="#4ea1e5" stroke="#1e6fb8" stroke-width=".8"/>',documents:'<path d="M9 12h6M9 14.2h6M9 16.4h4" stroke="#8a6a00" stroke-width=".9"/>',downloads:'<path d="M12 11v5.5m-2.6-2.6L12 16.5l2.6-2.6" stroke="#2e7d32" fill="none" stroke-width="1.6"/>',pictures:'<path d="m8.5 17 2.5-3.5 2 2 1.5-2 2 3.5z" fill="#3f8b41"/>',music:'<circle cx="10.5" cy="16" r="1.5" fill="#7b4fb8"/><path d="M12 16v-5l4-1" stroke="#7b4fb8" fill="none" stroke-width="1.1"/>',videos:'<path d="m10 11.5 5 2.8-5 2.8z" fill="#0f7ac8"/>'};
Object.keys(LIB_GLYPHS).forEach(k=>iconPaths['lib-'+k]=iconPaths.folder+LIB_GLYPHS[k]);
iconPaths.files = iconPaths.folder + '<rect x="14" y="13" width="6" height="4" fill="#3b8ee0"/>';

/* ---- BlazeOS icon set (48x48, flat gradients) ---- */
(function(){
  const folder='<path d="M4 12a3 3 0 0 1 3-3h10l4 4h20a3 3 0 0 1 3 3v21a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z" fill="url(#gFB)"/><path d="M4 20a3 3 0 0 1 3-3h34a3 3 0 0 1 3 3v17a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z" fill="url(#gFF)"/><path d="M4 20a3 3 0 0 1 3-3h34a3 3 0 0 1 3 3v1H4z" fill="#fff" opacity=".35"/>';
  const page='<path d="M10 4h20l9 9v29a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" fill="url(#gPage)" stroke="#a9b5c2"/><path d="M30 4v9h9z" fill="#c9d4df" stroke="#a9b5c2" stroke-linejoin="round"/>';
  const lines='<path d="M14 22h20M14 28h20M14 34h13" stroke="#6b86a6" stroke-width="2.4" stroke-linecap="round"/>';
  const monitor='<rect x="4" y="7" width="40" height="27" rx="3" fill="#2f3a46"/><rect x="7" y="10" width="34" height="21" rx="1" fill="url(#gBlue)"/><path d="M7 25 18 17l8 6 6-4 9 7v5H7z" fill="#fff" opacity=".18"/><path d="M18 34h12l2 7H16z" fill="#8795a3"/><rect x="12" y="40" width="24" height="3" rx="1.5" fill="#6d7b89"/>';
  const glyph={
    desktop:'<rect x="15" y="22" width="18" height="12" rx="1.5" fill="#2c7be5"/><rect x="17" y="24" width="14" height="8" fill="#8cc8ff"/><rect x="21" y="34" width="6" height="2" fill="#2c7be5"/>',
    documents:'<rect x="17" y="21" width="14" height="17" rx="1.5" fill="#fff"/><path d="M20 26h8M20 30h8M20 34h5" stroke="#4a78b5" stroke-width="1.6" stroke-linecap="round"/>',
    downloads:'<circle cx="24" cy="29" r="9" fill="#1f7ae0"/><path d="M24 24v9M20 30l4 4 4-4" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
    pictures:'<rect x="15" y="21" width="18" height="15" rx="1.5" fill="#fff"/><rect x="16.5" y="22.5" width="15" height="12" fill="url(#gSky)"/><path d="M16.5 34.5 22 28l4 4 2-2 3.5 4.5z" fill="#35a35a"/><circle cx="28" cy="26" r="1.6" fill="#ffc933"/>',
    music:'<circle cx="24" cy="29" r="9" fill="#8b4ee0"/><path d="M27 23v8.5a2.6 2.6 0 1 1-1.6-2.4V25.5l-5 1V33a2.6 2.6 0 1 1-1.6-2.4V25z" fill="#fff"/>',
    videos:'<circle cx="24" cy="29" r="9" fill="#e5483d"/><path d="M21 24.5v9l8-4.5z" fill="#fff"/>'
  };
  window.__LIBG=glyph; const P=iconPaths;
  P.folder=folder; P.files=folder+'<rect x="15" y="25" width="18" height="3" rx="1.5" fill="#3b8ee0" opacity=".9"/>';
  Object.keys(glyph).forEach(k=>P['lib-'+k]=folder+glyph[k]);
  P.thispc=monitor; P.sysinfo=monitor+'<circle cx="38" cy="14" r="0" />';
  P.browser='<circle cx="24" cy="24" r="20" fill="url(#gBlue)"/><g fill="none" stroke="#fff" stroke-width="2" opacity=".92"><ellipse cx="24" cy="24" rx="8.5" ry="20"/><path d="M4 24h40M7 14h34M7 34h34"/></g>';
  P.terminal='<rect x="3" y="6" width="42" height="36" rx="4" fill="url(#gDark)"/><rect x="3" y="6" width="42" height="7" rx="4" fill="#4a525e"/><circle cx="9" cy="9.5" r="1.4" fill="#ff6b5e"/><circle cx="14" cy="9.5" r="1.4" fill="#ffc933"/><circle cx="19" cy="9.5" r="1.4" fill="#4ddc7c"/><path d="m11 20 8 6-8 6" stroke="#4ddc7c" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M23 33h13" stroke="#e8edf3" stroke-width="3" stroke-linecap="round"/>';
  let teeth=''; for(let i=0;i<8;i++) teeth+=`<rect x="20.5" y="3" width="7" height="12" rx="2" transform="rotate(${i*45} 24 24)"/>`;
  P.settings='<g fill="url(#gGray)">'+teeth+'<circle cx="24" cy="24" r="14"/></g><circle cx="24" cy="24" r="6.5" fill="#39434f"/><circle cx="24" cy="24" r="14" fill="none" stroke="#fff" stroke-opacity=".35"/>';
  let keys=''; [[10,22],[19,22],[28,22],[10,29],[19,29],[28,29],[10,36],[19,36]].forEach(([x,y])=>keys+=`<rect x="${x}" y="${y}" width="7" height="5" rx="1.2" fill="#e8eef5"/>`);
  P.calc='<rect x="7" y="3" width="34" height="42" rx="5" fill="url(#gDark)"/><rect x="11" y="7" width="26" height="10" rx="2" fill="#c8e6a0"/><text x="35" y="15.5" text-anchor="end" font-family="Arial" font-size="9" font-weight="700" fill="#2d4a1a">0</text>'+keys+'<rect x="28" y="36" width="7" height="5" rx="1.2" fill="#ff9a2e"/><rect x="28" y="36" width="7" height="5" rx="1.2" fill="#ff9a2e"/>';
  P.notes='<path d="M8 6h32a2 2 0 0 1 2 2v26L30 46H8a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z" fill="url(#gNote)"/><path d="M6 8a2 2 0 0 1 2-2h32a2 2 0 0 1 2 2v5H6z" fill="#f2b705"/><path d="M42 34 30 46V36a2 2 0 0 1 2-2z" fill="#e0b92c"/><path d="M12 22h24M12 28h24M12 34h12" stroke="#b79a1c" stroke-width="2" stroke-linecap="round"/>';
  P.calendar='<rect x="5" y="7" width="38" height="36" rx="4" fill="#fff" stroke="#c4ccd6"/><path d="M5 11a4 4 0 0 1 4-4h30a4 4 0 0 1 4 4v7H5z" fill="url(#gRed)"/><rect x="13" y="3" width="4" height="9" rx="2" fill="#5d6a78"/><rect x="31" y="3" width="4" height="9" rx="2" fill="#5d6a78"/><text x="24" y="38" text-anchor="middle" font-family="Segoe UI,Arial" font-size="18" font-weight="700" fill="#2b6fd6">12</text>';
  P.clock='<circle cx="24" cy="24" r="20" fill="#fff" stroke="url(#gBlue)" stroke-width="4"/><g stroke="#8aa0b8" stroke-width="2" stroke-linecap="round"><path d="M24 8v3M24 37v3M8 24h3M37 24h3"/></g><path d="M24 24V13M24 24l8 5" stroke="#1d2b3a" stroke-width="3" stroke-linecap="round"/><circle cx="24" cy="24" r="2.4" fill="#e5483d"/>';
  const pic='<rect x="4" y="8" width="40" height="32" rx="3" fill="#fff" stroke="#c4ccd6"/><rect x="7" y="11" width="34" height="26" rx="1.5" fill="url(#gSky)"/><circle cx="33" cy="19" r="3.6" fill="#ffc933"/><path d="M7 37 18 22l8 10 5-5 10 10z" fill="#3aa860"/><path d="M7 37l8-9 6 7z" fill="#2c8a4b"/>';
  P.photos=pic; P.image=pic;
  P.media='<circle cx="24" cy="24" r="20" fill="url(#gPurple)"/><path d="M19 14v20l17-10z" fill="#fff"/>';
  P.video='<rect x="4" y="9" width="40" height="30" rx="4" fill="url(#gDark)"/><path d="M20 17v14l12-7z" fill="#fff"/>';
  P.audio='<circle cx="24" cy="24" r="20" fill="url(#gBlue)"/><path d="M29 13v16a5 5 0 1 1-3-4.6V17l-8 2v13a5 5 0 1 1-3-4.6V15z" fill="#fff"/>';
  P.store='<path d="M9 15h30l3 28H6z" fill="url(#gBlue)"/><path d="M16 15v-3a8 8 0 0 1 16 0v3" fill="none" stroke="#e8eef5" stroke-width="3.5" stroke-linecap="round"/><g><rect x="17" y="24" width="6" height="6" fill="#ff5a4d"/><rect x="25" y="24" width="6" height="6" fill="#7fdc4b"/><rect x="17" y="32" width="6" height="6" fill="#ffd23f"/><rect x="25" y="32" width="6" height="6" fill="#fff"/></g>';
  P.recycle='<path d="M9 14h30l-3 29a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2z" fill="#e8f2fb" stroke="#8aa6bf" stroke-width="1.6"/><rect x="6" y="9" width="36" height="5" rx="2" fill="#9db6cc"/><rect x="18" y="5" width="12" height="5" rx="2" fill="#7f9ab2"/><path d="M18 20v18M24 20v18M30 20v18" stroke="#b5c9db" stroke-width="2.4" stroke-linecap="round"/>';
  P.editor=page+'<path d="M13 22h10M13 28h16M13 34h8" stroke="#9aa9bb" stroke-width="2.4" stroke-linecap="round"/><path d="M26 38l11-11 4 4-11 11-5 1z" fill="#2b79e0"/><path d="m37 27 4 4" stroke="#fff" stroke-width="1.5"/>';
  P.text=page+lines; P.file=page;
})();

const LIBG=window.__LIBG||{};
(function(){const P=iconPaths;
 P.thispc='<rect x="3" y="6" width="42" height="29" rx="1.5" fill="#dfe7ee" stroke="#9aa8b6"/><rect x="6" y="9" width="36" height="23" fill="#2b9af3"/><path d="M6 9h36v8L6 26z" fill="#fff" opacity=".18"/><path d="M19 35h10l2 6H17z" fill="#b6c2ce"/><rect x="12" y="41" width="24" height="3" rx="1" fill="#a3b0bd"/>';
 P.sysinfo=P.thispc;
 P.recycle='<path d="M10 14h28l-2.6 28a2 2 0 0 1-2 1.8H14.6a2 2 0 0 1-2-1.8z" fill="#eef4f9" stroke="#8fa6bb" stroke-width="1.6"/><path d="M8 11h32" stroke="#8fa6bb" stroke-width="3" stroke-linecap="round"/><path d="M19 8h10v3H19z" fill="#8fa6bb"/><path d="M17 19v20M24 19v20M31 19v20" stroke="#c5d4e2" stroke-width="2.2" stroke-linecap="round"/><path d="M20 30l4-6 4 6h-3l-1 4h-2l-1-4z" fill="#3aa05a" opacity=".85"/>';
 const fb='<path d="M3 11a3 3 0 0 1 3-3h11l4 4h21a3 3 0 0 1 3 3v24a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z" fill="#e8b130"/>';
 const ff='<path d="M3 19a3 3 0 0 1 3-3h36a3 3 0 0 1 3 3v19a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z" fill="#ffd45e"/><path d="M3 19a3 3 0 0 1 3-3h36a3 3 0 0 1 3 3v2H3z" fill="#fff" opacity=".3"/>';
 P.folder=fb+ff; ['desktop','documents','downloads','pictures','music','videos'].forEach(k=>{ P['lib-'+k]=fb+ff+(LIBG[k]||''); }); P.files=fb+ff+'<rect x="14" y="26" width="20" height="3" rx="1.5" fill="#3b8ee0" opacity=".9"/>';
 ['desktop','documents','downloads','pictures','music','videos'].forEach(k=>{const old=P['lib-'+k]; if(old){ const g=old.split('opacity=".35"/>')[1]||old.slice(old.lastIndexOf('/></svg>')); }});
})();

function ico(name, size=24){
  return `<svg viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true">${iconPaths[name]||iconPaths.file}</svg>`;
}
const APPS = {
  files:{name:'File Explorer', icon:'files', w:840, h:560, render:renderFiles, mount:mountFiles},
  browser:{name:'Cloud Browser', icon:'browser', w:920, h:620, render:renderBrowser, mount:mountBrowser},
  terminal:{name:'Terminal', icon:'terminal', w:740, h:470, render:renderTerminal, mount:mountTerminal},
  settings:{name:'Settings', icon:'settings', w:900, h:620, render:renderSettings, mount:mountSettings},
  calc:{name:'Calculator', icon:'calc', w:380, h:540, render:renderCalc, mount:mountCalc},
  notes:{name:'Notes', icon:'notes', w:790, h:540, render:renderNotes, mount:mountNotes},
  calendar:{name:'Calendar', icon:'calendar', w:780, h:580, render:renderCalendar, mount:mountCalendar},
  clock:{name:'Clock', icon:'clock', w:560, h:560, render:renderClock, mount:mountClock},
  photos:{name:'Image Viewer', icon:'photos', w:760, h:560, render:renderImageViewer, mount:mountImageViewer},
  media:{name:'Media Player', icon:'media', w:680, h:520, render:renderMedia, mount:mountMedia},
  sysinfo:{name:'System Information', icon:'sysinfo', w:620, h:520, render:renderSysInfo, mount:null},
  store:{name:'App Store', icon:'store', w:820, h:600, render:renderStore, mount:mountStore},
  recycle:{name:'Recycle Bin', icon:'recycle', w:740, h:480, render:renderRecycle, mount:mountRecycle},
  editor:{name:'Text Editor', icon:'editor', w:800, h:560, render:renderEditor, mount:mountEditor}
};
const DESKTOP_APPS = ['files','browser','terminal','notes','recycle','store'];
APPS.thispc={name:'This PC',icon:'thispc',w:840,h:560,render:renderFiles,mount:mountFiles};


/* ---------- App registry: metadata, icons, web apps, install/uninstall ---------- */
const SYSTEM_APPS=['settings','store','files'];
const CATEGORY={files:'Utilities',browser:'Internet',terminal:'Developer',settings:'System',calc:'Utilities',notes:'Productivity',calendar:'Productivity',clock:'Utilities',photos:'Entertainment',media:'Entertainment',sysinfo:'Utilities',store:'System',recycle:'System',editor:'Developer'};
const TILE_COLORS={files:'#b8860b',browser:'#0f6cbd',terminal:'#262b33',settings:'#4a5866',calc:'#3d4b59',notes:'#b89600',calendar:'#1664b8',clock:'#27677f',photos:'#1b7f63',media:'#5f3a92',sysinfo:'#37526f',store:'#0a5ca8',recycle:'#4c5965',editor:'#3a64a0'};
Object.entries(CATEGORY).forEach(([id,c])=>{ APPS[id].cat=c; });
const CATALOG=[
  ['youtube','YouTube','youtube.com','https://www.youtube.com/','Entertainment','Watch videos, music and live streams.',false],
  ['gmail','Gmail','mail.google.com','https://mail.google.com/','Productivity','Google email in its own window.',false],
  ['gdocs','Google Docs','docs.google.com','https://docs.google.com/','Productivity','Create and edit documents online.',false],
  ['gmaps','Google Maps','maps.google.com','https://www.google.com/maps','Utilities','Maps, directions and places.',false],
  ['github','GitHub','github.com','https://github.com/','Developer','Host code and collaborate on projects.',false],
  ['stackoverflow','Stack Overflow','stackoverflow.com','https://stackoverflow.com/','Developer','Programming questions and answers.',false],
  ['mdn','MDN Web Docs','developer.mozilla.org','https://developer.mozilla.org/','Developer','Documentation for web technologies.',true],
  ['wikipedia','Wikipedia','wikipedia.org','https://en.wikipedia.org/wiki/Main_Page','Education','The free encyclopedia.',true],
  ['openstreetmap','OpenStreetMap','openstreetmap.org','https://www.openstreetmap.org/','Utilities','Free editable map of the world.',true],
  ['duckduckgo','DuckDuckGo','duckduckgo.com','https://duckduckgo.com/','Internet','Private web search.',true],
  ['spotify','Spotify','open.spotify.com','https://open.spotify.com/','Entertainment','Stream music and podcasts.',false],
  ['netflix','Netflix','netflix.com','https://www.netflix.com/','Entertainment','Movies and series.',false],
  ['twitch','Twitch','twitch.tv','https://www.twitch.tv/','Entertainment','Live streaming for gamers.',false],
  ['whatsapp','WhatsApp Web','web.whatsapp.com','https://web.whatsapp.com/','Social','Message from your computer.',false],
  ['telegram','Telegram Web','web.telegram.org','https://web.telegram.org/','Social','Fast cloud messaging.',false],
  ['discord','Discord','discord.com','https://discord.com/app','Social','Chat with communities and friends.',false],
  ['x','X','x.com','https://x.com/','Social','News and conversations.',false],
  ['reddit','Reddit','reddit.com','https://www.reddit.com/','Social','Communities and discussion.',false],
  ['linkedin','LinkedIn','linkedin.com','https://www.linkedin.com/','Social','Professional network.',false],
  ['chatgpt','ChatGPT','chatgpt.com','https://chatgpt.com/','Productivity','AI assistant.',false],
  ['notion','Notion','notion.so','https://www.notion.so/','Productivity','Notes, docs and projects.',false],
  ['canva','Canva','canva.com','https://www.canva.com/','Productivity','Design graphics and presentations.',false]
].map(([id,name,domain,url,cat,desc,embed])=>({id:'web:'+id,name,domain,url,cat,desc,embed}));
function isInstalled(id){ return !!(APPS[id]&&APPS[id].hidden) || settings.installed.includes(id); }
function iconUrl(domain){ return backend?('/api/icon?d='+encodeURIComponent(domain)):('https://www.google.com/s2/favicons?domain='+encodeURIComponent(domain)+'&sz=128'); }
function iconHtml(a,size=24){
  if(!a) return ico('file',size);
  if(a.domain){
    const nm=(a.name||'?').trim(); const l=esc(nm[0]?.toUpperCase()||'?'); let hs=0; for(const c of nm) hs=(hs*31+c.charCodeAt(0))%360;
    return `<span class="fav" style="width:${size}px;height:${size}px;font-size:${Math.round(size*.5)}px;--hue:${hs}"><img src="${iconUrl(a.domain)}" alt="" width="${size}" height="${size}" referrerpolicy="no-referrer" onload="this.parentNode.classList.add('ok')" onerror="this.remove()">${l}</span>`;
  }
  return ico(a.icon,size);
}
function appIcon(id,size=24){ return iconHtml(APPS[id],size); }
function safeUrl(u){ try{ const x=new URL(u); return /^https?:$/.test(x.protocol)?x.href:null; }catch(e){ return null; } }
function registerWebApp(w){
  APPS[w.id]={name:w.name,domain:w.domain,url:w.url,web:true,embed:!!w.embed,cat:w.cat||'Web apps',desc:w.desc||'',w:1000,h:640,render:renderWeb,mount:mountWeb};
}
function refreshShell(){ renderDesktop(); renderTaskbar(); renderStart(); }
function rerenderApps(appId){ openWindows.filter(w=>w.app===appId).forEach(w=>{ const b=$('.window-body',w.el); b.innerHTML=APPS[appId].render(w); APPS[appId].mount&&APPS[appId].mount(w); }); }
function installApp(id,meta){
  if(meta){ if(!APPS[id]) registerWebApp(meta); if(!settings.webApps.some(w=>w.id===id)) settings.webApps.push(meta); }
  if(!APPS[id]) return;
  if(!settings.installed.includes(id)) settings.installed.push(id);
  if(!settings.startPinned.includes(id)) settings.startPinned.push(id);
  saveSettings(); refreshShell(); rerenderApps('store'); rerenderApps('settings');
  notify('App Store',`${APPS[id].name} was installed. Find it in Start.`,'App Store');
}
function uninstallApp(id){
  if(SYSTEM_APPS.includes(id)||!APPS[id]) return;
  const name=APPS[id].name;
  openWindows.filter(w=>w.app===id).forEach(closeWindow);
  ['installed','pinned','startPinned','desktopApps','recent'].forEach(k=>{ settings[k]=(settings[k]||[]).filter(x=>x!==id); });
  delete settings.desktopPositions?.[id];
  if(APPS[id].web){ settings.webApps=settings.webApps.filter(w=>w.id!==id); delete APPS[id]; }
  saveSettings(); refreshShell(); rerenderApps('store'); rerenderApps('settings');
  notify('App Store',`${name} was uninstalled.`,'App Store');
}

function renderWeb(win){
  const a=APPS[win.app], st=win.state; st.url=st.url||a.url;
  return `<div class="app-shell"><div class="toolbar">
    <button class="tool-btn" data-w="reload" title="Reload">⟳</button>
    <input class="addr-input" readonly value="${esc(st.url)}" aria-label="Address" style="flex:1;min-width:120px">
    <button class="tool-btn" data-w="popup">Open in app window</button>
    <button class="tool-btn" data-w="tab">Open in browser tab</button></div>
    ${a.embed?`<iframe class="web-frame" title="${esc(a.name)}" src="${esc(st.url)}" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"></iframe><div class="status-bar">If this page stays blank, the site blocks embedding — use “Open in app window”.</div>`
    :`<div class="launch-card">${appIcon(win.app,72)}<h2>${esc(a.name)}</h2><p>${esc(a.name)} does not allow itself to be shown inside another page, so it opens in its own browser window.</p><button class="primary-btn" data-w="popup">Open ${esc(a.name)}</button><small>${esc(st.url)}</small></div>`}</div>`;
}
function mountWeb(win){
  const a=APPS[win.app], st=win.state, body=$('.window-body',win.el);
  const popup=()=>{ const w=window.open(st.url,'cd-'+win.app,'popup=yes,width=1100,height=760'); if(!w) notify(a.name,'Your browser blocked the pop-up. Allow pop-ups for this page and try again.','App Store'); };
  $$('[data-w]',body).forEach(b=>b.onclick=()=>{
    const k=b.dataset.w;
    if(k==='popup') popup();
    if(k==='tab') window.open(st.url,'_blank','noopener');
    if(k==='reload'){ const f=$('iframe',body); if(f) f.src=f.src; }
  });
  if(!a.embed&&!st.launched){ st.launched=true; popup(); }
}

/* ---------- Dialogs ---------- */
function dialog({title,body='',input=null,buttons}){
  return new Promise(resolve=>{
    const host=$('#dialogHost'); host.classList.remove('hidden');
    const id=uid('dlg');
    host.innerHTML=`<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="${id}"><div class="dialog-title" id="${id}">${esc(title)}</div><div class="dialog-body">${body}${input!==null?`<input class="dialog-input" value="${esc(input)}" aria-label="${esc(title)}">`:''}</div><div class="dialog-foot">${buttons.map((b,i)=>`<button class="dlg-btn ${b.primary?'primary':''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
    const inp=$('.dialog-input',host);
    const done=v=>{ host.classList.add('hidden'); host.innerHTML=''; host.onkeydown=null; resolve(v); };
    $$('.dlg-btn',host).forEach(b=>b.onclick=()=>{ const btn=buttons[+b.dataset.i]; done(btn.value===undefined?true:(btn.value==='input'?inp.value:btn.value)); });
    host.onkeydown=e=>{ e.stopPropagation(); if(e.key==='Escape') done(false); if(e.key==='Enter'&&e.target.tagName!=='BUTTON'){ const p=buttons.find(b=>b.primary); if(p) done(p.value==='input'?inp.value:(p.value===undefined?true:p.value)); } };
    setTimeout(()=>{ (inp||$('.dlg-btn.primary',host)||$('.dlg-btn',host))?.focus(); inp?.select(); },20);
  });
}
const uiConfirm=(msg,title='BlazeOS',ok='Yes')=>dialog({title,body:`<p>${esc(msg)}</p>`,buttons:[{label:ok,primary:true,value:true},{label:'Cancel',value:false}]});
const uiPrompt=async(title,def='')=>{ const r=await dialog({title,input:def,buttons:[{label:'OK',primary:true,value:'input'},{label:'Cancel',value:false}]}); return (typeof r==='string'&&r.trim())?r.trim():null; };
const uiAlert=(title,html)=>dialog({title,body:html,buttons:[{label:'OK',primary:true,value:true}]});

/* ---------- Virtual filesystem helpers ---------- */
const SYSTEM_FOLDERS=['desktop','documents','downloads','pictures','music','videos'];
let fsClip=null;
const fsById=id=>files.find(f=>f.id===id);
function isLive(f){ let c=f,g=0; while(c&&g++<60){ if(c.deleted||c.parent==='recycle') return false; if(c.parent==='root') return true; c=fsById(c.parent); } return false; }
function descendants(id){ const out=[]; const walk=p=>files.filter(f=>f.parent===p).forEach(k=>{out.push(k);if(k.type==='folder')walk(k.id);}); walk(id); return out; }
function purge(id){ descendants(id).forEach(d=>{const i=files.indexOf(d);if(i>=0)files.splice(i,1);}); const f=fsById(id); if(f) files.splice(files.indexOf(f),1); }
function uniqueName(parent,name,ignoreId){
  const taken=n=>files.some(f=>f.parent===parent&&!f.deleted&&f.id!==ignoreId&&f.name.toLowerCase()===n.toLowerCase());
  if(!taken(name)) return name;
  const dot=name.lastIndexOf('.'); const base=dot>0?name.slice(0,dot):name, ext=dot>0?name.slice(dot):'';
  let n=1,c; do{ c=`${base} - Copy${n>1?` (${n})`:''}${ext}`; n++; }while(taken(c)); return c;
}
function fsChanged(){ dbSet('files',files); renderDesktop(); openWindows.forEach(w=>w.redraw&&w.redraw()); updateStorageWidget(); }
function copyTree(id,newParent){
  const f=fsById(id); const c={...f,id:uid('item'),parent:newParent,name:uniqueName(newParent,f.name),created:Date.now(),modified:Date.now()};
  files.push(c); if(f.type==='folder') files.filter(x=>x.parent===id&&!x.deleted).forEach(k=>copyTree(k.id,c.id)); return c;
}
function moveItems(ids,target){
  const t=target==='root'?null:fsById(target); if(!t&&target!=='desktop') return;
  let moved=0;
  ids.forEach(id=>{ const f=fsById(id); if(!f||SYSTEM_FOLDERS.includes(f.id)||f.parent===target) return;
    if(f.id===target||descendants(f.id).some(d=>d.id===target)) return;
    f.parent=target; f.name=uniqueName(target,f.name,f.id); f.modified=Date.now(); moved++; });
  if(moved) fsChanged();
}
function pasteInto(target){
  if(!fsClip||!fsClip.ids.length) return; if(target==='root'){ notify('File Explorer','Open a folder to paste into.','File Explorer'); return; }
  if(fsClip.cut){ moveItems(fsClip.ids,target); fsClip=null; } else { fsClip.ids.forEach(id=>{ if(fsById(id)) copyTree(id,target); }); fsChanged(); }
}
async function createItem(parent,kind){
  if(parent==='root'){ notify('File Explorer','Open a folder first.','File Explorer'); return; }
  const n=await uiPrompt(kind==='folder'?'New folder':'New text document',kind==='folder'?'New folder':'New Text Document.txt'); if(!n) return;
  const name=uniqueName(parent,n.replace(/[\\/:*?"<>|]/g,'_'));
  files.push({id:uid('item'),name,parent,type:kind==='folder'?'folder':'file',mime:kind==='folder'?'':'text/plain',content:'',created:Date.now(),modified:Date.now(),deleted:false,originalParent:null,size:0});
  fsChanged();
}
async function renameItem(id){
  const f=fsById(id); if(!f||SYSTEM_FOLDERS.includes(f.id)) return;
  const n=await uiPrompt('Rename',f.name); if(!n||n===f.name) return;
  f.name=uniqueName(f.parent,n.replace(/[\\/:*?"<>|]/g,'_'),f.id); f.modified=Date.now(); fsChanged();
}
function trashItems(ids){
  let c=0; ids.forEach(id=>{ const f=fsById(id); if(!f||SYSTEM_FOLDERS.includes(f.id)) return; f.deleted=true; f.originalParent=f.parent; f.parent='recycle'; f.deletedAt=Date.now(); c++; });
  if(c){ fsChanged(); notify('Recycle Bin',`${c} item${c>1?'s':''} moved to the Recycle Bin.`,'File Explorer'); }
}
async function confirmTrash(ids){ ids=ids.filter(id=>fsById(id)&&!SYSTEM_FOLDERS.includes(id)); if(!ids.length) return; const f=fsById(ids[0]); if(await uiConfirm(ids.length===1?`Are you sure you want to move “${f.name}” to the Recycle Bin?`:`Move these ${ids.length} items to the Recycle Bin?`,'Delete','Yes')) trashItems(ids); }
function restoreFile(id){ const f=fsById(id); if(!f) return; const op=fsById(f.originalParent); f.deleted=false; f.parent=(op&&isLive(op))||SYSTEM_FOLDERS.includes(f.originalParent)?f.originalParent:'documents'; f.name=uniqueName(f.parent,f.name,f.id); dbSet('files',files); renderDesktop(); }
function fmtSize(n){ if(n==null) return ''; if(n<1024) return n+' B'; if(n<1048576) return (n/1024).toFixed(1)+' KB'; return (n/1048576).toFixed(1)+' MB'; }
function typeLabel(f){ if(f.type==='folder') return SYSTEM_FOLDERS.includes(f.id)?'System folder':'File folder'; const e=extOf(f.name); return e?e.toUpperCase()+' File':'File'; }
function dataUrlToBlob(u){ const [h,b]=u.split(','); const mime=(h.match(/:(.*?);/)||[])[1]||'application/octet-stream'; const bin=atob(b); const arr=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i); return new Blob([arr],{type:mime}); }
const MAX_UPLOAD=8*1024*1024;
function importFiles(list,parent){
  const arr=[...list]; if(!arr.length) return Promise.resolve();
  return Promise.all(arr.map(file=>new Promise(res=>{
    if(file.size>MAX_UPLOAD){ notify('Upload blocked',`${file.name} is larger than 8 MB.`,'File Explorer'); return res(); }
    const r=new FileReader(); const text=file.type.startsWith('text/')||['json','js','css','md','csv','xml','txt','log','html'].includes(extOf(file.name));
    r.onload=()=>{ files.push({id:uid('item'),name:uniqueName(parent,file.name),parent,type:'file',mime:file.type||(text?'text/plain':'application/octet-stream'),content:r.result,created:Date.now(),modified:file.lastModified||Date.now(),deleted:false,originalParent:null,size:file.size}); res(); };
    r.onerror=()=>res(); text?r.readAsText(file):r.readAsDataURL(file);
  }))).then(()=>{ fsChanged(); notify('File Explorer',`Imported ${arr.length} file${arr.length>1?'s':''}.`,'File Explorer'); });
}
function showProperties(ids){
  const items=ids.map(fsById).filter(Boolean); if(!items.length) return;
  const f=items[0]; const total=items.reduce((n,x)=>n+(x.type==='folder'?descendants(x.id).reduce((a,d)=>a+(d.size||0),0):(x.size||0)),0);
  uiAlert(items.length>1?`${items.length} items`:f.name+' Properties',`<div class="props">${items.length>1?'':`<div class="props-head">${ico(fileIconName(f),40)}<b>${esc(f.name)}</b></div>`}<table><tr><td>Type</td><td>${items.length>1?'Multiple types':esc(typeLabel(f))}</td></tr><tr><td>Location</td><td>${esc(pathOf(f.parent))}</td></tr><tr><td>Size</td><td>${fmtSize(total)}</td></tr>${items.length===1?`<tr><td>Created</td><td>${new Date(f.created).toLocaleString()}</td></tr><tr><td>Modified</td><td>${new Date(f.modified).toLocaleString()}</td></tr>`:''}</table></div>`);
}

/* ---------- Boot ---------- */
async function loadMachineInfo(){
  let info = null;
  try{ const r = await fetch('/api/system', {cache:'no-store'}); if(r.ok) info = await r.json(); }catch(e){}
  const set=(id,v)=>{const el=document.getElementById(id);if(el)el.textContent=v;};
  if(info){
    set('biosCpu', info.cpu || 'Unknown CPU');
    set('biosMem', info.memoryGB ? info.memoryGB.toFixed(1)+' GB usable' : 'Unknown');
    set('biosHost', info.hostname || 'Local machine');
    set('biosArch', (info.arch||'') + (info.release?' · kernel '+info.release:''));
    set('biosPlatform', (info.platform||'') + ' · Node ' + (info.node||''));
    var st=document.getElementById('biosStatus'); if(st) st.textContent='POST OK — real host information loaded from local BlazeOS service.';
  } else {
    set('biosCpu', (navigator.hardwareConcurrency||'?') + ' logical processor(s) · browser-exposed');
    set('biosMem', navigator.deviceMemory ? '~'+navigator.deviceMemory+' GB · browser estimate' : 'Not exposed by browser');
    set('biosHost', 'Browser sandbox — start server.js for real host name');
    set('biosArch', navigator.platform || 'Browser platform');
    set('biosPlatform', navigator.userAgent.split(') ')[0].replace(/^\(/,'') + ')');
    var st2=document.getElementById('biosStatus'); if(st2) st2.textContent='POST OK — browser sandbox mode. Run the local server for real machine details.';
  }
  const bar=document.getElementById('biosBar'); if(bar) setTimeout(()=>bar.style.width='100%',450);
}
async function boot(){
  loadMachineInfo();
  idb = await openDB();
  backend = await detectBackend();
  if(backend){ const saved = await dbGet('settings'); if(saved) settings = {...DEFAULT_SETTINGS, ...saved}; }
  (settings.webApps||[]).forEach(registerWebApp);
  files = await dbGet('files');
  notes = await dbGet('notes');
  events = await dbGet('events');
  notifications = await dbGet('notifications');
  if(!Array.isArray(files)) files = defaultFiles();
  if(!Array.isArray(notes)) notes = [{id:uid('note'), title:'Welcome to BlazeOS', body:'This note is stored locally in your browser.\n\nTry the Start menu, File Explorer and Settings. Everything you create stays in this browser profile.', color:'#fff8c5', updated:Date.now()}];
  if(!Array.isArray(events)) events = [todayEvent('Welcome to BlazeOS', 'Explore the desktop and applications')];
  if(!Array.isArray(notifications)) notifications = [];
  if(!settings.desktopPositions) settings.desktopPositions = {};
  applySettings();
  renderDesktop();
  renderTaskbar();
  renderStart();
  renderNotifications();
  bindSystem();
  initSystemStatus();
  updateClock();
  setInterval(updateClock, 1000);
  updateStorageWidget();
  setTimeout(() => {
    const b=document.getElementById('biosBar'); if(b)b.style.width='78%';
    const st=document.getElementById('biosStatus'); if(st)st.textContent='Loading BlazeOS kernel and desktop services…';
  }, 1300);
  let entered=false;
  const finish=()=>{
    if(document.getElementById('os').classList.contains('hidden')===false) return;
    $('#boot').classList.add('hidden');
    $('#os').classList.remove('hidden');
    notify('BlazeOS', 'Welcome. Your desktop session is ready.', 'System');
  };
  const enter=()=>{
    if(entered)return; entered=true;
    $('#bios').classList.add('hidden'); $('#boot').classList.remove('hidden');
    const bar=document.getElementById('biosBar'); if(bar)bar.style.width='100%';
    setTimeout(finish, 1500);
  };
  const bios=document.getElementById('bios');
  if(bios) bios.onclick=enter;
  document.addEventListener('keydown', function skip(e){ if(e.key==='Enter'){enter();document.removeEventListener('keydown',skip);} }, {once:false});
  setTimeout(enter, 2600);
}
function defaultFiles(){
  const now = Date.now();
  const mk = (id,name,parent,type='folder',mime='',content='') => ({id,name,parent,type,mime,content,created:now,modified:now,deleted:false,originalParent:null,size:content.length});
  return [
    mk('desktop','Desktop','root'), mk('documents','Documents','root'), mk('downloads','Downloads','root'),
    mk('pictures','Pictures','root'), mk('music','Music','root'), mk('videos','Videos','root'),
    mk('readme','Welcome.txt','documents','file','text/plain','Welcome to BlazeOS!\n\nThis is a virtual filesystem stored in IndexedDB. Create, rename, upload and download files from File Explorer.\n\nEverything stays inside your browser.'),
    mk('tips','BlazeOS Tips.txt','desktop','file','text/plain','Double-click a desktop icon to open an app.\nRight-click the desktop for view options.\nDrag a window to the screen edge to snap it.\nPress Alt+Tab to switch windows.')
  ];
}
function todayEvent(title, desc){
  const d = new Date(); const s = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 10, 0);
  return {id:uid('event'), title, date:s.toISOString().slice(0,10), time:'10:00', description:desc};
}

/* ---------- Settings application ---------- */
function applySettings(){
  document.documentElement.dataset.theme = settings.theme;
  document.documentElement.dataset.contrast = settings.highContrast ? 'high' : 'normal';
  document.documentElement.dataset.motion = settings.reducedMotion ? 'reduced' : 'normal';
  document.documentElement.style.setProperty('--accent', settings.accent);
  document.documentElement.style.setProperty('--accent-2', settings.accent);
  document.documentElement.style.setProperty('--iconSize', settings.iconSize+'px');
  document.documentElement.style.fontSize = (settings.textScale/100*16)+'px';
  const wp = $('#wallpaper');
  if(wp){
    if(settings.wallpaper && settings.wallpaper.startsWith('data:')) wp.style.backgroundImage = `url(${settings.wallpaper})`;
    else if(settings.wallpaper && settings.wallpaper !== 'default') wp.style.backgroundImage = settings.wallpaper;
    else wp.style.backgroundImage = '';
    wp.style.filter = `brightness(${settings.brightness/100})`;
  }
  if($('#startName')) $('#startName').textContent = settings.userName;
  if($('#startAvatar')) $('#startAvatar').textContent = settings.avatar || settings.userName[0] || 'U';
  if($('#lockName')) $('#lockName').textContent = settings.userName;
  if($('#lockAvatar')) $('#lockAvatar').textContent = settings.avatar || settings.userName[0] || 'U';
  if($('#widgets')) $('#widgets').classList.toggle('hidden', !settings.widgets);
  const tb = $('#taskbar');
  if(tb){
    tb.style.height = '40px';
    tb.style.top = settings.taskbarPos==='top' ? '0' : 'auto';
    tb.style.bottom = settings.taskbarPos==='top' ? 'auto' : '0';
    tb.style.flexDirection = settings.taskbarPos==='top' ? 'row-reverse' : 'row';
  }
  document.body.classList.toggle('compact', settings.compact);
  if(tb){ tb.classList.toggle('small',!!settings.smallIcons); tb.classList.toggle('autohide',!!settings.autoHide); }
  $$('video,audio').forEach(m=>{ m.volume=settings.volume/100; m.muted=!!settings.muted; });
  saveSettings();
}
function setSetting(k,v){
  settings[k] = v; applySettings();
  if(k==='theme') notify('Appearance', 'Theme changed to '+v+'.', 'Settings');
  if(k==='userName') renderStart();
  $$('.window[data-app="settings"]').forEach(w => { const win=openWindows.find(x=>x.el===w); if(win) mountSettings(win); });
}

/* ---------- Desktop ---------- */
function sz(){ return Math.round(settings.iconSize*0.46); }
function cellDims(){ return {w:Math.max(74,settings.iconSize-2), h:Math.max(90,settings.iconSize+32)}; }
function desktopItems(){
  const out=[];
  (settings.desktopApps||[]).filter(id=>APPS[id]&&isInstalled(id)).forEach(id=>out.push({key:id,kind:'app',id,name:settings.labels?.[id]||APPS[id].name}));
  files.filter(f=>f.parent==='desktop'&&!f.deleted).forEach(f=>out.push({key:'fs:'+f.id,kind:'fs',id:f.id,name:f.name,f}));
  return out;
}
function freeCell(positions){
  const {w,h}=cellDims(); const rows=Math.max(1,Math.floor((innerHeight-40-16)/h));
  const used=Object.values(positions);
  for(let c=0;c<40;c++)for(let r=0;r<rows;r++){
    const x=2+c*w,y=2+r*h;
    if(!used.some(p=>Math.abs(p.x-x)<w/2&&Math.abs(p.y-y)<h/2)) return {x,y};
  }
  return {x:8,y:8};
}
function renderDesktop(){
  const container=$('#desktopIcons'); if(!container) return;
  container.innerHTML=''; container.classList.toggle('hidden',!!settings.hideIcons);
  const positions=settings.desktopPositions||(settings.desktopPositions={});
  const items=desktopItems(); const live=new Set(items.map(i=>i.key));
  Object.keys(positions).forEach(k=>{ if(!live.has(k)) delete positions[k]; });
  const {w,h}=cellDims(); const s=sz();
  items.forEach(it=>{
    if(!positions[it.key]) positions[it.key]=freeCell(positions);
    const p=positions[it.key];
    const el=document.createElement('button');
    el.type='button'; el.className='desktop-icon'; el.dataset.id=it.key; el.setAttribute('role','listitem');
    el.style.cssText=`left:${p.x}px;top:${p.y}px;width:${w-4}px;min-height:${h-8}px`;
    const icon = it.kind==='app' ? appIcon(it.id,s) : ico(fileIconName(it.f),s);
    el.innerHTML=`<div class="di-ico">${icon}</div><span>${esc(it.name)}</span>`;
    el.addEventListener('pointerdown',e=>desktopIconDown(e,it.key,el));
    el.addEventListener('dblclick',()=>it.kind==='app'?openApp(it.id):openFsItem(it.f));
    el.addEventListener('keydown',e=>{ if(e.key==='Enter') it.kind==='app'?openApp(it.id):openFsItem(it.f); });
    el.addEventListener('contextmenu',e=>{ e.preventDefault(); e.stopPropagation(); if(!desktopSelection.has(it.key)){desktopSelection.clear();desktopSelection.add(it.key);updateDesktopSelection();} iconContext(e,it); });
    container.appendChild(el);
  });
  updateDesktopSelection(); saveSettings();
}
function desktopIconDown(e,key,el){
  if(e.button===2) return;
  e.stopPropagation();
  if(e.ctrlKey||e.metaKey){ desktopSelection.has(key)?desktopSelection.delete(key):desktopSelection.add(key); }
  else if(!desktopSelection.has(key)){ desktopSelection.clear(); desktopSelection.add(key); }
  updateDesktopSelection();
  const sx=e.clientX, sy=e.clientY, positions=settings.desktopPositions;
  const group=[...desktopSelection].filter(k=>positions[k]);
  const origs=Object.fromEntries(group.map(k=>[k,{...positions[k]}]));
  let moved=false;
  const move=ev=>{
    const dx=ev.clientX-sx, dy=ev.clientY-sy;
    if(!moved&&Math.abs(dx)<4&&Math.abs(dy)<4) return; moved=true;
    group.forEach(k=>{ const n=$(`.desktop-icon[data-id="${CSS.escape(k)}"]`); if(n){ n.style.left=(origs[k].x+dx)+'px'; n.style.top=(origs[k].y+dy)+'px'; n.style.zIndex=5; } });
  };
  const up=ev=>{
    document.removeEventListener('pointermove',move); document.removeEventListener('pointerup',up);
    if(!moved) return;
    const {w,h}=cellDims(); const dx=ev.clientX-sx, dy=ev.clientY-sy;
    const others=Object.entries(positions).filter(([k])=>!group.includes(k)).map(([,p])=>p);
    let ok=true; const next={};
    group.forEach(k=>{
      const nx=clamp(Math.round((origs[k].x+dx-8)/w)*w+8,8,innerWidth-w), ny=clamp(Math.round((origs[k].y+dy-8)/h)*h+8,8,innerHeight-40-h);
      if(others.some(p=>Math.abs(p.x-nx)<w/2&&Math.abs(p.y-ny)<h/2)) ok=false; next[k]={x:nx,y:ny};
    });
    if(ok) Object.assign(positions,next);
    const dropTarget=document.elementFromPoint(ev.clientX,ev.clientY)?.closest?.('.window[data-app="recycle"]');
    renderDesktop();
  };
  document.addEventListener('pointermove',move); document.addEventListener('pointerup',up);
}
function updateDesktopSelection(){ $$('.desktop-icon').forEach(el=>el.classList.toggle('selected',desktopSelection.has(el.dataset.id))); }
function desktopContext(e){
  e.preventDefault();
  showContext(e.clientX,e.clientY,[
    {label:'View',children:[
      {label:'Large icons',action:()=>{settings.iconSize=92;settings.desktopPositions={};applySettings();renderDesktop();}},
      {label:'Medium icons',action:()=>{settings.iconSize=76;settings.desktopPositions={};applySettings();renderDesktop();}},
      {label:'Small icons',action:()=>{settings.iconSize=58;settings.desktopPositions={};applySettings();renderDesktop();}},
      {sep:true},
      {label:(settings.hideIcons?'Show':'Hide')+' desktop icons',action:()=>{settings.hideIcons=!settings.hideIcons;applySettings();renderDesktop();}},
      {label:(settings.widgets?'Hide':'Show')+' desktop widgets',action:()=>setSetting('widgets',!settings.widgets)},
      {label:'Align icons to grid',action:()=>{settings.desktopPositions={};renderDesktop();}}
    ]},
    {label:'Sort by',children:[
      {label:'Name',action:()=>sortDesktop('name')},{label:'Item type',action:()=>sortDesktop('type')},{label:'Date modified',action:()=>sortDesktop('date')}
    ]},
    {label:'Refresh',action:()=>renderDesktop()},
    {sep:true},
    {label:'Paste',disabled:!fsClip,action:()=>pasteInto('desktop')},
    {sep:true},
    {label:'New',children:[
      {label:'Folder',action:()=>createItem('desktop','folder')},
      {label:'Text Document',action:()=>createItem('desktop','text')}
    ]},
    {sep:true},
    {label:'Display settings',action:()=>openApp('settings',{section:'system'})},
    {label:'Personalize',action:()=>openApp('settings',{section:'personalization'})}
  ]);
}
function sortDesktop(by){
  const items=desktopItems();
  const val=it=>by==='name'?it.name.toLowerCase():by==='type'?(it.kind==='app'?'0':'1')+(it.f?extOf(it.f.name):''):(it.f?-it.f.modified:0);
  items.sort((a,b)=>{const x=val(a),y=val(b);return x<y?-1:x>y?1:0;});
  const pos={}; items.forEach(it=>pos[it.key]=freeCell(pos)); settings.desktopPositions=pos; renderDesktop();
}
function iconContext(e,it){
  if(it.kind==='app'){
    showContext(e.clientX,e.clientY,[
      {label:'Open',action:()=>openApp(it.id)},{sep:true},
      ...appMenu(it.id,{desktop:true}),
      {sep:true},
      {label:'Rename',action:async()=>{const n=await uiPrompt('Rename shortcut',settings.labels?.[it.id]||APPS[it.id].name);if(n){settings.labels[it.id]=n;renderDesktop();}}}
    ]);
  } else {
    const ids=[...desktopSelection].filter(k=>k.startsWith('fs:')).map(k=>k.slice(3));
    showContext(e.clientX,e.clientY,[
      {label:'Open',action:()=>openFsItem(it.f)},{sep:true},
      {label:'Cut',action:()=>{fsClip={ids,cut:true};}},{label:'Copy',action:()=>{fsClip={ids,cut:false};}},{sep:true},
      {label:'Delete',action:()=>confirmTrash(ids)},
      {label:'Rename',action:()=>renameItem(it.f.id)},
      {label:'Properties',action:()=>showProperties(ids)}
    ]);
  }
}

/* ---------- Window manager ---------- */
function openApp(appId, options={}){
  const app=APPS[appId]; if(!app) return;
  if(!isInstalled(appId)){ notify('App not installed',`${app.name} is not installed. Get it from the App Store.`,'App Store'); return; }
  const existing = openWindows.find(w=>w.app===appId && w.el && !w.el.classList.contains('minimized'));
  if(existing && options.reuse !== false){ focusWindow(existing); return existing; }
  const id=uid('win'); const layout=settings.windowLayout?.[appId]||{};
  const w=Math.min(app.w, innerWidth-30), h=Math.min(app.h, innerHeight-90);
  const off=(winCounter++%7)*24;
  const win={id,app:appId,title:app.name,x:layout.x??Math.round((innerWidth-w)/2+off),y:layout.y??Math.round((innerHeight-h-48)/2+off*0.4),w:layout.w??w,h:layout.h??h,min:false,max:false,z:++zCounter,state:{}};
  Object.assign(win.state, options);
  const el=document.createElement('div');
  el.className='window focused'; el.dataset.app=appId; el.dataset.win=id;
  el.style.cssText=`left:${win.x}px;top:${win.y}px;width:${win.w}px;height:${win.h}px;z-index:${win.z}`;
  el.innerHTML = `
    <div class="titlebar">
      <div class="tb-icon">${appIcon(appId,16)}</div>
      <div class="tb-title">${esc(app.name)}</div>
      <div class="win-controls">
        <button class="win-btn min" title="Minimize" aria-label="Minimize">${SVG_MIN}</button>
        <button class="win-btn max" title="Maximize" aria-label="Maximize">${SVG_MAX}</button>
        <button class="win-btn close" title="Close" aria-label="Close">${SVG_CLOSE}</button>
      </div>
    </div>
    <div class="window-body"></div>
    <div class="resize-handle rh-n" data-dir="n"></div><div class="resize-handle rh-s" data-dir="s"></div>
    <div class="resize-handle rh-e" data-dir="e"></div><div class="resize-handle rh-w" data-dir="w"></div>
    <div class="resize-handle rh-ne" data-dir="ne"></div><div class="resize-handle rh-nw" data-dir="nw"></div>
    <div class="resize-handle rh-se" data-dir="se"></div><div class="resize-handle rh-sw" data-dir="sw"></div>`;
  $('#windows').appendChild(el);
  win.el=el; openWindows.push(win);
  el.addEventListener('pointerdown',()=>focusWindow(win));
  $('.min',el).onclick=e=>{e.stopPropagation();minimizeWindow(win);};
  $('.max',el).onclick=e=>{e.stopPropagation();toggleMaximize(win);};
  $('.close',el).onclick=e=>{e.stopPropagation();closeWindow(win);};
  const tb=$('.titlebar',el);
  tb.addEventListener('dblclick',()=>toggleMaximize(win));
  tb.addEventListener('pointerdown',e=>{ if(e.target.closest('.win-controls')) return; startDrag(win,e); });
  $$('.resize-handle',el).forEach(h=>h.addEventListener('pointerdown',e=>startResize(win,e,h.dataset.dir)));
  mountWin(win);
  focusWindow(win);
  renderTaskbar();
  trackRecent(appId);
  return win;
}
function mountWin(win){
  const body=$('.window-body',win.el); const app=APPS[win.app];
  body.innerHTML = app.render(win);
  if(app.mount) app.mount(win);
}
function focusWindow(win){
  if(!win || !win.el) return;
  if(win.min) { win.min=false; win.el.classList.remove('minimized'); }
  openWindows.forEach(w=>w.el.classList.remove('focused'));
  win.el.classList.add('focused');
  win.z=++zCounter; win.el.style.zIndex=win.z;
  activeWindowId=win.id; renderTaskbar();
}
function minimizeWindow(win){
  win.min=true; win.el.classList.add('minimized');
  if(activeWindowId===win.id) activeWindowId=null;
  renderTaskbar();
}
function toggleMaximize(win){
  if(win.max){
    win.max=false; win.el.classList.remove('maximized');
    win.x=win.prev?.x??win.x; win.y=win.prev?.y??win.y; win.w=win.prev?.w??win.w; win.h=win.prev?.h??win.h;
  } else {
    win.prev={x:win.x,y:win.y,w:win.w,h:win.h};
    win.max=true; win.el.classList.add('maximized');
    win.x=0; win.y=0; win.w=innerWidth; win.h=innerHeight-40;
  }
  positionWindow(win);
}
const SVG_MIN='<svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5.5h10" stroke="currentColor" fill="none"/></svg>';
const SVG_MAX='<svg width="10" height="10" viewBox="0 0 10 10"><rect x=".5" y=".5" width="9" height="9" stroke="currentColor" fill="none"/></svg>';
const SVG_RESTORE='<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z" stroke="currentColor" fill="none"/></svg>';
const SVG_CLOSE='<svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" fill="none"/></svg>';
function positionWindow(win){
  const mx=$('.max',win.el); if(mx){ mx.innerHTML=win.max?SVG_RESTORE:SVG_MAX; mx.title=win.max?'Restore down':'Maximize'; }
  win.el.style.left=win.x+'px'; win.el.style.top=win.y+'px'; win.el.style.width=win.w+'px'; win.el.style.height=win.h+'px';
}
function closeWindow(win){
  if(!win) return;
  (win.timers||[]).forEach(t=>clearInterval(t));
  win.el.remove(); openWindows=openWindows.filter(w=>w!==win);
  if(activeWindowId===win.id) activeWindowId=null;
  settings.windowLayout=settings.windowLayout||{};
  if(!win.max) settings.windowLayout[win.app]={x:win.x,y:win.y,w:win.w,h:win.h};
  saveSettings(); renderTaskbar();
}
function startDrag(win,e){
  if(win.max) return;
  e.preventDefault(); focusWindow(win);
  const sx=e.clientX, sy=e.clientY, ox=win.x, oy=win.y;
  let snapZone=null;
  const move=ev=>{
    win.x=ox+ev.clientX-sx; win.y=clamp(oy+ev.clientY-sy,-10,innerHeight-100);
    win.el.style.left=win.x+'px'; win.el.style.top=win.y+'px';
    snapZone=getSnapZone(ev.clientX,ev.clientY);
    showSnapPreview(snapZone);
  };
  const up=ev=>{
    document.removeEventListener('pointermove',move); document.removeEventListener('pointerup',up); hideSnapPreview();
    if(snapZone) applySnap(win,snapZone);
    else {
      win.x=clamp(win.x, -win.w+90, innerWidth-90);
      win.y=clamp(win.y, 0, innerHeight-90);
      positionWindow(win);
      settings.windowLayout=settings.windowLayout||{}; settings.windowLayout[win.app]={x:win.x,y:win.y,w:win.w,h:win.h}; saveSettings();
    }
  };
  document.addEventListener('pointermove',move); document.addEventListener('pointerup',up);
}
function startResize(win,e,dir){
  e.preventDefault(); e.stopPropagation(); focusWindow(win);
  const sx=e.clientX, sy=e.clientY, o={x:win.x,y:win.y,w:win.w,h:win.h};
  const move=ev=>{
    const dx=ev.clientX-sx, dy=ev.clientY-sy;
    if(dir.includes('e')) win.w=Math.max(320,o.w+dx);
    if(dir.includes('s')) win.h=Math.max(220,o.h+dy);
    if(dir.includes('w')){ const nw=Math.max(320,o.w-dx); win.x=o.x+(o.w-nw); win.w=nw; }
    if(dir.includes('n')){ const nh=Math.max(220,o.h-dy); win.y=o.y+(o.h-nh); win.h=nh; }
    positionWindow(win);
  };
  const up=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);
    settings.windowLayout=settings.windowLayout||{}; settings.windowLayout[win.app]={x:win.x,y:win.y,w:win.w,h:win.h}; saveSettings();};
  document.addEventListener('pointermove',move); document.addEventListener('pointerup',up);
}
function getSnapZone(x,y){
  const m=24, W=innerWidth, H=innerHeight-40;
  if(y<m) return x<m?'tl':x>W-m?'tr':'max';
  if(x<m) return y>H/2?'bl':'left';
  if(x>W-m) return y>H/2?'br':'right';
  if(y>H-m) return x<W/2?'bl':'br';
  return null;
}
function showSnapPreview(zone){
  const p=$('#snapPreview'); if(!zone){p.classList.add('hidden');return;}
  const W=innerWidth,H=innerHeight-40, halfW=W/2, halfH=H/2;
  let r={x:0,y:0,w:halfW,h:H};
  if(zone==='right') r={x:halfW,y:0,w:halfW,h:H};
  if(zone==='max') r={x:0,y:0,w:W,h:H};
  if(zone==='tl') r={x:0,y:0,w:halfW,h:halfH};
  if(zone==='tr') r={x:halfW,y:0,w:halfW,h:halfH};
  if(zone==='bl') r={x:0,y:halfH,w:halfW,h:halfH};
  if(zone==='br') r={x:halfW,y:halfH,w:halfW,h:halfH};
  Object.assign(p.style,{left:r.x+'px',top:r.y+'px',width:r.w+'px',height:r.h+'px'});
  p.classList.remove('hidden');
}
function hideSnapPreview(){ $('#snapPreview').classList.add('hidden'); }
function applySnap(win,zone){
  const W=innerWidth,H=innerHeight-40, hw=W/2, hh=H/2;
  win.max=false; win.el.classList.remove('maximized');
  if(zone==='left') Object.assign(win,{x:0,y:0,w:hw,h:H});
  if(zone==='right') Object.assign(win,{x:hw,y:0,w:hw,h:H});
  if(zone==='tl') Object.assign(win,{x:0,y:0,w:hw,h:hh});
  if(zone==='tr') Object.assign(win,{x:hw,y:0,w:hw,h:hh});
  if(zone==='bl') Object.assign(win,{x:0,y:hh,w:hw,h:hh});
  if(zone==='br') Object.assign(win,{x:hw,y:hh,w:hw,h:hh});
  if(zone==='max'){ win.max=true; win.el.classList.add('maximized'); Object.assign(win,{x:0,y:0,w:W,h:H}); }
  positionWindow(win); notify('Window Manager','Window snapped: '+zone.toUpperCase(),'System');
  settings.windowLayout=settings.windowLayout||{}; settings.windowLayout[win.app]={x:win.x,y:win.y,w:win.w,h:win.h}; saveSettings();
}
function trackRecent(appId){
  settings.recent=(settings.recent||[]).filter(x=>x!==appId); settings.recent.unshift(appId); settings.recent=settings.recent.slice(0,6); saveSettings(); renderStart();
}

/* ---------- Taskbar & start ---------- */
function appMenu(id,opts={}){
  const pinnedStart=settings.startPinned.includes(id), pinnedTask=settings.pinned.includes(id), onDesk=settings.desktopApps.includes(id);
  const items=[
    {label:pinnedStart?'Unpin from Start':'Pin to Start',action:()=>{settings.startPinned=pinnedStart?settings.startPinned.filter(x=>x!==id):[...settings.startPinned,id];saveSettings();renderStart();}},
    {label:pinnedTask?'Unpin from taskbar':'Pin to taskbar',action:()=>{if(settings.lockTaskbar&&pinnedTask){notify('Taskbar','Unlock the taskbar to unpin apps.','Taskbar');return;}settings.pinned=pinnedTask?settings.pinned.filter(x=>x!==id):[...settings.pinned,id];saveSettings();renderTaskbar();}},
    {label:onDesk?'Remove from desktop':'Add to desktop',action:()=>{settings.desktopApps=onDesk?settings.desktopApps.filter(x=>x!==id):[...settings.desktopApps,id];renderDesktop();}},
    {sep:true},
    {label:'Uninstall',disabled:SYSTEM_APPS.includes(id),action:async()=>{ if(await uiConfirm(`Uninstall ${APPS[id].name}? It will be removed from Start, the taskbar and the desktop.`,'Uninstall','Uninstall')) uninstallApp(id); }}
  ];
  return items;
}
function renderTaskbar(){
  const box=$('#pinnedApps'); if(!box) return; box.innerHTML='';
  const ids=settings.pinned.filter(id=>APPS[id]&&isInstalled(id));
  openWindows.forEach(w=>{ if(!ids.includes(w.app)) ids.push(w.app); });
  const activeApp=openWindows.find(w=>w.id===activeWindowId)?.app;
  ids.forEach(id=>{
    const wins=openWindows.filter(w=>w.app===id);
    const b=document.createElement('button');
    b.className='task-app'+(wins.length?' running':'')+(activeApp===id?' active':'');
    b.title=APPS[id].name; b.setAttribute('aria-label',APPS[id].name); b.innerHTML=appIcon(id,settings.smallIcons?18:24);
    b.draggable=!settings.lockTaskbar&&settings.pinned.includes(id);
    b.onclick=()=>{
      if(!wins.length) openApp(id);
      else if(activeApp===id) minimizeWindow(wins.find(w=>w.id===activeWindowId)||wins[0]);
      else focusWindow(wins[wins.length-1]);
    };
    b.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();showContext(e.clientX,Math.min(e.clientY,innerHeight-260),[
      {label:APPS[id].name,disabled:true},{label:'Open new window',action:()=>openApp(id,{reuse:false})},{sep:true},
      ...appMenu(id).slice(1,2),
      ...(wins.length?[{label:'Close window',action:()=>wins.forEach(closeWindow)}]:[])
    ]);};
    b.ondragstart=e=>{e.dataTransfer.setData('text/cd-task',id);};
    b.ondragover=e=>{if(e.dataTransfer.types.includes('text/cd-task'))e.preventDefault();};
    b.ondrop=e=>{const from=e.dataTransfer.getData('text/cd-task');if(!from||from===id||settings.lockTaskbar)return;e.preventDefault();const arr=settings.pinned.filter(x=>x!==from);const i=arr.indexOf(id);if(i<0)return;arr.splice(i,0,from);settings.pinned=arr;saveSettings();renderTaskbar();};
    box.appendChild(b);
  });
  $('#searchBtn').classList.toggle('hidden',!settings.showSearch);
  $('#taskViewBtn').classList.toggle('hidden',!settings.showTaskView);
}
function renderStart(){
  const tiles=$('#startPinned'); if(!tiles) return; tiles.innerHTML='';
  const installed=Object.keys(APPS).filter(id=>isInstalled(id)&&!APPS[id].hidden);
  settings.startPinned.filter(id=>APPS[id]&&isInstalled(id)).forEach(id=>{
    const b=document.createElement('button'); b.className='tile'; b.style.background=APPS[id].web?'#2b3a4c':(TILE_COLORS[id]||'#0f5fa8');
    b.innerHTML=`<div class="tile-ico">${appIcon(id,34)}</div><span>${esc(APPS[id].name)}</span>`;
    b.onclick=()=>{openApp(id);toggleStart(false);};
    b.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();showContext(e.clientX,e.clientY,[{label:'Open',action:()=>openApp(id)},...appMenu(id)]);};
    tiles.appendChild(b);
  });
  const rec=$('#startRecent'); rec.innerHTML='';
  const recents=(settings.recent||[]).filter(id=>APPS[id]&&isInstalled(id)).slice(0,3);
  const row=(id)=>{ const b=document.createElement('button'); b.className='list-row'; b.innerHTML=`${appIcon(id,24)}<span>${esc(APPS[id].name)}</span>`;
    b.onclick=()=>{openApp(id);toggleStart(false);}; b.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();showContext(e.clientX,e.clientY,[{label:'Open',action:()=>openApp(id)},...appMenu(id)]);}; return b; };
  if(recents.length){ rec.innerHTML='<div class="list-head">Most used</div>'; recents.forEach(id=>rec.appendChild(row(id))); }
  const all=$('#startAllList'); all.innerHTML='';
  let last='';
  installed.sort((a,b)=>APPS[a].name.localeCompare(APPS[b].name)).forEach(id=>{
    const L=(APPS[id].name[0]||'#').toUpperCase().replace(/[^A-Z]/,'#');
    if(L!==last){ last=L; const h=document.createElement('div'); h.className='list-letter'; h.textContent=L; all.appendChild(h); }
    all.appendChild(row(id));
  });
}
function toggleStart(force){
  const m=$('#startMenu'); const show=force===undefined?m.classList.contains('hidden'):force;
  m.classList.toggle('hidden',!show); $('#powerMenu').classList.add('hidden');
  if(show){ closeFlyouts(); renderStart(); $('#startList').scrollTop=0; }
}
function closeFlyouts(){ ['#quickPanel','#notifPanel','#clockPanel'].forEach(x=>$(x).classList.add('hidden')); }
function bindSystem(){
  $('#startBtn').onclick=e=>{e.stopPropagation();toggleStart();};
  $('#searchBtn').onclick=()=>openSearch(); $('#cortanaBtn').onclick=()=>openSearch(); $('#trayChevron').onclick=()=>notify('Taskbar','Network, volume and notification icons are shown in the tray.','System');
  $('#taskViewBtn').onclick=()=>toggleTaskView();
  $('#quickBtn').onclick=e=>{e.stopPropagation();toggleFlyout('#quickPanel');};
  $('#notifBtn').onclick=e=>{e.stopPropagation();toggleFlyout('#notifPanel');};
  $('#clockBtn').onclick=e=>{e.stopPropagation();toggleFlyout('#clockPanel');};
  $('#showDesktopBtn').onclick=()=>showDesktop();
  $('#notifDot').classList.add('hidden');
  $('#clearNotifs').onclick=()=>{notifications=[];dbSet('notifications',notifications);renderNotifications();};
  $('#lockBtn').onclick=()=>{toggleStart(false);lockOS();};
  $('#powerBtn').onclick=e=>{e.stopPropagation();$('#powerMenu').classList.toggle('hidden');};
  $('#powerMenu').onclick=e=>{const a=e.target.dataset.power;if(!a)return;if(a==='lock')lockOS();if(a==='restart')powerAction('restart');if(a==='shutdown')powerAction('shutdown');};
  $('#startProfile').onclick=()=>{openApp('settings',{section:'accounts'});toggleStart(false);};
  $('#allAppsBtn').onclick=()=>{renderAllApps();$('#allApps').classList.remove('hidden');};
  $('#closeAllApps').onclick=()=>$('#allApps').classList.add('hidden');
  $('#unlockBtn').onclick=unlockOS;
  $('#restartOS').onclick=()=>location.reload();
  $('#startSearch').oninput=e=>{
    const q=e.target.value.toLowerCase().trim();
    if(!q){renderStart();return;}
    const matches=Object.entries(APPS).filter(([id,a])=>a.name.toLowerCase().includes(q)).slice(0,8);
    $('#startPinned').innerHTML=''; $('#startRecent').innerHTML='';
    matches.forEach(([id,a])=>{const b=document.createElement('button');b.className='start-app';b.innerHTML=ico(a.icon,27)+`<span>${esc(a.name)}</span>`;b.onclick=()=>{openApp(id);toggleStart(false);};$('#startPinned').appendChild(b);});
  };
  $('#desktop').addEventListener('contextmenu',e=>{if(e.target.closest('.desktop-icon'))return;desktopContext(e);});
  $('#desktop').addEventListener('pointerdown',e=>{if(e.target.closest('.desktop-icon')||e.button!==0)return;startSelectionBox(e);});
  document.addEventListener('click',e=>{
    const path=e.composedPath().map(n=>n.id).filter(Boolean);
    const inside=(...ids)=>ids.some(i=>path.includes(i));
    const opener=e.target.closest?.('[data-open]');
    if(opener){ openApp(opener.dataset.open,{section:opener.dataset.section}); toggleStart(false); closeFlyouts(); return; }
    if(!inside('startMenu','startBtn'))toggleStart(false);
    if(!inside('quickPanel','quickBtn'))$('#quickPanel').classList.add('hidden');
    if(!inside('notifPanel','notifBtn'))$('#notifPanel').classList.add('hidden');
    if(!inside('clockPanel','clockBtn'))$('#clockPanel').classList.add('hidden');
    if(!inside('contextMenu'))$('#contextMenu').classList.add('hidden');
  });
  document.addEventListener('pointerdown',e=>{ if(e.target.closest?.('.titlebar,.resize-handle')) document.body.classList.add('dragging'); });
  document.addEventListener('pointerup',()=>document.body.classList.remove('dragging'));
  document.addEventListener('keyup',e=>{ if(e.key==='Alt'&&!$('#altTab').classList.contains('hidden')){ clearTimeout(window.__altTimer); finishAltTab(); } });
  $('#desktop').addEventListener('dragover',e=>{ e.preventDefault(); });
  $('#desktop').addEventListener('drop',async e=>{ e.preventDefault();
    const ids=e.dataTransfer.getData('text/cd-ids'); if(ids){ moveItems(JSON.parse(ids),'desktop'); return; }
    if(e.dataTransfer.files?.length){ await importFiles(e.dataTransfer.files,'desktop'); } });
  $('#muteBtn').onclick=()=>{ settings.muted=!settings.muted; applySettings(); $('#muteBtn').textContent=settings.muted?'🔇':'🔊'; };
  $('#netStatus').textContent=networkText();
  document.addEventListener('keydown',handleKeys);
  window.addEventListener('resize',()=>{openWindows.forEach(w=>{if(w.max){w.w=innerWidth;w.h=innerHeight-40;positionWindow(w);}});});
  $('#brightnessRange').oninput=e=>{settings.brightness=+e.target.value;applySettings();};
  $('#volumeRange').oninput=e=>{settings.volume=+e.target.value;applySettings();};
  $$('.quick-tile[data-toggle]').forEach(b=>b.onclick=()=>{
    const k=b.dataset.toggle;
    if(k==='theme') setSetting('theme',settings.theme==='light'?'dark':'light');
    if(k==='focus'){ settings.focus=!settings.focus; saveSettings(); notify('Focus assist','Focus assist '+(settings.focus?'on. Toasts are silenced.':'off.'),'System'); }
    if(k==='net') notify('Network',networkText(),'System');
    syncTiles();
  });
  $('#closeTaskView').onclick=()=>$('#taskView').classList.add('hidden');
  const us=$('#universalSearch');
  us.oninput=()=>{ renderSearchResults(us.value); };
  us.onkeydown=e=>{
    const items=$$('#searchResults .search-item'); let i=items.findIndex(x=>x.classList.contains('sel'));
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){ e.preventDefault(); items.forEach(x=>x.classList.remove('sel')); i=e.key==='ArrowDown'?(i+1)%items.length:(i-1+items.length)%items.length; items[i]?.classList.add('sel'); items[i]?.scrollIntoView({block:'nearest'}); }
    if(e.key==='Enter'){ (items[Math.max(0,i)])?.click(); }
  };
  $('#searchOverlay').onclick=e=>{ if(e.target.id==='searchOverlay') closeSearch(); };
  
}
function syncTiles(){ $$('.quick-tile[data-toggle]').forEach(b=>b.classList.toggle('active',(b.dataset.toggle==='theme'&&settings.theme==='dark')||(b.dataset.toggle==='focus'&&settings.focus)||(b.dataset.toggle==='net'&&navigator.onLine))); }
function toggleFlyout(sel){
  const m=$(sel); const show=m.classList.contains('hidden');
  closeFlyouts(); toggleStart(false);
  if(!show) return;
  if(sel==='#clockPanel'){ cpDate=new Date(); renderClockPanel(); }
  if(sel==='#quickPanel') $('#netStatus').textContent=networkText();
  if(sel==='#notifPanel') syncTiles();
  m.classList.remove('hidden');
}
let cpDate=new Date();
function renderClockPanel(){
  const p=$('#clockPanel'), now=new Date(), y=cpDate.getFullYear(), mo=cpDate.getMonth();
  const first=new Date(y,mo,1).getDay(), days=new Date(y,mo+1,0).getDate(); let cells='';
  for(let i=0;i<first;i++) cells+='<span></span>';
  for(let d=1;d<=days;d++){ const dt=new Date(y,mo,d); const t=dt.toDateString()===now.toDateString(); const has=events.some(e=>e.date===localISO(dt)); cells+=`<button class="cp-day${t?' today':''}${has?' has':''}" data-d="${d}">${d}</button>`; }
  const todays=events.filter(e=>e.date===localISO(now));
  p.innerHTML=`<div class="cp-top"><div id="cpTime">${now.toLocaleTimeString([], {hour:'numeric',minute:'2-digit',second:'2-digit'})}</div><div>${now.toLocaleDateString([], {weekday:'long',month:'long',day:'numeric'})}</div></div>
  <div class="cp-month"><b>${cpDate.toLocaleDateString([], {month:'long',year:'numeric'})}</b><span><button class="icon-btn" data-cp="-1" aria-label="Previous month">▲</button><button class="icon-btn" data-cp="1" aria-label="Next month">▼</button></span></div>
  <div class="cp-grid">${['Su','Mo','Tu','We','Th','Fr','Sa'].map(x=>`<i>${x}</i>`).join('')}${cells}</div>
  <div class="cp-events">${todays.length?todays.map(e=>`<div>${esc(e.time||'')} ${esc(e.title)}</div>`).join(''):'<div class="muted">No events today</div>'}<button class="text-btn" data-open="calendar">Open Calendar</button></div>`;
  $$('[data-cp]',p).forEach(b=>b.onclick=e=>{e.stopPropagation();cpDate=new Date(cpDate.getFullYear(),cpDate.getMonth()+(+b.dataset.cp),1);renderClockPanel();});
  $$('.cp-day',p).forEach(b=>b.onclick=e=>{e.stopPropagation();openApp('calendar');});
}
function networkText(){
  const c=navigator.connection; const on=navigator.onLine;
  return (on?'Browser reports: online':'Browser reports: offline')+(c&&c.effectiveType?` (${c.effectiveType}${c.downlink?`, ~${c.downlink} Mbps`:''})`:'')+'. Network hardware is managed by your computer.';
}
function initSystemStatus(){
  $('#langInd').textContent=(navigator.language||'en').split('-')[0].toUpperCase();
  const netIcon=$('#netIcon'); const upd=()=>{ netIcon.style.opacity=navigator.onLine?1:.45; $('#netStatus').textContent=networkText(); };
  window.addEventListener('online',()=>{upd();notify('Network','Browser is back online.','System');});
  window.addEventListener('offline',()=>{upd();notify('Network','Browser went offline.','System');});
  upd();
  if(navigator.getBattery) navigator.getBattery().then(b=>{
    const el=$('#batteryIcon'); const show=()=>{el.classList.remove('hidden');el.textContent=Math.round(b.level*100)+'%'+(b.charging?'⚡':'');el.title='Battery (reported by browser)';};
    show(); b.onlevelchange=show; b.onchargingchange=show;
  }).catch(()=>{});
}
function showDesktop(){
  const anyVisible=openWindows.some(w=>!w.min);
  openWindows.forEach(w=>{if(anyVisible){w.min=true;w.el.classList.add('minimized');}else{w.min=false;w.el.classList.remove('minimized');}});
  renderTaskbar();
}
function startSelectionBox(e){
  desktopSelection.clear(); updateDesktopSelection();
  const box=$('#selectionBox'); const sx=e.clientX, sy=e.clientY;
  box.classList.remove('hidden');
  const move=ev=>{
    const x=Math.min(sx,ev.clientX), y=Math.min(sy,ev.clientY), w=Math.abs(ev.clientX-sx), h=Math.abs(ev.clientY-sy);
    Object.assign(box.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
    $$('.desktop-icon').forEach(el=>{const r=el.getBoundingClientRect(); const hit=!(r.right<x||r.left>x+w||r.bottom<y||r.top>y+h); if(hit) desktopSelection.add(el.dataset.id); else desktopSelection.delete(el.dataset.id);});
    updateDesktopSelection();
  };
  const up=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);box.classList.add('hidden');};
  document.addEventListener('pointermove',move); document.addEventListener('pointerup',up);
}
function buildMenu(items){
  const list=document.createElement('div'); list.className='ctx-list';
  items.forEach(it=>{
    if(it.sep){const d=document.createElement('div');d.className='menu-sep';list.appendChild(d);return;}
    const d=document.createElement('div'); d.className='menu-item'+(it.disabled?' disabled':''); d.setAttribute('role','menuitem');
    d.innerHTML=`<span class="mi-label">${esc(it.label)}</span>`;
    if(it.shortcut) d.insertAdjacentHTML('beforeend',`<span class="shortcut">${esc(it.shortcut)}</span>`);
    if(it.children){ d.classList.add('has-sub'); d.insertAdjacentHTML('beforeend','<span class="arrow">›</span>'); const sub=buildMenu(it.children); sub.classList.add('ctx-sub'); d.appendChild(sub); }
    else if(!it.disabled) d.onclick=e=>{ e.stopPropagation(); $('#contextMenu').classList.add('hidden'); it.action&&it.action(); };
    list.appendChild(d);
  });
  return list;
}
function showContext(x,y,items){
  const m=$('#contextMenu'); m.innerHTML=''; m.appendChild(buildMenu(items)); m.classList.remove('hidden');
  const r=m.getBoundingClientRect();
  m.style.left=Math.max(0,Math.min(x,innerWidth-r.width-4))+'px'; m.style.top=Math.max(0,Math.min(y,innerHeight-r.height-44))+'px';
  m.classList.toggle('flip',x+r.width+230>innerWidth);
}
function notify(title,body,app='System'){
  if(!settings.notifications) return;
  const n={id:uid('n'),title,body,app,time:Date.now()}; notifications.unshift(n); notifications=notifications.slice(0,30);
  dbSet('notifications',notifications); renderNotifications();
  const t=document.createElement('div'); t.className='toast'; t.innerHTML=`<b>${esc(title)}</b>${esc(body)}`; $('#toastWrap').appendChild(t);
  if(!$('#notifPanel').classList.contains('hidden')) renderNotifications();
  setTimeout(()=>t.remove(),4200);
}
function renderNotifications(){
  const list=$('#notifList'); if(!list) return;
  $('#notifDot').classList.toggle('hidden',notifications.length===0);
  if(!notifications.length){list.innerHTML='<div class="empty-state">No new notifications</div>';return;}
  list.innerHTML=notifications.map(n=>`<div class="notif-card"><button class="notif-close" data-n="${n.id}">✕</button><b>${esc(n.title)}</b><p>${esc(n.body)}</p><time>${fmtDateTime(n.time)} · ${esc(n.app)}</time></div>`).join('');
  $$('.notif-close',list).forEach(b=>b.onclick=()=>{notifications=notifications.filter(n=>n.id!==b.dataset.n);dbSet('notifications',notifications);renderNotifications();});
}
function updateClock(){
  const now=new Date();
  if($('#taskbarTime')) $('#taskbarTime').textContent=now.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
  if($('#taskbarDate')) $('#taskbarDate').textContent=now.toLocaleDateString([], {day:'numeric',month:'numeric',year:'numeric'});
  if($('#widgetTime')) $('#widgetTime').textContent=now.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
  if($('#cpTime')&&!$('#clockPanel').classList.contains('hidden')) $('#cpTime').textContent=now.toLocaleTimeString([], {hour:'numeric',minute:'2-digit',second:'2-digit'});
  if($('#widgetDate')) $('#widgetDate').textContent=now.toLocaleDateString([], {weekday:'long',month:'long',day:'numeric'});
  if($('#lockTime') && !$('#lockScreen').classList.contains('hidden')){
    $('#lockTime').textContent=now.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
    $('#lockDate').textContent=now.toLocaleDateString([], {weekday:'long',month:'long',day:'numeric'});
  }
}
async function updateStorageWidget(){
  let used=0;
  try{ if(navigator.storage?.estimate){const e=await navigator.storage.estimate();used=e.usage||0;const q=e.quota||1;const pct=Math.min(100,Math.round(used/q*10000)/100);$('#storageFill').style.width=Math.max(2,pct)+'%';$('#storageText').textContent=(used/1048576).toFixed(1)+' MB of '+(q/1048576).toFixed(0)+' MB used';} else throw 0; }
  catch(e){ $('#storageText').textContent='Browser storage available'; }
}
function lockOS(){ $('#lockScreen').classList.remove('hidden'); updateClock(); }
function unlockOS(){ $('#lockScreen').classList.add('hidden'); notify('BlazeOS','Welcome back, '+settings.userName+'.','System'); }
function powerAction(type){
  toggleStart(false); $('#shutdownScreen').classList.remove('hidden');
  if(type==='restart'){ $('#shutdownText').textContent='Restarting BlazeOS…'; setTimeout(()=>location.reload(),1200); }
  else { $('#shutdownText').textContent='BlazeOS has shut down. Your data is saved in this browser.'; $('#restartOS').classList.remove('hidden'); }
}
function handleKeys(e){
  const typing=/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)||e.target.isContentEditable;
  if(e.key==='Escape'){
    if(!$('#searchOverlay').classList.contains('hidden')) closeSearch();
    if(!$('#altTab').classList.contains('hidden')) $('#altTab').classList.add('hidden');
    toggleStart(false); $('#contextMenu').classList.add('hidden'); $('#startMenu').classList.add('hidden');
    $('#taskView').classList.add('hidden');
    return;
  }
  if(e.key==='Meta'&&!e.repeat){e.preventDefault();toggleStart();return;}
  if(e.ctrlKey&&e.key==='Escape'){e.preventDefault();toggleStart();return;}
  if(!$('#startMenu').classList.contains('hidden')&&!typing&&e.key.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey){ toggleStart(false); openSearch(e.key); return; }
  if(e.metaKey&&e.key.toLowerCase()==='e'){e.preventDefault();openApp('files');return;}
  if(e.metaKey&&e.key.toLowerCase()==='i'){e.preventDefault();openApp('settings');return;}
  if(e.metaKey&&e.key.toLowerCase()==='d'){e.preventDefault();showDesktop();return;}
  if(e.altKey&&(e.key==='Tab'||e.key.toLowerCase()==='w')){e.preventDefault();cycleAltTab(e.shiftKey);return;}
  if(e.altKey&&e.key.toLowerCase()==='x'){e.preventDefault();const w=openWindows.find(x=>x.id===activeWindowId);if(w)closeWindow(w);return;}
  if(e.altKey&&e.key==='F4'){e.preventDefault();const w=openWindows.find(x=>x.id===activeWindowId);if(w)closeWindow(w);return;}
  if(typing||e.target.closest?.('.window')) return;
  const fsSel=[...desktopSelection].filter(k=>k.startsWith('fs:')).map(k=>k.slice(3));
  if(e.key==='Delete'&&fsSel.length) confirmTrash(fsSel);
  if(e.key==='F2'&&fsSel.length===1) renameItem(fsSel[0]);
  if(e.ctrlKey&&e.key.toLowerCase()==='c'&&fsSel.length) fsClip={ids:fsSel,cut:false};
  if(e.ctrlKey&&e.key.toLowerCase()==='x'&&fsSel.length) fsClip={ids:fsSel,cut:true};
  if(e.ctrlKey&&e.key.toLowerCase()==='v'&&fsClip) pasteInto('desktop');
  if(e.ctrlKey&&e.key.toLowerCase()==='a'&&document.activeElement.closest?.('#desktop')){ e.preventDefault(); desktopItems().forEach(i=>desktopSelection.add(i.key)); updateDesktopSelection(); }
}
function cycleAltTab(reverse){
  altWindows=openWindows.slice().sort((a,b)=>b.z-a.z);
  if(!altWindows.length){notify('Task switcher','No open windows.','System');return;}
  $('#altTab').classList.remove('hidden');
  const list=$('#altTabList');
  list.innerHTML=altWindows.map((w,i)=>`<div class="alt-item ${i===altIndex?'sel':''}" data-i="${i}">${appIcon(w.app,30)}<div>${esc(APPS[w.app].name)}</div></div>`).join('');
  $$('.alt-item',list).forEach(el=>el.onclick=()=>{altIndex=+el.dataset.i;finishAltTab();});
  clearTimeout(window.__altTimer); window.__altTimer=setTimeout(finishAltTab,2200);
}
function finishAltTab(){
  const w=altWindows[altIndex]; $('#altTab').classList.add('hidden');
  if(w) focusWindow(w); altIndex=(altIndex+1)%Math.max(1,altWindows.length);
}
function toggleTaskView(){
  const tv=$('#taskView'); if(!tv.classList.contains('hidden')){tv.classList.add('hidden');return;}
  const grid=$('#taskViewGrid'); grid.innerHTML='';
  if(!openWindows.length){grid.innerHTML='<div class="empty-state" style="color:#fff">No open windows</div>';}
  openWindows.forEach(w=>{
    const c=document.createElement('div'); c.className='task-card';
    c.innerHTML=`<div class="tc-title">${appIcon(w.app,15)} ${esc(APPS[w.app].name)}</div><div class="tc-body">${appIcon(w.app,40)}<p>${esc(APPS[w.app].name)}</p></div>`;
    c.onclick=()=>{tv.classList.add('hidden');focusWindow(w);}; grid.appendChild(c);
  });
  tv.classList.remove('hidden');
}

/* ---------- Universal search ---------- */
function openSearch(init=''){ closeFlyouts(); toggleStart(false); $('#searchOverlay').classList.remove('hidden'); $('#universalSearch').value=init; renderSearchResults(init); setTimeout(()=>$('#universalSearch').focus(),30); }
function closeSearch(){ $('#searchOverlay').classList.add('hidden'); }
function renderSearchResults(q){
  const box=$('#searchResults'); q=q.toLowerCase().trim();
  if(!q){box.innerHTML='<div class="search-group">Quick results</div>'+['files','settings','browser','notes'].filter(id=>isInstalled(id)&&!APPS[id].hidden).map(id=>`<div class="search-item" data-app="${id}">${appIcon(id,24)}<div><b>${APPS[id].name}</b><small>Application</small></div></div>`).join(''); bindSearchItems(); return;}
  let html='';
  const apps=Object.entries(APPS).filter(([id,a])=>isInstalled(id)&&a.name.toLowerCase().includes(q));
  if(apps.length) html+='<div class="search-group">Applications</div>'+apps.map(([id,a])=>`<div class="search-item" data-app="${id}">${appIcon(id,24)}<div><b>${esc(a.name)}</b><small>Application</small></div></div>`).join('');
  const fs=files.filter(f=>isLive(f)&&f.name.toLowerCase().includes(q)).slice(0,8);
  if(fs.length) html+='<div class="search-group">Files</div>'+fs.map(f=>`<div class="search-item" data-file="${f.id}">${ico(fileIconName(f),24)}<div><b>${esc(f.name)}</b><small>${f.type==='folder'?'Folder':'File'} · ${esc(pathOf(f.parent))}</small></div></div>`).join('');
  const ns=notes.filter(n=>(n.title+' '+n.body).toLowerCase().includes(q)).slice(0,5);
  if(ns.length) html+='<div class="search-group">Notes</div>'+ns.map(n=>`<div class="search-item" data-note="${n.id}">${ico('notes',24)}<div><b>${esc(n.title)}</b><small>Note</small></div></div>`).join('');
  const setts=['Theme','Wallpaper','Taskbar','Display','Accessibility','Accounts'].filter(s=>s.toLowerCase().includes(q));
  if(setts.length) html+='<div class="search-group">Settings</div>'+setts.map(s=>`<div class="search-item" data-setting="${s}">${ico('settings',24)}<div><b>${s}</b><small>Settings</small></div></div>`).join('');
  box.innerHTML=html||'<div class="empty-state">No results for “'+esc(q)+'”</div>';
  bindSearchItems();
}
function bindSearchItems(){
  $$('#searchResults .search-item').forEach(el=>{
    el.onclick=()=>{
      if(el.dataset.app)openApp(el.dataset.app);
      else if(el.dataset.file)openFsItem(files.find(f=>f.id===el.dataset.file));
      else if(el.dataset.note)openApp('notes',{noteId:el.dataset.note,reuse:false});
      else if(el.dataset.setting)openApp('settings',{section:'personalization'});
      closeSearch();
    };
  });
}

/* ---------- File helpers ---------- */
function pathOf(id){
  const names=[]; let cur=id; let guard=0;
  while(cur&&cur!=='root'&&guard++<20){const f=files.find(x=>x.id===cur);if(!f)break;names.unshift(f.name);cur=f.parent;}
  return '/'+names.join('/');
}
function getChildren(parent){return files.filter(f=>f.parent===parent&&!f.deleted);}
function extOf(name){return (name.split('.').pop()||'').toLowerCase();}
function fileIconName(f){
  if(!f) return 'file'; if(f.type==='folder') return (f.parent==='root'&&iconPaths['lib-'+f.id])?'lib-'+f.id:'folder';
  const e=extOf(f.name); if(['png','jpg','jpeg','gif','webp','bmp','svg'].includes(e)) return 'image';
  if(['mp3','wav','ogg','m4a'].includes(e)) return 'audio';
  if(['mp4','webm','mov','mkv'].includes(e)) return 'video';
  return 'text';
}
function openFsItem(f){
  if(!f) return;
  if(f.type==='folder'){ openApp('files',{cwd:f.id,reuse:false}); return; }
  const e=extOf(f.name);
  if(['png','jpg','jpeg','gif','webp','bmp','svg'].includes(e)||f.mime.startsWith('image/')) return openApp('photos',{fileId:f.id,reuse:false});
  if(['mp3','wav','ogg','m4a','mp4','webm'].includes(e)||f.mime.startsWith('audio/')||f.mime.startsWith('video/')) return openApp('media',{fileId:f.id,reuse:false});
  if(['txt','md','json','js','ts','css','html','xml','csv','log'].includes(e)||f.mime.startsWith('text/')) return openApp('editor',{fileId:f.id,reuse:false});
  if(f.mime==='application/pdf'){ const w=window.open(); if(w&&f.content) w.location=f.content; return; }
  downloadFile(f.id);
}
function downloadFile(id){
  const f=files.find(x=>x.id===id); if(!f||f.type==='folder') return;
  const a=document.createElement('a'); a.href=(f.content||'').startsWith('data:')?f.content:URL.createObjectURL(new Blob([f.content||''],{type:f.mime||'text/plain'})); a.download=f.name; a.click();
  notify('File Explorer','Downloaded “'+f.name+'”.','File Explorer');
}

/* ---------- Application: File Explorer ---------- */
const NAV_QUICK=['desktop','downloads','documents','pictures'];
const NAV_PC=['desktop','documents','downloads','music','pictures','videos'];
const RB={
  cut:'<circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M7.5 16 17 4M16.5 16 7 4"/>',
  copy:'<rect x="8" y="8" width="12" height="12"/><path d="M16 8V4H4v12h4"/>',
  paste:'<rect x="5" y="5" width="14" height="16"/><rect x="9" y="3" width="6" height="4" fill="currentColor"/>',
  delete:'<path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10 11v6M14 11v6"/>',
  rename:'<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  newfolder:'<path d="M3 6h7l2 2h9v11H3z"/><path d="M12 11v6M9 14h6"/>',
  newtext:'<path d="M6 3h9l4 4v14H6z"/><path d="M12 11v6M9 14h6"/>',
  props:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  upload:'<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  download:'<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
  selectall:'<rect x="4" y="4" width="16" height="16"/><path d="m8 12 3 3 5-6"/>',
  details:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  icons:'<rect x="4" y="4" width="7" height="7"/><rect x="13" y="4" width="7" height="7"/><rect x="4" y="13" width="7" height="7"/><rect x="13" y="13" width="7" height="7"/>',
  preview:'<rect x="3" y="4" width="18" height="16"/><path d="M14 4v16"/>'
};
function renderFiles(win){
  const st=win.state;
  if(st.real) return renderRealFiles(win);
  if(!st.cwd) st.cwd='root'; if(!st.view) st.view='details'; if(!st.sel) st.sel=[]; if(!st.sortBy){st.sortBy='name';st.sortDir=1;}
  if(!st.history){st.history=[st.cwd];st.hi=0;} if(st.q==null) st.q='';
  const rb=(a,label,dis)=>`<button class="rb" data-a="${a}" ${dis?'disabled':''} title="${label}"><svg viewBox="0 0 24 24">${RB[a]||RB.props}</svg><span>${label}</span></button>`;
  const nav=(id,label)=>`<button class="nav-item ${st.cwd===id?'active':''}" data-nav-id="${id}" data-drop="${id}">${ico('lib-'+id,16)}<span>${label}</span></button>`;
  const L=id=>fsById(id)?.name||id;
  return `<div class="app-shell explorer" tabindex="0">
    <div class="ribbon-tabs"><span class="rt active">Home</span></div>
    <div class="ribbon">
      <div class="rg"><div class="rg-btns">${rb('paste','Paste',!fsClip)}<div class="rg-col">${rb('cut','Cut')}${rb('copy','Copy')}</div></div><div class="rg-label">Clipboard</div></div>
      <div class="rg"><div class="rg-btns">${rb('delete','Delete')}${rb('rename','Rename')}</div><div class="rg-label">Organize</div></div>
      <div class="rg"><div class="rg-btns">${rb('newfolder','New folder')}${rb('newtext','New item')}</div><div class="rg-label">New</div></div>
      <div class="rg"><div class="rg-btns">${rb('props','Properties')}${rb('upload','Upload')}${rb('download','Download')}</div><div class="rg-label">Open</div></div>
      <div class="rg"><div class="rg-btns">${rb('selectall','Select all')}</div><div class="rg-label">Select</div></div>
      <div class="rg"><div class="rg-btns">${rb('details','Details')}${rb('icons','Large icons')}${rb('preview','Preview pane')}</div><div class="rg-label">View</div></div>
    </div>
    <div class="addr-row">
      <button class="nav-arrow" data-a="back" aria-label="Back">←</button><button class="nav-arrow" data-a="forward" aria-label="Forward">→</button><button class="nav-arrow" data-a="up" aria-label="Up">↑</button>
      <div class="crumbs" id="feCrumbs" aria-label="Address"></div>
      <input class="search-input" id="feSearch" placeholder="Search" value="${esc(st.q)}" aria-label="Search files">
    </div>
    <div class="files-layout">
      <div class="nav-pane">
        <div class="nav-head">Quick access</div>${NAV_QUICK.map(id=>nav(id,L(id))).join('')}
        <div class="nav-head">This PC</div><button class="nav-item ${st.cwd==='root'?'active':''}" data-nav-id="root">${ico('lib-documents',16)}<span>This PC</span></button>${NAV_PC.map(id=>nav(id,L(id))).join('')}
        <div class="nav-head">Linux disk</div><button class="nav-item" data-real-files><span>Real files</span></button><div class="nav-head"></div><button class="nav-item" data-open="recycle">${ico('recycle',16)}<span>Recycle Bin</span></button>
      </div>
      <div class="file-main" id="feMain"></div>
      <div class="preview-pane ${st.preview?'':'hidden'}" id="fePrev"></div>
    </div>
    <div class="status-bar"><span id="feStatus"></span></div>
  </div>`;
}
function mountFiles(win){
  const st=win.state, body=$('.window-body',win.el);
  if(st.real) return mountRealFiles(win);
  const shell=$('.explorer',body);
  const main=$('#feMain',body), prev=$('#fePrev',body);
  const folder=()=>st.cwd==='root'?{id:'root',name:'This PC'}:fsById(st.cwd)||{id:'root',name:'This PC'};
  const go=id=>{ st.cwd=id; st.sel=[]; st.q=''; st.history=st.history.slice(0,st.hi+1); if(st.history[st.history.length-1]!==id) st.history.push(id); st.hi=st.history.length-1; reload(); };
  const reload=()=>{ body.innerHTML=renderFiles(win); mountFiles(win); };
  win.redraw=()=>{ if(!fsById(st.cwd)&&st.cwd!=='root') st.cwd='root'; st.sel=st.sel.filter(id=>fsById(id)&&isLive(fsById(id))); draw(); };
  const items=()=>{
    let list;
    if(st.q){ const q=st.q.toLowerCase(); const walk=p=>files.filter(f=>f.parent===p&&!f.deleted).flatMap(f=>[f,...(f.type==='folder'?walk(f.id):[])]); list=walk(st.cwd).filter(f=>f.name.toLowerCase().includes(q)); }
    else list=files.filter(f=>f.parent===st.cwd&&!f.deleted);
    const key={name:f=>f.name.toLowerCase(),date:f=>f.modified,type:f=>typeLabel(f),size:f=>f.size||0}[st.sortBy];
    return list.sort((a,b)=>{ if((a.type==='folder')!==(b.type==='folder')) return a.type==='folder'?-1:1; const x=key(a),y=key(b); return (x<y?-1:x>y?1:0)*st.sortDir; });
  };
  function crumbs(){
    const chain=[]; let c=st.cwd,g=0; while(c&&c!=='root'&&g++<30){ const f=fsById(c); if(!f)break; chain.unshift(f); c=f.parent; }
    $('#feCrumbs',body).innerHTML=`<button data-crumb="root">This PC</button>`+chain.map(f=>`<span>›</span><button data-crumb="${f.id}">${esc(f.name)}</button>`).join('');
    $$('[data-crumb]',body).forEach(b=>b.onclick=()=>go(b.dataset.crumb));
    $('.tb-title',win.el).textContent=folder().name;
  }
  function selClasses(){ $$('[data-id]',main).forEach(el=>el.classList.toggle('selected',st.sel.includes(el.dataset.id))); status(); preview(); }
  function status(){
    const list=items(); const sel=st.sel.map(fsById).filter(Boolean);
    $('#feStatus',body).textContent=`${list.length} item${list.length===1?'':'s'}`+(sel.length?`   |   ${sel.length} item${sel.length>1?'s':''} selected${sel.length===1&&sel[0].type==='file'?'   '+fmtSize(sel[0].size):''}`:'');
    $$('.rb[data-a="paste"]',body).forEach(b=>b.disabled=!fsClip);
  }
  function preview(){
    if(!st.preview) return; const f=fsById(st.sel[0]);
    if(!f){ prev.innerHTML='<div class="empty-state">Select a file to preview.</div>'; return; }
    let inner='';
    if(f.type==='folder') inner=`<div class="pv-icon">${ico(fileIconName(f),64)}</div>`;
    else if((f.mime||'').startsWith('image/')) inner=`<img src="${f.content}" alt="${esc(f.name)}">`;
    else if((f.mime||'').startsWith('audio/')) inner=`<audio controls src="${f.content}"></audio>`;
    else if((f.mime||'').startsWith('video/')) inner=`<video controls src="${f.content}"></video>`;
    else if(f.mime==='application/pdf'&&f.content.startsWith('data:')) inner=`<iframe title="PDF preview" src="${URL.createObjectURL(dataUrlToBlob(f.content))}"></iframe>`;
    else if(!f.content.startsWith('data:')){ let t=f.content; if(extOf(f.name)==='json'){ try{ t=JSON.stringify(JSON.parse(t),null,2); }catch(e){} } inner=`<pre>${esc(t.slice(0,4000))}</pre>`; }
    else inner=`<div class="pv-icon">${ico(fileIconName(f),64)}</div><p class="muted">No preview available</p>`;
    prev.innerHTML=`<div class="pv-body">${inner}</div><div class="pv-meta"><b>${esc(f.name)}</b><div>${esc(typeLabel(f))}</div><div>${fmtSize(f.size)}</div><div>Modified ${new Date(f.modified).toLocaleString()}</div></div>`;
  }
  function draw(){
    crumbs(); const list=items();
    if(!list.length){ main.innerHTML=`<div class="empty-state">${st.q?'No items match your search.':'This folder is empty.'}</div>`; status(); preview(); return; }
    const arrow=k=>st.sortBy===k?(st.sortDir>0?' ▲':' ▼'):'';
    if(st.view==='details'){
      main.innerHTML=`<div class="dt-head"><div data-sort="name">Name${arrow('name')}</div><div data-sort="date">Date modified${arrow('date')}</div><div data-sort="type">Type${arrow('type')}</div><div data-sort="size">Size${arrow('size')}</div></div>`+
        list.map(f=>`<div class="frow" draggable="true" data-id="${f.id}"><div class="c-name">${ico(fileIconName(f),18)}<span>${esc(f.name)}</span></div><div>${new Date(f.modified).toLocaleDateString()} ${new Date(f.modified).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}</div><div>${esc(typeLabel(f))}</div><div class="c-size">${f.type==='folder'?'':fmtSize(f.size)}</div></div>`).join('');
    } else {
      main.innerHTML=`<div class="file-grid">`+list.map(f=>`<div class="file-item" draggable="true" data-id="${f.id}" title="${esc(f.name)}">${(f.mime||'').startsWith('image/')&&f.content?`<img class="thumb" src="${f.content}" alt="">`:ico(fileIconName(f),48)}<span>${esc(f.name)}</span></div>`).join('')+`</div>`;
    }
    $$('[data-sort]',main).forEach(h=>h.onclick=()=>{ if(st.sortBy===h.dataset.sort) st.sortDir*=-1; else {st.sortBy=h.dataset.sort;st.sortDir=1;} draw(); });
    $$('[data-id]',main).forEach(el=>{
      const f=fsById(el.dataset.id);
      el.onclick=e=>{ e.stopPropagation();
        if(e.shiftKey&&st.anchor){ const a=list.findIndex(i=>i.id===st.anchor),b=list.findIndex(i=>i.id===f.id); st.sel=list.slice(Math.min(a,b),Math.max(a,b)+1).map(i=>i.id); }
        else if(e.ctrlKey||e.metaKey){ st.sel=st.sel.includes(f.id)?st.sel.filter(x=>x!==f.id):[...st.sel,f.id]; st.anchor=f.id; }
        else { st.sel=[f.id]; st.anchor=f.id; }
        selClasses(); shell.focus(); };
      el.ondblclick=()=>{ if(f.type==='folder') go(f.id); else openFsItem(f); };
      el.oncontextmenu=e=>{ e.preventDefault(); e.stopPropagation(); if(!st.sel.includes(f.id)){ st.sel=[f.id]; selClasses(); } itemMenu(e); };
      el.ondragstart=e=>{ if(!st.sel.includes(f.id)) st.sel=[f.id]; e.dataTransfer.setData('text/cd-ids',JSON.stringify(st.sel)); e.dataTransfer.effectAllowed='move'; };
      if(f.type==='folder'){ el.ondragover=e=>{ if(e.dataTransfer.types.includes('text/cd-ids')){ e.preventDefault(); el.classList.add('drop'); } }; el.ondragleave=()=>el.classList.remove('drop'); el.ondrop=e=>{ e.preventDefault(); e.stopPropagation(); el.classList.remove('drop'); moveItems(JSON.parse(e.dataTransfer.getData('text/cd-ids')||'[]'),f.id); }; }
    });
    selClasses();
  }
  function itemMenu(e){
    const ids=[...st.sel]; const f=fsById(ids[0]);
    showContext(e.clientX,e.clientY,[
      {label:'Open',action:()=>f.type==='folder'?go(f.id):openFsItem(f)},{sep:true},
      {label:'Cut',shortcut:'Ctrl+X',action:()=>act('cut')},{label:'Copy',shortcut:'Ctrl+C',action:()=>act('copy')},{sep:true},
      {label:'Download',disabled:f.type==='folder',action:()=>act('download')},
      {label:'Delete',shortcut:'Del',action:()=>act('delete')},
      {label:'Rename',shortcut:'F2',disabled:ids.length!==1,action:()=>act('rename')},{sep:true},
      {label:'Properties',action:()=>act('props')}
    ]);
  }
  function bgMenu(e){
    e.preventDefault();
    showContext(e.clientX,e.clientY,[
      {label:'View',children:[{label:'Details',action:()=>{st.view='details';draw();}},{label:'Large icons',action:()=>{st.view='icons';draw();}}]},
      {label:'Sort by',children:[['name','Name'],['date','Date modified'],['type','Type'],['size','Size']].map(([k,l])=>({label:l,action:()=>{st.sortBy=k;draw();}}))},
      {label:'Refresh',action:draw},{sep:true},
      {label:'Paste',shortcut:'Ctrl+V',disabled:!fsClip,action:()=>act('paste')},{sep:true},
      {label:'New',children:[{label:'Folder',action:()=>act('newfolder')},{label:'Text Document',action:()=>act('newtext')}]},{sep:true},
      {label:'Properties',action:()=>act('props')}
    ]);
  }
  async function act(a){
    const sel=st.sel.filter(id=>fsById(id));
    if(a==='cut'||a==='copy'){ if(!sel.length) return; fsClip={ids:[...sel],cut:a==='cut'}; status(); notify('File Explorer',`${sel.length} item${sel.length>1?'s':''} ${a==='cut'?'cut':'copied'}.`,'File Explorer'); }
    else if(a==='paste') pasteInto(st.cwd);
    else if(a==='delete') confirmTrash(sel);
    else if(a==='rename'){ if(sel.length===1) renameItem(sel[0]); }
    else if(a==='newfolder') createItem(st.cwd,'folder');
    else if(a==='newtext') createItem(st.cwd,'text');
    else if(a==='props') showProperties(sel.length?sel:[st.cwd==='root'?'documents':st.cwd]);
    else if(a==='upload'){ if(st.cwd==='root'){notify('File Explorer','Open a folder first.','File Explorer');return;} const inp=document.createElement('input'); inp.type='file'; inp.multiple=true; inp.onchange=()=>importFiles(inp.files,st.cwd); inp.click(); }
    else if(a==='download'){ sel.forEach(id=>downloadFile(id)); }
    else if(a==='selectall'){ st.sel=items().map(f=>f.id); selClasses(); }
    else if(a==='details'||a==='icons'){ st.view=a; draw(); }
    else if(a==='preview'){ st.preview=!st.preview; prev.classList.toggle('hidden',!st.preview); preview(); }
    else if(a==='back'){ if(st.hi>0){ st.hi--; st.cwd=st.history[st.hi]; st.sel=[]; draw(); $$('.nav-item',body).forEach(n=>n.classList.toggle('active',n.dataset.navId===st.cwd)); } }
    else if(a==='forward'){ if(st.hi<st.history.length-1){ st.hi++; st.cwd=st.history[st.hi]; st.sel=[]; draw(); $$('.nav-item',body).forEach(n=>n.classList.toggle('active',n.dataset.navId===st.cwd)); } }
    else if(a==='up'){ const f=fsById(st.cwd); if(f) go(f.parent); }
  }
  $$('[data-a]',body).forEach(b=>b.onclick=()=>act(b.dataset.a));
  const realBtn=$('[data-real-files]',body); if(realBtn) realBtn.onclick=()=>{ st.real=true; st.realPath=''; body.innerHTML=renderFiles(win); mountFiles(win); };
  $$('[data-nav-id]',body).forEach(b=>{ b.onclick=()=>go(b.dataset.navId);
    if(b.dataset.drop){ b.ondragover=e=>{ if(e.dataTransfer.types.includes('text/cd-ids')) e.preventDefault(); }; b.ondrop=e=>{ e.preventDefault(); moveItems(JSON.parse(e.dataTransfer.getData('text/cd-ids')||'[]'),b.dataset.drop); }; } });
  $('#feSearch',body).oninput=e=>{ st.q=e.target.value.trim(); draw(); };
  main.onclick=()=>{ st.sel=[]; selClasses(); };
  main.oncontextmenu=bgMenu;
  main.ondragover=e=>{ if(e.dataTransfer.types.includes('Files')) e.preventDefault(); };
  main.ondrop=e=>{ if(e.dataTransfer.files?.length&&st.cwd!=='root'){ e.preventDefault(); importFiles(e.dataTransfer.files,st.cwd); } };
  shell.onkeydown=e=>{
    if(e.target.tagName==='INPUT') return;
    const k=e.key.toLowerCase();
    if(e.ctrlKey&&k==='c'){ e.preventDefault(); act('copy'); } else if(e.ctrlKey&&k==='x'){ e.preventDefault(); act('cut'); }
    else if(e.ctrlKey&&k==='v'){ e.preventDefault(); act('paste'); } else if(e.ctrlKey&&k==='a'){ e.preventDefault(); act('selectall'); }
    else if(e.key==='Delete'){ act('delete'); } else if(e.key==='F2'){ act('rename'); }
    else if(e.key==='Enter'&&st.sel.length){ const f=fsById(st.sel[0]); f.type==='folder'?go(f.id):openFsItem(f); }
    else if(e.key==='Backspace'){ act('up'); } else if(e.altKey&&e.key==='ArrowLeft'){ act('back'); }
  };
  draw();
}


/* ---------- Real Linux disk (scoped to BlazeOS/files) ---------- */
function renderRealFiles(win){
  const st=win.state; if(st.realPath==null) st.realPath=''; st.realSel=st.realSel||[];
  return `<div class="app-shell explorer" tabindex="0">
    <div class="ribbon-tabs"><span class="rt active">Real files — Linux disk</span></div>
    <div class="ribbon">
      <div class="rg"><div class="rg-btns"><button class="rb" data-rf="up"><svg viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7"/></svg><span>Up</span></button><button class="rb" data-rf="refresh"><svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 3-6.2M4 4v5h5"/></svg><span>Refresh</span></button></div><div class="rg-label">Navigate</div></div>
      <div class="rg"><div class="rg-btns"><button class="rb" data-rf="mkdir"><svg viewBox="0 0 24 24"><path d="M3 7h6l2 2h10v10H3z"/><path d="M12 12v5M9.5 14.5h5"/></svg><span>New folder</span></button><button class="rb" data-rf="upload"><svg viewBox="0 0 24 24"><path d="M12 17V5M7 10l5-5 5 5M4 19h16"/></svg><span>Upload</span></button></div><div class="rg-label">New</div></div>
      <div class="rg"><div class="rg-btns"><button class="rb" data-rf="download"><svg viewBox="0 0 24 24"><path d="M12 4v12M7 11l5 5 5-5M4 20h16"/></svg><span>Download</span></button><button class="rb" data-rf="rename"><svg viewBox="0 0 24 24"><path d="M4 20h4l10-10-4-4L4 16z"/></svg><span>Rename</span></button><button class="rb" data-rf="delete"><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13"/></svg><span>Delete</span></button></div><div class="rg-label">Manage</div></div>
      <div class="rg"><div class="rg-btns"><button class="rb" data-rf="virtual"><svg viewBox="0 0 24 24"><path d="M4 6h16v12H4zM8 10h8M8 14h5"/></svg><span>BlazeOS storage</span></button></div><div class="rg-label">Switch</div></div>
    </div>
    <div class="addr-row"><button class="nav-arrow" data-rf="up" aria-label="Up">↑</button><div class="crumbs" id="realCrumbs"></div><span style="margin-left:auto;font-size:10px;color:var(--muted)">Writes to BlazeOS/files on this Linux machine</span></div>
    <div class="files-layout"><div class="nav-pane"><div class="nav-head">Linux disk</div><button class="nav-item active" data-rf="home"><span>Real files</span></button><div class="nav-head">Information</div><div style="padding:9px;font-size:10px;color:var(--muted);line-height:1.6">Only the <b>BlazeOS/files</b> folder is exposed. Deleted items move into its local .trash folder.</div></div><div class="file-main" id="realMain"><div class="empty-state">Connecting to Linux disk…</div></div></div>
    <div class="status-bar"><span id="realStatus">Connecting…</span></div>
  </div>`;
}
function mountRealFiles(win){
  const st=win.state, body=$('.window-body',win.el), main=$('#realMain',body), status=$('#realStatus',body);
  const reload=()=>{ body.innerHTML=renderRealFiles(win); mountRealFiles(win); };
  const api=(url,opt)=>fetch(url,opt).then(async r=>{const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||('HTTP '+r.status));return j;});
  const draw=()=>{
    api('/api/realfs?path='+encodeURIComponent(st.realPath||'')).then(d=>{
      const parts=(st.realPath||'').split('/').filter(Boolean);
      $('#realCrumbs',body).innerHTML=`<button data-rpath="">Linux disk</button>`+parts.map((p,i)=>`<span>›</span><button data-rpath="${esc(parts.slice(0,i+1).join('/'))}">${esc(p)}</button>`).join('');
      $$('[data-rpath]',body).forEach(b=>b.onclick=()=>{st.realPath=b.dataset.rpath;st.realSel=[];reload();});
      window.__realRoot=d.root; const entries=d.entries||[];
      status.textContent=entries.length+' item'+(entries.length===1?'':'s')+' · '+d.root;
      if(!entries.length){main.innerHTML='<div class="empty-state">This Linux folder is empty.<br>Create a folder or upload a file.</div>';return;}
      main.innerHTML=`<div class="dt-head"><div>Name</div><div>Date modified</div><div>Type</div><div>Size</div></div>`+entries.map(f=>`<div class="frow ${st.realSel.includes(f.path)?'selected':''}" data-rfile="${esc(f.path)}" data-rtype="${f.type}" data-rname="${esc(f.name)}"><div class="c-name">${ico(fileIconName({type:f.type,name:f.name,mime:f.mime}),18)}<span>${esc(f.name)}</span></div><div>${new Date(f.modified).toLocaleString()}</div><div>${f.type==='folder'?'File folder':esc((f.mime||'').split('/').pop())}</div><div class="c-size">${f.type==='folder'?'':fmtSize(f.size)}</div></div>`).join('');
      $$('[data-rfile]',main).forEach(row=>{
        const f={path:row.dataset.rfile,type:row.dataset.rtype,name:row.dataset.rname};
        row.onclick=e=>{ if(e.ctrlKey||e.metaKey) st.realSel=st.realSel.includes(f.path)?st.realSel.filter(x=>x!==f.path):[...st.realSel,f.path]; else st.realSel=[f.path]; $$('[data-rfile]',main).forEach(r=>r.classList.toggle('selected',st.realSel.includes(r.dataset.rfile))); };
        row.ondblclick=()=>{ if(f.type==='folder'){st.realPath=f.path;st.realSel=[];reload();} else if(!runRealFile(f.path,window.__realRoot)) window.open('/api/real/download?path='+encodeURIComponent(f.path),'_blank','noopener'); };
        row.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();st.realSel=[f.path];$$('[data-rfile]',main).forEach(r=>r.classList.toggle('selected',r.dataset.rfile===f.path));realContext(e,f,reload)};
      });
    }).catch(err=>{main.innerHTML='<div class="empty-state">Real disk unavailable.<br>'+esc(err.message)+'<br><br>Start BlazeOS with <b>node server.js</b> and open http://localhost:3000.</div>';status.textContent='Disk offline';});
  };
  const downloadSel=()=>{ (st.realSel||[]).forEach(p=>window.open('/api/real/download?path='+encodeURIComponent(p),'_blank','noopener')); };
  const renameSel=()=>{const p=st.realSel[0];if(!p)return;const n=prompt('New name:',p.split('/').pop());if(!n)return;api('/api/real/rename',{method:'POST',headers:{'Content-Type':'application/json','X-BlazeOS':'1'},body:JSON.stringify({path:p,name:n})}).then(()=>{notify('Real files','Renamed on Linux disk.','File Explorer');reload();}).catch(e=>notify('Real files',e.message,'File Explorer'));};
  const deleteSel=()=>{if(!st.realSel.length)return;if(!confirm('Move '+st.realSel.length+' real item(s) to the BlazeOS .trash folder?'))return;Promise.all(st.realSel.map(p=>api('/api/real?path='+encodeURIComponent(p),{method:'DELETE',headers:{'X-BlazeOS':'1'}}))).then(()=>{notify('Real files','Moved to .trash on the Linux disk.','File Explorer');st.realSel=[];reload();}).catch(e=>notify('Real files',e.message,'File Explorer'));};
  $$('[data-rf]',body).forEach(b=>b.onclick=()=>{
    const a=b.dataset.rf;
    if(a==='virtual'){st.real=false;st.realSel=[];body.innerHTML=renderFiles(win);mountFiles(win);}
    else if(a==='home'){st.realPath='';st.realSel=[];reload();}
    else if(a==='up'){const p=(st.realPath||'').split('/').filter(Boolean);p.pop();st.realPath=p.join('/');st.realSel=[];reload();}
    else if(a==='refresh')reload();
    else if(a==='download')downloadSel();
    else if(a==='rename')renameSel();
    else if(a==='delete')deleteSel();
    else if(a==='mkdir'){const n=prompt('New folder name on Linux disk:');if(!n)return;api('/api/real/mkdir',{method:'POST',headers:{'Content-Type':'application/json','X-BlazeOS':'1'},body:JSON.stringify({path:st.realPath||'',name:n})}).then(()=>reload()).catch(e=>notify('Real files',e.message,'File Explorer'));}
    else if(a==='upload'){const inp=document.createElement('input');inp.type='file';inp.multiple=true;inp.onchange=async()=>{for(const f of inp.files){try{const r=await fetch('/api/real/upload?path='+encodeURIComponent(st.realPath||'')+'&name='+encodeURIComponent(f.name),{method:'POST',headers:{'X-BlazeOS':'1'},body:f});if(!r.ok)throw new Error((await r.json()).error||'upload failed');}catch(e){notify('Upload failed',f.name+': '+e.message,'File Explorer');}}notify('Real files','Upload complete on the Linux disk.','File Explorer');reload();};inp.click();}
  });
  draw();
}
function realContext(e,f,reload){
  showContext(e.clientX,e.clientY,[
    {label:f.type==='folder'?'Open folder':'Open / download',action:()=>{if(f.type==='folder'){const w=openWindows.find(x=>x.el===e.target.closest('.window'));if(w){w.state.realPath=f.path;w.state.realSel=[];reload();}}else window.open('/api/real/download?path='+encodeURIComponent(f.path),'_blank','noopener');}},
    {label:'Run on host',disabled:!/\.(exe|msi|bat|sh|py|js)$/i.test(f.name)||f.type==='folder',action:()=>runRealFile(f.path,window.__realRoot)},
    {label:'Download',action:()=>window.open('/api/real/download?path='+encodeURIComponent(f.path),'_blank','noopener')},{sep:true},
    {label:'Rename',action:()=>{const n=prompt('New name:',f.name);if(!n)return;fetch('/api/real/rename',{method:'POST',headers:{'Content-Type':'application/json','X-BlazeOS':'1'},body:JSON.stringify({path:f.path,name:n})}).then(()=>reload()).catch(()=>{});}},
    {label:'Delete (to .trash)',action:()=>{if(confirm('Move “'+f.name+'” to .trash?'))fetch('/api/real?path='+encodeURIComponent(f.path),{method:'DELETE',headers:{'X-BlazeOS':'1'}}).then(()=>reload()).catch(()=>{});}},
    {sep:true},{label:'Properties',action:()=>notify('Real file',f.path,'File Explorer')}
  ]);
}

/* ---------- Application: Recycle Bin ---------- */
function renderRecycle(win){
  const st=win.state; st.sel=st.sel||[];
  const deleted=files.filter(f=>f.deleted);
  return `<div class="app-shell"><div class="ribbon small">
    <div class="rg"><div class="rg-btns"><button class="rb" data-r="empty"><svg viewBox="0 0 24 24">${RB.delete}</svg><span>Empty Recycle Bin</span></button></div><div class="rg-label">Manage</div></div>
    <div class="rg"><div class="rg-btns"><button class="rb" data-r="restoresel"><svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 3-6.2M4 4v5h5"/></svg><span>Restore selected</span></button><button class="rb" data-r="restoreall"><svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 3-6.2M4 4v5h5"/></svg><span>Restore all</span></button><button class="rb" data-r="delsel"><svg viewBox="0 0 24 24">${RB.delete}</svg><span>Delete permanently</span></button></div><div class="rg-label">Restore</div></div></div>
  <div class="file-main">${deleted.length?`<div class="dt-head rb-head"><div>Name</div><div>Original location</div><div>Date deleted</div><div>Size</div></div>`+deleted.map(f=>`<div class="frow ${st.sel.includes(f.id)?'selected':''}" data-id="${f.id}"><div class="c-name">${ico(fileIconName(f),18)}<span>${esc(f.name)}</span></div><div>${esc(pathOf(f.originalParent||'root'))}</div><div>${new Date(f.deletedAt||Date.now()).toLocaleString()}</div><div class="c-size">${f.type==='folder'?'':fmtSize(f.size)}</div></div>`).join(''):'<div class="empty-state">Recycle Bin is empty</div>'}</div>
  <div class="status-bar">${deleted.length} item${deleted.length===1?'':'s'}. Items stay here until you restore or permanently delete them.</div></div>`;
}
function mountRecycle(win){
  const st=win.state, body=$('.window-body',win.el);
  const refresh=()=>{ body.innerHTML=renderRecycle(win); mountRecycle(win); renderDesktop(); };
  win.redraw=()=>{ body.innerHTML=renderRecycle(win); mountRecycle(win); };
  $$('.frow',body).forEach(row=>{
    row.onclick=e=>{ const id=row.dataset.id; st.sel=(e.ctrlKey||e.metaKey)?(st.sel.includes(id)?st.sel.filter(x=>x!==id):[...st.sel,id]):[id]; $$('.frow',body).forEach(r=>r.classList.toggle('selected',st.sel.includes(r.dataset.id))); };
    row.oncontextmenu=e=>{ e.preventDefault(); if(!st.sel.includes(row.dataset.id)){st.sel=[row.dataset.id];} showContext(e.clientX,e.clientY,[{label:'Restore',action:()=>{st.sel.forEach(restoreFile);st.sel=[];refresh();}},{label:'Delete permanently',action:()=>permDelete(st.sel)}]); };
  });
  const permDelete=async ids=>{ if(!ids.length)return; if(await uiConfirm(`Permanently delete ${ids.length} item${ids.length>1?'s':''}? This cannot be undone.`,'Delete','Delete')){ ids.forEach(purge); st.sel=[]; dbSet('files',files); refresh(); updateStorageWidget(); } };
  $('[data-r="restoresel"]',body).onclick=()=>{ if(!st.sel.length)return; st.sel.forEach(restoreFile); st.sel=[]; notify('Recycle Bin','Items restored.','Recycle Bin'); refresh(); };
  $('[data-r="delsel"]',body).onclick=()=>permDelete(st.sel);
  $('[data-r="restoreall"]',body).onclick=async()=>{ const d=files.filter(f=>f.deleted); if(!d.length)return; if(await uiConfirm('Restore all items in the Recycle Bin?','Restore all','Restore')){ d.forEach(f=>restoreFile(f.id)); notify('Recycle Bin',`Restored ${d.length} item${d.length>1?'s':''}.`,'Recycle Bin'); refresh(); } };
  $('[data-r="empty"]',body).onclick=async()=>{ const d=files.filter(f=>f.deleted).map(f=>f.id); if(!d.length)return; if(await uiConfirm('Are you sure you want to permanently delete all items in the Recycle Bin?','Delete Multiple Items','Yes')){ d.forEach(purge); dbSet('files',files); notify('Recycle Bin','Recycle Bin emptied.','Recycle Bin'); refresh(); updateStorageWidget(); } };
}

/* ---------- Application: Settings ---------- */
const SETTINGS_GROUPS = [
  ['System',['system','sound','notifications','power','storage','multitasking','about']],
  ['Personalization',['personalization','colors','lockscreen','themes','start','taskbar']],
  ['Applications',['apps','defaults','startup']],
  ['Accounts',['accounts']],
  ['Time & Language',['time','language']],
  ['Accessibility',['accessibility']],
  ['Privacy & Security',['privacy','update']]
];
function renderSettings(win){
  const st=win.state; st.section = st.section || 'system';
  const active=st.section;
  return `<div class="settings-layout">
    <div class="settings-nav">
      ${SETTINGS_GROUPS.map(([g,items])=>`<h3>${g}</h3>${items.map(i=>`<button data-set-section="${i}" class="${active===i?'active':''}">${settingLabel(i)}</button>`).join('')}`).join('')}
    </div>
    <div class="settings-content" id="settingsContent">${settingsPanel(active)}</div>
  </div>`;
}
function settingLabel(id){
  return {system:'Display',sound:'Sound',notifications:'Notifications',power:'Power & sleep',storage:'Storage',multitasking:'Multitasking',about:'About',personalization:'Background',colors:'Colors',lockscreen:'Lock screen',themes:'Themes',start:'Start',taskbar:'Taskbar',apps:'Installed apps',defaults:'Default apps',startup:'Startup apps',accounts:'Your profile',time:'Date & time',language:'Language & keyboard',accessibility:'Accessibility',privacy:'Privacy',update:'Update & Security'}[id]||id;
}
function switchRow(label,desc,key){
  return `<div class="setting-row"><div><label>${label}</label><small>${desc}</small></div><label class="switch"><input type="checkbox" data-check="${key}" ${settings[key]?'checked':''}><span></span></label></div>`;
}
function settingsPanel(section){
  const s=settings;
  if(section==='system'||section==='themes') return `<h2>${settingLabel(section)}</h2>
    <div class="setting-row"><div><label>Appearance</label><small>Choose light or dark mode for BlazeOS.</small></div><select data-set="theme"><option value="light" ${s.theme==='light'?'selected':''}>Light</option><option value="dark" ${s.theme==='dark'?'selected':''}>Dark</option></select></div>
    <div class="setting-row"><div><label>Accent color</label><small>Used for highlights, buttons and focus rings.</small></div><input type="color" data-set="accent" value="${s.accent}"></div>
    <div class="setting-row"><div><label>Text size</label><small>Scale interface text from 85% to 130%.</small></div><input type="range" min="85" max="130" value="${s.textScale}" data-set="textScale"></div>
    ${switchRow('High contrast','Increase borders and contrast for better visibility.','highContrast')}
    ${switchRow('Reduced motion','Disable window and menu animations.','reducedMotion')}
    ${switchRow('Compact spacing','Use tighter spacing in lists and menus.','compact')}
    <div class="setting-row"><div><label>Desktop storage</label><small>Virtual files, notes and settings are stored in this browser profile.</small></div><button class="big-btn" data-action="export">Export backup</button></div>`;
  if(section==='personalization'||section==='colors'||section==='lockscreen') return `<h2>${settingLabel(section)}</h2>
    <div class="setting-row"><div><label>Desktop background</label><small>Choose an original BlazeOS wallpaper or upload an image.</small></div></div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:8px 0 16px">
      ${[['default','Light beam'],['linear-gradient(135deg,#1b0f3a,#51337a 55%,#e69a62)','Aurora'],['linear-gradient(135deg,#071a2d,#0c5669 55%,#e2b56d)','Ocean dusk'],['linear-gradient(135deg,#202b36,#566573 55%,#c6d3dc)','Graphite']].map(([v,n])=>`<button class="wallpaper-choice" data-wall="${v}" style="height:90px;border-radius:6px;border:2px solid ${s.wallpaper===v?'var(--accent)':'var(--border)'};background:${v==='default'?'url(assets/wallpaper.jpg) center/cover':v};color:#fff;font-size:11px;text-shadow:0 1px 3px #000">${n}</button>`).join('')}
    </div>
    <div class="setting-row"><div><label>Upload wallpaper</label><small>PNG, JPG or WebP under 4 MB.</small></div><input type="file" id="wallUpload" accept="image/*"></div>
    ${switchRow('Show desktop widgets','Clock, calendar and storage at a glance.','widgets')}
    <div class="setting-row"><div><label>Accent color</label><small>Personalize buttons and highlights.</small></div><input type="color" data-set="accent" value="${s.accent}"></div>`;
  if(section==='taskbar'||section==='start') return `<h2>${settingLabel(section)}</h2>
    ${switchRow('Show search box','Display the search button on the taskbar.','showSearch')}
    ${switchRow('Show Task View','Display the Task View button.','showTaskView')}
    ${switchRow('Small taskbar icons','Use compact taskbar buttons.','smallIcons')}
    ${switchRow('Automatically hide taskbar','Taskbar hides until you point to the edge (visual preference).','autoHide')}
    ${switchRow('Lock taskbar','Prevent accidental taskbar changes.','lockTaskbar')}`;
  if(section==='notifications'||section==='sound'||section==='power'||section==='multitasking') return `<h2>${settingLabel(section)}</h2>
    ${switchRow('BlazeOS notifications','Show app alerts and notification cards.','notifications')}
    <div class="setting-row"><div><label>Volume preference</label><small>Affects BlazeOS media playback only, not host hardware.</small></div><input type="range" min="0" max="100" value="${s.volume}" data-set="volume"></div>
    <div class="setting-row"><div><label>Session</label><small>BlazeOS runs while this browser tab is open.</small></div><button class="big-btn" data-action="lock">Lock session</button></div>`;
  if(section==='storage'||section==='privacy') return `<h2>${settingLabel(section)}</h2>
    <div class="setting-row"><div><label>Storage backend</label><small>${backend?'Connected to the local BlazeOS server. Data is saved as JSON files in the data folder next to server.js.':'Running without the local server. Data is saved only in this browser (IndexedDB).'}</small></div><b>${backend?'Local server':'Browser only'}</b></div>
    <div class="setting-row"><div><label>Local browser storage</label><small>Files and notes use IndexedDB. Preferences use localStorage. Quotas are set by your browser.</small></div><span id="setStorage">Calculating…</span></div>
    <div class="setting-row"><div><label>Export backup</label><small>Download a JSON backup of files, notes, events and settings.</small></div><button class="big-btn" data-action="export">Export</button></div>
    <div class="setting-row"><div><label>Import backup</label><small>Validated JSON only. Existing data is replaced after confirmation.</small></div><button class="big-btn" data-action="import">Import</button></div>
    <div class="setting-row"><div><label>Clear local data</label><small>Remove BlazeOS files, notes, events and preferences from this browser.</small></div><button class="big-btn" data-action="clear">Clear data</button></div>`;
  if(section==='accounts') return `<h2>Your profile</h2>
    <div class="setting-row"><div><label>Display name</label><small>Shown on the Start menu and lock screen.</small></div><input type="text" data-set="userName" value="${esc(s.userName)}"></div>
    <div class="setting-row"><div><label>Profile initial</label><small>A single character for your local avatar.</small></div><input type="text" maxlength="2" data-set="avatar" value="${esc(s.avatar)}"></div>
    <div class="setting-row"><div><label>Account type</label><small>This is a local browser profile, not a secure server account.</small></div><b>Local profile</b></div>`;
  if(section==='time'||section==='language') return `<h2>${settingLabel(section)}</h2>
    <div class="setting-row"><div><label>Current date and time</label><small>Uses your browser and operating system clock.</small></div><b>${new Date().toLocaleString()}</b></div>
    <div class="setting-row"><div><label>Time zone</label><small>Detected from your browser.</small></div><b>${esc(Intl.DateTimeFormat().resolvedOptions().timeZone||'Local')}</b></div>
    <div class="setting-row"><div><label>Language</label><small>Follows your browser language preference.</small></div><b>${esc(navigator.language)}</b></div>`;
  if(section==='accessibility') return `<h2>Accessibility</h2>
    ${switchRow('High contrast','Strong outlines and readable colors.','highContrast')}
    ${switchRow('Reduced motion','Turn off non-essential animation.','reducedMotion')}
    <div class="setting-row"><div><label>Text size</label><small>Adjust interface scale.</small></div><input type="range" min="85" max="130" value="${s.textScale}" data-set="textScale"></div>
    <div class="setting-row"><div><label>Keyboard access</label><small>Use Tab to move between controls, Enter to activate, Escape to close menus.</small></div><b>Enabled</b></div>
    <div class="setting-row"><div><label>Focus visibility</label><small>Focused controls are outlined with the accent color.</small></div><b>Enabled</b></div>`;
  if(section==='apps') return `<h2>Apps &amp; features</h2><div class="setting-row"><div><label>Installed apps</label><small>${settings.installed.length} installed. Get more from the App Store.</small></div><button class="big-btn" data-open="store">Open App Store</button></div>
    ${Object.keys(APPS).filter(id=>isInstalled(id)&&!APPS[id].hidden).sort((a,b)=>APPS[a].name.localeCompare(APPS[b].name)).map(id=>`<div class="setting-row"><div style="display:flex;gap:12px;align-items:center">${appIcon(id,32)}<div><label>${esc(APPS[id].name)}</label><small>${APPS[id].web?'Web app · '+esc(APPS[id].domain||''):'BlazeOS built-in · 2.0.0'}</small></div></div>${SYSTEM_APPS.includes(id)?'<span class="muted">System app</span>':`<button class="big-btn" data-uninstall="${esc(id)}">Uninstall</button>`}</div>`).join('')}`;
  if(section==='defaults'||section==='startup') return `<h2>${settingLabel(section)}</h2>
    ${[['Images','photos'],['Text files','editor'],['Audio and video','media'],['Web links','browser']].map(([k,id])=>`<div class="setting-row"><div><label>${k}</label><small>Opens with this BlazeOS app</small></div><b>${esc(APPS[id]?.name||'Not installed')}</b></div>`).join('')}`;
  if(section==='update') return `<h2>Update & Security</h2>
    <div class="setting-row"><div><label>BlazeOS</label><small>Browser desktop environment</small></div><b>Version 1.0.0</b></div>
    <div class="setting-row"><div><label>Runtime</label><small>Applications run locally in your browser.</small></div><b>No remote server</b></div>
    <div class="setting-row"><div><label>Security</label><small>Uploads are size-limited, text is escaped, and no eval() is used.</small></div><b>Local sandbox</b></div>`;
  return `<h2>About BlazeOS</h2>
    <div class="setting-row"><div><label>BlazeOS</label><small>An original browser-based desktop environment inspired by familiar desktop conventions.</small></div><b>1.0.0</b></div>
    <div class="setting-row"><div><label>Host</label><small>This is not Windows and cannot run native Windows applications.</small></div><b>Web browser</b></div>
    <div class="setting-row"><div><label>Storage</label><small>IndexedDB and localStorage in this browser profile.</small></div><b>Local only</b></div>`;
}
function mountSettings(win){
  const body=$('.window-body',win.el), st=win.state;
  $$('[data-set-section]',body).forEach(b=>b.onclick=()=>{st.section=b.dataset.setSection;body.innerHTML=renderSettings(win);mountSettings(win);});
  $$('[data-check]',body).forEach(inp=>inp.onchange=()=>setSetting(inp.dataset.check,inp.checked));
  $$('[data-set]',body).forEach(inp=>{
    inp.onchange=()=>{let v=inp.value;if(inp.type==='range')v=+v;if(inp.type==='checkbox')v=inp.checked;setSetting(inp.dataset.set,v);body.innerHTML=renderSettings(win);mountSettings(win);};
  });
  $$('[data-wall]',body).forEach(b=>b.onclick=()=>{setSetting('wallpaper',b.dataset.wall);body.innerHTML=renderSettings(win);mountSettings(win);});
  const up=$('#wallUpload',body); if(up) up.onchange=()=>{const f=up.files[0];if(!f)return;if(f.size>4*1024*1024){notify('Wallpaper','Image must be under 4 MB.','Settings');return;}const r=new FileReader();r.onload=()=>{setSetting('wallpaper',r.result);body.innerHTML=renderSettings(win);mountSettings(win);};r.readAsDataURL(f);};
  $$('[data-action]',body).forEach(b=>b.onclick=()=>doSettingAction(b.dataset.action));
  $$('[data-uninstall]',body).forEach(b=>b.onclick=async()=>{ const id=b.dataset.uninstall; if(await uiConfirm(`Uninstall ${APPS[id].name}?`,'Uninstall','Uninstall')) uninstallApp(id); });
  if($('#setStorage',body)) navigator.storage?.estimate?.().then(e=>{const el=$('#setStorage',body);if(el)el.textContent=((e.usage||0)/1048576).toFixed(1)+' MB used of '+((e.quota||0)/1048576).toFixed(0)+' MB quota';});
}
async function doSettingAction(a){
  if(a==='lock') lockOS();
  if(a==='export') exportBackup();
  if(a==='import') importBackup();
  if(a==='clear'){if(await uiConfirm('Clear all BlazeOS data? Files, notes, events and settings will be removed. This cannot be undone.','Clear data','Clear')){localStorage.removeItem(LS_KEY);indexedDB.deleteDatabase('clouddesk');if(backend){for(const k of ['files','notes','events','settings','notifications']){await fetch('/api/kv/'+k,{method:'PUT',headers:{'Content-Type':'application/json','X-BlazeOS':'1'},body:'null'}).catch(()=>{});}}setTimeout(()=>location.reload(),300);}}
}
async function exportBackup(){
  const data={app:'BlazeOS',version:1,exported:new Date().toISOString(),settings,files,notes,events};
  const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='clouddesk-backup.json';a.click();notify('Backup','Backup exported.','Settings');
}
function importBackup(){
  const inp=document.createElement('input');inp.type='file';inp.accept='application/json,.json';
  inp.onchange=()=>{const f=inp.files[0];if(!f)return;if(f.size>8*1024*1024){notify('Import','Backup file too large.','Settings');return;}const r=new FileReader();r.onload=()=>{try{const d=JSON.parse(r.result);if(!d||d.app!=='BlazeOS'||!Array.isArray(d.files))throw new Error('Invalid backup');if(!confirm('Replace current BlazeOS data with this backup?'))return;files=d.files;notes=Array.isArray(d.notes)?d.notes:notes;events=Array.isArray(d.events)?d.events:events;if(d.settings)settings={...settings,...d.settings};dbSet('files',files);dbSet('notes',notes);dbSet('events',events);applySettings();renderDesktop();renderStart();notify('Backup','Backup restored successfully.','Settings');}catch(err){notify('Import failed','That file is not a valid BlazeOS backup.','Settings');}};r.readAsText(f);};inp.click();
}

/* ---------- Application: Browser ---------- */
function renderBrowser(win){
  const st=win.state;
  if(!st.tabs) st.tabs=[{id:uid('tab'),url:'',title:'New tab',history:[],hi:-1}];
  if(st.active==null) st.active=0;
  const tab=st.tabs[st.active];
  return `<div class="app-shell">
    <div class="browser-tabs">${st.tabs.map((t,i)=>`<div class="browser-tab ${i===st.active?'active':''}" data-tab="${i}"><span>${esc(t.title||'New tab')}</span><button data-closetab="${i}">✕</button></div>`).join('')}<button class="tool-btn" data-newtab style="font-size:15px">＋</button></div>
    <div class="toolbar"><button class="tool-btn" data-bnav="back">‹</button><button class="tool-btn" data-bnav="forward">›</button><button class="tool-btn" data-bnav="reload">⟳</button><button class="tool-btn" data-bnav="home">⌂</button><input class="addr-input" id="browserAddr" value="${esc(tab.url)}" placeholder="Search or enter address" style="flex:1;min-width:120px"><button class="tool-btn" data-bnav="go">Go</button><button class="tool-btn" data-bnav="bookmark">☆</button><button class="tool-btn" data-bnav="external" title="Open in a new browser tab">↗</button><button class="tool-btn" data-bnav="install" title="Install this site as an app">Install site</button></div>
    <div class="browser-view">${tab.url?browserFrame(tab):browserNewTab()}</div>
    <div class="status-bar"><span>${tab.url?'Some websites block embedding. Use ↗ to open externally.':'BlazeOS Browser — local tabs'}</span><span style="flex:1"></span><span>History: ${(settings.history||[]).length}</span></div>
  </div>`;
}
function browserNewTab(){
  return `<div class="newtab"><h1>Where to?</h1><div class="browser-search"><input id="newtabSearch" placeholder="Search the web"><button class="tool-btn" data-bnav="newsearch">Search</button></div><div class="quick-links">${[['Wikipedia','https://en.wikipedia.org'],['Example','https://example.com'],['MDN','https://developer.mozilla.org'],['Weather','https://weather.com']].map(([n,u])=>`<button class="quick-link" data-quick="${u}">${n}</button>`).join('')}</div><small style="color:var(--muted)">Pages load through the local BlazeOS reader (scripts removed). Websites may refuse to load inside an embedded frame.</small></div>`;
}
function proxied(url){ return backend ? '/api/proxy?url='+encodeURIComponent(url) : url; }
function browserFrame(tab){
  return `<iframe title="Web content" src="${esc(proxied(tab.url))}" sandbox="allow-forms allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"></iframe>`;
}
function mountBrowser(win){
  const st=win.state, body=$('.window-body',win.el), refresh=()=>{body.innerHTML=renderBrowser(win);mountBrowser(win);};
  const tab=st.tabs[st.active];
  $$('[data-tab]',body).forEach(t=>t.onclick=()=>{st.active=+t.dataset.tab;refresh();});
  $$('[data-closetab]',body).forEach(b=>b.onclick=e=>{e.stopPropagation();if(st.tabs.length===1){st.tabs=[{id:uid('tab'),url:'',title:'New tab',history:[],hi:-1}];st.active=0;}else{st.tabs.splice(+b.dataset.closetab,1);st.active=Math.max(0,st.active-1);}refresh();});
  $('[data-newtab]',body).onclick=()=>{st.tabs.push({id:uid('tab'),url:'',title:'New tab',history:[],hi:-1});st.active=st.tabs.length-1;refresh();};
  const addr=$('#browserAddr',body);
  const go=url=>{
    url=(url||addr.value).trim(); if(!url)return;
    if(!/^https?:\/\//i.test(url)){
      if(/^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(url)) url='https://'+url;
      else url='https://www.bing.com/search?q='+encodeURIComponent(url);
    }
    tab.url=url; tab.title=url.replace(/^https?:\/\//,'').split('/')[0]; tab.history=tab.history.slice(0,tab.hi+1);tab.history.push(url);tab.hi=tab.history.length-1;
    settings.history=[{url,time:Date.now(),title:tab.title},...(settings.history||[])].slice(0,100);saveSettings();refresh();
  };
  if(addr) addr.onkeydown=e=>{if(e.key==='Enter')go();};
  $$('[data-bnav]',body).forEach(b=>b.onclick=()=>{
    const a=b.dataset.bnav;
    if(a==='go')go();
    if(a==='reload')refresh();
    if(a==='home'){tab.url='';tab.title='New tab';refresh();}
    if(a==='back'&&tab.hi>0){tab.hi--;tab.url=tab.history[tab.hi];tab.title=tab.url.replace(/^https?:\/\//,'').split('/')[0];refresh();}
    if(a==='forward'&&tab.hi<tab.history.length-1){tab.hi++;tab.url=tab.history[tab.hi];tab.title=tab.url.replace(/^https?:\/\//,'').split('/')[0];refresh();}
    if(a==='bookmark'){if(tab.url){settings.bookmarks=[...(settings.bookmarks||[]),{title:tab.title,url:tab.url}];saveSettings();notify('Browser','Bookmark saved.','Browser');}}
    if(a==='external'){if(tab.url)window.open(tab.url,'_blank','noopener');}
    if(a==='install'){ const u=safeUrl(tab.url); if(!u){notify('Browser','Open a website first.','Browser');return;} const host=new URL(u).hostname.replace(/^www\./,''); const id='web:'+host; if(isInstalled(id)){notify('Browser',host+' is already installed.','Browser');return;} installApp(id,{id,name:host.split('.')[0].replace(/^./,c=>c.toUpperCase()),domain:host,url:u,cat:'Web apps',desc:'Website installed from '+host,embed:false}); }
    if(a==='newsearch'){const q=$('#newtabSearch',body)?.value;if(q)go(q);}
  });
  $$('[data-quick]',body).forEach(b=>b.onclick=()=>go(b.dataset.quick));
}

/* ---------- Application: Terminal ---------- */
function renderTerminal(win){
  const st=win.state;
  if(!st.lines) st.lines=['BlazeOS simulated shell v1.0 — educational browser-local shell, not a Linux host.','Type "help" for available commands.',''];
  if(!st.tabs) st.tabs=[{id:'t1',cwd:'/home/ade',lines:st.lines}];
  if(st.active==null)st.active=0;
  const tab=st.tabs[st.active];
  return `<div class="term">
    <div class="term-tabs">${st.tabs.map((t,i)=>`<button class="${i===st.active?'active':''}" data-termtab="${i}">Terminal ${i+1}</button>`).join('')}<button data-termnew>＋</button></div>
    <div class="term-body" id="termBody">${tab.lines.map(l=>`<div class="term-line">${esc(l)}</div>`).join('')}<div class="term-input-row"><span>${esc(tab.cwd)} $</span><input class="term-input" id="termInput" autocomplete="off" spellcheck="false" aria-label="Terminal command"></div></div>
  </div>`;
}
function mountTerminal(win){
  const st=win.state, body=$('.window-body',win.el);
  const tab=st.tabs[st.active];
  const inp=$('#termInput',body); if(!inp)return; setTimeout(()=>inp.focus(),30);
  inp.onkeydown=e=>{
    if(e.key!=='Enter')return;
    const cmd=inp.value.trim(); if(!cmd)return;
    tab.lines.push(tab.cwd+' $ '+cmd);
    termExec(cmd,tab);
    st.lines=tab.lines;
    const b=$('#termBody',body);
    b.innerHTML=tab.lines.map(l=>`<div class="term-line">${esc(l)}</div>`).join('')+`<div class="term-input-row"><span>${esc(tab.cwd)} $</span><input class="term-input" id="termInput" autocomplete="off" spellcheck="false"></div>`;
    b.scrollTop=b.scrollHeight; mountTerminal(win); $('#termInput',body)?.focus();
  };
  $$('[data-termtab]',body).forEach(b=>b.onclick=()=>{st.active=+b.dataset.termtab;body.innerHTML=renderTerminal(win);mountTerminal(win);});
  $('[data-termnew]',body).onclick=()=>{st.tabs.push({id:uid('tab'),cwd:'/home/ade',lines:['New simulated terminal session. Type "help".','']});st.active=st.tabs.length-1;body.innerHTML=renderTerminal(win);mountTerminal(win);};
}
function termExec(cmd,tab){
  const parts=cmd.split(/\s+/); const c=parts[0].toLowerCase(); const arg=parts.slice(1).join(' '); const out=tab.lines;
  if(c==='help') out.push('Available: help, ls, pwd, cd, cat, echo, mkdir, touch, clear, date, whoami, open, history');
  else if(c==='ls') out.push(files.filter(f=>!f.deleted&&f.parent!=='root').slice(0,20).map(f=>f.name).join('   ')||'(no files)');
  else if(c==='pwd') out.push(tab.cwd);
  else if(c==='cd'){if(arg==='..')tab.cwd=tab.cwd.split('/').slice(0,-1).join('/')||'/';else if(arg)tab.cwd=tab.cwd.replace(/\/$/,'')+'/'+arg;}
  else if(c==='cat'){const f=files.find(f=>!f.deleted&&f.name.toLowerCase()===arg.toLowerCase());out.push(f&&f.type==='file'?String(f.content).slice(0,1000):'cat: '+arg+': No such file');}
  else if(c==='echo') out.push(arg);
  else if(c==='mkdir'){if(arg){files.push({id:uid('item'),name:arg,parent:'documents',type:'folder',mime:'',content:'',created:Date.now(),modified:Date.now(),deleted:false,originalParent:null,size:0});dbSet('files',files);out.push('Created folder "'+arg+'" in Documents.');}}
  else if(c==='touch'){if(arg){files.push({id:uid('item'),name:arg,parent:'documents',type:'file',mime:'text/plain',content:'',created:Date.now(),modified:Date.now(),deleted:false,originalParent:null,size:0});dbSet('files',files);out.push('Created file "'+arg+'" in Documents.');}}
  else if(c==='clear'){out.length=0;}
  else if(c==='date') out.push(new Date().toString());
  else if(c==='whoami') out.push(settings.userName.toLowerCase().replace(/\s+/g,''));
  else if(c==='open'){if(APPS[arg])openApp(arg);else out.push('open: unknown app "'+arg+'"');}
  else if(c==='history') out.push(tab.lines.filter(l=>l.includes(' $ ')).slice(-10).join('\n'));
  else out.push(c+': command not found. This is a simulated shell, not Bash.');
  out.push('');
}

/* ---------- Application: Calculator ---------- */
function renderCalc(win){
  const st=win.state; if(!st.expr)st.expr=''; if(!st.result)st.result='0'; if(!st.history)st.history=[]; if(!st.sci)st.sci=false;
  const keys=st.sci?['sin(','cos(','tan(','sqrt(','log(','(',')','^','%','÷','7','8','9','×','4','5','6','−','1','2','3','+','0','.','⌫','=']:['7','8','9','÷','4','5','6','×','1','2','3','−','0','.','=','+'];
  return `<div class="calc">
    <div class="calc-top"><span>Calculator</span><button class="text-btn" data-calc="sci">${st.sci?'Standard':'Scientific'}</button></div>
    <div class="calc-display"><div class="calc-expr">${esc(st.expr)}</div><div class="calc-result">${esc(st.result)}</div></div>
    <div class="calc-grid ${st.sci?'sci':''}">${st.sci?`<button data-calc="clear" class="op">C</button><button data-calc="back" class="op">⌫</button><button data-calc="(" class="op">(</button><button data-calc=")" class="op">)</button><button data-calc="%" class="op">%</button>`:''}
      ${keys.map(k=>`<button data-key="${k}" class="${['÷','×','−','+','^','%','sin(','cos(','tan(','sqrt(','log(','(',')'].includes(k)?'op':''} ${k==='='?'eq':''}">${k}</button>`).join('')}</div>
    <div class="calc-history">${st.history.slice(-4).map(h=>esc(h)).join('<br>')||'History will appear here'}</div>
  </div>`;
}
function mountCalc(win){
  const st=win.state, body=$('.window-body',win.el);
  const refresh=()=>{body.innerHTML=renderCalc(win);mountCalc(win);};
  $('[data-calc="sci"]',body).onclick=()=>{st.sci=!st.sci;refresh();};
  $$('[data-key]',body).forEach(b=>b.onclick=()=>{
    const k=b.dataset.key;
    if(k==='='){try{const val=calcEval(st.expr);st.result=String(val);st.history.push(st.expr+' = '+val);st.expr='';}catch(e){st.result='Error';}refresh();return;}
    if(k==='÷')st.expr+='/'; else if(k==='×')st.expr+='*'; else if(k==='−')st.expr+='-'; else st.expr+=k;
    try{if(st.expr)st.result=String(calcEval(st.expr));}catch(e){} refresh();
  });
  const cl=$('[data-calc="clear"]',body); if(cl)cl.onclick=()=>{st.expr='';st.result='0';refresh();};
  const bk=$('[data-calc="back"]',body); if(bk)bk.onclick=()=>{st.expr=st.expr.slice(0,-1);refresh();};
  if(body) body.onkeydown=e=>{if(/[0-9+\-*/().%^]/.test(e.key)){st.expr+=e.key;refresh();}else if(e.key==='Enter'){try{st.result=String(calcEval(st.expr));st.history.push(st.expr+' = '+st.result);st.expr='';}catch(err){st.result='Error';}refresh();}else if(e.key==='Backspace'){st.expr=st.expr.slice(0,-1);refresh();}};
}
function calcEval(expr){
  const s=String(expr).replace(/\s+/g,'').replace(/pi/g,'π');
  if(!s||/[^0-9+\-*/%^().πeE sincostanlqrg√]/i.test(s)) throw new Error('bad');
  const tokens=[]; let i=0;
  while(i<s.length){
    const ch=s[i];
    if(/[0-9.]/.test(ch)){let j=i;while(j<s.length&&/[0-9.]/.test(s[j]))j++;tokens.push({t:'num',v:parseFloat(s.slice(i,j))});i=j;continue;}
    if(s.startsWith('sqrt',i)){tokens.push({t:'fn',v:'sqrt'});i+=4;continue;}
    if(s.startsWith('sin',i)){tokens.push({t:'fn',v:'sin'});i+=3;continue;}
    if(s.startsWith('cos',i)){tokens.push({t:'fn',v:'cos'});i+=3;continue;}
    if(s.startsWith('tan',i)){tokens.push({t:'fn',v:'tan'});i+=3;continue;}
    if(s.startsWith('log',i)){tokens.push({t:'fn',v:'log'});i+=3;continue;}
    if(ch==='π'){tokens.push({t:'num',v:Math.PI});i++;continue;}
    if(ch==='e'){tokens.push({t:'num',v:Math.E});i++;continue;}
    if('+-*/^%()'.includes(ch)){tokens.push({t:'op',v:ch});i++;continue;}
    throw new Error('bad');
  }
  const out=[],ops=[]; const prec={'+':1,'-':1,'*':2,'/':2,'%':2,'^':3};
  const apply=()=>{const op=ops.pop();if(op==='fn'){const a=out.pop();if(op==='sqrt')out.push(Math.sqrt(a));if(op==='sin')out.push(Math.sin(a));if(op==='cos')out.push(Math.cos(a));if(op==='tan')out.push(Math.tan(a));if(op==='log')out.push(Math.log10(a));return;}const b=out.pop(),a=out.pop();if(a==null||b==null)throw new Error('bad');if(op==='+')out.push(a+b);else if(op==='-')out.push(a-b);else if(op==='*')out.push(a*b);else if(op==='/'){if(b===0)throw new Error('div0');out.push(a/b);}else if(op==='%')out.push(a%b);else if(op==='^')out.push(Math.pow(a,b));};
  let prev=null;
  for(const tk of tokens){
    if(tk.t==='num')out.push(tk.v);
    else if(tk.t==='fn')ops.push('fn');
    else{
      if(tk.v==='(')ops.push('(');
      else if(tk.v===')'){while(ops.length&&ops[ops.length-1]!=='(')apply();ops.pop();}
      else{
        if(tk.v==='-'&&(prev===null||prev.t==='op'||prev.v==='(')){ out.push(0); }
        while(ops.length&&ops[ops.length-1]!=='('&&prec[ops[ops.length-1]]>=prec[tk.v]&&tk.v!=='^')apply();
        ops.push(tk.v);
      }
    }
    prev=tk;
  }
  while(ops.length)apply();
  if(out.length!==1||!Number.isFinite(out[0]))throw new Error('bad');
  return Math.round(out[0]*1e12)/1e12;
}

/* ---------- Application: Notes ---------- */
function renderNotes(win){
  const st=win.state; if(!notes.length)notes.push({id:uid('note'),title:'New note',body:'',color:'#fff8c5',updated:Date.now()});
  if(!st.active||!notes.find(n=>n.id===st.active))st.active=notes[0].id;
  const n=notes.find(x=>x.id===st.active);
  const sorted=[...notes].sort((a,b)=>b.updated-a.updated);
  return `<div class="notes">
    <div class="notes-side"><div class="notes-side-head"><button class="tool-btn" data-note="new">＋ New</button><button class="tool-btn" data-note="del">🗑</button></div><div class="notes-list">${sorted.map(x=>`<div class="note-row ${x.id===st.active?'active':''}" data-note-id="${x.id}"><b>${esc(x.title||'Untitled')}</b><small>${fmtDateTime(x.updated)}</small></div>`).join('')}</div></div>
    <div class="note-edit"><div class="note-toolbar"><input id="noteTitle" value="${esc(n.title)}" aria-label="Note title"><input type="color" id="noteColor" value="${n.color||'#fff8c5'}" title="Note color"></div><textarea class="note-area" id="noteBody" placeholder="Start writing…">${esc(n.body)}</textarea><div class="note-status"><span id="noteCount">${n.body.split(/\s+/).filter(Boolean).length} words · ${n.body.length} characters</span><span id="noteSaved">Saved locally</span></div></div>
  </div>`;
}
function mountNotes(win){
  const st=win.state, body=$('.window-body',win.el);
  const refresh=()=>{body.innerHTML=renderNotes(win);mountNotes(win);};
  const n=notes.find(x=>x.id===st.active);
  $$('[data-note-id]',body).forEach(el=>el.onclick=()=>{st.active=el.dataset.noteId;refresh();});
  $('[data-note="new"]',body).onclick=()=>{const nn={id:uid('note'),title:'New note',body:'',color:'#fff8c5',updated:Date.now()};notes.unshift(nn);st.active=nn.id;dbSet('notes',notes);refresh();};
  $('[data-note="del"]',body).onclick=()=>{if(!confirm('Delete this note?'))return;notes=notes.filter(x=>x.id!==st.active);st.active=notes[0]?.id;dbSet('notes',notes);refresh();};
  const title=$('#noteTitle',body), area=$('#noteBody',body), color=$('#noteColor',body);
  let timer;
  const save=()=>{n.title=title.value||'Untitled';n.body=area.value;n.color=color.value;n.updated=Date.now();dbSet('notes',notes);$('#noteSaved',body).textContent='Saved '+fmtTime(new Date());$('#noteCount',body).textContent=area.value.split(/\s+/).filter(Boolean).length+' words · '+area.value.length+' characters';};
  const deb=()=>{clearTimeout(timer);$('#noteSaved',body).textContent='Saving…';timer=setTimeout(()=>{save();renderNotesListOnly();},400);};
  const renderNotesListOnly=()=>{const list=$('.notes-list',body);if(!list)return;const sorted=[...notes].sort((a,b)=>b.updated-a.updated);list.innerHTML=sorted.map(x=>`<div class="note-row ${x.id===st.active?'active':''}" data-note-id="${x.id}"><b>${esc(x.title||'Untitled')}</b><small>${fmtDateTime(x.updated)}</small></div>`).join('');$$('[data-note-id]',body).forEach(el=>el.onclick=()=>{st.active=el.dataset.noteId;refresh();});};
  title.oninput=deb; area.oninput=deb; color.oninput=deb;
}

/* ---------- Application: Calendar ---------- */
function renderCalendar(win){
  const st=win.state; if(!st.date)st.date=new Date();
  const d=st.date, y=d.getFullYear(), m=d.getMonth();
  const first=new Date(y,m,1), start=first.getDay(), days=new Date(y,m+1,0).getDate();
  const prevDays=new Date(y,m,0).getDate();
  const today=new Date();
  const cells=[];
  for(let i=start-1;i>=0;i--)cells.push({day:prevDays-i,muted:true,date:new Date(y,m-1,prevDays-i)});
  for(let i=1;i<=days;i++)cells.push({day:i,muted:false,date:new Date(y,m,i)});
  while(cells.length%7)cells.push({day:cells.length-start-days+1,muted:true,date:new Date(y,m+1,cells.length-start-days+1)});
  return `<div class="cal">
    <div class="cal-head"><div style="display:flex;gap:4px;align-items:center"><button class="tool-btn" data-cal="prev">‹</button><button class="tool-btn" data-cal="today">Today</button><button class="tool-btn" data-cal="next">›</button></div><h2>${d.toLocaleDateString([], {month:'long',year:'numeric'})}</h2><button class="tool-btn primary" data-cal="add">＋ New event</button></div>
    <div class="cal-grid">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(x=>`<div class="cal-dow">${x}</div>`).join('')}
    ${cells.map(c=>{const ds=localISO(c.date);const evs=events.filter(e=>e.date===ds);const isToday=c.date.toDateString()===today.toDateString();return `<div class="cal-cell ${c.muted?'muted':''} ${isToday?'today':''}" data-date="${ds}" data-d="${c.date.getDate()}"><b>${c.day}</b>${evs.slice(0,2).map(e=>`<div class="cal-event" title="${esc(e.title)}">${esc(e.title)}</div>`).join('')}${evs.length>2?`<small>+${evs.length-2} more</small>`:''}</div>`;}).join('')}</div>
    <div style="margin-top:14px;font-size:11px"><b>Events this month</b><div id="monthEvents" style="margin-top:6px;color:var(--muted)">${events.filter(e=>e.date.startsWith(`${y}-${String(m+1).padStart(2,'0')}`)).map(e=>`<div style="padding:4px 0;border-bottom:1px solid var(--border)">${esc(e.date)} ${esc(e.time||'')} — ${esc(e.title)} <button class="text-btn" data-delev="${e.id}">Delete</button></div>`).join('')||'No events yet'}</div></div>
  </div>`;
}
function localISO(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
function mountCalendar(win){
  const st=win.state, body=$('.window-body',win.el), refresh=()=>{body.innerHTML=renderCalendar(win);mountCalendar(win);};
  $('[data-cal="prev"]',body).onclick=()=>{st.date=new Date(st.date.getFullYear(),st.date.getMonth()-1,1);refresh();};
  $('[data-cal="next"]',body).onclick=()=>{st.date=new Date(st.date.getFullYear(),st.date.getMonth()+1,1);refresh();};
  $('[data-cal="today"]',body).onclick=()=>{st.date=new Date();refresh();};
  $('[data-cal="add"]',body).onclick=()=>addEventPrompt(localISO(st.date),refresh);
  $$('.cal-cell',body).forEach(c=>c.onclick=()=>addEventPrompt(c.dataset.date,refresh));
  $$('[data-delev]',body).forEach(b=>b.onclick=e=>{e.stopPropagation();if(confirm('Delete this event?')){events=events.filter(x=>x.id!==b.dataset.delev);dbSet('events',events);refresh();}});
}
function addEventPrompt(date,refresh){
  const title=prompt('Event title:'); if(!title)return;
  const time=prompt('Time (HH:MM):','10:00')||'10:00';
  const description=prompt('Description (optional):','')||'';
  events.push({id:uid('event'),title,date,time,description});dbSet('events',events);refresh?.();notify('Calendar','Event added for '+date+'.','Calendar');
}

/* ---------- Application: Clock ---------- */
function renderClock(win){
  const st=win.state;
  if(st.sw==null)st.sw=0; if(st.swRunning==null)st.swRunning=false; if(st.timerLeft==null)st.timerLeft=300;
  return `<div class="clockapp">
    <div class="clock-big" id="liveClock">${fmtTime(new Date())}</div><div class="clock-sub" id="liveDate">${new Date().toLocaleDateString([], {weekday:'long',month:'long',day:'numeric',year:'numeric'})}</div>
    <div class="worldclocks">${[['London','Europe/London'],['New York','America/New_York'],['Tokyo','Asia/Tokyo'],['Punjab','Asia/Kolkata']].map(([n,z])=>`<div class="worldclock"><b>${n}</b><br><span data-world="${z}">${new Date().toLocaleTimeString([], {timeZone:z,hour:'2-digit',minute:'2-digit'})}</span></div>`).join('')}</div>
    <div style="border-top:1px solid var(--border);margin:14px 0;padding-top:14px"><b style="font-size:13px">Stopwatch</b><div class="stopwatch" id="swDisplay">${formatDuration(st.sw)}</div><button class="chip" data-clock="swstart">${st.swRunning?'Pause':'Start'}</button><button class="chip" data-clock="swreset">Reset</button></div>
    <div style="border-top:1px solid var(--border);margin:14px 0;padding-top:14px"><b style="font-size:13px">Timer</b><div class="stopwatch" id="timerDisplay">${formatDuration(st.timerLeft)}</div><input type="number" min="1" max="3600" value="${Math.ceil(st.timerLeft/60)}" id="timerMin" style="width:70px;padding:5px;border:1px solid var(--border);border-radius:3px"> minutes <button class="chip" data-clock="timerstart">Start timer</button><button class="chip" data-clock="timerreset">Reset</button></div>
  </div>`;
}
function formatDuration(s){s=Math.max(0,Math.round(s));return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');}
function mountClock(win){
  const st=win.state, body=$('.window-body',win.el);
  if(!win.timers)win.timers=[];
  const tick=()=>{
    if(!document.body.contains(win.el))return;
    const lc=$('#liveClock',body);if(lc)lc.textContent=fmtTime(new Date());
    const ld=$('#liveDate',body);if(ld)ld.textContent=new Date().toLocaleDateString([], {weekday:'long',month:'long',day:'numeric',year:'numeric'});
    $$('[data-world]',body).forEach(el=>el.textContent=new Date().toLocaleTimeString([], {timeZone:el.dataset.world,hour:'2-digit',minute:'2-digit'}));
    if(st.swRunning)st.sw+=1;
    const sw=$('#swDisplay',body);if(sw)sw.textContent=formatDuration(st.sw);
    if(st.timerRunning&&st.timerLeft>0){st.timerLeft--;if(st.timerLeft===0){st.timerRunning=false;notify('Clock','Timer finished.','Clock');}}
    const td=$('#timerDisplay',body);if(td)td.textContent=formatDuration(st.timerLeft);
  };
  win.timers.push(setInterval(tick,1000));
  $$('[data-clock]',body).forEach(b=>b.onclick=()=>{
    const a=b.dataset.clock;
    if(a==='swstart'){st.swRunning=!st.swRunning;b.textContent=st.swRunning?'Pause':'Start';}
    if(a==='swreset'){st.sw=0;st.swRunning=false;b.parentElement.querySelector('[data-clock="swstart"]').textContent='Start';}
    if(a==='timerstart'){st.timerLeft=(+$('#timerMin',body).value||5)*60;st.timerRunning=true;notify('Clock','Timer started.','Clock');}
    if(a==='timerreset'){st.timerRunning=false;st.timerLeft=300;}
  });
}

/* ---------- Application: Image Viewer ---------- */
function renderImageViewer(win){
  const st=win.state; const imgs=files.filter(f=>!f.deleted&&f.type==='file'&&(f.mime.startsWith('image/')||['png','jpg','jpeg','gif','webp'].includes(extOf(f.name))));
  const f=files.find(x=>x.id===st.fileId)||imgs[0];
  if(f&&!st.fileId)st.fileId=f.id;
  if(!f)return `<div class="app-shell"><div class="toolbar"><button class="tool-btn" data-img="upload">Open image</button></div><div class="empty-state">No images yet. Upload a PNG, JPG, GIF or WebP image to view it here.</div></div>`;
  st.zoom=st.zoom||1;st.rotation=st.rotation||0;
  return `<div class="imgview"><div class="imgstage"><img id="viewImage" src="${f.content}" alt="${esc(f.name)}" style="transform:scale(${st.zoom}) rotate(${st.rotation}deg)"></div><div class="img-tools"><button data-img="upload">Open</button><button data-img="prev">‹</button><button data-img="next">›</button><button data-img="zoomout">−</button><button data-img="zoomin">＋</button><button data-img="fit">Fit</button><button data-img="actual">100%</button><button data-img="rotate">Rotate</button><button data-img="full">Full screen</button><span class="img-info">${esc(f.name)} · ${f.size>1024?(f.size/1024).toFixed(1)+' KB':f.size+' B'}</span></div></div>`;
}
function mountImageViewer(win){
  const st=win.state, body=$('.window-body',win.el), refresh=()=>{body.innerHTML=renderImageViewer(win);mountImageViewer(win);};
  const imgs=files.filter(f=>!f.deleted&&f.type==='file'&&(f.mime.startsWith('image/')||['png','jpg','jpeg','gif','webp'].includes(extOf(f.name))));
  const idx=imgs.findIndex(f=>f.id===st.fileId);
  $$('[data-img]',body).forEach(b=>b.onclick=()=>{
    const a=b.dataset.img;
    if(a==='upload'){const inp=document.createElement('input');inp.type='file';inp.accept='image/*';inp.onchange=()=>{const file=inp.files[0];if(!file)return;if(file.size>4*1024*1024){notify('Image','Image too large (max 4 MB).','Image Viewer');return;}const r=new FileReader();r.onload=()=>{const nf={id:uid('item'),name:file.name,parent:'pictures',type:'file',mime:file.type,content:r.result,created:Date.now(),modified:Date.now(),deleted:false,originalParent:null,size:file.size};files.push(nf);dbSet('files',files);st.fileId=nf.id;refresh();};r.readAsDataURL(file);};inp.click();}
    if(a==='next'&&imgs.length){st.fileId=imgs[(idx+1)%imgs.length].id;refresh();}
    if(a==='prev'&&imgs.length){st.fileId=imgs[(idx-1+imgs.length)%imgs.length].id;refresh();}
    if(a==='zoomin'){st.zoom=Math.min(4,st.zoom+0.2);refresh();}
    if(a==='zoomout'){st.zoom=Math.max(0.2,st.zoom-0.2);refresh();}
    if(a==='fit'){st.zoom=1;refresh();}
    if(a==='actual'){st.zoom=1;refresh();}
    if(a==='rotate'){st.rotation=(st.rotation+90)%360;refresh();}
    if(a==='full'){win.el.requestFullscreen?.().catch(()=>{});}
  });
}

/* ---------- Application: Media Player ---------- */
function renderMedia(win){
  const st=win.state; const f=files.find(x=>x.id===st.fileId);
  const media=files.filter(x=>!x.deleted&&x.type==='file'&&(x.mime.startsWith('audio/')||x.mime.startsWith('video/')));
  return `<div class="media">
    <div class="media-screen">${f?(f.mime.startsWith('video/')?`<video id="mediaEl" src="${f.content}" controls></video>`:`<audio id="mediaEl" src="${f.content}" controls></audio>`):`<div style="text-align:center"><div style="font-size:44px;margin-bottom:12px">${ico('media',64)}</div><p>Open an audio or video file</p><button class="primary-btn" data-media="upload">Choose file</button></div>`}</div>
    ${f?`<div class="media-meta">${esc(f.name)} · ${f.size>1024?(f.size/1024).toFixed(1)+' KB':f.size+' B'}</div>`:''}
    <div class="media-controls"><button data-media="prev">⏮</button><button class="play" data-media="play">▶</button><button data-media="next">⏭</button><input type="range" id="mediaSeek" min="0" max="100" value="0" style="flex:1"><select id="mediaSpeed" style="background:#2b2b2b;color:#fff;border:0;padding:4px"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="1.5">1.5×</option><option value="2">2×</option></select><button data-media="mute">🔇</button><button data-media="full">⛶</button></div>
  </div>`;
}
function mountMedia(win){
  const st=win.state, body=$('.window-body',win.el), refresh=()=>{body.innerHTML=renderMedia(win);mountMedia(win);};
  const all=files.filter(x=>!x.deleted&&x.type==='file'&&(x.mime.startsWith('audio/')||x.mime.startsWith('video/')));
  const idx=all.findIndex(x=>x.id===st.fileId);
  const el=$('#mediaEl',body), seek=$('#mediaSeek',body);
  if(el){
    el.volume=settings.volume/100; el.muted=!!settings.muted;
    el.onloadedmetadata=()=>{seek.max=el.duration||100;};
    el.ontimeupdate=()=>{seek.value=el.currentTime;};
    seek.oninput=()=>{el.currentTime=+seek.value;};
    $('#mediaSpeed',body).onchange=e=>el.playbackRate=+e.target.value;
  }
  $$('[data-media]',body).forEach(b=>b.onclick=()=>{
    const a=b.dataset.media;
    if(a==='upload'){const inp=document.createElement('input');inp.type='file';inp.accept='audio/*,video/*';inp.onchange=()=>{const file=inp.files[0];if(!file)return;if(file.size>8*1024*1024){notify('Media','File too large (max 8 MB).','Media Player');return;}const r=new FileReader();r.onload=()=>{const nf={id:uid('item'),name:file.name,parent:'music',type:'file',mime:file.type,content:r.result,created:Date.now(),modified:Date.now(),deleted:false,originalParent:null,size:file.size};files.push(nf);dbSet('files',files);st.fileId=nf.id;refresh();};r.readAsDataURL(file);};inp.click();}
    if(a==='play'&&el){if(el.paused)el.play();else el.pause();b.textContent=el.paused?'▶':'⏸';}
    if(a==='next'&&all.length){st.fileId=all[(idx+1)%all.length].id;refresh();}
    if(a==='prev'&&all.length){st.fileId=all[(idx-1+all.length)%all.length].id;refresh();}
    if(a==='mute'&&el){el.muted=!el.muted;b.textContent=el.muted?'🔊':'🔇';}
    if(a==='full'){win.el.requestFullscreen?.().catch(()=>{});}
  });
}

/* ---------- Application: System Information ---------- */
function renderSysInfo(win){
  const nav=navigator;
  return `<div class="sysinfo">
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:15px">${ico('sysinfo',48)}<div><h2 style="margin:0;font-size:20px">BlazeOS</h2><small style="color:var(--muted)">Version 1.0.0 · Browser desktop environment</small></div></div>
    <div class="sys-card"><h3>Device & browser</h3><div><b>Browser</b>${esc(nav.userAgent)}</div><div><b>Platform</b>${esc(nav.platform||'Browser')}</div><div><b>Language</b>${esc(nav.language)}</div><div><b>Logical cores</b>${nav.hardwareConcurrency||'Not exposed'}</div><div><b>Screen</b>${screen.width} × ${screen.height}</div></div>
    <div class="sys-card"><h3>Local storage</h3><div id="sysStorage">Checking browser storage…</div><div style="margin-top:5px;color:var(--muted)">Browser storage is quota-limited and is not equivalent to a physical disk.</div></div>
    <div class="sys-card"><h3>BlazeOS session</h3><div><b>User</b>${esc(settings.userName)}</div><div><b>Open windows</b>${openWindows.length}</div><div><b>Files</b>${files.filter(f=>!f.deleted).length}</div><div><b>Notes</b>${notes.length}</div><div><b>Theme</b>${settings.theme}</div></div>
    <div style="display:flex;gap:6px"><button class="big-btn" id="sysExport">Export backup</button><button class="big-btn" id="sysCheck">Check storage</button></div>
  </div>`;
}
function mountSysInfo(win){
  const body=$('.window-body',win.el);
  const check=()=>navigator.storage?.estimate?.().then(e=>{const el=$('#sysStorage',body);if(el)el.textContent=((e.usage||0)/1048576).toFixed(2)+' MB used of '+((e.quota||0)/1048576).toFixed(0)+' MB available quota';});
  check();$('#sysCheck',body).onclick=check;$('#sysExport',body).onclick=exportBackup;
}
/* ensure sysinfo mounts */
APPS.sysinfo.mount = mountSysInfo;

/* ---------- Application: App Store ---------- */
const PERMS={files:['Read and write virtual files'],browser:['Network access (web pages in frames)'],terminal:['Read and write virtual files'],settings:['Change BlazeOS preferences'],notes:['Local note storage'],calendar:['Local event storage'],media:['Read virtual media files'],photos:['Read virtual images'],editor:['Read and write virtual files']};
function storeEntries(){
  const list=[];
  Object.entries(APPS).forEach(([id,a])=>{ if(!a.web&&!a.hidden) list.push({id,name:a.name,icon:a.icon,cat:a.cat||'Utilities',desc:storeDescription(id),builtin:true,version:'2.0.0',perms:PERMS[id]||['None'],system:SYSTEM_APPS.includes(id)}); });
  const seen=new Set();
  CATALOG.forEach(c=>{ seen.add(c.id); list.push({...c,web:true,version:'Web app',perms:['Opens the site in your browser','Sites use their own cookies and sign-in']}); });
  (settings.webApps||[]).forEach(w=>{ if(!seen.has(w.id)) list.push({...w,web:true,cat:w.cat||'Web apps',desc:w.desc||'Website installed from a URL.',version:'Web app',perms:['Opens the site in your browser']}); });
  return list;
}
function renderStore(win){
  const st=win.state; st.tab=st.tab||'home'; st.q=st.q||''; st.cat=st.cat||'All';
  const all=storeEntries(); const cats=['All',...new Set(all.map(e=>e.cat))];
  const card=e=>{ const inst=isInstalled(e.id); return `<div class="store-card" data-detail="${esc(e.id)}"><div class="store-card-head">${iconHtml(e,44)}<div><b>${esc(e.name)}</b><small>${esc(e.cat)}</small></div></div><p>${esc(e.desc)}</p><button class="sbtn ${inst?'':'primary'}" data-act="${inst?'open':'get'}" data-id="${esc(e.id)}">${inst?'Open':'Get'}</button></div>`; };
  let content='';
  if(st.detail){
    const e=all.find(x=>x.id===st.detail); const inst=e&&isInstalled(e.id);
    content=e?`<button class="text-btn" data-tab="${st.tab}" data-act="back">‹ Back</button><div class="detail"><div class="detail-head">${iconHtml(e,96)}<div><h2>${esc(e.name)}</h2><div class="muted">${esc(e.cat)} · ${esc(e.version)}</div><div class="detail-btns">${inst?`<button class="sbtn primary" data-act="open" data-id="${esc(e.id)}">Open</button>${e.system?'<span class="muted">System app — cannot be uninstalled</span>':`<button class="sbtn" data-act="uninstall" data-id="${esc(e.id)}">Uninstall</button>`}`:`<button class="sbtn primary" data-act="get" data-id="${esc(e.id)}">Get</button>`}</div></div></div><p>${esc(e.desc)}</p><h3>Permissions</h3><ul>${e.perms.map(p=>`<li>${esc(p)}</li>`).join('')}</ul>${e.url?`<h3>Address</h3><div class="muted">${esc(e.url)}</div>`:''}${e.web&&!e.embed?'<p class="muted">This site opens in its own browser window because it does not allow embedding.</p>':''}</div>`:'<div class="empty-state">App not found.</div>';
  } else if(st.tab==='home'){
    const featured=CATALOG.slice(0,8);
    content=`<div class="store-hero"><h2>Apps for your BlazeOS</h2><p>Install popular websites as apps with their real logos, or add any site by URL.</p><button class="sbtn light" data-tab="website">Add a website</button></div><h3>Popular web apps</h3><div class="store-grid">${featured.map(card).join('')}</div><h3>Built-in apps</h3><div class="store-grid">${all.filter(e=>e.builtin&&!e.system).map(card).join('')}</div>`;
  } else if(st.tab==='apps'){
    const q=st.q.toLowerCase(); const shown=all.filter(e=>(st.cat==='All'||e.cat===st.cat)&&(!q||e.name.toLowerCase().includes(q)||e.desc.toLowerCase().includes(q)));
    content=`<div class="chips">${cats.map(c=>`<button class="chip ${c===st.cat?'on':''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div><div class="store-grid">${shown.map(card).join('')||'<div class="empty-state">No apps found.</div>'}</div>`;
  } else if(st.tab==='installed'){
    const inst=all.filter(e=>isInstalled(e.id));
    content=inst.map(e=>`<div class="inst-row" data-detail="${esc(e.id)}">${iconHtml(e,36)}<div class="grow"><b>${esc(e.name)}</b><small>${esc(e.cat)} · ${esc(e.version)}</small></div><button class="sbtn" data-act="open" data-id="${esc(e.id)}">Open</button>${e.system?'<span class="muted">System</span>':`<button class="sbtn" data-act="uninstall" data-id="${esc(e.id)}">Uninstall</button>`}</div>`).join('');
  } else {
    content=`<div class="detail"><h2>Install a website as an app</h2><p class="muted">The site gets its own icon (its real logo) in Start, the taskbar and the desktop. Websites that block embedding open in their own window.</p>
      <label class="fld">Website address<input id="siteUrl" placeholder="https://example.com" autocomplete="off"></label>
      <label class="fld">App name<input id="siteName" placeholder="Example"></label>
      <label class="chk"><input type="checkbox" id="siteEmbed"> Try showing it inside a BlazeOS window</label>
      <button class="sbtn primary" id="siteInstall">Install</button><div id="siteMsg" class="muted"></div></div>`;
  }
  const tabs=[['home','Home'],['apps','Apps'],['installed','Installed'],['website','Add website']];
  return `<div class="store"><div class="store-nav">${tabs.map(([k,l])=>`<button class="snav ${st.tab===k&&!st.detail?'on':''}" data-tab="${k}">${l}</button>`).join('')}<span class="grow"></span><input class="store-search" id="storeSearch" placeholder="Search apps" value="${esc(st.q)}" aria-label="Search apps"></div><div class="store-body">${content}</div></div>`;
}
function storeDescription(id){
  return {files:'Browse and manage your files with folders, previews and drag and drop.',browser:'Tabbed browser with bookmarks, history and safe external opening.',terminal:'Educational simulated shell for local file commands.',settings:'Control appearance, accessibility, accounts and storage.',calc:'Standard and scientific calculator with safe expression parsing.',notes:'Persistent notes with autosave, colors and search.',calendar:'Month calendar with persistent local events.',clock:'World clocks, stopwatch and timer.',photos:'View images with zoom, rotate and full screen.',media:'Play local audio and video files.',sysinfo:'Inspect your browser environment and storage usage.',store:'Install and uninstall BlazeOS apps and websites.',recycle:'Restore or permanently remove deleted files.',editor:'Text editor with line numbers, find and autosave.'}[id]||'BlazeOS application.';
}
function mountStore(win){
  const st=win.state, body=$('.window-body',win.el);
  const refresh=()=>{ const sc=$('.store-body',body)?.scrollTop||0; body.innerHTML=renderStore(win); mountStore(win); const b=$('.store-body',body); if(b) b.scrollTop=sc; };
  const entry=id=>storeEntries().find(e=>e.id===id);
  const search=$('#storeSearch',body);
  search.oninput=()=>{ st.q=search.value; st.detail=null; if(st.tab!=='apps') st.tab='apps'; refresh(); const n=$('#storeSearch',body); n.focus(); n.setSelectionRange(n.value.length,n.value.length); };
  $$('[data-tab]',body).forEach(b=>b.onclick=e=>{ e.stopPropagation(); st.tab=b.dataset.tab; st.detail=null; refresh(); });
  $$('[data-cat]',body).forEach(b=>b.onclick=()=>{ st.cat=b.dataset.cat; refresh(); });
  $$('[data-detail]',body).forEach(el=>el.onclick=e=>{ if(e.target.closest('[data-act]')) return; st.detail=el.dataset.detail; refresh(); });
  $$('[data-act]',body).forEach(b=>b.onclick=async e=>{
    e.stopPropagation(); const a=b.dataset.act, id=b.dataset.id;
    if(a==='back'){ st.detail=null; refresh(); }
    if(a==='open') openApp(id);
    if(a==='get'){ const en=entry(id); b.disabled=true; b.innerHTML='<span class="spin"></span> Installing…'; setTimeout(()=>{ en.builtin?installApp(id):installApp(id,{id:en.id,name:en.name,domain:en.domain,url:en.url,cat:en.cat,desc:en.desc,embed:en.embed}); },700); }
    if(a==='uninstall'){ if(await uiConfirm(`Uninstall ${APPS[id]?.name||'this app'}? It will be removed from Start, the taskbar and the desktop.`,'Uninstall','Uninstall')) uninstallApp(id); }
  });
  const inst=$('#siteInstall',body);
  if(inst) inst.onclick=()=>{
    const url=safeUrl($('#siteUrl',body).value.trim().replace(/^(?!https?:\/\/)/i,'https://')); const msg=$('#siteMsg',body);
    if(!url){ msg.textContent='Enter a valid http(s) address.'; return; }
    const host=new URL(url).hostname.replace(/^www\./,''); const id='web:'+host;
    if(APPS[id]&&isInstalled(id)){ msg.textContent='That site is already installed.'; return; }
    const name=$('#siteName',body).value.trim()||host.split('.')[0].replace(/^./,c=>c.toUpperCase());
    installApp(id,{id,name,domain:host,url,cat:'Web apps',desc:'Website installed from '+host,embed:$('#siteEmbed',body).checked});
    st.tab='installed'; refresh();
  };
}

/* ---------- Application: Text Editor ---------- */
function renderEditor(win){
  const st=win.state; const f=st.fileId?files.find(x=>x.id===st.fileId):null;
  if(f&&st.loaded!==f.id){st.content=f.content||'';st.name=f.name;st.loaded=f.id;}
  if(st.content==null){st.content='';st.name='Untitled.txt';st.loaded=null;}
  const lines=st.content.split('\n');
  return `<div class="editor"><div class="editor-bar"><button class="tool-btn" data-ed="new">New</button><button class="tool-btn" data-ed="open">Open</button><button class="tool-btn primary" data-ed="save">Save</button><button class="tool-btn" data-ed="saveas">Save as</button><button class="tool-btn" data-ed="download">Download</button><span style="flex:1"></span><button class="tool-btn" data-ed="find">Find</button><input id="editorFind" placeholder="Find…" style="display:none;width:120px;padding:4px;border:1px solid var(--border);border-radius:3px"><span id="edName" style="font-size:11px;color:var(--muted)">${esc(st.name)}${st.dirty?' •':''}</span></div>
  <div class="editor-area"><div class="linenos" id="lineNums">${lines.map((_,i)=>i+1).join('<br>')}</div><textarea class="editor-text" id="editorText" spellcheck="false">${esc(st.content)}</textarea></div>
  <div class="editor-status"><span id="edCount">${st.content.length} characters</span><span>${lines.length} lines</span><span>UTF-8</span><span style="flex:1"></span><span id="edSaveState">${f?'Saved file':'Not saved'}</span></div></div>`;
}
function mountEditor(win){
  const st=win.state, body=$('.window-body',win.el), ta=$('#editorText',body), nums=$('#lineNums',body);
  if(!ta)return;
  let timer;
  const update=()=>{st.content=ta.value;const lines=ta.value.split('\n');nums.innerHTML=lines.map((_,i)=>i+1).join('<br>');$('#edCount',body).textContent=ta.value.length+' characters';$('#edSaveState',body).textContent='Unsaved changes';st.dirty=true;clearTimeout(timer);timer=setTimeout(()=>{autosaveEditor(win);},1200);};
  ta.oninput=update; ta.onscroll=()=>{nums.scrollTop=ta.scrollTop;};
  const refresh=()=>{body.innerHTML=renderEditor(win);mountEditor(win);};
  $$('[data-ed]',body).forEach(b=>b.onclick=()=>{
    const a=b.dataset.ed;
    if(a==='new'){if(st.content&&!confirm('Discard unsaved changes?'))return;st.fileId=null;st.content='';st.name='Untitled.txt';st.loaded=null;st.dirty=false;refresh();}
    if(a==='open'){const docs=files.filter(f=>!f.deleted&&f.type==='file'&&(f.mime.startsWith('text/')||['txt','md','json','js','css','html','csv','log'].includes(extOf(f.name))));if(!docs.length){notify('Text Editor','No text files available. Save one first.','Text Editor');return;}const choice=prompt('Open file:\n'+docs.map((f,i)=>`${i+1}. ${f.name}`).join('\n'),'1');const f=docs[+choice-1];if(f){st.fileId=f.id;st.content=f.content||'';st.name=f.name;st.loaded=f.id;st.dirty=false;refresh();}}
    if(a==='save')saveEditor(win,refresh);
    if(a==='saveas'){const n=prompt('Save as filename:',st.name||'Untitled.txt');if(!n)return;st.fileId=null;st.name=n;st.loaded=null;saveEditor(win,refresh);}
    if(a==='download'){const blob=new Blob([st.content],{type:'text/plain'});const a2=document.createElement('a');a2.href=URL.createObjectURL(blob);a2.download=st.name;a2.click();}
    if(a==='find'){const el=$('#editorFind',body);el.style.display=el.style.display==='none'?'inline-block':'none';if(el.style.display!=='none')el.focus();}
  });
  const find=$('#editorFind',body); if(find)find.oninput=()=>{const q=find.value;if(!q)return;const i=ta.value.toLowerCase().indexOf(q.toLowerCase(),ta.selectionEnd);if(i>=0){ta.focus();ta.setSelectionRange(i,i+q.length);}};
}
function saveEditor(win,refresh){
  const st=win.state;
  if(st.fileId){const f=files.find(x=>x.id===st.fileId);if(f){f.content=st.content;f.size=st.content.length;f.modified=Date.now();}}
  else{const name=st.name||'Untitled.txt';const f={id:uid('item'),name,parent:'documents',type:'file',mime:'text/plain',content:st.content,created:Date.now(),modified:Date.now(),deleted:false,originalParent:null,size:st.content.length};files.push(f);st.fileId=f.id;st.loaded=f.id;st.name=name;}
  st.dirty=false;dbSet('files',files);notify('Text Editor','Saved “'+st.name+'”.','Text Editor');refresh();
}
function autosaveEditor(win){
  const st=win.state;
  if(st.fileId){const f=files.find(x=>x.id===st.fileId);if(f){f.content=st.content;f.size=st.content.length;f.modified=Date.now();dbSet('files',files);}}
}


/* ================= Real host integration (Linux backend) ================= */
const fmtB=n=>{ if(n==null||isNaN(n)) return '—'; const u=['B','KB','MB','GB','TB']; let i=0; while(n>=1024&&i<4){n/=1024;i++;} return (n>=100||i===0?n.toFixed(0):n.toFixed(1))+' '+u[i]; };
const shq=s=>"'"+String(s).replace(/'/g,"'\\''")+"'";
const stripAnsi=t=>t.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g,'').replace(/\r(?!\n)/g,'\n');
function adminKey(){ return sessionStorage.getItem('blaze.key')||''; }
async function ensureKey(){
  if(!backend) return false;
  const check=k=>fetch('/api/auth',{headers:{'X-Blaze-Key':k,'X-BlazeOS':'1'}}).then(r=>r.ok).catch(()=>false);
  const k=adminKey(); if(k&&await check(k)) return true;
  const entered=prompt('Enter the BlazeOS admin key.\nIt is printed in the server console when you run "node server.js" and saved in BlazeOS/data/admin.key.');
  if(!entered) return false;
  if(await check(entered.trim())){ sessionStorage.setItem('blaze.key',entered.trim()); return true; }
  notify('Admin key','That key is not correct.','System'); return false;
}
async function execStream(cmd,cwd,onData){
  if(!await ensureKey()){ onData('Admin key required for real system commands.\n'); return {rc:1,cwd}; }
  let r; try{ r=await fetch('/api/exec',{method:'POST',headers:{'Content-Type':'application/json','X-BlazeOS':'1','X-Blaze-Key':adminKey()},body:JSON.stringify({cmd,cwd})}); }catch(e){ onData('Server unreachable.\n'); return {rc:1,cwd}; }
  if(!r.ok){ onData('Request refused ('+r.status+').\n'); return {rc:1,cwd}; }
  const reader=r.body.getReader(), dec=new TextDecoder(); let buf='', sent=0, rc=0, ncwd=cwd;
  for(;;){
    const {value,done}=await reader.read(); if(done) break; buf+=dec.decode(value,{stream:true});
    const m=buf.indexOf('\n__BLAZE_END__:'); const lim=m>=0?m:Math.max(sent,buf.length-40);
    if(lim>sent){ onData(stripAnsi(buf.slice(sent,lim))); sent=lim; }
  }
  const m=buf.indexOf('\n__BLAZE_END__:');
  if(m>=0){ if(m>sent) onData(stripAnsi(buf.slice(sent,m))); const t=buf.slice(m+15).trim().split(':'); rc=+t[0]; ncwd=t.slice(1).join(':')||cwd; }
  else if(buf.length>sent) onData(stripAnsi(buf.slice(sent)));
  return {rc,cwd:ncwd};
}
let hostInfo=null;
async function getHostInfo(){ try{ const r=await fetch('/api/sys',{cache:'no-store'}); if(r.ok){ hostInfo=await r.json(); return hostInfo; } }catch(e){} return null; }

/* ---- Real terminal ---- */
const _simRender=APPS.terminal.render, _simMount=APPS.terminal.mount;
function renderTerm2(win){
  const st=win.state; if(!backend) return _simRender(win);
  st.cwd=st.cwd||'/'; st.out=st.out||''; st.hist=st.hist||[]; st.hi=st.hist.length;
  return `<div class="term"><div class="term-tabs"><button class="active">${esc(hostInfo?hostInfo.user+'@'+hostInfo.hostname:'Linux shell')}</button><span style="margin-left:auto;font-size:11px;color:#8aa">Real Linux shell · commands run on the host machine</span></div>
  <div class="term-body" id="termBody"><pre class="term-pre" id="termOut">${esc(st.out||'Connected to the real Linux backend. Type a command (ls, apt-get install -y htop, wine app.exe …).\nInteractive programs (nano, top, sudo prompts) are not supported — use non-interactive commands.\n')}</pre><div class="term-input-row"><span id="termPrompt">${esc(st.cwd)} $</span><input class="term-input" id="termInput" autocomplete="off" spellcheck="false" aria-label="Terminal command"></div></div></div>`;
}
function mountTerm2(win){
  const st=win.state, body=$('.window-body',win.el); if(!backend) return _simMount(win);
  const out=$('#termOut',body), inp=$('#termInput',body), tb=$('#termBody',body), prompt_=$('#termPrompt',body);
  if(!hostInfo) getHostInfo().then(()=>{ const b=$('.term-tabs button',body); if(b&&hostInfo) b.textContent=hostInfo.user+'@'+hostInfo.hostname; });
  const add=t=>{ st.out+=t; out.textContent=st.out; tb.scrollTop=tb.scrollHeight; };
  setTimeout(()=>inp.focus(),40); tb.onclick=()=>{ if(!getSelection().toString()) inp.focus(); };
  let busy=false;
  inp.onkeydown=async e=>{
    if(e.key==='ArrowUp'){ e.preventDefault(); if(st.hi>0){st.hi--; inp.value=st.hist[st.hi]||'';} }
    else if(e.key==='ArrowDown'){ e.preventDefault(); if(st.hi<st.hist.length){st.hi++; inp.value=st.hist[st.hi]||'';} }
    else if(e.key==='l'&&e.ctrlKey){ e.preventDefault(); st.out=''; out.textContent=''; }
    else if(e.key==='Enter'&&!busy){
      const cmd=inp.value.trim(); inp.value=''; if(!cmd) return;
      st.hist.push(cmd); st.hi=st.hist.length;
      if(cmd==='clear'){ st.out=''; out.textContent=''; return; }
      add(st.cwd+' $ '+cmd+'\n'); busy=true; inp.disabled=true;
      const r=await execStream(cmd,st.cwd,add); st.cwd=r.cwd; prompt_.textContent=st.cwd+' $'; if(r.rc) add('[exit '+r.rc+']\n');
      busy=false; inp.disabled=false; inp.focus();
    }
  };
}
APPS.terminal.render=renderTerm2; APPS.terminal.mount=mountTerm2;

/* ---- Command runner window (used for .exe via Wine, scripts, Run dialog) ---- */
iconPaths.runner=iconPaths.terminal;
APPS.runner={name:'Command Output',icon:'runner',w:700,h:420,hidden:true,render:win=>`<div class="term"><div class="term-tabs"><button class="active">${esc(win.state.title||'Command')}</button><button id="runStop" style="margin-left:auto">Close</button></div><div class="term-body" id="runBody"><pre class="term-pre" id="runOut"></pre></div></div>`,
  mount:win=>{ const body=$('.window-body',win.el), out=$('#runOut',body), rb=$('#runBody',body); $('#runStop',body).onclick=()=>closeWindow(win);
    const add=t=>{ out.textContent+=t; rb.scrollTop=rb.scrollHeight; };
    add('$ '+win.state.cmd+'\n\n'); execStream(win.state.cmd,win.state.cwd||'/',add).then(r=>add('\n[process finished with exit code '+r.rc+']\n')); }};
function runCommandWindow(title,cmd,cwd){ const w=openApp('runner',{cmd,cwd,title,reuse:false}); if(w){ $('.tb-title',w.el).textContent=title; } return w; }
function runRealFile(rel,root){
  const full=(root||'')+'/'+rel, dir=full.replace(/\/[^/]*$/,''), ext=rel.split('.').pop().toLowerCase(), q=shq(full);
  const wineMsg='command -v wine >/dev/null 2>&1 || { echo "Wine is not installed on this machine."; echo "Open Linux Software and install Wine, or run: apt-get install -y wine"; exit 127; }; ';
  let cmd;
  if(ext==='exe'||ext==='bat') cmd=wineMsg+'wine '+q;
  else if(ext==='msi') cmd=wineMsg+'wine msiexec /i '+q;
  else if(ext==='sh') cmd='bash '+q; else if(ext==='py') cmd='python3 '+q; else if(ext==='js') cmd='node '+q;
  else return false;
  runCommandWindow('Run: '+rel.split('/').pop(),cmd,dir); return true;
}

/* ---- Linux Software (apt) ---- */
iconPaths.packages='<path d="M6 14 24 6l18 8v20L24 42 6 34z" fill="#c68a4a"/><path d="M6 14l18 8 18-8" fill="none" stroke="#8f5e2c" stroke-width="2"/><path d="M24 22v20" stroke="#8f5e2c" stroke-width="2"/><path d="M15 10l18 8v7l-5-2v-4L10 12z" fill="#e8c28f" opacity=".9"/><circle cx="37" cy="35" r="8" fill="#2fa84f"/><path d="M33 35l3 3 5-6" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
const PKGS=[['wine','Wine (run .exe)','wine'],['git','Git','git'],['python3','Python 3','python3'],['nodejs','Node.js','nodejs'],['htop','htop','htop'],['curl','curl','curl'],['ffmpeg','FFmpeg','ffmpeg'],['nano','nano editor','nano'],['vim','Vim','vim'],['neofetch','System summary','neofetch'],['unzip','unzip','unzip'],['build-essential','Build tools','build-essential']];
const SUDO='SUDO=""; [ "$(id -u)" = 0 ] || SUDO="sudo -n"; ';
APPS.packages={name:'Linux Software',icon:'packages',w:820,h:600,cat:'System',
  render:win=>`<div class="app-shell"><div class="toolbar"><input class="addr-input" id="pkgName" placeholder="Package name (e.g. htop, wine, ffmpeg)" style="flex:1"><button class="tool-btn primary" data-pk="install">Install</button><button class="tool-btn" data-pk="remove">Remove</button><button class="tool-btn" data-pk="search">Search</button><button class="tool-btn" data-pk="update">Update lists</button><button class="tool-btn" data-pk="upgrade">Upgrade all</button></div>
  <div style="padding:10px 14px;font-size:11px;color:var(--muted)">Installs real packages on the host machine with apt. Command-line tools and Wine console programs work; programs with their own windows (Firefox, GIMP, most .exe GUIs) need a display server, which a browser desktop cannot show.</div>
  <div class="store-grid" id="pkgGrid" style="padding:0 14px 8px">${PKGS.map(([id,n])=>`<div class="store-card" style="padding:10px"><b>${esc(n)}</b><div class="muted" style="font-size:10px">${id}</div><button class="sbtn" data-q="${id}" style="margin-top:6px">Checking…</button></div>`).join('')}</div>
  <pre class="term-pre" id="pkgLog" style="flex:1;margin:0 14px 14px;background:#0c0c0c;color:#ccc;padding:10px;overflow:auto;border-radius:4px;min-height:140px;font-size:12px">Ready.\n</pre></div>`,
  mount:win=>{
    const body=$('.window-body',win.el), log=$('#pkgLog',body); let busy=false;
    const add=t=>{ log.textContent+=t; log.scrollTop=log.scrollHeight; };
    const valid=n=>/^[a-z0-9][a-z0-9+.\-]*(\s+[a-z0-9][a-z0-9+.\-]*)*$/i.test(n);
    const refreshState=async()=>{ if(!adminKey()){ $$('[data-q]',body).forEach(b=>{b.textContent='Install'; b.dataset.s='no';}); add('Click Install to unlock with your admin key.\n'); return; }
      let o=''; await execStream('for p in '+PKGS.map(x=>x[0]).join(' ')+'; do dpkg -s $p >/dev/null 2>&1 && echo "HAVE:$p"; done','/',t=>o+=t);
      $$('[data-q]',body).forEach(b=>{ const have=o.includes('HAVE:'+b.dataset.q+'\n')||o.includes('HAVE:'+b.dataset.q); b.dataset.s=have?'yes':'no'; b.textContent=have?'Uninstall':'Install'; b.classList.toggle('primary',!have); }); };
    const go=async(cmd,label)=>{ if(busy) return; busy=true; add('\n=== '+label+' ===\n'); await execStream(SUDO+cmd,'/',add); add('\nDone.\n'); busy=false; refreshState(); };
    $$('[data-pk]',body).forEach(b=>b.onclick=()=>{ const n=$('#pkgName',body).value.trim(); const a=b.dataset.pk;
      if(a==='update') return go('$SUDO apt-get update 2>&1','apt-get update');
      if(a==='upgrade') return go('$SUDO apt-get upgrade -y 2>&1','apt-get upgrade');
      if(!valid(n)){ notify('Linux Software','Enter a valid package name.','Linux Software'); return; }
      if(a==='install') go('$SUDO apt-get install -y '+n+' 2>&1','Install '+n);
      if(a==='remove') go('$SUDO apt-get remove -y '+n+' 2>&1','Remove '+n);
      if(a==='search') go('apt-cache search '+n+' 2>&1 | head -40','Search '+n); });
    $$('[data-q]',body).forEach(b=>b.onclick=()=>{ const id=b.dataset.q; if(b.dataset.s==='yes') go('$SUDO apt-get remove -y '+id+' 2>&1','Remove '+id); else go('$SUDO apt-get install -y '+id+' 2>&1','Install '+id); });
    if(!backend){ add('The Linux backend is not running. Start BlazeOS with: node server.js\n'); } else refreshState();
  }};

/* ---- Task Manager (real CPU, RAM, disks, processes) ---- */
iconPaths.taskmgr='<rect x="4" y="6" width="40" height="32" rx="3" fill="#fff" stroke="#8aa0b8" stroke-width="1.6"/><rect x="4" y="6" width="40" height="7" rx="3" fill="#2b79e0"/><path d="M8 32l7-8 5 5 7-12 6 8 7-4" fill="none" stroke="#18a058" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><rect x="16" y="40" width="16" height="3" rx="1.5" fill="#8aa0b8"/>';
function spark(arr,color){ const w=240,h=60; const pts=arr.map((v,i)=>`${(i/(59))*w},${h-(Math.min(100,v)/100)*h}`).join(' '); return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" style="width:100%;height:60px;background:#f3f8fd;border:1px solid #cfdceb"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6"/></svg>`; }
APPS.taskmgr={name:'Task Manager',icon:'taskmgr',w:860,h:620,cat:'System',
  render:win=>`<div class="app-shell"><div id="tmTop" style="padding:12px;display:grid;grid-template-columns:1fr 1fr;gap:12px;border-bottom:1px solid var(--border)"><div class="sys-card" style="margin:0"><h3>CPU <span id="tmCpuN"></span></h3><div id="tmCpu"></div><div id="tmCores" style="display:flex;gap:2px;height:26px;align-items:flex-end;margin-top:6px"></div></div><div class="sys-card" style="margin:0"><h3>Memory <span id="tmMemN"></span></h3><div id="tmMem"></div></div></div>
  <div id="tmDisks" style="padding:6px 12px;font-size:11px;border-bottom:1px solid var(--border)"></div>
  <div style="flex:1;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead style="position:sticky;top:0;background:var(--surface-2)"><tr style="text-align:left"><th style="padding:6px 10px">Name</th><th>PID</th><th>User</th><th>CPU %</th><th>Memory</th><th></th></tr></thead><tbody id="tmRows"></tbody></table></div><div class="status-bar" id="tmStatus">Connecting to host…</div></div>`,
  mount:win=>{ const body=$('.window-body',win.el), st=win.state; st.cpuH=st.cpuH||Array(60).fill(0); st.memH=st.memH||Array(60).fill(0);
    if(!backend){ $('#tmStatus',body).textContent='Backend not running — start with node server.js to see real data.'; return; }
    const tick=async()=>{ const d=await getHostInfo(); if(!d||!document.body.contains(win.el)) return;
      st.cpuH.push(d.cpu.usage); st.cpuH.shift(); const mp=d.mem.used/d.mem.total*100; st.memH.push(mp); st.memH.shift();
      $('#tmCpuN',body).textContent=d.cpu.usage.toFixed(0)+'% · '+d.cpu.model.replace(/\(R\)|\(TM\)/g,'').slice(0,40)+' · '+d.cpu.cores+' cores';
      $('#tmCpu',body).innerHTML=spark(st.cpuH,'#1d77d6'); $('#tmCores',body).innerHTML=d.cpu.perCore.map(c=>`<div title="${c}%" style="flex:1;background:#dbe8f6;height:100%;display:flex;align-items:flex-end"><div style="width:100%;height:${c}%;background:#1d77d6"></div></div>`).join('');
      $('#tmMemN',body).textContent=fmtB(d.mem.used)+' of '+fmtB(d.mem.total)+' ('+mp.toFixed(0)+'%)'; $('#tmMem',body).innerHTML=spark(st.memH,'#8a3ec9');
      $('#tmDisks',body).innerHTML=d.disks.map(k=>`<div style="display:inline-block;margin-right:18px"><b>${esc(k.mount)}</b> ${fmtB(k.used)} / ${fmtB(k.total)}</div>`).join('');
      $('#tmRows',body).innerHTML=d.procs.map(p=>`<tr style="border-top:1px solid var(--border)"><td style="padding:5px 10px">${esc(p.name)}</td><td>${p.pid}</td><td>${esc(p.user)}</td><td>${p.cpu.toFixed(1)}</td><td>${p.rssMB} MB</td><td><button class="tool-btn" data-kill="${p.pid}">End task</button></td></tr>`).join('');
      $$('[data-kill]',body).forEach(b=>b.onclick=async()=>{ if(!await ensureKey()) return; if(!confirm('End process '+b.dataset.kill+'? This affects the real host machine.')) return; const r=await fetch('/api/kill',{method:'POST',headers:{'Content-Type':'application/json','X-BlazeOS':'1','X-Blaze-Key':adminKey()},body:JSON.stringify({pid:+b.dataset.kill})}); notify('Task Manager',r.ok?'Process ended.':'Could not end process.','Task Manager'); tick(); });
      $('#tmStatus',body).textContent=d.hostname+' · '+d.procCount+' processes · up '+Math.floor(d.uptime/3600)+'h '+Math.floor(d.uptime%3600/60)+'m · load '+d.load.map(x=>x.toFixed(2)).join(' '); };
    tick(); (win.timers=win.timers||[]).push(setInterval(tick,2000)); }};

/* ---- This PC (real disks, memory, CPU) ---- */
APPS.thispc.render=win=>`<div class="app-shell"><div class="ribbon-tabs"><span class="rt active">Computer</span></div><div class="settings-content" style="padding:16px 22px;overflow:auto"><div class="start-section-head" style="color:var(--text)"><b>Folders</b></div><div id="pcFolders" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:18px"></div><div class="start-section-head" style="color:var(--text)"><b>Devices and drives</b></div><div id="pcDrives" style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:18px"><div class="muted">Reading host drives…</div></div><div class="start-section-head" style="color:var(--text)"><b>This computer</b></div><div id="pcSys" class="sys-card"></div></div></div>`;
APPS.thispc.mount=win=>{ const body=$('.window-body',win.el);
  const tile=(ic,label,sub,act)=>{ const b=document.createElement('button'); b.className='pc-tile'; b.style.cssText='display:flex;gap:10px;align-items:center;min-width:250px;padding:10px;border:1px solid transparent;background:transparent;text-align:left;color:var(--text)'; b.onmouseenter=()=>b.style.background='rgba(120,170,230,.18)'; b.onmouseleave=()=>b.style.background='transparent'; b.innerHTML=`${ico(ic,40)}<div style="flex:1"><div>${label}</div>${sub}</div>`; b.ondblclick=act; b.onclick=()=>{}; return b; };
  const fol=$('#pcFolders',body); [['desktop','Desktop'],['documents','Documents'],['downloads','Downloads'],['pictures','Pictures'],['music','Music'],['videos','Videos']].forEach(([id,n])=>fol.appendChild(tile('lib-'+id,n,'',()=>openApp('files',{cwd:id,reuse:false}))));
  getHostInfo().then(d=>{ const dr=$('#pcDrives',body), sy=$('#pcSys',body); dr.innerHTML='';
    if(!d){ dr.innerHTML='<div class="muted">Host drives are only available when BlazeOS runs with node server.js.</div>'; sy.innerHTML='<div>Browser: '+esc(navigator.userAgent)+'</div>'; return; }
    d.disks.forEach((k,i)=>{ const pct=k.total?k.used/k.total*100:0; const bar=`<div style="height:12px;background:#e6e6e6;border:1px solid #bcbcbc;margin:5px 0"><div style="height:100%;width:${pct.toFixed(0)}%;background:${pct>90?'#da3b01':'#26a0da'}"></div></div><div style="font-size:11px;color:var(--muted)">${fmtB(k.free)} free of ${fmtB(k.total)}</div>`; dr.appendChild(tile('thispc',`Local Disk (${esc(k.mount)})`,bar,()=>openApp('files',{real:true,realPath:'',reuse:false}))); });
    dr.appendChild(tile('lib-documents','BlazeOS Files (real disk folder)','<div style="font-size:11px;color:var(--muted)">Saved on the host machine</div>',()=>openApp('files',{real:true,realPath:'',reuse:false})));
    sy.innerHTML=`<div><b>Computer name</b>${esc(d.hostname)}</div><div><b>Processor</b>${esc(d.cpu.model)} (${d.cpu.cores} cores)</div><div><b>Installed RAM</b>${fmtB(d.mem.total)} (${fmtB(d.mem.available)} available)</div><div><b>Operating system</b>${esc(d.os)} · kernel ${esc(d.kernel)} · ${esc(d.arch)}</div><div><b>Network</b>${d.net.map(n=>esc(n.address)).join(', ')||'—'}</div>`; }); };

/* ---- System Information (real host) ---- */
APPS.sysinfo.name='System Information'; iconPaths.sysinfo=iconPaths.thispc;
APPS.sysinfo.render=win=>`<div class="sysinfo"><div style="display:flex;align-items:center;gap:12px;margin-bottom:15px">${ico('sysinfo',48)}<div><h2 style="margin:0;font-size:20px">About your PC</h2><small style="color:var(--muted)">BlazeOS desktop running on the host below</small></div></div><div class="sys-card" id="siHost"><h3>Host machine</h3>Reading…</div><div class="sys-card" id="siDisk"><h3>Drives</h3></div><div class="sys-card"><h3>Your browser</h3><div><b>Browser</b>${esc(navigator.userAgent)}</div><div><b>Screen</b>${screen.width} × ${screen.height}</div></div><div style="display:flex;gap:6px"><button class="big-btn" id="sysExport">Export backup</button><button class="big-btn" id="sysCheck">Open Task Manager</button></div></div>`;
APPS.sysinfo.mount=win=>{ const body=$('.window-body',win.el); $('#sysExport',body).onclick=exportBackup; $('#sysCheck',body).onclick=()=>openApp('taskmgr');
  getHostInfo().then(d=>{ if(!d){ $('#siHost',body).innerHTML='<h3>Host machine</h3>Backend not running. Start with <b>node server.js</b> for real host details.'; return; }
    $('#siHost',body).innerHTML=`<h3>Host machine</h3><div><b>Device name</b>${esc(d.hostname)}</div><div><b>Processor</b>${esc(d.cpu.model)}</div><div><b>Cores / speed</b>${d.cpu.cores} / ${d.cpu.mhz} MHz</div><div><b>Installed RAM</b>${fmtB(d.mem.total)}</div><div><b>RAM in use</b>${fmtB(d.mem.used)}</div><div><b>System type</b>${esc(d.arch)}</div><div><b>Operating system</b>${esc(d.os)}</div><div><b>Kernel</b>${esc(d.kernel)}</div><div><b>Uptime</b>${Math.floor(d.uptime/3600)}h ${Math.floor(d.uptime%3600/60)}m</div><div><b>Server user</b>${esc(d.user)}</div>`;
    $('#siDisk',body).innerHTML='<h3>Drives</h3>'+d.disks.map(k=>`<div><b>${esc(k.mount)}</b>${fmtB(k.used)} used of ${fmtB(k.total)} (${esc(k.type)}, ${esc(k.device)})</div>`).join(''); }); };

/* ---- Windows-style Run dialog and Win+X menu ---- */
function openRunDialog(){
  let d=$('#runDlg'); if(d){ d.remove(); }
  d=document.createElement('div'); d.id='runDlg'; d.style.cssText='position:absolute;left:12px;bottom:52px;width:400px;background:#f0f0f0;color:#111;border:1px solid #555;box-shadow:0 8px 30px #0007;z-index:9990;font-size:12px';
  d.innerHTML='<div style="background:#fff;padding:6px 10px;border-bottom:1px solid #ccc">Run</div><div style="padding:14px 12px"><p style="margin:0 0 10px">Type the name of an app, a web address, or a Linux command, and BlazeOS will open it.</p>Open: <input id="runIn" style="width:300px;padding:4px;margin-left:8px" autocomplete="off"></div><div style="padding:8px 12px;text-align:right;border-top:1px solid #ddd"><button id="runOk" style="padding:4px 20px">OK</button> <button id="runCancel" style="padding:4px 14px">Cancel</button></div>';
  $('#os').appendChild(d); const inp=$('#runIn',d); inp.focus();
  const close=()=>d.remove(), exec=()=>{ const v=inp.value.trim(); close(); if(!v) return; const lower=v.toLowerCase();
    const id=Object.keys(APPS).find(k=>!APPS[k].hidden&&(k===lower||APPS[k].name.toLowerCase()===lower));
    if(id) return openApp(id);
    if(/^https?:\/\//i.test(v)||/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(v)){ const w=openApp('browser',{reuse:false}); return; }
    if(!backend) return notify('Run','Command execution needs the Linux backend (node server.js).','System');
    runCommandWindow('Run: '+v,v,'/'); };
  $('#runOk',d).onclick=exec; $('#runCancel',d).onclick=close; inp.onkeydown=e=>{ if(e.key==='Enter') exec(); if(e.key==='Escape') close(); e.stopPropagation(); };
}
document.addEventListener('keydown',e=>{ const k=e.key.toLowerCase();
  if(e.ctrlKey&&e.shiftKey&&k==='escape'){ e.preventDefault(); openApp('taskmgr'); }
  else if(e.ctrlKey&&e.altKey&&k==='r'){ e.preventDefault(); openRunDialog(); } });
document.addEventListener('contextmenu',e=>{ if(!e.target.closest('#startBtn')) return; e.preventDefault(); e.stopPropagation();
  showContext(e.clientX,e.clientY-210,[{label:'Task Manager',shortcut:'Ctrl+Shift+Esc',action:()=>openApp('taskmgr')},{label:'File Explorer',action:()=>openApp('files')},{label:'Terminal',action:()=>openApp('terminal')},{label:'Linux Software',action:()=>openApp('packages')},{label:'System',action:()=>openApp('sysinfo')},{label:'Settings',action:()=>openApp('settings')},{sep:true},{label:'Run',shortcut:'Ctrl+Alt+R',action:openRunDialog},{label:'Lock',action:lockOS}]); },true);
['taskmgr','packages'].forEach(id=>{ if(!settings.installed.includes(id)) settings.installed.push(id); if(!settings.startPinned.includes(id)) settings.startPinned.push(id); });

/* ---------- Start ---------- */
boot();
})();
