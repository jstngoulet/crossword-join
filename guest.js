'use strict';
const $ = id => document.getElementById(id);
const invite = location.hash.slice(1);
const nearbyInvite = /^ble-(CW-[A-F0-9]{4})(?:\.([A-F0-9-]{36}))?$/.exec(invite);
const native = location.protocol === 'file:' && !!(window.AndroidBoard || window.webkit?.messageHandlers?.board);
const radio = !native && (location.protocol === 'https:' || invite.startsWith('ble-'));
const key = 'crossword:' + invite;
const colors = ['#5856d6','#16bde5','#fa365d','#af52de','#0677fc','#ef8200','#a2845e'];
let token = native || radio ? null : sessionStorage.getItem(key);
let snapshot, entry, cursor, cells, busy = false, sending = false, follow = true;
let pending = new Map(), base, stale = false, pipe, device, nextPoll;
const statusText = text => { $('status').textContent = text; };
const value = i => pending.has(i) ? pending.get(i) : snapshot.values[i];
function clearDraft() {
  pending.clear(); base = undefined; stale = false;
}
function locked(r) { return r && (r.closed || !r.eligible || r.rank || r.seconds<=0); }
function controls() {
  const r=snapshot?.race;
  $('race').hidden=!r;
  if (r) {
    const info=r.result || (!r.eligible?'Joining next round':r.rank?'Correct · #'+r.rank:'Round '+r.number);
    $('round').textContent=info+(r.finished?' · Final':r.seconds?' · '+r.seconds+'s':'');
    $('scores').textContent=r.scores.map(s=>(s.id===r.me?'You':s.name)+'  '+s.points).join('   •   ');
    $('pass').textContent=(r.voted?'Voted':'Vote to pass')+' · '+r.votes+'/'+r.majority;
    $('pass').disabled=sending || r.closed || !r.eligible || r.voted;
  }
  for (const id of ['entry','prev','next','follow']) $(id).disabled = !!r || sending || pending.size > 0;
  $('discard').disabled = sending || !pending.size;
  $('fill').disabled = sending || !!locked(r) || (!r && !pending.size);
  $('fill').textContent = r ? 'Submit' : stale ? 'Review changes' : 'Add word';
}
function choose(e, index) {
  if (!e || sending || (pending.size && entry !== e)) return;
  entry = e;
  cursor = index ?? e.cells.find(i => !value(i)) ?? e.cells[0];
  $('entry').value = e.id;
  $('clue').textContent = e.clue;
  paint();
}
function tap(i) {
  if (snapshot.race) {
    if (!locked(snapshot.race) && entry.cells.includes(i)) choose(entry,i);
    return;
  }
  if (sending) return;
  follow = false;
  if (pending.size && !entry.cells.includes(i)) {
    statusText('Add your word or discard your edits before switching clues.'); return;
  }
  const matches = snapshot.entries.filter(e => e.cells.includes(i));
  const next = cursor === i && !pending.size ? matches.find(e => e !== entry) : null;
  choose(next || matches.find(e => e.direction === entry.direction) || matches[0], i);
}
function move(delta) {
  follow = false;
  const list = snapshot.entries;
  choose(list[(list.indexOf(entry) + delta + list.length) % list.length]);
}
function type(text) {
  if (!entry || sending || locked(snapshot.race) || $('play').hidden) return;
  follow = false;
  const indices = entry.cells;
  let position = indices.indexOf(cursor);
  if (text === '' && !value(cursor) && position > 0) cursor = indices[--position];
  if (base === undefined) base = snapshot.revision;
  if (text === snapshot.values[cursor]) pending.delete(cursor);
  else pending.set(cursor, text);
  if (!pending.size) clearDraft();
  if (text) {
    const order = indices.slice(position+1).concat(indices.slice(0,position));
    cursor = order.find(i => !value(i)) ?? indices[position+1] ?? cursor;
  }
  paint();
}
function build() {
  const s = snapshot, board = $('board');
  $('title').textContent = s.title;
  board.style.setProperty('--w', s.width);
  board.style.setProperty('--h', s.height);
  board.style.setProperty('--ratio', s.width + '/' + s.height);
  $('entry').replaceChildren(...s.entries.map(e => new Option(e.number+' '+e.direction,e.id)));
  cells = [];
  board.replaceChildren(...s.cells.map((cell,i) => {
    const slot = document.createElement('div');
    if (!cell.blocked) {
      const button = document.createElement('button');
      const number = document.createElement('small'), letter = document.createElement('b'), dot = document.createElement('i');
      number.textContent = cell.number || '';
      button.append(number,letter,dot);
      button.onclick = () => tap(i);
      cells[i] = {button, letter, dot};
      slot.append(button);
    }
    return slot;
  }));
}
let reportedCursor;
function nativeSend(command) {
  if (window.AndroidBoard) window.AndroidBoard.submit(JSON.stringify(command));
  else window.webkit.messageHandlers.board.postMessage(JSON.stringify(command));
}
function paint() {
  const s = snapshot;
  if (native && reportedCursor !== cursor && !s.race && s.cursors) {
    reportedCursor = cursor;
    nativeSend({op:'cursor',cursor});
  }
  const remote = s.race ? [] : s.cursors || [];
  let filled = 0, total = 0;
  cells.forEach(({button,letter,dot},i) => {
    total++;
    if (s.values[i]) filled++;
    const v = value(i), c = s.cells[i];
    letter.textContent = v;
    letter.style.fontSize = Math.min(50, 88/Math.max(1,v.length))+'cqw';
    button.className = [c.circled?'circle':'',entry.cells.includes(i)?'word':'',cursor===i?'current':''].join(' ');
    button.setAttribute('aria-pressed',String(cursor===i));
    const others = remote.filter(p=>p.index===i);
    button.style.boxShadow = others.length ? 'inset 0 0 0 max(2px,7cqw) '+colors[others[0].color] : '';
    button.title = others.map(p=>p.name).join(', ');
    button.setAttribute('aria-label','Row '+(1+Math.floor(i/s.width))+', column '+(1+i%s.width)+', '+(c.number?c.number+', ':'')+(v||'blank')+(others.length?', '+button.title+' here':''));
    dot.style.setProperty('--owner',pending.has(i)?'transparent':colors[s.colors?.[i]]||'transparent');
  });
  $('progress').textContent = s.completion || Math.round(100*filled/total)+'% filled';
  $('count').textContent = s.playerCount ? s.playerCount + (s.playerCount===1?' player':' players') : '';
  $('credit').textContent = s.lastAuthor ? 'Last edit by '+s.lastAuthor : '';
  controls();
}
// Direct paid placements only. Empty by default. No third-party scripts or guest tracking.
const completedBoards = new Set();
function closePlacement() {
  if ($('paid').open) $('paid').close();
}
$('paid-close').onclick = closePlacement;
function completionPlacement(previous, next) {
  if (!previous || previous.puzzleID !== next.puzzleID || next.solved !== true) {
    closePlacement();
    return;
  }
  if (native || previous.solved !== false || next.revision <= previous.revision ||
      previous.race || next.race || completedBoards.has(next.puzzleID)) return;
  completedBoards.add(next.puzzleID);
  const paidCampaign = next.browserCampaign;
  if (!paidCampaign || paidCampaign.paid !== true || document.hidden || $('multi').open ||
      typeof $('paid').showModal !== 'function') return;
  const {title, copy, url, start, end} = paidCampaign;
  const now = Date.now();
  if (!(Date.parse(start) <= now && now < Date.parse(end)) || !title || !copy) return;
  let destination;
  try { destination = new URL(url); } catch { return; }
  if (destination.protocol !== 'https:' || destination.username || destination.password) return;
  $('paid-title').textContent = title;
  $('paid-copy').textContent = copy;
  $('paid-link').href = destination.href;
  $('paid-link').textContent = 'Visit ' + destination.hostname;
  $('paid').showModal();
}
function apply(next) {
  const fresh = !snapshot || snapshot.puzzleID !== next.puzzleID;
  if (!fresh && next.revision < snapshot.revision) return;
  const changed = snapshot?.race?.round !== next.race?.round || snapshot?.race?.closed !== next.race?.closed;
  if (fresh || changed) {
    clearDraft(); follow = true; sending=false; statusText('');
    if ($('multi').open) $('multi').close();
  }
  completionPlacement(snapshot, next);
  snapshot = next;
  $('join').hidden = true; $('play').hidden = false;
  if (fresh) { build(); statusText(''); }
  if (changed || fresh || (follow && !next.race)) choose(next.entries.find(e => e.id === next.selectedEntryID) || next.entries[0]);
  else { entry = next.entries.find(e => e.id === entry.id); paint(); }
}
function handle(reply) {
  if (reply.status === 'pending') { statusText('Waiting for host approval…'); return; }
  if (reply.status === 'error') { sending = false; controls(); statusText(reply.message || 'Check your answer.'); return; }
  if (!['approved','saved','stale'].includes(reply.status)) {
    end('Access ended. Scan a new invitation to join.'); return;
  }
  if (reply.status === 'saved') { sending = false; if (!(reply.race || reply.board?.race)) clearDraft(); statusText(reply.race || reply.board?.race ? '' : 'Word added.'); }
  if (reply.status === 'stale') { sending = false; stale = true; statusText('Grid changed. Review before submitting again.'); }
  if (snapshot && !reply.board) snapshot.cursors = reply.cursors || [];
  if (reply.board) apply(reply.board);
  else if (snapshot && reply.update) apply({...snapshot,completion:null,browserCampaign:null,race:reply.race,...reply.update,playerCount:reply.playerCount});
  else if (snapshot) {
    apply({...snapshot,race:reply.race,playerCount:reply.playerCount});
  } else end('Update the host app to share the full board.');
}
function end(reason) {
  closePlacement();
  clearTimeout(nextPoll);
  snapshot = entry = token = pipe = null; sending = false; clearDraft();
  $('board').replaceChildren(); $('play').hidden = true; $('join').hidden = native;
  if (!radio && !native) sessionStorage.removeItem(key);
  if (device?.gatt.connected) { const old=device; device=null; old.gatt.disconnect(); }
  statusText(reason);
}
async function api(path, body) {
  const headers = token ? {Authorization:'Bearer '+token} : {};
  if (path==='state' && snapshot && !snapshot.race && Number.isInteger(cursor)) headers['X-Crossword-Cursor']=String(cursor);
  if (body) headers['Content-Type']='application/json';
  const response = await fetch('/api/'+path,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,cache:'no-store'});
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error||'Connection failed'),{code:response.status});
  return result;
}
const serviceID = 'a8f2ca31-87ac-4882-a5a3-c4e866dc9191';
const exchangeID = 'a8f2ca32-87ac-4882-a5a3-c4e866dc9191';
async function exchange(command) {
  const channel = pipe;
  const data = new TextEncoder().encode(JSON.stringify({...command,board:true}));
  if (data.length>8192) throw Error('Shorten your answer.');
  for (let offset=0; offset<data.length; offset+=19) {
    const part=data.slice(offset,offset+19);
    const flags=(offset===0?1:0)|(offset+part.length===data.length?2:0);
    await channel.writeValueWithResponse(Uint8Array.of(flags,...part));
  }
  const bytes = new Uint8Array(131072);
  let size=0;
  for (;;) {
    const view=await channel.readValue();
    const flags=view.getUint8(0);
    if (flags>3 || !!(flags&1)!==(size===0) || view.byteLength<2) throw Error('Invalid host reply.');
    bytes.set(new Uint8Array(view.buffer,view.byteOffset+1,view.byteLength-1),size);
    size+=view.byteLength-1;
    if (flags&2) break;
  }
  if (channel!==pipe) throw Error('Disconnected.');
  return JSON.parse(new TextDecoder().decode(bytes.subarray(0,size)));
}
function schedule() {
  clearTimeout(nextPoll);
  if (!native && (pipe || token)) nextPoll=setTimeout(poll,snapshot?.race ? 650 : snapshot ? 750 : 1200);
}
async function poll() {
  if (busy) return;
  busy=true;
  try {
    if (radio) handle(await exchange({op:'poll',revision:snapshot?.revision,cursor:snapshot?.race?undefined:cursor}));
    else {
      const result=await api('status');
      if (result.status==='approved') apply(await api('state'));
      else handle(result);
    }
  } catch(e) {
    if (e.code===403) end('Session ended. Scan a new invitation.');
    else statusText('Waiting for the host. Check your connection.');
  } finally { busy=false; schedule(); }
}
$('request').onclick=async () => {
  const name=$('nickname').value.trim();
  if (!name || busy) return statusText('Enter a nickname.');
  busy=true; $('request').disabled=true;
  try {
    if (radio) {
      device=await navigator.bluetooth.requestDevice({filters:[{services:[serviceID]}]});
      const current=device;
      current.addEventListener('gattserverdisconnected',()=>{if(device===current) end('Bluetooth disconnected. Request to join again.');});
      const server=await current.gatt.connect();
      const service=await server.getPrimaryService(serviceID);
      pipe=await service.getCharacteristic(exchangeID);
      $('join').hidden=true;
      handle(await exchange({op:'join',name,invitation:nearbyInvite?.[2]}));
    } else {
      const receipt=await api('join',{invite,nickname:name});
      token=receipt.token; sessionStorage.setItem(key,token);
      $('join').hidden=true; statusText('Joining…');
    }
  } catch(e) { end(e.message); }
  finally { busy=false; $('request').disabled=false; schedule(); }
};
$('fill').onclick=()=>submit(false);
$('pass').onclick=()=>submit(true);
async function submit(pass) {
  const r=snapshot?.race;
  if (sending || (pass ? !r || r.closed || r.voted || !r.eligible : locked(r) || (!r && !pending.size))) return;
  if (busy) { statusText('Refreshing. Tap Add word again in a moment.'); return; }
  if (stale && !r) {
    base=snapshot.revision; stale=false;
    statusText('Your edits are kept. Check crossings and tap Add word to confirm.');
    paint(); return;
  }
  const command={op:'fill',entry:entry.id,tokens:pass?[]:entry.cells.map(value),revision:base??snapshot.revision,board:true,round:r?.round};
  sending=true; controls();
  if (native) {
    nativeSend(command);
    return;
  }
  busy=true;
  try {
    if (radio) handle(await exchange(command));
    else {
      const result=await api('fill',{entryID:entry.id,puzzleID:snapshot.puzzleID,tokens:command.tokens,revision:command.revision,round:command.round});
      handle({status:'saved',board:result});
    }
  } catch(e) {
    sending=false;
    if (e.code===409) {
      stale=true; statusText('Grid changed. Review before submitting again.');
      try { apply(await api('state')); } catch { statusText('Waiting for the host.'); }
    } else statusText(e.message);
  } finally { busy=false; controls(); schedule(); }
};
$('discard').onclick=()=>{ clearDraft(); paint(); statusText(''); };
$('entry').onchange=()=>{follow=false;choose(snapshot.entries.find(e=>e.id===$('entry').value));};
$('follow').onclick=()=>{follow=true;choose(snapshot.entries.find(e=>e.id===snapshot.selectedEntryID));};
$('prev').onclick=()=>move(-1);
$('next').onclick=()=>move(1);
$('rebus').onclick=()=>{ $('token').value=value(cursor); $('multi').showModal(); $('token').focus(); };
$('cancel').onclick=()=>$('multi').close();
$('insert').onclick=()=>{type($('token').value.replace(/\s+/g,'').toUpperCase());$('multi').close();};
function keyboard(numbers=false) {
  $('keys').replaceChildren(...[numbers?'1234567890':'QWERTYUIOP','ASDFGHJKL','ZXCVBNM'].map((letters,i)=>{
    const row=document.createElement('div'); row.className='row';
    function key(label,action,wide=false) {
      const button=document.createElement('button');
      button.textContent=label; button.onclick=action;
      if (wide) button.className='wide';
      if (label==='⌫') button.setAttribute('aria-label','Delete');
      row.append(button);
    }
    if(i===2) key(numbers?'ABC':'123',()=>keyboard(!numbers),true);
    for (const ch of letters) key(ch,()=>type(ch));
    if(i===2) key('⌫',()=>type(''),true);
    return row;
  }));
}
keyboard();
document.addEventListener('keydown',e=>{
  if (!entry || e.altKey || e.ctrlKey || e.metaKey || $('paid').open || $('multi').open || e.target.tagName==='SELECT') return;
  if (/^[a-z0-9]$/i.test(e.key)) type(e.key.toUpperCase());
  else if(e.key==='Backspace') type('');
  else return;
  e.preventDefault();
});
if (native) {
  $('join').hidden=true;
  window.receiveNearby=handle;
} else if (radio) {
  $('leave').hidden=false;
  $('leave').onclick=async()=>{
    if (busy) return statusText('Please wait for the current update.');
    busy=true; clearTimeout(nextPoll);
    try { if (pipe) await exchange({op:'leave'}); }
    finally { end('You left the session.'); busy=false; }
  };
  if (location.protocol==='https:' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./offline.js').catch(()=>{ /* Online-only if storage is unavailable. */ });
  }
  const target=nearbyInvite?.[1] || 'the host';
  $('hint').textContent='Choose '+target+' in the Bluetooth picker. Keep the host app open.';
  $('request').textContent='Find nearby';
  if (!navigator.bluetooth || !isSecureContext) {
    $('request').disabled=true;
    statusText('This browser cannot use Bluetooth. Use Chrome on Android or scan the host’s Wi-Fi invitation.');
  }
} else if (!invite) {
  statusText('Scan a Wi-Fi invitation to join.'); $('request').disabled=true;
} else if (token) { $('join').hidden=true; poll(); }
