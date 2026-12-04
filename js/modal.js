// claude-rtl-viewer · link/file/image modal (never a new tab)
// Plain script (no build). Files share globals and load in order from index.html.
// ---------- link modal (never a new tab) ----------
function openWindow(url){ window.open(url,'_blank','popup=yes,width=1200,height=850'); }
const IMG_EXT=/\.(png|jpe?g|gif|webp|svg|bmp)(\?|$)/i;
const LANG_MAP={ js:'javascript', mjs:'javascript', cjs:'javascript', jsx:'javascript', ts:'typescript', tsx:'typescript', py:'python', rb:'ruby',
  sh:'bash', zsh:'bash', yml:'yaml', md:'markdown', vue:'xml', svelte:'xml', html:'xml', htm:'xml', plist:'xml', blade:'php', rs:'rust', kt:'kotlin', h:'c', hpp:'cpp', toml:'ini', conf:'ini', lock:'json' };
function fileUrl(p){ return 'file?path='+encodeURIComponent(p); }
function modalMode(m){ const ids={lmFrame:'lmFrame',lmImg:'lmImgWrap',lmCode:'lmCode'}; Object.entries(ids).forEach(([k,id])=>document.getElementById(id).style.display = k===m ? '' : 'none'); document.getElementById('lmNote').style.display = m==='lmFrame' ? '' : 'none'; }
async function openModal(url){
  const m=document.getElementById('lmodal'); m.classList.add('show'); m.dataset.url=url; m.dataset.file='';
  document.getElementById('lmUrl').textContent=url;
  document.getElementById('lmClose').focus();
  if (IMG_EXT.test(url)){ modalMode('lmImg'); document.getElementById('lmImg').src=url; return; }
  // most big sites (GitHub, Google…) refuse to be shown inside another page.
  // Ask the server first: embed if allowed, else show a preview card.
  modalMode('lmCode');
  const box=document.getElementById('lmCode'); box.innerHTML='<div class="sk-card" aria-busy="true"><div class="sk sk-head"></div>'+skLine(80)+skLine(95)+skLine(60)+'<div class="sk sk-btn"></div></div>';
  let info={};
  try{ info=await (await fetch('linkinfo?url='+encodeURIComponent(url),{cache:'no-store'})).json(); }catch(e){}
  if (m.dataset.url!==url) return;                       // user opened something else meanwhile
  if (info.embeddable){ modalMode('lmFrame'); document.getElementById('lmFrame').src=url; return; }
  let host=''; try{ host=new URL(url).hostname; }catch(e){}
  box.innerHTML='<div class="lcard">'
    +(info.image?'<img class="lcimg" src="'+esc(info.image)+'" alt="" onerror="this.remove()">':'')
    +'<div class="lcbody">'
    +'<div class="lcsite"><img src="https://www.google.com/s2/favicons?domain='+encodeURIComponent(host)+'&sz=32" alt="" onerror="this.remove()">'+esc(info.siteName||host)+'</div>'
    +'<div class="lctitle" dir="auto">'+esc(info.title||url)+'</div>'
    +(info.desc?'<div class="lcdesc" dir="auto">'+esc(info.desc)+'</div>':'')
    +'<div class="lcwhy">'+(/404/.test(info.error||'')?'Page not found (404). It may not exist yet, or it is private and needs you to be signed in.'
        : info.error?'Preview not available ('+esc(info.error.replace(/^HTTP Error /,''))+').':'This site does not allow being shown inside another page.')+'</div>'
    +'<button class="btn primary" id="lcOpen">Open in window ↗</button>'
    +'</div></div>';
  document.getElementById('lcOpen').onclick=()=>{ openWindow(url); closeModal(); };
}
// Edit/Write tool calls on `path` in the session being viewed (main + its agents' views share cache keys)
function editsFor(path){
  const out=[], c=cache[view]; if(!c) return out;
  c.blocks.forEach(b=>{ if (b.type!=='resp') return; b.items.forEach(e=>{
    if (e.role!=='tool' || !/^(Edit|Update|Write)$/.test(e.a.name||'') || (e.a.title||'')!==path) return;
    const added=[]; (e.body.match(/```[\w-]*\n([\s\S]*?)```/)||[,''])[1].split('\n').forEach(l=>{
      if (e.a.name==='Write') { const t=l.trim(); if (t.length>=3) added.push(t); }
      else if (/^\+/.test(l)){ const t=l.slice(1).trim(); if (t.length>=3) added.push(t); }
    });
    out.push({ i:e.i, ts:e.ts, name:e.a.name==='Update'?'Edit':e.a.name, body:e.body, add:e.a.add||0, del:e.a.del||0, lines:e.a.lines||0, added: e.a.name==='Write'?[]:added });
  }); });
  return out;
}
// a local file: fetch via the server, show image or syntax-colored code with line numbers
async function openFile(raw){
  const lm=raw.match(/:(\d+)(?::\d+)?$/), path=raw.replace(/:\d+(:\d+)?$/,''); let line=lm?+lm[1]:0;
  const m=document.getElementById('lmodal'); m.classList.add('show'); m.dataset.url=location.origin+'/'+fileUrl(path); m.dataset.file=path;
  document.getElementById('lmUrl').textContent=path+(line?':'+line:'');
  document.getElementById('lmClose').focus();
  if (IMG_EXT.test(path)){ modalMode('lmImg'); document.getElementById('lmImg').src=fileUrl(path); return; }
  modalMode('lmCode');
  const box=document.getElementById('lmCode'); box.innerHTML=skelCode(18);
  let r; try{ r=await fetch(fileUrl(path),{cache:'no-store'}); }catch(e){ r=null; }
  if (!r || !r.ok){
    const why={403:'This file is blocked (outside your home folder or looks like a secret).',404:'File not found. It may have moved or been deleted.',413:'File is larger than 5 MB.'}[r&&r.status]||'Could not load the file. Is the viewer server running?';
    box.innerHTML='<div class="lmmsg">'+esc(why)+'<div class="lmpath">'+esc(path)+'</div></div>'; return;
  }
  const text=await r.text();
  const ext=(path.split('/').pop().split('.').pop()||'').toLowerCase(), lang=LANG_MAP[ext]||ext;
  const code=document.createElement('code');
  code.textContent=text;
  if (window.hljs && text.length<400000){
    try{ code.innerHTML = hljs.getLanguage(lang) ? hljs.highlight(text,{language:lang}).value : hljs.highlightAuto(text.slice(0,200000)).value; }catch(e){}
  }
  code.className='hljs';
  const lines=text.split('\n'), n=lines.length;
  // edits Claude made to this file in the session you are viewing
  const edits=editsFor(path), added=new Set();
  edits.forEach(ed=>ed.added.forEach(l=>added.add(l)));
  const marked=[]; if (added.size) lines.forEach((l,i)=>{ const t=l.trim(); if (t.length>=3 && added.has(t)) marked.push(i); });
  let gut=''; const ms=new Set(marked); for(let i=1;i<=n;i++) gut+=(ms.has(i-1)?'<span class="ga">'+i+'</span>':i)+'\n';
  const tabs = edits.length ? '<div class="lmtabs"><button class="on" data-t="file">File</button><button data-t="chg">Changes <span class="cnt">'+edits.length+'</span></button>'
    +'<span class="lmnote">'+(marked.length?marked.length+' changed line'+(marked.length>1?'s':'')+' marked green':'Edited in this session')+'</span></div>' : '';
  box.innerHTML=tabs+'<div class="lmfile"><pre class="gut">'+gut+'</pre><pre class="src"></pre></div><div class="lmchg" hidden></div>';
  box.querySelector('.src').appendChild(code);
  const fileEl=box.querySelector('.lmfile');
  marked.slice(0,3000).forEach(i=>{ const d=document.createElement('div'); d.className='lmadd'; d.style.top='calc('+i+' * var(--lh) + 12px)'; fileEl.appendChild(d); });
  if (edits.length){
    const chg=box.querySelector('.lmchg');
    box.querySelectorAll('.lmtabs button').forEach(b=>b.onclick=()=>{
      box.querySelectorAll('.lmtabs button').forEach(x=>x.classList.toggle('on',x===b));
      const showChg=b.dataset.t==='chg'; fileEl.hidden=showChg; chg.hidden=!showChg;
      if (showChg && !chg.childElementCount) edits.slice().reverse().forEach(ed=>{
        const card=document.createElement('div'); card.className='chgcard';
        card.innerHTML='<div class="chghead">'+badge(ed.name==='Write'?'write':'edit', ed.name==='Write'?'fplus':'pen', ed.name==='Write'?'Write':'Edit')
          +'<span class="time">'+fmtTime(ed.ts)+'</span>'+(ed.add||ed.del?'<span class="x"><span class="a">+'+ed.add+'</span> <span class="d">−'+ed.del+'</span></span>':'')
          +(ed.lines?'<span class="x">'+ed.lines+' lines</span>':'')+'</div>';
        card.appendChild(renderMd(ed.body, 'chg:'+ed.i, ed.name==='Write'?1:2)); chg.appendChild(card);
      });
      box.scrollTop=0;
    });
    if (!line && marked.length) line=marked[0]+1;     // jump to the first change
  }
  if (line){
    const hl=document.createElement('div'); hl.className='lmhl'; hl.style.top='calc('+(line-1)+' * var(--lh) + 12px)';
    fileEl.appendChild(hl);
    requestAnimationFrame(()=>{ box.scrollTop=Math.max(0, hl.offsetTop - box.clientHeight/3); });
  } else box.scrollTop=0;
}
function closeModal(){ const m=document.getElementById('lmodal'); m.classList.remove('show'); document.getElementById('lmFrame').src='about:blank'; document.getElementById('lmImg').removeAttribute('src'); }
function initModal(){
  document.getElementById('out').addEventListener('click', e=>{
    const f=e.target.closest('[data-file]');
    if (f){ e.preventDefault(); e.stopPropagation();
      if (e.shiftKey||e.metaKey||e.ctrlKey) openWindow(fileUrl(f.dataset.file.replace(/:\d+(:\d+)?$/,''))); else openFile(f.dataset.file); return; }
    const a=e.target.closest('a[href]'); if (!a) return;
    let url=a.getAttribute('href');
    if (/^file:\/\//i.test(url)){ e.preventDefault(); e.stopPropagation(); openFile(decodeURI(url.replace(/^file:\/\//i,''))); return; }
    if (!/^https?:/i.test(a.href)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.shiftKey || e.metaKey || e.ctrlKey) openWindow(a.href); else openModal(a.href);
  }, true);
  // agent "Open" buttons inside summaries
  document.getElementById('turns').addEventListener('click', e=>{
    const b=e.target.closest('[data-agent]'); if (!b) return;
    e.preventDefault(); e.stopPropagation(); setView(current+'.agent-'+b.dataset.agent);
  }, true);
  const m=document.getElementById('lmodal');
  m.addEventListener('click', e=>{ if (e.target===m) closeModal(); });
  document.getElementById('lmClose').onclick=closeModal;
  document.getElementById('lmWin').onclick=()=>{ openWindow(m.dataset.url); closeModal(); };
  document.getElementById('lmCopy').onclick=()=>{
    navigator.clipboard.writeText(m.dataset.file || m.dataset.url);
    const b=document.getElementById('lmCopy'); b.textContent='✓ Copied'; setTimeout(()=>b.textContent='Copy',1400);
  };
}
