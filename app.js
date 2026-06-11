/* FELT app — touch-first. Tap a card to open two wheels (rank + suit); drag each
   wheel up/down to set. Pot/call steppers feed pot-odds. Nothing leaves the device. */
(function(){
const G=window.GINIQ;
const RANKS=['A','K','Q','J','T','9','8','7','6','5','4','3','2'];      // high -> low
const SUITS=[['s','\u2660',false],['h','\u2665',true],['d','\u2666',true],['c','\u2663',false]];

const DEF=()=>({h:[{r:1,s:1},{r:1,s:2}],                                 // K hearts, K diamonds
  board:[{r:-1,s:0},{r:-1,s:0},{r:-1,s:0},{r:-1,s:0},{r:-1,s:0}],
  pos:'CO',bbs:30,pot:0,call:0,spot:'open',vstyle:'Balanced',vpos:'BTN',players:2,read:'auto',
  mode:'cash',left:42,rank:21,paid:27,avg:30,big:80,short:8});
let S=DEF();

let pick=null; // {kind,i,allowEmpty,r,s} while picker open

/* soft, decent click — a low muted sine "tock", quiet and short. */
let _actx=null;
function click(){
  try{
    _actx=_actx||new (window.AudioContext||window.webkitAudioContext)();
    if(_actx.state==='suspended')_actx.resume();
    const t=_actx.currentTime;
    const o=_actx.createOscillator(), g=_actx.createGain(), lp=_actx.createBiquadFilter();
    lp.type='lowpass'; lp.frequency.setValueAtTime(900,t);
    o.type='sine'; o.frequency.setValueAtTime(230,t); o.frequency.exponentialRampToValueAtTime(150,t+0.05);
    g.gain.setValueAtTime(0.0001,t);
    g.gain.exponentialRampToValueAtTime(0.06,t+0.008);   // gentle attack
    g.gain.exponentialRampToValueAtTime(0.0001,t+0.12);  // soft decay
    o.connect(lp); lp.connect(g); g.connect(_actx.destination);
    o.start(t); o.stop(t+0.13);
  }catch(e){}
}

/* ---------- state accessors: ALWAYS read/write the live S object by index ---------- */
function cardRef(kind,i){return kind==='h'?S.h[i]:S.board[i];}


/* ---------- closed card face ---------- */
function paintFace(el,st){
  el.classList.toggle('empty',st.r<0);
  el.classList.toggle('red',st.r>=0&&SUITS[st.s][2]);
  if(st.r<0){el.innerHTML=`<div class="face"><div class="fr">+</div></div>`;return;}
  const rank=RANKS[st.r],suit=SUITS[st.s][1];
  el.innerHTML=`<div class="corner tl">${rank}${suit}</div><div class="face"><div class="fr">${rank}</div><div class="fs">${suit}</div></div>`;
}

/* ---------- glass picker modal (group-based: edit all cards of a kind together) ---------- */
/* pick = { kind:'h'|'b', allowEmpty, slots:[{r,s}], active } — slots is a WORKING COPY;
   committed back into S only on Done. */
function openPicker(kind, startI){
  const allowEmpty = (kind==='b');
  const arr = kind==='h' ? S.h : S.board;
  pick = { kind, allowEmpty, active: startI||0,
           slots: arr.map(c=>({r:c.r, s:c.r<0?0:c.s, suitSet:c.r>=0})) };
  document.getElementById('picktitle').textContent = kind==='h' ? 'Your hand' : 'Board cards';
  renderPicker();
  document.getElementById('pickwrap').classList.add('show');
  click();
}
function closePicker(){document.getElementById('pickwrap').classList.remove('show');pick=null;}

/* cards used by OTHER slots in the working copy + the OTHER group in S (live) */
function usedInPicker(exceptIdx){
  const set=new Set();
  pick.slots.forEach((c,idx)=>{ if(idx!==exceptIdx && c.r>=0) set.add(RANKS[c.r]+SUITS[c.s][0]); });
  const other = pick.kind==='h' ? S.board : S.h;   // the group NOT being edited stays fixed
  other.forEach(c=>{ if(c.r>=0) set.add(RANKS[c.r]+SUITS[c.s][0]); });
  return set;
}

function renderPicker(){
  const cap = pick.kind==='h' ? ['1st','2nd'] : ['flop','flop','flop','turn','river'];
  const act = pick.slots[pick.active];
  const used = usedInPicker(pick.active);
  // ---- card row (tap a card to make it active) ----
  const row=document.getElementById('pvrow');
  row.innerHTML=pick.slots.map((c,idx)=>{
    const empty=c.r<0, red=!empty&&SUITS[c.s][2];
    const inner = empty ? `<div class="pr">+</div>` : `<div class="pr">${RANKS[c.r]}</div><div class="ps">${SUITS[c.s][1]}</div>`;
    return `<div class="pvcard ${idx===pick.active?'active':''} ${empty?'empty':''} ${red?'red':''}" data-i="${idx}">${inner}<span class="pvcap">${cap[idx]||''}</span></div>`;
  }).join('');
  row.querySelectorAll('.pvcard').forEach(b=>b.onclick=()=>{pick.active=+b.dataset.i;click();renderPicker();});
  // ---- rank grid (A..2). rank dead only if ALL 4 suits used by others ----
  const rg=document.getElementById('rankgrid');
  rg.innerHTML=RANKS.map((r,ri)=>{
    const allUsed=SUITS.every(s=>used.has(r+s[0]));
    return `<button class="chip ${act.r===ri?'on':''} ${allUsed?'dead':''}" data-r="${ri}">${r}</button>`;
  }).join('');
  rg.querySelectorAll('.chip').forEach(b=>b.onclick=()=>{
    act.r=+b.dataset.r;
    if(used.has(RANKS[act.r]+SUITS[act.s][0])){const free=SUITS.findIndex(s=>!used.has(RANKS[act.r]+s[0]));if(free>=0)act.s=free;}
    click();
    renderPicker();            // picking a rank does NOT advance — user still needs to choose a suit
  });
  // ---- suit row — grey suits already used for the chosen rank ----
  const sr=document.getElementById('suitrow');
  sr.innerHTML=SUITS.map((s,si)=>{
    const dead=act.r>=0 && used.has(RANKS[act.r]+s[0]);
    return `<button class="schip ${s[2]?'red':''} ${act.r>=0&&act.suitSet&&act.s===si?'on':''} ${dead?'dead':''}" data-s="${si}">${s[1]}</button>`;
  }).join('');
  sr.querySelectorAll('.schip').forEach(b=>b.onclick=()=>{
    if(act.r<0)act.r=1; act.s=+b.dataset.s; act.suitSet=true; click();
    advanceActive();           // advance only now that BOTH rank and suit are set
    renderPicker();
  });
  // Clear button: clears the ACTIVE slot (board only)
  document.getElementById('pickclear').style.display=pick.allowEmpty?'':'none';
  // position row — only for the hero picker; lets the user set their position here too
  const pw=document.getElementById('pickposwrap');
  if(pw){
    if(pick.kind==='h'){
      pw.style.display='';
      const pr=document.getElementById('pickpos');
      pr.innerHTML=POSNS.map(p=>`<button class="poschip ${S.pos===p?'on':''}" data-p="${p}">${p}</button>`).join('');
      pr.querySelectorAll('.poschip').forEach(b=>b.onclick=()=>{
        S.pos=b.dataset.p;
        updatePosLabel();
        click();renderPicker();
      });
    } else pw.style.display='none';
  }
}
/* after both rank+suit are set on the active slot, jump to the next unset slot (if any) */
function advanceActive(){
  const a=pick.slots[pick.active];
  if(a.r<0 || !a.suitSet)return;                    // need BOTH rank and an explicit suit
  const next=pick.slots.findIndex((c,idx)=>idx>pick.active && c.r<0);
  if(next>=0)pick.active=next;
}

function commitPicker(){
  if(!pick)return;
  const arr = pick.kind==='h' ? S.h : S.board;
  pick.slots.forEach((c,idx)=>{ arr[idx].r=c.r; arr[idx].s=c.r<0?0:c.s; });
  // repaint all faces of this group
  if(pick.kind==='h'){ paintFace(document.getElementById('h0'),S.h[0]); paintFace(document.getElementById('h1'),S.h[1]); }
  else { for(let i=0;i<5;i++)paintFace(document.getElementById('b'+i),S.board[i]); }
  click();closePicker();
  updateHandTag();
}
/* live strength tag next to hero cards (preflop quick-tag; hidden until both cards set) */
function updateHandTag(){
  const el=document.getElementById('htag');if(!el)return;
  const c0=cardStr(S.h[0]),c1=cardStr(S.h[1]);
  if(!c0||!c1){el.className='htag empty';el.innerHTML='';return;}
  const board=S.board.map(cardStr).filter(Boolean);
  let tag;
  if(board.length>=3){ // postflop quick equity-free tag would be misleading; use made-hand category
    const desc=G.handRankDesc(G.parseCards(c0+' '+c1),G.parseCards(board.join(' ')));
    el.className='htag';el.innerHTML=`<span class="tt" style="color:var(--mut)">${desc}</span><span class="ts">tap Analyze for equity</span>`;
    return;
  } else {
    tag=G.quickTag(c0+' '+c1);
  }
  if(!tag){el.className='htag empty';return;}
  el.className='htag '+tag.t.toLowerCase();
  el.innerHTML=`<span class="tt">${tag.t}</span><span class="ts">${tag.sub}</span>`;
}

/* ---------- bind a card element by index (clone-replace to drop stale listeners) ---------- */
function bindCard(id,kind,i,allowEmpty){
  let el=document.getElementById(id);
  if(!el)return null;
  if(el.parentNode){
    const fresh=el.cloneNode(false);
    el.parentNode.replaceChild(fresh,el);
    el=fresh;
  }
  paintFace(el,cardRef(kind,i));
  el.addEventListener('click',()=>openPicker(kind,i));
  return el;
}

/* ---------- segmented selectors ---------- */
function buildSeg(id,options,current,onPick){
  const el=document.getElementById(id);
  el.innerHTML=options.map(o=>{const v=Array.isArray(o)?o[0]:o,l=Array.isArray(o)?o[1]:o;
    return `<button data-v="${v}" class="${v===current?'on':''}">${l}</button>`;}).join('');
  el.querySelectorAll('button').forEach(b=>b.onclick=()=>{
    el.querySelectorAll('button').forEach(x=>x.classList.remove('on'));
    b.classList.add('on');click();onPick(b.dataset.v);});
}

/* ---------- numeric steppers ---------- */
function bindSteppers(){
  const lim={bbs:[1,500],pot:[0,2000],call:[0,2000],left:[2,2000],rank:[1,2000],paid:[0,2000]};
  const setv=(k,val)=>{const[mn,mx]=lim[k];S[k]=Math.max(mn,Math.min(mx,val));document.getElementById('v-'+k).textContent=S[k];click();};
  document.querySelectorAll('.stepper button').forEach(b=>{
    const k=b.dataset.k,d=+b.dataset.d;
    let t=null;
    const tick=()=>setv(k,S[k]+d*(k==='bbs'?1:1));
    b.addEventListener('click',tick);
    b.addEventListener('pointerdown',()=>{t=setInterval(()=>setv(k,S[k]+d*5),170);});
    ['pointerup','pointerleave','pointercancel'].forEach(ev=>b.addEventListener(ev,()=>{if(t){clearInterval(t);t=null;}}));
  });
}

/* ---------- init ---------- */
function init(){
  bindCard('h0','h',0,false);
  bindCard('h1','h',1,false);
  const boardEl=document.getElementById('board');
  const caps=['','Flop','','Turn','River'];   // single 'Flop' label centered under the 3 flop slots
  boardEl.innerHTML=caps.map((c,i)=>`<div class="bcell"><div class="card" id="b${i}"></div><div class="bcap">${c}</div></div>`).join('');
  for(let i=0;i<5;i++)bindCard('b'+i,'b',i,true);
  buildSelectors();
  bindSteppers();
  bindTourneySteppers();
  document.getElementById('analyze').onclick=analyze;
  // picker modal buttons
  document.getElementById('pickdone').onclick=commitPicker;
  document.getElementById('pickclear').onclick=()=>{ if(!pick)return; pick.slots[pick.active].r=-1; pick.slots[pick.active].s=0; click(); renderPicker(); };
  document.getElementById('pickreset').onclick=()=>{
    // Reset = clear ALL cards (hand + board), nothing else
    S.h=[{r:-1,s:0},{r:-1,s:0}];
    S.board=[{r:-1,s:0},{r:-1,s:0},{r:-1,s:0},{r:-1,s:0},{r:-1,s:0}];
    if(pick)pick.slots=(pick.kind==='h'?S.h:S.board).map(c=>({r:c.r,s:c.r<0?0:c.s}));
    if(pick)pick.active=0;
    paintFace(document.getElementById('h0'),S.h[0]);paintFace(document.getElementById('h1'),S.h[1]);
    for(let i=0;i<5;i++)paintFace(document.getElementById('b'+i),S.board[i]);
    updateHandTag();click();renderPicker();
  };
  document.getElementById('pickscrim').onclick=()=>{commitPicker();}; // tap glass behind = accept
  // tournament modal
  document.getElementById('tbtn').onclick=openTourney;
  document.getElementById('tdone').onclick=closeTourney;
  document.getElementById('tscrim').onclick=closeTourney;
  // Abby tournament coach
  document.getElementById('abbybtn').onclick=openAbby;
  document.getElementById('abbydone').onclick=closeAbby;
  document.getElementById('abbyscrim').onclick=closeAbby;
  // tagline auto-hide; tap logo to toggle it back
  const sub=document.getElementById('sub');
  setTimeout(()=>sub.classList.add('hide'),3200);
  document.getElementById('logo').onclick=()=>{sub.classList.toggle('hide');click();};
  syncCallVisibility();
  updateHandTag();
}
function openTourney(){
  ['left','rank','paid','avg','big','short'].forEach(k=>{const e=document.getElementById('t-'+k);if(e)e.textContent=S[k];});
  document.getElementById('twrap').classList.add('show');click();
}
function closeTourney(){document.getElementById('twrap').classList.remove('show');updateTourneySummary();click();}
function bindTourneySteppers(){
  const lim={left:[2,5000],rank:[1,5000],paid:[0,5000],avg:[1,2000],big:[1,2000],short:[1,2000]};
  const setv=(k,val)=>{const[mn,mx]=lim[k];S[k]=Math.max(mn,Math.min(mx,val));const e=document.getElementById('t-'+k);if(e)e.textContent=S[k];};
  document.querySelectorAll('.tctl button').forEach(b=>{
    const k=b.dataset.tk,d=+b.dataset.d;
    let t=null, held=false;
    const startHold=()=>{
      held=false;
      // after 380ms of holding, begin repeating; first repeats step by 5, then ramp 10,11,12...
      let ticks=0;
      t=setTimeout(function rep(){
        held=true;
        const step = ticks===0 ? 5 : (9+ticks);   // 5, then 10,11,12,13...
        ticks++;
        setv(k,S[k]+d*step); click();
        t=setTimeout(rep, ticks<3?150:90);          // speed up as it ramps
      },380);
    };
    const endHold=()=>{ if(t){clearTimeout(t);t=null;} };
    b.addEventListener('click',()=>{ if(!held){ setv(k,S[k]+d); click(); } held=false; });
    b.addEventListener('pointerdown',startHold);
    ['pointerup','pointerleave','pointercancel'].forEach(ev=>b.addEventListener(ev,endHold));
  });
}

/* ---------- Abby: stateless tournament coach ----------
   Reads the CURRENT tournament inputs (stack, stage, ICM) via Koru's tournamentStage
   + a probe recommend, and turns them into a plain-language game-plan. No database yet. */
function openAbby(){
  document.getElementById('abby-body').innerHTML=buildAbby();
  document.getElementById('abbywrap').classList.add('show');click();
}
function closeAbby(){document.getElementById('abbywrap').classList.remove('show');click();}
function buildAbby(){
  const o={mode:'tournament',left:S.left,rank:S.rank,paid:S.paid,avg:S.avg,big:S.big,short:S.short};
  const stage=(G.tournamentStage?G.tournamentStage(o,S.bbs):null);
  let icm=null;
  try{const probe=G.recommend({cards:'Ah Kd',board:'',pos:S.pos,bbs:S.bbs,spot:'open',players:S.players,...o});icm=probe.icm;}catch(e){}
  if(!stage){
    return `<div class="abby-line">Switch the game to <b>Tournament</b> and set your stack, and I'll lay out how to play this stage.</div>`;
  }
  const fromMoney = (S.paid>0 && S.left>S.paid) ? S.left-S.paid : null;
  let h='';
  const greet = stage.depth==='desperate' ? "Okay, we're short — let's be decisive."
    : stage.depth==='deep' ? "We've got chips to work with. Let's use them well."
    : "Here's how I'd play this stage.";
  h+=`<div class="abby-line">${greet}</div>`;
  h+=`<div class="abby-chips">`
    +`<span class="abby-chip">${S.bbs} BB</span>`
    +`<span class="abby-chip">${stage.stage}</span>`
    +`<span class="abby-chip">${stage.depth}</span>`
    +(fromMoney!=null?`<span class="abby-chip">${fromMoney} from money</span>`:'')
    +(S.paid>0&&S.left<=S.paid?`<span class="abby-chip">in the money</span>`:'')
    +`</div>`;
  h+=`<div class="abby-sec act"><div class="ah">Your game-plan</div><div class="av">${stage.plan}</div></div>`;
  if(stage.why)h+=`<div class="abby-sec"><div class="ah">Why</div><div class="av">${stage.why}</div></div>`;
  if(icm&&icm.label){
    h+=`<div class="abby-sec warn"><div class="ah">${icm.label}</div><div class="av">${icm.note||''}</div></div>`;
  }
  const nudge = (stage.depth==='desperate'||stage.depth==='short')
    ? "Pick a hand and tap Analyze — I'll tell you if it's a jam at this depth."
    : stage.depth==='deep'
    ? "Set up the spot and Analyze — deep-stacked, your edge is postflop, so look for spots where you can outplay them."
    : "Set the spot and tap Analyze for the exact call/fold math with this stage factored in.";
  h+=`<div class="abby-line">${nudge}</div>`;
  return h;
}
const SPOTS=[['open','First to act'],['facing_raise','Facing a bet'],['facing_jam','Facing all-in']];
const POSNS=['UTG','MP','LJ','HJ','CO','BTN','SB','BB'];
function buildSelectors(){
  buildSeg('players',[[2,'Heads-up'],[3,'3-way'],[4,'4-way+']],S.players,v=>{S.players=+v;syncVillainPos();});
  buildSeg('spot',SPOTS,S.spot,v=>{S.spot=v;syncCallVisibility();});
  buildSeg('vstyle',['Unknown','Tight','Balanced','Loose','Maniac'],S.vstyle,v=>S.vstyle=v);
  buildSeg('vpos',POSNS,S.vpos,v=>S.vpos=v);
  buildSeg('vread',[['auto','Auto'],['light','Light'],['std','Standard'],['heavy','Heavy'],['nut','Nutted']],S.read,v=>{S.read=v;updateReadHint();});
  buildSeg('mode',[['cash','Cash'],['tournament','Tournament']],S.mode,v=>{S.mode=v;syncTourneyVisibility();});
  updateReadHint();
  syncTourneyVisibility();
  updatePosLabel();
  syncVillainPos();
}
function updatePosLabel(){const el=document.getElementById('poslabel');if(el)el.textContent=S.pos;}
// villain position only meaningful heads-up; hide it (and show a note) when 3+ way
function syncVillainPos(){
  const hu=S.players<=2;
  const seg=document.getElementById('vpos'), lab=document.getElementById('vpos-lab'), note=document.getElementById('vpos-note');
  if(seg)seg.style.display=hu?'':'none';
  if(lab)lab.style.display=hu?'':'none';
  if(note)note.style.display=hu?'none':'';
}
function syncTourneyVisibility(){
  const el=document.getElementById('tourney');
  if(el)el.style.display=S.mode==='tournament'?'':'none';
  updateTourneySummary();
}
function updateTourneySummary(){
  const el=document.getElementById('tbtn-sum');if(!el)return;
  el.textContent=`${S.rank}/${S.left} · ${S.paid} paid`;
}
// map the read control to an aggression level (0..1) for Koru's dynamic narrowing.
// 'auto' lets Koru derive it from the spot; the others override the villain's perceived strength.
const READ_AGGRO={light:0.12, std:0.40, heavy:0.66, nut:0.85};
function readAggro(){ return S.read==='auto' ? null : READ_AGGRO[S.read]; }
function updateReadHint(){
  const el=document.getElementById('readhint');if(!el)return;
  const txt={auto:'infer from the situation',light:'mostly bluffs / wide',std:'normal value-and-bluff mix',heavy:'value-weighted, few bluffs',nut:'almost entirely strong hands'};
  el.textContent='— '+(txt[S.read]||'');
}
// "To call" only matters when facing a bet
function syncCallVisibility(){
  const show=['facing_raise','facing_jam'].includes(S.spot);
  const el=document.getElementById('call-stepper');
  if(el)el.style.display=show?'':'none';
  if(!show){S.call=0;const v=document.getElementById('v-call');if(v)v.textContent='0';}
}
function reset(){
  // clear only the CARDS (hand + board) and set villain position back to default.
  // keep the user's stack / pot / to-call and the other selectors untouched.
  S.h=[{r:-1,s:0},{r:-1,s:0}];
  S.board=[{r:-1,s:0},{r:-1,s:0},{r:-1,s:0},{r:-1,s:0},{r:-1,s:0}];
  S.vpos='BTN';
  S.read='auto';
  bindCard('h0','h',0,false);
  bindCard('h1','h',1,false);
  for(let i=0;i<5;i++)bindCard('b'+i,'b',i,true);
  buildSeg('vpos',POSNS,S.vpos,v=>S.vpos=v);   // refresh just the villain-position selector
  buildSeg('vread',[['auto','Auto'],['light','Light'],['std','Standard'],['heavy','Heavy'],['nut','Nutted']],S.read,v=>{S.read=v;updateReadHint();});updateReadHint();
  document.getElementById('out').innerHTML=`<div class="placeholder">Set your hand and tap <b style="color:var(--blu)">Analyze</b> to see the play.</div>`;
  updateHandTag();
  click();
}
function toast(m){const t=document.getElementById('toast');t.textContent=m;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2600);}

function cardStr(st){return st.r<0?null:RANKS[st.r]+SUITS[st.s][0];}
function ocHTML(cards){return cards.map(c=>{const red=c[1]==='h'||c[1]==='d';return `<span class="oc ${red?'red':''}">${c[0]}${G.SUIT_SYM[c[1]]}</span>`;}).join('');}
function bigCards(str){return G.parseCards(str).map(c=>{const red=c[1]==='h'||c[1]==='d';return `<span class="oc ${red?'red':''}">${c[0]}${G.SUIT_SYM[c[1]]}</span>`;}).join(' ');}

function analyze(){

  const c0=cardStr(S.h[0]),c1=cardStr(S.h[1]);
  const board=S.board.map(cardStr).filter(Boolean);
  if(!c0||!c1){toast('Set both of your hole cards first.');click();return;}
  // Situation/To-call consistency: if you say you're facing a bet, you must enter the amount,
  // otherwise the label and the numbers disagree and the engine can't price the decision.
  if((S.spot==='facing_raise'||S.spot==='facing_jam') && (!S.call||S.call<=0)){
    toast(S.spot==='facing_jam'?'Enter the all-in amount in “To call”.':'Enter the bet you’re facing in “To call”.');click();return;
  }
  const all=[c0,c1,...board];
  const dup=all.find((c,i)=>all.indexOf(c)!==i);
  if(dup){toast('Duplicate card: '+dup[0]+G.SUIT_SYM[dup[1]]+' — each card must be unique.');click();return;}
  if(board.length===1||board.length===2){toast('A board needs 0 (preflop), 3 (flop), 4 (turn) or 5 (river) cards.');click();return;}
  const btn=document.getElementById('analyze');btn.disabled=true;
  const out=document.getElementById('out');
  out.innerHTML=`<div class="placeholder"><span class="spinner"></span>Running ${board.length>=3?'range-vs-range':'preflop'} analysis…</div>`;
  const o={cards:c0+' '+c1,pos:S.pos,bbs:S.bbs,pot:S.pot,call:S.call,spot:S.spot,
           board:board.join(' '),vstyle:S.vstyle,vpos:S.vpos,players:S.players};
  const ag=readAggro(); if(ag!=null)o.aggro=ag;
  if(S.mode==='tournament'){o.mode='tournament';o.left=S.left;o.rank=S.rank;o.paid=S.paid;o.avg=S.avg;o.big=S.big;o.short=S.short;}
  setTimeout(()=>{
    let r;try{r=G.recommend(o);}catch(e){out.innerHTML=`<div class="placeholder">Error: ${e.message}</div>`;btn.disabled=false;return;}
    const eq=r.eq!=null?r.eq:null, po=r.potOdds;
    click();

    // ----- GTO baseline vs Exploit: re-run against a balanced range w/ auto aggression -----
    let baseline=null;
    const userDeviates = (S.vstyle!=='Balanced') || (S.read!=='auto');
    if(userDeviates){
      const ob={...o, vstyle:'Balanced'}; delete ob.aggro;
      try{baseline=G.recommend(ob);}catch(e){baseline=null;}
    }
    const verbsDiffer = baseline && baseline.verb!==r.verb;

    // ----- premium recommendation card -----
    const conf=Math.round((r.confidence||0)*100);
    const edge=r.evEdge!=null?r.evEdge:(eq!=null?eq-0.5:null);
    const edgeStr=(r.evEdge!=null)?((r.evEdge>=0?'+':'')+Math.round(r.evEdge*100)+'%'):'—';
    let html=`<div class="rec ${r.cls}">
      <div class="rec-top"><div class="verb">${r.verb}</div>
        <div class="badges">
          <div class="badge"><span class="bk">Confidence</span><span class="bv">${conf}%</span></div>
          ${r.evEdge!=null?`<div class="badge"><span class="bk">EV edge</span><span class="bv ${r.evEdge>=0?'g':'r'}">${edgeStr}</span></div>`:''}
        </div>
      </div>
      <div class="why">${r.why}</div>`;

    // ----- ICM pressure badge (tournament only) -----
    if(r.icm && r.icm.label){
      html+=`<div class="icmnote"><span class="icmtag">${r.icm.label.toUpperCase()}</span> ${r.icm.note||''}</div>`;
    }

    // ----- GTO vs Exploit dual readout -----
    if(baseline){
      const expLabel = S.vstyle==='Balanced' ? 'Your read' : (S.vstyle+(S.read!=='auto'?' · '+S.read:''));
      if(verbsDiffer){
        html+=`<div class="dual">
          <div class="dcol gto"><div class="dh">GTO baseline</div><div class="dv">${baseline.verb}</div><div class="dsub">vs a balanced range</div></div>
          <div class="dcol exp"><div class="dh">Exploit · ${expLabel}</div><div class="dv">${r.verb}</div><div class="dsub">given your read</div></div>
        </div>
        <div class="dnote">Your read deviates from the GTO baseline here — the exploit line is only right if your read is right.</div>`;
      } else {
        html+=`<div class="dnote ok">GTO baseline and your read agree: <b>${r.verb}</b>.</div>`;
      }
    }

    // key metrics grid
    const m=[];
    if(r.mode==='postflop'){
      m.push(['Equity',G.pct(r.eq),'']);
      if(po!=null)m.push(['Pot odds (need)',G.pct(po),'']);
      m.push(['Your hand',r.ranking,'']);
      if(r.outs&&r.outs.n)m.push(['Outs',r.outs.n+' \u00b7 '+G.pct(r.outs.hitPct),'']);
      if(r.texture)m.push(['Board',r.texture.label,'']);
      m.push(['Villain range','top '+G.pct(r.vfrac),'']);
      if(r.derived&&r.derived.spr!=null)m.push(['SPR',r.derived.spr+(r.derived.committed?' · committed':''),r.derived.committed?'amber':'']);
      if(r.players>2)m.push(['Players',r.players+'-way','']);
    }else{
      m.push(['Hand strength','top '+G.pct(r.hp),'']);
      m.push(['Chen score',r.sc+'/20','']);
      if(po!=null)m.push(['Pot odds (need)',G.pct(po),'']);
    }
    html+=`<div class="metrics">`+m.map(x=>`<div class="metric"><div class="k">${x[0]}</div><div class="v ${x[2]}">${x[1]}</div></div>`).join('')+`</div>`;
    // derived insights: the next layer of thinking
    if(r.derived){
      const ins=[];
      const d=r.derived;
      if(d.betSize)ins.push(['Bet sizing','Bet '+d.betSize+' — '+d.betSizeWhy,'blu']);
      if(d.aggroMode)ins.push(['Line',(d.aggroMode.charAt(0).toUpperCase()+d.aggroMode.slice(1))+' — '+d.aggroModeWhy,d.aggroMode.indexOf('aggressive')===0?'grn':'amber']);
      if(d.sprNote)ins.push(['SPR',d.sprNote,d.committed?'amber':'blu']);
      if(d.impliedNote)ins.push(['Implied odds',d.impliedNote,'blu']);
      if(d.foldEqNote)ins.push(['Fold equity',d.foldEqNote,d.semiBluff?'grn':'amber']);
      if(d.mdfNote)ins.push(['MDF',d.mdfNote,'blu']);
      if(ins.length){
        html+=`<div class="insights">`+ins.map(x=>`<div class="insight ${x[2]}"><div class="ih">${x[0]}</div><div class="iv">${x[1]}</div></div>`).join('')+`</div>`;
      }
    }
    // exploit deviation (#1): GTO baseline vs read-based adjustment
    if(r.deviation){
      html+=`<div class="insights"><div class="insight pur"><div class="ih">Exploit · vs ${r.deviation.style}</div><div class="iv"><b>${r.deviation.to}.</b> ${r.deviation.why}</div></div></div>`;
    }
    // decision process (#4): teachable 4-step framework
    if(r.process&&r.process.length){
      html+=`<div class="process"><div class="ph">How to think about it</div>`+
        r.process.map(s=>`<div class="pstep"><div class="pq">${s.q}</div><div class="pa">${s.a}</div></div>`).join('')+`</div>`;
    }
    // refresh the hero tag with the analyzed (equity-based) tag
    if(r.tag){const te=document.getElementById('htag');if(te){te.className='htag '+r.tag.t.toLowerCase();te.innerHTML=`<span class="tt">${r.tag.t}</span><span class="ts">${r.tag.sub}</span>`;}}

    // equity bar with pot-odds marker
    if(eq!=null){
      html+=`<div class="barwrap"><i style="width:${Math.round(eq*100)}%"></i>${po!=null?`<span class="po" style="left:${Math.round(po*100)}%"></span>`:''}</div>`;
      html+=`<div class="conf">${r.n?`\u00b1${Math.round((r.conf[1]-r.conf[0])/2*100)}% (95% CI, ${r.n} sims)`:'preflop chart'}${po!=null?` \u00b7 vertical mark = price you need (${G.pct(po)})`:''}</div>`;
    }
    // ----- board threats: what better hands could beat you -----
    if(r.mode==='postflop' && r.threats && r.threats.threats && r.threats.threats.length){
      html+=`<div class="threats"><div class="th-h">What you have &amp; what beats it</div>`;
      html+=`<div class="th-made">${r.threats.heroName}${r.ranking&&r.ranking!==r.threats.heroName?` — ${r.ranking}`:''}</div>`;
      html+=r.threats.threats.map(t=>`<div class="th-item"><span class="th-dot ${t.sev}"></span><span>${t.txt}</span></div>`).join('');
      html+=`</div>`;
    }
    html+=`</div>`; // close rec

    // ----- detail drawer -----
    html+=`<details class="drawer"><summary>Detail breakdown</summary><div class="drawer-body">`;
    if(r.mode==='postflop'){
      // equity breakdown
      html+=`<div class="dsec"><div class="dlab">Equity breakdown</div>
        <div class="wtl"><span class="w">Win ${G.pct(r.win)}</span><span class="t">Tie ${G.pct(r.tie)}</span><span class="l">Lose ${G.pct(r.lose)}</span></div>
        <div class="wtlbar"><i style="width:${Math.round(r.win*100)}%" class="bw"></i><i style="width:${Math.round(r.tie*100)}%" class="bt"></i><i style="width:${Math.round(r.lose*100)}%" class="bl"></i></div></div>`;
      // pot odds breakdown
      if(po!=null){
        const ahead=eq>=po;
        html+=`<div class="dsec"><div class="dlab">Pot odds</div>
          <div class="prow"><span>Need</span><b>${G.pct(po)}</b></div>
          <div class="prow"><span>Have</span><b>${G.pct(eq)}</b></div>
          <div class="prow ${ahead?'g':'r'}"><span>Edge</span><b>${(eq-po>=0?'+':'')}${Math.round((eq-po)*100)}%</b></div></div>`;
      }
      // outs
      if(r.outs&&r.outs.cards.length)
        html+=`<div class="dsec"><div class="dlab">Clean outs (${r.outs.n})</div><div>${ocHTML(r.outs.cards)}</div></div>`;
    }
    // range list
    if(r.rangeTop&&r.rangeTop.length){
      const list=r.rangeTop.slice(0,28);
      html+=`<div class="dsec"><div class="dlab">Villain range \u00b7 top ${G.pct(r.vfrac||r.rangeTop.length/169)}</div>
        <div class="rngwrap">${list.map(k=>`<span class="rk">${k}</span>`).join('')}${r.rangeTop.length>28?`<span class="rk more">+${r.rangeTop.length-28}</span>`:''}</div></div>`;
    }
    html+=`</div></details>`;

    // ----- scrollable summary -----
    let summ=`<div class="summary">`;
    const row=(k,v,cls)=>`<div class="row"><span class="k">${k}</span><span class="val ${cls||''}">${v}</span></div>`;
    summ+=row('Hand',bigCards(c0+' '+c1));
    if(board.length)summ+=row('Board',bigCards(board.join(' ')));
    summ+=row('Position',S.pos+(r.players>2?` \u00b7 ${r.players}-way`:''));
    summ+=row('Situation',{open:'First to act',facing_raise:'Facing a bet',facing_jam:'Facing an all-in'}[S.spot]);
    summ+=row('Stack',S.bbs+' BB');
    summ+=row('Pot',S.pot+' BB');
    if(po!=null)summ+=row('To call',S.call+' BB');
    if(eq!=null)summ+=row('Equity',G.pct(eq));
    if(po!=null){
      summ+=row('Pot odds',G.pct(po));
      if(eq!=null){   // only compare when we actually have an equity number
        const ahead=eq>=po;
        summ+=row('Equity vs pot odds', ahead?`${G.pct(eq)} \u2265 ${G.pct(po)} \u00b7 +EV`:`${G.pct(eq)} < ${G.pct(po)} \u00b7 \u2212EV`, ahead?'g':'r');
      }
    }
    summ+=`</div>`;
    out.innerHTML=html+summ;
    btn.disabled=false;
    // bring the recommendation into view (it's below the inputs / under the fixed go-bar)
    requestAnimationFrame(()=>{
      const rec=out.querySelector('.rec')||out;
      try{rec.scrollIntoView({behavior:'smooth',block:'start'});}catch(e){rec.scrollIntoView();}
    });
  },45);
}

if(document.readyState!=='loading')init();else document.addEventListener('DOMContentLoaded',init);
})();
