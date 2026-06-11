/* ===== Koru core engine — single source of truth for recommendations =====
   Range construction, multiway equity, board texture, blockers, EV, confidence,
   exact outs. Self-contained IIFE; exposes window.KORU. No DOM, no globals leak. */
(function(){
'use strict';
/* FELT engine — 100% local. Range-aware Monte Carlo equity, exact outs,
   GTO-based preflop range charts, and a calibrated recommendation.
   No network, no GTO solver claim: this is equity-vs-range + charts + heuristics. */

const RANKS="23456789TJQKA";
const RV={}; for(let i=0;i<RANKS.length;i++)RV[RANKS[i]]=i+2;
const SUITS="cdhs";
const SUIT_SYM={c:'♣',d:'♦',h:'♥',s:'♠'};

function deck(){const d=[];for(const r of RANKS)for(const s of SUITS)d.push(r+s);return d;}
function parseCards(s){return (s.match(/[2-9TJQKA][cdhs]/g)||[]);}
function combos(a,k){const r=[];(function go(s,acc){if(acc.length===k){r.push(acc.slice());return;}for(let i=s;i<a.length;i++){acc.push(a[i]);go(i+1,acc);acc.pop();}})(0,[]);return r;}

function score5(cs){
  const vals=cs.map(c=>RV[c[0]]).sort((a,b)=>b-a);
  const suits=cs.map(c=>c[1]);
  const flush=new Set(suits).size===1;
  const uniq=[...new Set(vals)].sort((a,b)=>b-a);
  let st=false,sh=0;
  for(let i=0;i<=uniq.length-5;i++){if(uniq[i]-uniq[i+4]===4){st=true;sh=uniq[i];break;}}
  if([14,5,4,3,2].every(v=>vals.includes(v))){st=true;sh=5;}
  const cnt={};vals.forEach(v=>cnt[v]=(cnt[v]||0)+1);
  const ent=Object.entries(cnt).map(([v,c])=>[+v,c]).sort((a,b)=>b[1]-a[1]||b[0]-a[0]);
  const counts=ent.map(e=>e[1]);const kick=ent.map(e=>e[0]);
  if(st&&flush)return[8,sh];
  if(counts[0]===4)return[7,kick[0],kick[1]];
  if(counts[0]===3&&counts[1]>=2)return[6,kick[0],kick[1]];
  if(flush)return[5,...vals];
  if(st)return[4,sh];
  if(counts[0]===3)return[3,...kick];
  if(counts[0]===2&&counts[1]===2)return[2,...kick];
  if(counts[0]===2)return[1,...kick];
  return[0,...vals];
}
function cmp(a,b){for(let i=0;i<Math.max(a.length,b.length);i++){const x=a[i]||0,y=b[i]||0;if(x!==y)return x-y;}return 0;}
function best7(cs){let b=null;for(const c of combos(cs,5)){const s=score5(c);if(!b||cmp(s,b)>0)b=s;}return b;}

const HAND_NAMES=['High card','One pair','Two pair','Three of a kind','Straight','Flush','Full house','Four of a kind','Straight flush'];
function rankName(v){return ({14:'Ace',13:'King',12:'Queen',11:'Jack',10:'Ten',9:'Nine',8:'Eight',7:'Seven',6:'Six',5:'Five',4:'Four',3:'Three',2:'Two'})[v]||v;}
function rankPlural(v){const n=rankName(v);return n==='Six'?'Sixes':n+'s';}

/* ---- preflop hand class & percentile (combo-weighted) ---- */
function preflopScore(cards){
  let r1=RV[cards[0][0]],r2=RV[cards[1][0]];if(r1<r2)[r1,r2]=[r2,r1];
  const suited=cards[0][1]===cards[1][1];const pair=r1===r2;
  let base=({14:10,13:8,12:7,11:6}[r1])||r1/2;let sc=base;
  // pairs: even small pairs are inherently playable (set value). Floor at ~9 for 22,
  // scaling up to big pairs, so no pocket pair ranks below offsuit trash.
  if(pair)sc=Math.max(9, 8 + r1*0.9);
  if(suited)sc+=2;
  const gap=r1-r2;
  if(!pair){if(gap===1)sc+=1;else if(gap===2)sc-=1;else if(gap===3)sc-=2;else if(gap>=4)sc-=4;}
  if(!pair&&r1<12&&gap<=1)sc+=1;
  return Math.round(sc*10)/10;
}
const _PCTL=(function(){
  const classes=[];
  for(let i=0;i<13;i++)for(let j=0;j<13;j++){
    const hi=RANKS[12-Math.min(i,j)], lo=RANKS[12-Math.max(i,j)];
    if(i<j) classes.push({score:preflopScore([hi+'s',lo+'s']), w:4, key:hi+lo+'s'});
    else if(i>j) classes.push({score:preflopScore([hi+'s',lo+'h']), w:12, key:hi+lo+'o'});
    else classes.push({score:preflopScore([hi+'s',hi+'h']), w:6, key:hi+hi});
  }
  classes.sort((a,b)=>b.score-a.score);
  const total=classes.reduce((s,c)=>s+c.w,0);
  let cum=0;const map={};
  for(const c of classes){cum+=c.w;map[c.key]=cum/total;}
  return {map};
})();
function handKey(c){
  let r1=RV[c[0][0]], r2=RV[c[1][0]];
  const hi=r1>=r2?c[0][0]:c[1][0], lo=r1>=r2?c[1][0]:c[0][0];
  if(c[0][0]===c[1][0])return c[0][0]+c[0][0];
  return hi+lo+(c[0][1]===c[1][1]?'s':'o');
}
function handPct(c){const k=handKey(c);return _PCTL.map[k]!==undefined?_PCTL.map[k]:Math.max(0.01,Math.min(1,1-(preflopScore(c)/20)));}

/* ---- villain range model: style × position -> fraction of hands played ---- */
const VPOS_OPEN={UTG:0.12,MP:0.16,LJ:0.18,HJ:0.22,CO:0.28,BTN:0.42,SB:0.36,BB:0.50};
const VSTYLE_MULT={Tight:0.7,Balanced:1.0,Loose:1.45,Maniac:1.9};
function villainRangeFrac(vpos,vstyle){
  let base=VPOS_OPEN[vpos]!==undefined?VPOS_OPEN[vpos]:0.25;
  base*=(VSTYLE_MULT[vstyle]!==undefined?VSTYLE_MULT[vstyle]:1.0);
  return Math.max(0.04,Math.min(0.95,base));
}

/* ===================================================================
   REAL VILLAIN RANGE MODEL
   Build an explicit, strength-ordered list of all 169 starting-hand
   classes, then take the top fraction (by combo weight) that matches a
   villain's VPIP — shaped by position. Equity is evaluated against this
   actual range (sampled by combos), not a single "top N%" number.
   =================================================================== */

// canonical ordering of all 169 classes by a poker-sensible preflop strength
const HAND_CLASSES=(function(){
  const order="AKQJT98765432"; // high->low for key building
  const list=[];
  for(let i=0;i<13;i++)for(let j=0;j<13;j++){
    const hi=order[Math.min(i,j)], lo=order[Math.max(i,j)];
    if(i===j){ // pair
      list.push({key:hi+hi, type:'pair', combos:6, score:preflopScore([hi+'s',hi+'h'])});
    } else if(i<j){ // suited
      list.push({key:hi+lo+'s', type:'suited', combos:4, score:preflopScore([hi+'s',lo+'s'])});
    } else { // offsuit
      list.push({key:hi+lo+'o', type:'offsuit', combos:12, score:preflopScore([hi+'s',lo+'h'])});
    }
  }
  // de-dup (i<j and i>j produce each suited/offsuit once; pairs once) — already unique by key
  const seen={}, uniq=[];
  for(const h of list){if(!seen[h.key]){seen[h.key]=1;uniq.push(h);}}
  uniq.sort((a,b)=>b.score-a.score);
  return uniq;
})();
const TOTAL_COMBOS=HAND_CLASSES.reduce((s,h)=>s+h.combos,0); // 1326

// villain type -> approximate VPIP (fraction of all hands played)
const TYPE_VPIP={Unknown:0.24, Tight:0.17, Balanced:0.25, Loose:0.40, Maniac:0.55};
// position tightens/loosens the realized range a touch (earlier = tighter)
const POS_SHADE={UTG:0.78,MP:0.88,LJ:0.94,HJ:1.0,CO:1.12,BTN:1.35,SB:1.05,BB:1.30};

// Build the villain's range as a set of class keys + the combos covered.
// frac override (e.g. for "facing 3-bet" we can pass a tighter frac) optional.
function buildVillainRange(vpos, vtype, fracOverride){
  let vpip = TYPE_VPIP[vtype]!==undefined?TYPE_VPIP[vtype]:0.25;
  vpip *= (POS_SHADE[vpos]!==undefined?POS_SHADE[vpos]:1.0);
  if(fracOverride!=null) vpip=fracOverride;
  vpip=Math.max(0.03,Math.min(0.95,vpip));
  const target=vpip*TOTAL_COMBOS;
  const keys=new Set(); let acc=0;
  const top=[];
  for(const h of HAND_CLASSES){
    if(acc>=target)break;
    keys.add(h.key); top.push(h.key); acc+=h.combos;
  }
  return {keys, frac:acc/TOTAL_COMBOS, top, vpip};
}

// does a concrete 2-card combo belong to a range key-set?
function comboKey(a,b){
  let r1=RV[a[0]], r2=RV[b[0]];
  const hi=r1>=r2?a[0]:b[0], lo=r1>=r2?b[0]:a[0];
  if(a[0]===b[0])return a[0]+a[0];
  return hi+lo+(a[1]===b[1]?'s':'o');
}

/* ---- DYNAMIC RANGE NARROWING ----
   As a villain shows aggression postflop (bet, bet-bet, bet-bet-jam), their range
   tightens toward value. `aggro` in [0,1]: 0 = passive/checked (keep full range),
   higher = stronger betting line -> keep only the strongest fraction of combos.
   We keep the top (1-aggro*keepCut) of the CURRENT range's combos, by class strength.
   Bet sizing scales it further (bigger bet => more polarized/stronger). */
function narrowRange(base, aggro, sizing, board, hero){
  if(!aggro || aggro<=0) return base;
  const sizeBump = sizing!=null ? Math.max(0, Math.min(0.2, (sizing-0.5)*0.3)) : 0;
  const keepFrac = Math.max(0.18, 1 - (aggro*0.62 + sizeBump));
  const baseCombos = HAND_CLASSES.filter(h=>base.keys.has(h.key));
  const baseTotal = baseCombos.reduce((s,h)=>s+h.combos,0);
  const target = keepFrac*baseTotal;

  // BOARD-AWARE: a villain who keeps betting represents hands that CONNECT with THIS board,
  // not just the best preflop hands. Score each class by board connection when a board exists,
  // so we don't wrongly retain dead underpairs (e.g. QQ on an A-K-x board) as "top".
  let ordered;
  if(board && board.length>=3){
    const bvals=board.map(c=>RV[c[0]]);
    const bmax=Math.max(...bvals);
    const score=(h)=>{
      // representative ranks for the class
      const r1=RV[h.key[0]], r2=RV[h.key[1]]||r1;
      const pair=h.type==='pair';
      let s=0;
      if(pair){
        if(bvals.includes(r1)) s=100+r1;          // set — strongest
        else if(r1>bmax) s=70+r1;                 // overpair
        else s=20+r1;                             // underpair (weak on this board) — demoted
      } else {
        const hitTop = r1===bmax||r2===bmax;
        const hitsBoard = bvals.includes(r1)||bvals.includes(r2);
        if(bvals.includes(r1)&&bvals.includes(r2)) s=90+r1;   // two pair
        else if(hitTop) s=60+Math.max(r1,r2);                 // top pair (kicker matters)
        else if(hitsBoard) s=40+Math.max(r1,r2);              // middle/bottom pair
        else s=10+Math.max(r1,r2)/2;                          // unpaired overcards/air
      }
      return s;
    };
    ordered=baseCombos.slice().sort((a,b)=>score(b)-score(a));
  } else {
    ordered=baseCombos;   // preflop: keep preflop-rank order (already strongest-first)
  }

  const keys=new Set(); const top=[]; let acc=0;
  for(const h of ordered){
    if(acc>=target)break;
    keys.add(h.key); top.push(h.key); acc+=h.combos;
  }
  return {keys, frac:acc/TOTAL_COMBOS, top, vpip:base.vpip, narrowedFrom:base.frac, aggro};
}

/* Derive an aggression level [0,1] that drives villain range-narrowing.
   PRIORITY: an explicit o.aggro (the user's "read": Light/Standard/Heavy/Nutted) ALWAYS wins —
   it IS the line the user is describing, in any situation. When the read is Auto (o.aggro null),
   we infer aggression from what structurally happened: a bet faced (sized + street-escalated),
   an all-in, or — for an unopened "first to act" — table dynamics (position + players behind + ICM). */
function deriveAggro(o, board){
  if(o.aggro!=null) return Math.max(0,Math.min(1,+o.aggro));   // the read is the line — always counts
  const street = board.length>=5?3 : board.length===4?2 : board.length===3?1 : 0;
  const pot=+(o.pot||0), call=+(o.call||0);
  let a=0;
  if(o.spot==='facing_jam'){
    a=0.80;
  } else if(o.spot==='facing_raise'){
    // any bet/raise/3-bet/4-bet -> base, then ADD for sizing (a big re-raise = 3bet-like, narrower)
    a=0.30;
    if(pot>0 && call>0){
      const ratio=call/pot;                 // bet-to-pot proxy for sizing
      if(ratio>=0.9)a+=0.25;                // overbet / re-raise sizing => 3bet-tight
      else if(ratio>=0.6)a+=0.15;           // big bet
      else if(ratio>=0.4)a+=0.07;           // standard
    }
  }
  // later streets with continued pressure imply a narrower range
  if(a>0 && street>=2)a=Math.min(0.92,a+0.12*(street-1));
  return Math.max(0,Math.min(0.92,a));
}

/* ---- TOURNAMENT / ICM-STYLE PRESSURE (deeper model) ----
   Honest approximation (NOT a full ICM solve — that needs every stack + the payout table,
   but with field stacks we get much closer). Inputs on o:
     mode==='tournament', left, rank, paid (places paid),
     avg (average stack BB), big (chip leader BB), short (shortest stack BB).
   bbs = hero stack BB. Returns {prem, label, note, detail}. */
function tournamentPressure(o, bbs){
  if(o.mode!=='tournament') return {prem:0,label:null,note:null};
  const left=+o.left||0, rank=+o.rank||0, paid=+o.paid||0;
  const avg=+o.avg||0, big=+o.big||0, short=+o.short||0;
  if(left<2) return {prem:0,label:null,note:null};
  let prem=0; const bits=[];

  // 1) Pay-jump proximity (the core of ICM)
  let nearBubble=0;
  if(paid>0){
    if(left>paid){
      const fromMoney=left-paid;
      nearBubble=Math.max(0,1-fromMoney/Math.max(6,paid*0.5));
      prem+=0.14*nearBubble;
      if(nearBubble>0.12)bits.push(`${fromMoney} from the money`);
    } else {
      const laddered=Math.max(0,1-(left-1)/Math.max(3,paid*0.4));
      nearBubble=laddered;
      prem+=0.10*laddered;
      if(laddered>0.12)bits.push('climbing the pay ladder');
    }
  } else if(rank>0){
    const backHalf=Math.max(0,(rank/left)-0.5)*2;
    prem+=0.06*backHalf;
    if(backHalf>0.2)bits.push(`ranked ${rank}/${left}`);
  }

  // 2) Stack relative to the FIELD (needs avg). Below-average near a jump = more to protect.
  if(avg>0 && bbs){
    const ratio=bbs/avg;                              // <1 short of avg, >1 above
    if(ratio<0.75){ prem+=0.05*nearBubble; if(nearBubble>0.12)bits.push('below-average stack'); }
    else if(ratio>1.6){ prem-=0.02*nearBubble; if(nearBubble>0.12)bits.push('big stack — can apply pressure'); }
  }

  // 3) "Is there a shorter stack?" — the classic ladder-up signal. If someone is meaningfully
  //    shorter than you near the bubble, fold tighter and let them bust first.
  if(short>0 && bbs){
    if(short < bbs*0.6 && nearBubble>0.1){
      prem+=0.05*nearBubble;
      bits.push('a shorter stack is at risk — let them bust');
    } else if(short>=bbs*0.95 && nearBubble>0.1){
      // you ARE (near) the shortest -> you can't wait forever, ease pressure a touch
      prem-=0.03*nearBubble;
      bits.push("you're among the shortest — can't fold forever");
    }
  }

  // 4) Chip-leader context: a dominant leader nearby raises everyone's bubble risk
  if(big>0 && avg>0 && big>avg*2.2 && nearBubble>0.1 && rank!==1){
    prem+=0.02*nearBubble;
  }

  // 5) Stack-depth modulation (desperate short stacks must gamble; deep stacks risk less per pot)
  if(bbs){
    if(bbs<=10)prem*=0.5; else if(bbs<=22)prem*=1.0; else if(bbs<=45)prem*=0.8; else prem*=0.6;
  }

  prem=Math.max(0,Math.min(0.20,prem));
  let label=null;
  if(prem>=0.10)label='high ICM pressure';
  else if(prem>=0.045)label='moderate ICM pressure';
  else if(prem>0)label='light ICM pressure';
  const note=label?`${label}${bits.length?' ('+bits.join(', ')+')':''}: this needs more equity than chip-EV alone, because busting costs more than doubling gains.`:null;
  return {prem,label,note,detail:bits};
}

/* ---- TOURNAMENT STAGE AWARENESS ----
   Classifies the phase and returns strategy guidance. Stack depth (bbs) is the primary
   driver; field position (left/paid/rank) refines it. Honest, transparent heuristics —
   the single biggest MTT skill is playing the right strategy for your depth + stage.
   Returns {stage, plan, openShade, why} where openShade multiplies opening looseness
   (1.0 = standard; <1 tighter; >1 wider). */
function tournamentStage(o, bbs){
  if(o.mode!=='tournament' || !bbs) return null;
  const left=+o.left||0, paid=+o.paid||0, rank=+o.rank||0;
  const fromMoney = (paid>0 && left>paid) ? left-paid : null;
  const onBubble = fromMoney!=null && fromMoney <= Math.max(3, paid*0.12);
  const itm = paid>0 && left<=paid;
  const nearFT = left>0 && left<=12;

  // primary: stack-depth regime
  let depth, plan, openShade, why;
  if(bbs<=8){
    depth='desperate'; openShade=1.15;
    plan='Push/fold only — jam or fold preflop, no limping or small raises. Look for any reasonable shove before you blind out.';
    why='Under 8bb you have no fold equity post-flop; your only leverage is a preflop all-in.';
  } else if(bbs<=15){
    depth='short'; openShade=1.0;
    plan='Mostly push/fold. Open-jam from late position, re-jam over opens with playable hands, avoid flatting that commits you.';
    why='At 8–15bb you are in jam-or-fold territory; raising small just pot-commits you.';
  } else if(bbs<=25){
    depth='re-steal'; openShade=1.0;
    plan='Min-raise/fold and re-jam. You can open-raise but be ready to stack off; 3-bet-jam over loose opens.';
    why='At 15–25bb you can apply pressure but big pots commit you — pick spots to re-jam.';
  } else if(bbs<=45){
    depth='medium'; openShade=0.95;
    plan='Standard tournament poker — open-raise, c-bet, but keep pots manageable. Avoid bloating without a strong hand.';
    why='At 25–45bb you have room to play post-flop but not so deep that you can speculate freely.';
  } else {
    depth='deep'; openShade=0.9;
    plan='Play a postflop game — pots, position and skill edges matter. Speculative hands (suited connectors, small pairs) go up in value; avoid spewing your big stack.';
    why='Deep-stacked, you can outplay opponents after the flop — preserve chips for high-edge spots.';
  }

  // stage refinement
  let stage = depth==='deep' ? 'deep stage' : depth==='medium' ? 'middle stage' : 'short-stack stage';
  if(onBubble){ stage='the bubble'; openShade*=(bbs>35?1.1:0.9);
    plan = bbs>35
      ? 'BIG-STACK BUBBLE: attack relentlessly. Open wide and jam on shorter stacks who can\u2019t call without busting — they\u2019re pinned. '+plan
      : 'BUBBLE SURVIVAL: tighten your stack-offs, avoid marginal flips, and let shorter stacks bust first. '+plan;
    why='On the bubble, ICM is at its peak — pay jumps reward survival over chip accumulation (unless you\u2019re the big stack applying pressure).';
  } else if(itm && nearFT){ stage='final-table bubble'; openShade*=0.92;
    plan='FINAL-TABLE BUBBLE: pay jumps are large — fold hands that are chip-EV calls, especially against covering stacks. '+plan;
    why='Near the final table the pay ladder is steep; surviving past short stacks is worth more than marginal chips.';
  } else if(itm){ stage='in the money';
    why='In the money — keep climbing the pay ladder; pressure shorter stacks, avoid coin-flips against covering stacks.'; }

  // OrbitsRemaining: how many full rounds you can survive before being blinded out.
  // OrbitCost = SB + BB + players*ante. We approximate SB=0.5bb, ante~0.125bb/player at 8 left.
  // Using bbs directly: a 9-handed orbit costs ~1.5bb (blinds) + antes; ~2.2bb total is typical.
  let orbits=null, orbitNote=null;
  const orbitCost = 2.2;   // bb per orbit (blinds+antes), tournament approximation
  orbits = Math.round((bbs/orbitCost)*10)/10;
  if(bbs<=20){
    orbitNote = orbits<=3
      ? `Only ~${orbits} orbits before you blind out — you must find a spot to get chips in NOW; waiting for a premium will cost you all fold equity.`
      : `About ~${orbits} orbits of play left — getting short, start looking for spots to shove rather than min-raise.`;
  }
  return {stage, depth, plan, openShade:Math.max(0.8,Math.min(1.25,openShade)), why, orbits, orbitNote};
}

/* ---- equity vs an EXPLICIT range, multiway aware ----
   nOpp = number of opponents (1 = heads-up, 2 = 3-way, 3 = 4-way+).
   Returns {eq, lo, hi, n, win, tie, lose}. Each opponent is dealt a hand
   sampled FROM the villain range (pre-enumerated combos), so even tight
   multiway ranges fill all iterations instead of starving on rejection. */
function equityVsRangeSet(hero, board, rangeKeys, nOpp, iters){
  const known=new Set([...hero,...board]);
  const base=deck().filter(c=>!known.has(c));
  // pre-enumerate every 2-card combo from the live deck that belongs to the range
  let rangeCombos=[];
  for(let i=0;i<base.length;i++)for(let j=i+1;j<base.length;j++){
    if(!rangeKeys || !rangeKeys.size || rangeKeys.has(comboKey(base[i],base[j])))
      rangeCombos.push([base[i],base[j]]);
  }
  if(rangeCombos.length<nOpp) // range too small given dead cards; fall back to any 2 cards
    rangeCombos=null;

  let sum=0,sumsq=0,counted=0,guard=0,win=0,tie=0,lose=0;
  const maxGuard=iters*200;
  const need=5-board.length;
  while(counted<iters && guard<maxGuard){
    guard++;
    const used=new Set(known);
    const opps=[]; let ok=true;
    for(let k=0;k<nOpp;k++){
      let a,b,tries=0,placed=false;
      while(tries++<40){
        if(rangeCombos){const cb=rangeCombos[(Math.random()*rangeCombos.length)|0];a=cb[0];b=cb[1];}
        else {a=base[(Math.random()*base.length)|0];b=base[(Math.random()*base.length)|0];}
        if(a!==b && !used.has(a) && !used.has(b)){placed=true;break;}
      }
      if(!placed){ok=false;break;}
      used.add(a);used.add(b);opps.push([a,b]);
    }
    if(!ok)continue;
    // draw the runout from remaining cards
    const remain=base.filter(c=>!used.has(c));
    for(let i=remain.length-1;i>0;i--){const j=(Math.random()*(i+1))|0;[remain[i],remain[j]]=[remain[j],remain[i]];}
    const runout=board.concat(remain.slice(0,need));
    const hr=best7(hero.concat(runout));
    let lost=false, tied=false;
    for(const o of opps){
      const c=cmp(hr,best7(o.concat(runout)));
      if(c<0){lost=true;break;}
      if(c===0)tied=true;
    }
    let v;
    if(lost){v=0;lose++;}
    else if(tied){v=0.5;tie++;}
    else {v=1;win++;}
    sum+=v;sumsq+=v*v;counted++;
  }
  if(counted===0)return {eq:equityRandom(hero,board,iters),lo:0,hi:1,n:0,win:0,tie:0,lose:0};
  const mean=sum/counted, variance=Math.max(0,sumsq/counted-mean*mean), se=Math.sqrt(variance/counted);
  return {eq:mean, lo:Math.max(0,mean-1.96*se), hi:Math.min(1,mean+1.96*se), n:counted,
          win:win/counted, tie:tie/counted, lose:lose/counted};
}

/* ---- equity vs a RANGE (legacy frac API, kept for compatibility) ---- */
/* Returns {eq, lo, hi, n}: mean equity + ~95% confidence interval. */
function equityVsRange(hero,board,frac,iters){
  const known=new Set([...hero,...board]);
  const base=deck().filter(c=>!known.has(c));
  let sum=0,sumsq=0,counted=0,guard=0;
  const maxGuard=iters*60;
  while(counted<iters && guard<maxGuard){
    guard++;
    // sample villain hole cards
    let a=base[(Math.random()*base.length)|0], b=base[(Math.random()*base.length)|0];
    if(a===b)continue;
    if(handPct([a,b])>frac)continue; // reject hands outside villain's range
    const used=new Set([...known,a,b]);
    const rem=base.filter(c=>c!==a&&c!==b);
    // shuffle remaining for runout
    for(let i=rem.length-1;i>0;i--){const j=(Math.random()*(i+1))|0;[rem[i],rem[j]]=[rem[j],rem[i]];}
    const need=5-board.length;
    const full=board.concat(rem.slice(0,need));
    const hr=best7(hero.concat(full));
    const vr=best7([a,b].concat(full));
    const c=cmp(hr,vr);
    const v=c>0?1:(c===0?0.5:0);
    sum+=v;sumsq+=v*v;counted++;
  }
  if(counted===0){const e=equityRandom(hero,board,iters);return {eq:e,lo:e,hi:e,n:0};}
  const mean=sum/counted;
  const variance=Math.max(0,sumsq/counted-mean*mean);
  const se=Math.sqrt(variance/counted);
  return {eq:mean, lo:Math.max(0,mean-1.96*se), hi:Math.min(1,mean+1.96*se), n:counted};
}
function equityRandom(hero,board,iters){
  const known=new Set([...hero,...board]);
  const base=deck().filter(c=>!known.has(c));
  let win=0,tie=0;
  for(let it=0;it<iters;it++){
    const pool=base.slice();
    for(let i=pool.length-1;i>0;i--){const j=(Math.random()*(i+1))|0;[pool[i],pool[j]]=[pool[j],pool[i]];}
    const v=[pool[0],pool[1]];const need=5-board.length;
    const b=board.concat(pool.slice(2,2+need));
    const c=cmp(best7(hero.concat(b)),best7(v.concat(b)));
    if(c>0)win++;else if(c===0)tie++;
  }
  return (win+tie*0.5)/iters;
}

/* ---- EXACT outs: cards that bring hero to a STRONG made hand (two-pair+ or a
   completed straight/flush) — the meaningful "outs to a likely winner" players study.
   We exclude marginal high-card->weak-pair bumps so a straight/flush draw shows its
   true out count (e.g. open-ender = 8, flush draw = 9). ---- */
function exactOuts(hero,board){
  if(board.length<3||board.length>=5)return {n:0,cards:[],hitPct:0};
  const cur=best7(hero.concat(board));
  const curCat=cur[0];
  const used=new Set([...hero,...board]);
  const rest=deck().filter(c=>!used.has(c));
  const cards=[];
  for(const c of rest){
    const nr=best7(hero.concat(board.concat([c])));
    const cat=nr[0];
    // out = card that brings hero to a genuinely strong hand: two-pair+ (2), trips (3),
    // straight (4), flush (5) or better. Bare one-pair is NOT counted, so a straight/flush
    // draw reports its true outs (open-ender 8, flush 9) instead of every pairing card.
    if(cat>curCat && cat>=2)cards.push(c);
  }
  const unseen=rest.length;
  const toCome=5-board.length;
  let hit = toCome===2
    ? 1-((unseen-cards.length)/unseen)*((unseen-1-cards.length)/(unseen-1))
    : cards.length/unseen;
  return {n:cards.length, cards, hitPct:hit};
}

/* ---- BOARD TEXTURE classifier ----
   Returns {tags:[...], label, wetness 0..1, note, sizing} used to shape advice. */
function boardTexture(board){
  if(board.length<3)return null;
  const ranks=board.map(c=>RV[c[0]]);
  const suits=board.map(c=>c[1]);
  const tags=[];
  // suitedness
  const suitCount={}; suits.forEach(s=>suitCount[s]=(suitCount[s]||0)+1);
  const maxSuit=Math.max(...Object.values(suitCount));
  const flushBoard=maxSuit>=5, monotone=maxSuit===board.length && board.length>=3, twoTone=maxSuit===2 || (board.length>=4&&maxSuit>=2&&maxSuit<board.length);
  if(monotone)tags.push('monotone');
  else if(maxSuit>=3)tags.push('flushy');
  else if(twoTone)tags.push('two-tone');
  else tags.push('rainbow');
  // pairing
  const rc={}; ranks.forEach(r=>rc[r]=(rc[r]||0)+1);
  const maxRank=Math.max(...Object.values(rc));
  if(maxRank>=3)tags.push('trips-board');
  else if(maxRank===2)tags.push('paired');
  // connectedness (straighty)
  const uniq=[...new Set(ranks)].sort((a,b)=>a-b);
  let span=uniq[uniq.length-1]-uniq[0];
  let connected=false, gappy=false;
  for(let i=0;i<uniq.length-2;i++){const w=uniq.slice(i,i+3);if(w[2]-w[0]<=4)connected=true;}
  if(connected)tags.push('connected');
  // high vs low
  const hi=Math.max(...ranks);
  if(hi>=13)tags.push('high');else if(hi<=9)tags.push('low');
  // wetness score
  let wet=0;
  if(monotone)wet+=.5;else if(maxSuit>=3)wet+=.35;else if(twoTone)wet+=.2;
  if(connected)wet+=.3;
  if(maxRank===2)wet+=.1;            // paired adds some danger but also can dry the board
  wet=Math.max(0,Math.min(1,wet));
  const dry = wet<0.2;
  let label, sizing, note;
  if(monotone){label='monotone';sizing='small-to-medium (flushes already possible)';}
  else if(wet>=0.5){label='wet / dynamic';sizing='larger (≈66–80% pot) to charge draws';}
  else if(dry){label='dry / static';sizing='small (≈25–40% pot); range bet works';}
  else {label='semi-wet';sizing='medium (≈50% pot)';}
  const parts=[];
  if(tags.includes('paired'))parts.push('paired');
  if(tags.includes('monotone'))parts.push('three of one suit');
  else if(tags.includes('flushy'))parts.push('flush-heavy');
  else if(tags.includes('two-tone'))parts.push('two-tone');
  if(tags.includes('connected'))parts.push('connected');
  if(tags.includes('high'))parts.push('high-card');else if(tags.includes('low'))parts.push('low');
  note=parts.length?parts.join(', '):'unremarkable';
  return {tags,label,wet,dry,sizing,note,monotone,twoTone,maxSuit,paired:maxRank>=2};
}

/* ---- BLOCKER analysis: what do hero's cards remove from villain's value combos? ---- */
function blockerNote(hero, board, tex){
  if(!hero||hero.length<2)return null;
  const notes=[];
  const heroSuits=hero.map(c=>c[1]);
  const heroRanks=hero.map(c=>RV[c[0]]);
  const boardSuits=(board||[]).map(c=>c[1]);
  // nut-flush blocker: hero holds Ace of a suit with >=2 of that suit on board
  if(board&&board.length>=3&&tex){
    for(const s of ['s','h','d','c']){
      const onBoard=boardSuits.filter(x=>x===s).length;
      const heroHas=hero.find(c=>c[1]===s);
      if(onBoard>=2 && heroHas){
        if(heroHas[0]==='A')notes.push(`you hold the A${SUIT_SYM[s]} — the nut-flush blocker, removing villain's strongest flush and flush-draw combos`);
        else if('KQ'.includes(heroHas[0]))notes.push(`your ${heroHas[0]}${SUIT_SYM[s]} blocks some of villain's big ${SUIT_SYM[s]} draws`);
      }
    }
  }
  // top-set / overpair blockers preflop-ish: holding an Ace blocks AA/AK combos
  if(heroRanks.includes(14)){
    notes.push(`holding an ace removes a chunk of villain's AA and AK combos`);
  } else if(heroRanks.includes(13)){
    notes.push(`holding a king removes some of villain's KK and AK combos`);
  }
  return notes.length?notes[0]:null;   // surface the single most relevant blocker
}

/* ---- made-hand + draw description ---- */
function handRankDesc(hero,board){
  if(board.length<3)return preflopHandDesc(hero);
  const s=best7(hero.concat(board));
  let made=HAND_NAMES[s[0]]||'High card';
  if(s[0]===1)made=`Pair of ${rankPlural(s[1])}`;
  else if(s[0]===0)made=`${rankName(s[1])}-high`;
  else if(s[0]===2)made=`Two pair, ${rankPlural(s[1])} & ${rankPlural(s[2])}`;
  else if(s[0]===3)made=`Trip ${rankPlural(s[1])}`;
  const draws=[];
  if(board.length<5){
    const cards=hero.concat(board);
    const bySuit={};cards.forEach(c=>bySuit[c[1]]=(bySuit[c[1]]||0)+1);
    if(Object.values(bySuit).some(n=>n===4)&&s[0]<5)draws.push('flush draw');
    const vals=[...new Set(cards.map(c=>RV[c[0]]))].sort((a,b)=>a-b);
    if(vals.includes(14))vals.unshift(1);
    let oesd=false,gut=false;
    for(let i=0;i<vals.length-3;i++){const w=vals.slice(i,i+4);if(w[3]-w[0]===3)oesd=true;else if(w[3]-w[0]===4)gut=true;}
    if(s[0]<4){if(oesd)draws.push('open-ended straight draw');else if(gut)draws.push('gutshot');}
  }
  return draws.length?`${made} + ${draws.join(' + ')}`:made;
}
function preflopHandDesc(cards){
  if(cards.length<2)return '—';
  let a=RV[cards[0][0]],b=RV[cards[1][0]];if(a<b)[a,b]=[b,a];
  const suited=cards[0][1]===cards[1][1];
  if(a===b)return `Pair of ${rankPlural(a)}`;
  return `${rankName(a)}-${rankName(b)} ${suited?'suited':'offsuit'}`;
}

/* ---- BOARD THREATS: what BETTER hands could a villain hold on this board? ----
   Honest: lists category-level threats that are physically possible and beat hero's
   current made hand, using hero's cards as blockers where relevant. Returns
   {heroCat, heroName, threats:[{txt,sev}]} (sev: 'high'|'med'|'low'). Postflop only. */
function boardThreats(hero, board){
  if(board.length<3) return null;
  const heroScore=best7(hero.concat(board));
  const heroCat=heroScore[0];
  const heroName=HAND_NAMES[heroCat];
  const bvals=board.map(c=>RV[c[0]]);
  const bsuits=board.map(c=>c[1]);
  const allKnown=hero.concat(board);
  const threats=[];

  // suit counts on board (for flush threats)
  const suitCount={}; bsuits.forEach(s=>suitCount[s]=(suitCount[s]||0)+1);
  const flushSuit=Object.keys(suitCount).find(s=>suitCount[s]>=3);
  const heroSuitOf = flushSuit ? hero.filter(c=>c[1]===flushSuit).length : 0;

  // board rank multiplicities (for trips/quads/full house threats)
  const bc={}; bvals.forEach(v=>bc[v]=(bc[v]||0)+1);
  const paired=Object.values(bc).some(n=>n>=2);
  const tripsOnBoard=Object.values(bc).some(n=>n>=3);

  // straight possibility: any 5-window the board contributes >=3 to
  const ub=[...new Set(bvals)].sort((a,b)=>a-b); if(ub.includes(14))ub.unshift(1);
  let straightPossible=false;
  for(let lo=1;lo<=10;lo++){const need=[lo,lo+1,lo+2,lo+3,lo+4];const onB=need.filter(v=>ub.includes(v)).length;if(onB>=3)straightPossible=true;}

  const add=(txt,sev)=>threats.push({txt,sev});

  // FLUSH threats (beats hero unless hero already has flush+)
  if(flushSuit && heroCat<5){
    if(heroSuitOf>=1) add(`a ${suitCount[flushSuit]>=4?'four-card ':''}flush is possible, though your ${flushSuit==='s'?'♠':flushSuit==='h'?'♥':flushSuit==='d'?'♦':'♣'} blocks some combos`,'high');
    else add(`a flush is possible — three+ of one suit are out and you hold none`,'high');
  }
  // STRAIGHT threats
  if(straightPossible && heroCat<4){
    add('a straight is possible on this board','high');
  }
  // SETS / TRIPS (beats one-pair / two-pair hero)
  if(heroCat<=2 && !tripsOnBoard){
    if(paired) add('trips or a full house if they hold the paired card','high');
    else add('a set (pocket pair matching the board) beats your hand','med');
  }
  // OVERPAIR / better top pair when hero has one pair
  if(heroCat===1){
    const top=Math.max(...bvals);
    add(`an overpair or a better ${rankName(top)} kicker beats your pair`,'med');
  }
  // FULL HOUSE / QUADS on paired boards vs strong hero
  if(paired && heroCat>=3 && heroCat<6){
    add('a full house is possible since the board is paired','med');
  }
  // hero already near-nuts
  if(heroCat>=6) add('you hold a very strong hand — few realistic holdings beat you','low');
  else if(heroCat===5) add('only a higher flush, full house, or quads beats you','low');
  else if(heroCat===4) add('only a higher straight, flush, or better beats you','low');

  // de-dup & cap
  const seen=new Set(); const out=[];
  for(const t of threats){ if(!seen.has(t.txt)){seen.add(t.txt);out.push(t);} }
  return {heroCat, heroName, threats:out.slice(0,3)};
}

/* ---- GTO-BASED PREFLOP RANGE CHARTS ----
   Standard ~100bb cash open / vs-open thresholds expressed as top-fraction of hands,
   by hero position. These are widely-taught reference ranges (not solver output for
   this exact node, but the charts players study). Used preflop only. */
const OPEN_CHART={UTG:0.16,MP:0.18,LJ:0.21,HJ:0.26,CO:0.31,BTN:0.45,SB:0.42,BB:0.55};
// vs a single raise: continue (call+3bet) fraction & the 3-bet (value/bluff) fraction
const VS_RAISE={
  UTG:{cont:0.09,threeb:0.045},MP:{cont:0.10,threeb:0.05},LJ:{cont:0.11,threeb:0.055},
  HJ:{cont:0.13,threeb:0.06},CO:{cont:0.15,threeb:0.07},BTN:{cont:0.20,threeb:0.09},
  SB:{cont:0.13,threeb:0.075},BB:{cont:0.30,threeb:0.08}
};
const NASH={8:0.42,10:0.36,12:0.30,15:0.24,20:0.17};
function closestNash(b){return Object.keys(NASH).map(Number).reduce((p,c)=>Math.abs(c-b)<Math.abs(p-b)?c:p);}

function pct(x){return Math.round(x*100)+'%';}

/* hand-strength tag for the badge next to hero cards.
   postflop: based on equity (and outs for draws); preflop: based on percentile. */
function strengthTag(eq, outs, isPreflop, hp){
  if(isPreflop){
    if(hp<=0.03)return {t:'MONSTER',sub:'top '+pct(hp)};
    if(hp<=0.10)return {t:'STRONG',sub:'top '+pct(hp)};
    if(hp<=0.22)return {t:'MEDIUM',sub:'top '+pct(hp)};
    if(hp<=0.40)return {t:'PLAYABLE',sub:'top '+pct(hp)};
    return {t:'WEAK',sub:'top '+pct(hp)};
  }
  const o=outs&&outs.n?outs.n:0;
  if(eq>=0.70)return {t:'MONSTER',sub:o?o+' outs':pct(eq)};
  if(eq>=0.55)return {t:'STRONG',sub:o?o+' outs':pct(eq)};
  if(eq>=0.40)return {t:'MEDIUM',sub:o?o+' outs':pct(eq)};
  return {t:'WEAK',sub:o?o+' outs':pct(eq)};
}

/* ---- THE RECOMMENDATION ---- */
/* o = {cards,board,pos,vpos,vstyle,bbs,pot,call,spot,players} */
/* ---- DERIVED METRICS: extra lenses computed from data we already have ----
   SPR (stack-to-pot), implied odds requirement, and fold-equity requirement.
   All framed HONESTLY: implied odds & fold equity are stated as REQUIREMENTS
   ("you'd need X"), not fabricated opponent-specific precision. */
function derivedMetrics(d){
  const {eq,outs,potOdds,pot,call,bbs,range2,cls,board,nOpp,ranking}=d;
  const out={};
  // --- SPR: effective stack behind / current pot. Low SPR = committed. ---
  if(bbs && pot>0){
    const behind=Math.max(0, bbs-call);          // stack you still have after calling
    const spr=Math.round((behind/(pot+call))*10)/10;
    out.spr=spr;
    out.sprNote = spr<=1.5 ? 'Very low SPR — you are effectively committed; plan to get it in with a strong made hand or fold now.'
      : spr<=3 ? 'Low SPR — top pair / overpair is usually a stack-off here.'
      : spr<=7 ? 'Medium SPR — one pair plays for a medium pot; avoid bloating without a strong hand.'
      : 'High SPR — pot control matters; one pair rarely wants to play a huge pot, keep the pot small unless very strong.';
    out.committed = spr<=1.5;
  }
  // --- Implied odds: for a drawing hand short on raw price, how much MORE you must
  //     win on later streets to justify the call. ---
  if(outs && outs.n>0 && potOdds!=null && call>0){
    const hit=outs.hitPct;                         // chance to improve
    if(hit>0 && hit<0.5 && eq<potOdds+0.02){
      // need: call <= hit*(pot+call+X)  -> X = call/hit - (pot+call)
      const need=Math.max(0, call/hit-(pot+call));
      out.impliedNeed=Math.round(need*10)/10;       // extra BB you must extract when you hit
      out.impliedRatio=Math.round((need/Math.max(1,call))*10)/10;
      out.impliedNote = need<=0 ? 'Pot odds already cover this draw.'
        : `This draw is short on raw price — you need to win about ${out.impliedNeed}bb more on later streets (≈${out.impliedRatio}× the call) when you hit to make calling profitable.`;
    }
  }
  // --- Fold equity: if a bluff/semi-bluff raise is on the table, how often villain
  //     must fold for it to profit. Stated as a requirement + a plausibility read. ---
  if((cls==='fold'||cls==='call') && outs && eq<0.5 && pot>0){
    // a pot-sized bluff risks `risk` to win `pot`. breakeven fold% = risk/(risk+pot).
    const risk=Math.max(call, Math.round(pot*0.66));   // assume ~2/3 pot bluff sizing
    const beFold=risk/(risk+pot);
    out.foldEqNeed=Math.round(beFold*100);
    // plausibility: a tighter villain range folds more to aggression
    const vt=range2?range2.frac:0.3;
    const plausible = vt<0.18 ? 'their range is tight, so that many folds is plausible if you have a credible story'
      : vt<0.30 ? 'their range is medium — borderline'
      : 'their range is wide and sticky, so that many folds is unlikely';
    out.foldEqNote=`As a bluff/semi-bluff, a ~2/3-pot raise needs them to fold about ${out.foldEqNeed}% of the time to profit; ${plausible}.`;
    out.semiBluff = outs.n>=8;   // a draw gives backup equity when called
  }
  // --- BET SIZING (#3): when WE are betting/raising, recommend a size from board texture + hand type ---
  if((cls==='raise') && d.tex){
    const tex=d.tex;
    let sizePct, sizeWhy;
    if(tex.monotone){ sizePct='33–50%'; sizeWhy='flushes are already possible — bet smaller to keep worse hands in and control the pot'; }
    else if(tex.wet){ sizePct='66–80%'; sizeWhy='the board is wet/dynamic — bet larger to charge draws and deny equity'; }
    else if(tex.dry){ sizePct='25–40%'; sizeWhy='the board is dry/static — a small range bet works since few draws exist'; }
    else { sizePct='50–66%'; sizeWhy='a medium bet balances value and protection on this semi-wet board'; }
    // very strong + wet => can overbet for value/polarization
    if(eq>=0.80 && tex.wet){ sizePct='75–100%+'; sizeWhy='you are well ahead on a dynamic board — size up (even overbet) for value while charging draws'; }
    out.betSize=sizePct; out.betSizeWhy=sizeWhy;
  }
  // --- AGGRESSION MODE (#3): should this be an aggressive (betting) or defensive (checking) line? ---
  if(pot>0){
    let mode, modeWhy;
    const strong = eq>=0.62;
    const madePair = d.ranking && /pair|two pair|trips|set|straight|flush|full|quads/i.test(d.ranking);
    const pureDraw = outs && outs.n>=8 && !madePair && eq<0.5;   // a draw WITHOUT a made hand
    if(strong){ mode='aggressive'; modeWhy='you are ahead — bet/raise for value and to deny equity'; }
    else if(pureDraw){ mode='aggressive (semi-bluff)'; modeWhy='you have a strong draw with little showdown value — betting adds fold equity on top of your outs'; }
    else if(eq>=0.45){ mode='defensive'; modeWhy='you have a marginal made hand — check/call to keep the pot small and realize equity cheaply'; }
    else { mode='defensive / give-up'; modeWhy='you are behind with little to draw to — checking and folding to pressure is cheapest'; }
    out.aggroMode=mode; out.aggroModeWhy=modeWhy;
  }
  // --- MDF (Minimum Defense Frequency): vs a bet, how much of your range you must
  //     continue with to not be exploitable by bluffs. MDF = pot/(pot+bet). ---
  if(potOdds!=null && call>0 && pot>0){
    const mdf=pot/(pot+call);
    out.mdf=Math.round(mdf*100);
    out.mdfNote=`Against this sizing, defend at least ${out.mdf}% of your range (call or raise) to stop a bluff-heavy opponent from auto-profiting. Below that, you are over-folding.`;
  }
  return out;
}

/* ---- EXPLOIT DEVIATIONS (#1): GTO is the baseline; against a KNOWN opponent type,
   codify the standard, well-understood deviations. Returns a teachable adjustment note
   OR null when balanced play (GTO) is correct. Honest: only fires when we have a read. */
function exploitDeviation(o, r){
  const style=(o.vstyle||'Balanced');
  if(style==='Balanced'||style==='Unknown')return null;   // no read => play GTO
  const eq=r.eq, cls=r.cls, isDraw=r.outs&&r.outs.n>=8;
  let dev=null;
  if(style==='Tight'){
    // nits under-bluff and over-fold: bluff them more, hero-call them less
    if(cls==='call' && eq<0.55 && !isDraw)
      dev={to:'lean FOLD', why:'A tight player rarely bluffs — when they bet big they usually have it. GTO defends here, but vs a nit you can over-fold your bluff-catchers.'};
    else if(cls==='fold' && r.mode!=='postflop')
      dev={to:'consider a BLUFF / steal', why:'Nits fold too much — attack their blinds and c-bet more; they surrender pots GTO would make you check.'};
    else if(cls==='raise' && eq>=0.7)
      dev={to:'value-bet THINNER too', why:'Against a nit, get max value with strong hands but be wary of stacking off medium hands — they only commit with the nuts.'};
  } else if(style==='Loose'){
    // loose/calling stations: value-bet thinner, bluff far less
    if(cls==='raise')
      dev={to:'value-bet THINNER & bigger', why:'Loose/sticky players call too much — widen your value range and size up; they pay off.'};
    else if((cls==='fold'||cls==='call') && eq<0.5 && !isDraw)
      dev={to:'do NOT bluff', why:'A calling station won\u2019t fold — give up your bluffs and only bet for value. GTO bluffs are pure losses here.'};
    else if(cls==='call' && eq>=0.5)
      dev={to:'lean toward a thin VALUE RAISE', why:'Vs a station, turn marginal made hands into thin value rather than just calling.'};
  } else if(style==='Maniac'){
    // maniacs over-bluff: call wider, trap, let them barrel
    if(cls==='fold' && eq>=0.40)
      dev={to:'consider CALL / hero-call', why:'A maniac over-bluffs — your bluff-catchers go up in value. GTO folds, but you can profitably call down lighter.'};
    else if(cls==='raise' && eq>=0.7)
      dev={to:'TRAP — flat instead of raising', why:'Let a maniac keep barreling into your strong hands rather than raising them off their bluffs.'};
  }
  if(!dev)return null;
  return {style, ...dev};
}

/* ---- DECISION PROCESS (#4): expose Koru's reasoning as a repeatable 4-step framework
   the user can learn to apply WITHOUT a solver. Postflop only. ---- */
function decisionProcess(o, r){
  if(r.mode!=='postflop')return null;
  const steps=[];
  steps.push({q:'1. What\u2019s their range?', a:`A ${(o.vstyle||'balanced').toLowerCase()} ${o.vpos||'opponent'} taking this line holds about the top ${pct(r.vfrac)} of hands${r.narrowed?' — narrowed by their aggression to mostly value':''}.`});
  const tx=r.texture?r.texture.label:'this texture';
  steps.push({q:'2. How does the board hit that range?', a:`The board is ${tx}. ${r.threats&&r.threats.threats.length?('Hands that beat you: '+r.threats.threats.map(t=>t.txt).slice(0,2).join('; ')+'.'):'Few strong hands connect here.'}`});
  steps.push({q:'3. What\u2019s my equity?', a:`You have ${pct(r.eq)} equity${r.outs&&r.outs.n?` with ${r.outs.n} outs (${pct(r.outs.hitPct)} to improve)`:''}.`});
  if(r.potOdds!=null)
    steps.push({q:'4. What\u2019s the price?', a:`You need ${pct(r.potOdds)} to call. ${r.eq>=r.potOdds?'Your equity clears the price.':'Your equity falls short of the price.'}${r.derived&&r.derived.spr!=null?` SPR is ${r.derived.spr}${r.derived.committed?' — you\u2019re committed.':'.'}`:''}`});
  else
    steps.push({q:'4. What\u2019s my plan?', a:`No bet to face — decide bet vs check. ${r.derived&&r.derived.aggroMode?('Lean '+r.derived.aggroMode+'.'):''}`});
  return steps;
}

/* ---- THE RECOMMENDATION (decision emerges from equity vs price) ---- */
function recommend(o, iters){
  const hero=parseCards(o.cards), board=parseCards(o.board||'');
  const bbs=+o.bbs;
  const players=Math.max(2,Math.min(4,+(o.players||2)));   // total players in pot
  const nOpp=players-1;
  const pot=+(o.pot||0), call=+(o.call||0);
  const potOdds = call>0 ? call/(pot+call) : null;          // equity needed to call
  iters=iters || (board.length>=3 ? (nOpp>1?1700:2600) : 1500);

  // tournament / ICM-style pressure (0 in cash). A risk premium on stack-committing calls.
  const icm = tournamentPressure(o, bbs);
  const stage = tournamentStage(o, bbs);

  // tighten villain range for stronger aggression spots
  let fracOverride=null;
  if(o.spot==='facing_3bet')fracOverride=0.07;          // legacy: still honored if passed
  else if(o.spot==='facing_jam')fracOverride=0.12;
  else if(o.spot==='facing_raise' && pot>0 && call>0 && (call/pot)>=0.9)fracOverride=0.10; // re-raise sizing ⇒ 3bet-tight
  const range=buildVillainRange(o.vpos||'CO', o.vstyle||'Balanced', fracOverride);

  if(board.length>=3){
    // ---- DYNAMIC RANGE NARROWING: tighten villain range by the betting pressure shown ----
    const aggro=deriveAggro(o, board);
    const sizing = (call>0 && pot>0) ? Math.min(1.5, call/pot) : null;   // bet-to-pot proxy
    const range2 = aggro>0 ? narrowRange(range, aggro, sizing, board, hero) : range;
    // ---- POSTFLOP: equity vs the EXPLICIT villain range, multiway aware ----
    const er=equityVsRangeSet(hero, board, range2.keys, nOpp, iters);
    const eq=er.eq;
    const outs=exactOuts(hero,board);
    const ranking=handRankDesc(hero,board);
    const tex=boardTexture(board);
    const blocker=blockerNote(hero,board,tex);

    // decision emerges from equity vs the price, not fixed thresholds
    let verb,cls,why,evEdge=null;
    const street=board.length===3?'flop':board.length===4?'turn':'river';
    const narrowed = range2.narrowedFrom!=null && range2.frac < range2.narrowedFrom-0.001;
    const rDesc=`a ${(o.vstyle||'Balanced').toLowerCase()} ${o.vpos||'CO'} range (top ${pct(range2.frac)}${nOpp>1?`, ${nOpp} opponents`:''})`;

    if(potOdds!=null){
      // facing a bet: compare equity to required pot odds -> EV of calling
      evEdge = eq - potOdds;                                  // + = profitable call
      const callEV = eq*(pot+call) - (1-eq)*call;             // BB EV of calling
      // ICM: how much of the stack this call commits scales the premium (commitment spots only)
      const commitFrac = bbs ? Math.min(1, call/Math.max(1,bbs)) : (call/Math.max(1,pot+call));
      const icmPrem = icm.prem * Math.max(0.35, commitFrac);  // small bets barely affected
      const needEq = potOdds + icmPrem;                       // ICM-adjusted required equity
      const icmTxt = icmPrem>=0.01 ? ` In a tournament with ${icm.label}, you should demand about ${pct(needEq)} here (not just the ${pct(potOdds)} chip-odds), because busting carries extra cost.` : '';
      if(eq>=0.62 && call < pot*1.5 && icmPrem<0.05){
        verb='RAISE (value)';cls='raise';
        why=`You hold ${pct(eq)} equity versus ${rDesc} — well above the ${pct(potOdds)} you need to call. That's a clear value edge: raise to grow the pot while you're ahead, rather than just calling.`;
      } else if(eq>=needEq){
        verb='CALL';cls='call';
        why=`Your ${pct(eq)} equity beats the ${pct(needEq)} you need, so calling is +EV (about ${callEV>=0?'+':''}${callEV.toFixed(1)} BB). ${outs.n?`You have ${outs.n} clean outs (${pct(outs.hitPct)} to improve), which carries the call. `:''}${icmTxt}`;
      } else if(eq>=potOdds && icmPrem>=0.01){
        // chip-EV says call, but ICM says fold this commitment
        verb='FOLD (ICM)';cls='fold';
        why=`On raw pot odds (${pct(eq)} vs ${pct(potOdds)}) this is a chip-EV call — but${icmTxt} Your ${pct(eq)} falls short of that ICM-adjusted bar, so folding preserves tournament equity. In a cash game you'd call.`;
      } else if(evEdge>-0.06 && outs.n>=8 && icmPrem<0.04){
        verb='CALL (drawing)';cls='call';
        why=`Bare pot odds are slightly short (${pct(eq)} vs ${pct(potOdds)} needed), but with ${outs.n} outs and implied odds — chips you can win on later streets when you hit — continuing is defensible. Fold if stacks are shallow or the opponent won't pay you off.`;
      } else {
        verb='FOLD';cls='fold';
        why=`You need ${pct(needEq)} to call and only have ${pct(eq)} against ${rDesc}. Calling loses about ${Math.abs(callEV).toFixed(1)} BB on average. ${outs.n?`Even your ${outs.n} outs (${pct(outs.hitPct)}) don't bridge the gap. `:''}${icmTxt||'Release it.'}`;
      }
    } else {
      // no bet to face (checked to hero / opening pot): bet-or-check on raw edge
      if(eq>=0.62){verb='BET (value)';cls='raise';
        why=`You're a clear favorite — ${pct(eq)} equity versus ${rDesc}. Bet for value so worse hands and draws pay you. Checking forfeits value.`;}
      else if(eq>=0.50){verb='BET (thin) / CHECK';cls='raise';
        why=`Slight edge at ${pct(eq)}. A smaller value bet gets called by worse and protects against draws, but checking to control the pot is fine too.`;}
      else if(eq>=0.40){verb='CHECK / CALL';cls='call';
        why=`Marginal — ${pct(eq)} versus ${rDesc}. Keep the pot small: check, and call reasonable bets. ${outs.n?`Your ${outs.n} outs (${pct(outs.hitPct)}) add continuing value.`:''}`;}
      else{verb='CHECK / FOLD';cls='fold';
        why=`Only ${pct(eq)} equity and ${outs.n?`${outs.n} outs`:'little to draw to'}. Check; fold to pressure unless you have a clear bluffing plan.`;}
    }

    // board-texture sizing guidance (only when we're the aggressor)
    if(tex && (cls==='raise')){
      why+=` This board is ${tex.label} (${tex.note}) — size ${tex.sizing}.`;
    } else if(tex && cls!=='fold'){
      why+=` Board is ${tex.label} (${tex.note}).`;
    }
    // blocker insight (reads like a thinking coach)
    if(blocker) why+=` Note: ${blocker}.`;
    // dynamic range narrowing insight
    if(narrowed && cls!=='raise') why+=` Their betting line narrows the range to roughly the top ${pct(range2.frac)} — mostly value here, so don't over-rely on bluffs being in their range.`;

    const confidence=postflopConfidence(eq, potOdds, er, range2, nOpp);
    const tag=strengthTag(eq, outs, false);
    const threats=boardThreats(hero, board);
    const derived=derivedMetrics({eq,outs,potOdds,pot,call,bbs,range2,cls,board,nOpp,tex,ranking});
    const _r={
      mode:'postflop', verb, cls, why, eq, conf:[er.lo,er.hi], n:er.n,
      ranking, outs, vfrac:range2.frac, rangeTop:range2.top,
      win:er.win, tie:er.tie, lose:er.lose,
      potOdds, evEdge, confidence, players, texture:tex, blocker, tag,
      narrowed, baseFrac:range.frac, aggro, icm, threats, stage, derived
    };
    _r.deviation=exploitDeviation(o,_r);
    _r.process=decisionProcess(o,_r);
    return _r;
  }

  // ---- PREFLOP (chart-based + short-stack Nash) ----
  const res=preflopRec(o, hero, bbs, icm, stage);
  res.players=players; res.potOdds=potOdds;
  res.confidence=preflopConfidence(res.hp, res.thr);
  res.rangeTop=range.top; res.vfrac=range.frac;
  res.tag=strengthTag(null,null,true,res.hp);
  if(res.icm==null)res.icm=icm;
  res.stage=stage;
  res.deviation=exploitDeviation(o,res);
  // when facing a bet preflop, compute REAL equity vs the villain's range so the
  // pot-odds / EV comparison is meaningful (fixes "KK shows 0% / -EV" bug)
  if(potOdds!=null){
    const er=equityVsRangeSet(hero, [], range.keys, nOpp, 1600);
    res.eq=er.eq; res.conf=[er.lo,er.hi]; res.n=er.n;
    res.win=er.win; res.tie=er.tie; res.lose=er.lose;
    res.evEdge=er.eq-potOdds;
  }
  return res;
}

/* honest confidence: how decisive is this call/fold given the edge + noise + complexity */
function postflopConfidence(eq, potOdds, er, range, nOpp){
  let margin;
  if(potOdds!=null) margin=Math.abs(eq-potOdds)/Math.max(0.08,potOdds);
  else margin=Math.abs(eq-0.5)/0.5;
  let c=0.5+0.5*Math.min(1,margin);
  const ci=(er.hi-er.lo);
  c-=Math.min(0.15, ci*0.8);
  c-=(nOpp-1)*0.06;
  if(range.frac>0.45)c-=0.05;
  if(er.n<400)c-=0.18;          // few valid sims => low certainty, say so honestly
  else if(er.n<1200)c-=0.08;
  return Math.max(0.4, Math.min(0.97, c));
}
function preflopConfidence(hp, thr){
  if(thr==null)return 0.7;
  const margin=Math.abs(hp-thr)/Math.max(0.05,thr);
  return Math.max(0.45, Math.min(0.96, 0.55+0.45*Math.min(1,margin)));
}

function preflopRec(o, hero, bbs, icm, stage){
  const hp=handPct(hero), desc=preflopHandDesc(hero), sc=preflopScore(hero);
  icm=icm||{prem:0,label:null};
  const shade = stage ? stage.openShade : 1;     // tournament-stage opening looseness
  if(bbs<=15 && (o.spot==='open'||o.spot==='facing_jam')){
    let thr=NASH[closestNash(bbs)];
    // ICM tightens the jam/jam-call range: shrink the threshold by up to ~40% under pressure
    const icmTight = icm.prem>0 ? Math.min(0.45, icm.prem*2.6) : 0;
    const thrAdj = thr*(1-icmTight);
    const icmTxt = icmTight>0.03 ? ` With ${icm.label}, the profitable jam range tightens to about the top ${pct(thrAdj)} — ICM punishes busting, so shove tighter than chip-EV.` : '';
    if(hp<=thrAdj)return {mode:'preflop',verb:'SHOVE (all-in)',cls:'raise',sc,hp,thr:thrAdj,icm,
      why:`At ${bbs} BB this is a push/fold spot. ${desc} sits in the top ${pct(hp)} of hands and the ${icmTight>0.03?'ICM-adjusted ':'Nash '}jam range at this depth is about the top ${pct(thrAdj)} — shoving is profitable.${icmTxt}`};
    return {mode:'preflop',verb:'FOLD',cls:'fold',sc,hp,thr:thrAdj,icm,
      why:`At ${bbs} BB, ${desc} (top ${pct(hp)}) is outside the ${icmTight>0.03?'ICM-adjusted':'Nash'} jam range (~top ${pct(thrAdj)}). Fold and wait for a stronger shove.${icmTxt}`};
  }
  const pos=o.pos||'CO';
  if(o.spot==='open'){
    const thr=(OPEN_CHART[pos]!==undefined?OPEN_CHART[pos]:0.25)*shade;
    if(hp<=thr)return {mode:'preflop',verb:'RAISE (open ≈2.2–2.5x)',cls:'raise',sc,hp,thr,
      why:`${desc} is in the top ${pct(hp)} of hands — inside a${shade!==1?' stage-adjusted':' standard'} ${pos} opening range (~top ${pct(thr)}). Open-raise to take the lead.`};
    return {mode:'preflop',verb:'FOLD',cls:'fold',sc,hp,thr,
      why:`${desc} (top ${pct(hp)}) is outside a disciplined ${pos} open (~top ${pct(thr)}). Folding keeps your range strong.`};
  }
  if(o.spot==='facing_raise'){
    const ch=VS_RAISE[pos]||{cont:0.13,threeb:0.06};
    if(hp<=ch.threeb)return {mode:'preflop',verb:'3-BET',cls:'raise',sc,hp,thr:ch.threeb,
      why:`${desc} (top ${pct(hp)}) is strong enough to 3-bet for value from ${pos} (~top ${pct(ch.threeb)}). Build the pot while ahead.`};
    if(hp<=ch.cont)return {mode:'preflop',verb:'CALL',cls:'call',sc,hp,thr:ch.cont,
      why:`${desc} (top ${pct(hp)}) can profitably continue versus a raise from ${pos} (~top ${pct(ch.cont)}). Too good to fold, not quite a 3-bet.`};
    return {mode:'preflop',verb:'FOLD',cls:'fold',sc,hp,thr:ch.cont,
      why:`${desc} (top ${pct(hp)}) is too weak to continue versus a raise here. Releasing it is the disciplined play.`};
  }
  if(o.spot==='facing_3bet'){
    const ch=VS_RAISE[pos]||{cont:0.13,threeb:0.06};
    if(hp<=ch.threeb*0.55)return {mode:'preflop',verb:'4-BET / CALL',cls:'raise',sc,hp,thr:ch.threeb*0.55,
      why:`${desc} (top ${pct(hp)}) is premium versus a 3-bet — 4-bet the strongest, call the rest. You're at the top of your range.`};
    if(hp<=ch.threeb)return {mode:'preflop',verb:'CALL (carefully)',cls:'call',sc,hp,thr:ch.threeb,
      why:`${desc} (top ${pct(hp)}) is borderline versus a 3-bet. Call in position with a plan; fold the weaker end out of position.`};
    return {mode:'preflop',verb:'FOLD',cls:'fold',sc,hp,thr:ch.threeb,
      why:`${desc} (top ${pct(hp)}) should fold to a 3-bet — continuing bleeds chips against a dominating range.`};
  }
  if(o.spot==='facing_call'){ // limped/flatted pot, hero can iso-raise or check
    const thr=(OPEN_CHART[pos]||0.25)*1.1;
    if(hp<=thr)return {mode:'preflop',verb:'RAISE (isolate)',cls:'raise',sc,hp,thr,
      why:`${desc} (top ${pct(hp)}) is worth an isolation raise over limpers from ${pos} — take the lead and play a bigger pot in position against weak hands.`};
    return {mode:'preflop',verb:'CHECK / FOLD',cls:'call',sc,hp,thr,
      why:`${desc} (top ${pct(hp)}) isn't strong enough to raise over the limpers profitably. See a cheap flop if you're in the big blind, otherwise fold.`};
  }
  // facing_jam deep
  const thr=NASH[closestNash(Math.min(20,bbs))];
  if(hp<=thr)return {mode:'preflop',verb:'CALL the jam',cls:'raise',sc,hp,thr,
    why:`${desc} (top ${pct(hp)}) is strong enough to call an all-in (calling range ~top ${pct(thr)}). You have the equity to take the flip.`};
  return {mode:'preflop',verb:'FOLD',cls:'fold',sc,hp,thr,
    why:`${desc} (top ${pct(hp)}) can't call an all-in profitably (need ~top ${pct(thr)}). Fold.`};
}

// expose for app.js
/* lightweight preflop tag for live display next to hero cards (no simulation) */
function quickTag(cardStr){
  const h=parseCards(cardStr||'');
  if(h.length<2)return null;
  return strengthTag(null,null,true,handPct(h));
}

const API={recommend,parseCards,pct,SUIT_SYM,RANKS,SUITS,handRankDesc,preflopHandDesc,buildVillainRange,boardTexture,blockerNote,exactOuts,equityVsRangeSet,strengthTag,quickTag,handPct,preflopScore,boardThreats,tournamentStage,best7,cmp,score5,derivedMetrics,exploitDeviation,decisionProcess};
  if(typeof window!=='undefined'){window.KORU=API;window.GINIQ=window.GINIQ||API;}
  if(typeof module!=='undefined'&&module.exports){module.exports=API;}

})();
