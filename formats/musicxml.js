import {check} from './codec.js';

const esc=s=>String(s).replace(/[\uFFFE\uFFFF]/gu,'�').replace(/[&<>"']/gu,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const steps='CCDDEFFGGAAB';
const clefs={bass:['F',4],drums:['percussion',2]};
function pitch(key,isDrum) {
  const pc=key%12, octave=Math.floor(key/12)-1;
  check(isDrum || (octave>=0 && octave<=9),'MusicXML 需要 0–9 的八度编号（MIDI 12–127）');
  if(isDrum) {
    const [step,oct]=({36:['F',4],38:['C',5],42:['G',5],46:['G',5],49:['A',5],45:['A',4]})[key] ?? ['B',4];
    return `<unpitched><display-step>${step}</display-step><display-octave>${oct}</display-octave></unpitched>`;
  }
  return `<pitch><step>${steps[pc]}</step>${[1,3,6,8,10].includes(pc)?'<alter>1</alter>':''}<octave>${octave}</octave></pitch>`;
}

// Separate voices only where distinct event spans overlap. Distinct pitches with
// identical spans use MusicXML chord notation. Split held notes at every bar.
function measures(t,width) {
  const bars=new Map(), ends=[];
  let last, voice;
  const notes=[...t.notes].sort((a,b)=>a.start-b.start || b.duration-a.duration || a.key-b.key);
  let segments=0;
  for(const n of notes) {
    const end=n.start+n.duration;
    const chord=last && last.start===n.start && last.duration===n.duration;
    if(!chord) {
      voice=ends.findIndex(e=>e<=n.start);
      if(voice<0) voice=ends.length;
      check(voice<128,'MusicXML 同时发声的独立声部过多'); ends[voice]=end;
    }
    for(let cur=n.start; cur<end;) {
      check(++segments<=200000,'MusicXML 跨小节片段过多');
      const i=Math.floor(cur/width), stop=Math.min(end,(i+1)*width);
      if(!bars.has(i)) bars.set(i,new Map());
      const voices=bars.get(i);
      if(!voices.has(voice)) voices.set(voice,[]);
      voices.get(voice).push({n,chord,start:cur-i*width,len:stop-cur,before:cur>n.start,after:stop<end});
      cur=stop;
    }
    last=n;
  }
  return bars;
}

function noteXml(id,drum,voice,{n,chord,len,before,after}) {
  const links=[...(before?['stop']:[]),...(after?['start']:[])];
  const tie=tag=>links.map(v=>`<${tag} type="${v}"/>`).join('');
  const lyric=(!before&&n.lyric)?(n.lyric==='-'?'<lyric><extend/></lyric>':`<lyric><text>${esc(n.lyric)}</text></lyric>`):'';
  return `<note dynamics="${Math.round(n.velocity*100/90)}">${chord?'<chord/>':''}${pitch(n.key,drum)}<duration>${len}</duration>${tie('tie')}`+
    `${drum?`<instrument id="${id}-I${n.key}"/>`:''}<voice>${voice+1}</voice>`+
    (links.length?`<notations>${tie('tied')}</notations>`:'')+lyric+'</note>';
}

function partInfo(t,id) {
  const drum=t.kind==='drums';
  const keys=drum?[...new Set(t.notes.map(n=>n.key))]:[];
  let s=`<score-part id="${id}"><part-name>${esc(t.name)}</part-name>`;
  for(const key of keys) s+=`<score-instrument id="${id}-I${key}"><instrument-name>GM ${key}</instrument-name></score-instrument>`;
  for(const key of keys) s+=`<midi-instrument id="${id}-I${key}"><midi-channel>10</midi-channel><midi-unpitched>${key+1}</midi-unpitched></midi-instrument>`;
  return s+'</score-part>';
}

export function musicxml(p) {
  const tracks=p.tracks.filter(t=>t.kind!=='audio'&&t.notes.length), width=p.beats*480;
  check(tracks.length,'MusicXML 没有可写的声部');
  const out=[];
  let size=0;
  function add(s){size+=Buffer.byteLength(s);check(size<=48*1024*1024,'MusicXML 超出 48 MiB');out.push(s);}
  add('<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0">');
  add(`<work><work-title>${esc(p.title)}</work-title></work><part-list>`);
  tracks.forEach((t,i)=>add(partInfo(t,`P${i+1}`))); add('</part-list>');
  const marks=new Map();
  for(const m of [{tick:0,bpm:p.bpm},...p.tempo,...p.markers].sort((a,b)=>a.tick-b.tick)) {
    const bar=Math.min(p.bars-1,Math.floor(m.tick/width)), offset=m.tick-bar*width;
    const isTempo=m.bpm!=null&&Number.isFinite(m.bpm);
    const detail=isTempo?`<metronome><beat-unit>quarter</beat-unit><per-minute>${m.bpm}</per-minute></metronome>`:`<rehearsal>${esc(m.name)}</rehearsal>`;
    if(!marks.has(bar)) marks.set(bar,[]);
    marks.get(bar).push(`<direction><direction-type>${detail}</direction-type><offset sound="yes">${offset}</offset>${isTempo?`<sound tempo="${m.bpm}"/>`:''}</direction>`);
  }
  tracks.forEach((t,i)=>{
    const id=`P${i+1}`, [sign,line]=clefs[t.kind]??['G',2], bars=measures(t,width);
    add(`\n<part id="${id}">`);
    for(let j=0;j<p.bars;j++) {
      add(`\n<measure number="${j+1}">`);
      if(!j) add(`<attributes><divisions>480</divisions><time><beats>${p.beats}</beats><beat-type>4</beat-type></time><clef><sign>${sign}</sign><line>${line}</line></clef></attributes>`);
      if(!i&&marks.has(j)) add(marks.get(j).join(''));
      const voices=bars.get(j);
      if(!voices) add(`<note><rest measure="yes"/><duration>${width}</duration></note>`);
      let pos=0;
      for(const [v,notes] of voices||[]) {
        if(pos) {add(`<backup><duration>${pos}</duration></backup>`);pos=0;}
        const rest=d=>add(`<note><rest/><duration>${d}</duration><voice>${v+1}</voice></note>`);
        for(const a of notes) {
          if(a.start>pos) rest(a.start-pos);
          add(noteXml(id,t.kind==='drums',v,a)); pos=a.start+a.len;
        }
        if(pos<width) {rest(width-pos);pos=width;}
      }
      add('</measure>');
    }
    add('</part>');
  });
  add('</score-partwise>\n'); return out.join('');
}
