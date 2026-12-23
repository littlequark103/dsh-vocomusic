import {check,riff} from './audit-io.js'

// Resolve only the selected preset. Instrument global zones are defaults, not
// additional voices; preset key/velocity gates intersect the instrument gates.
export async function soundfont(io,requested) {
  return io.readFile(io.file,async(read,size)=>{
    const chunks=await riff(read,size,'sfbk'),pcm=chunks.get('sdta/smpl'),tables={}
    check(pcm?.length>=4&&pcm.length%2===0,'SF2 缺少 PCM 样本')
    check((await read(pcm.start,4)).toString('latin1')!=='OggS','不支持压缩 SF3','unsupported')
    for(const [name,stride] of Object.entries({phdr:38,pbag:4,pgen:4,inst:22,ibag:4,igen:4,shdr:46})){
      const block=chunks.get('pdta/'+name)
      check(block&&block.length>=stride&&block.length%stride===0&&block.length<=65536*stride,`SF2 ${name} 表异常`)
      tables[name]=await read(block.start,block.length)
    }
    const {phdr,pbag,pgen,inst,ibag,igen,shdr}=tables
    check(phdr.toString('latin1',phdr.length-38,phdr.length-35)==='EOP','SF2 缺少预设终止项')
    let index,preset
    for(let off=0;off+38<phdr.length;off+=38) {
      const bank=phdr.readUInt16LE(off+22),program=phdr.readUInt16LE(off+20)
      if(requested!=null&&(requested.bank!==bank||requested.program!==program))continue
      check(bank<=16383&&program<=127&&!preset,'SF2 预设编号异常或重复')
      const raw=phdr.subarray(off,off+20),name=raw.toString(raw.toString().includes('\ufffd')?'latin1':'utf8').split('\0')[0].replace(/[\x00-\x1f\x7f-\x9f]/g,' ').trim()
      preset={bank,program,name};index=off
      if(requested==null)break
    }
    check(preset,'SF2 未找到指定 bank / program，不替换音色')
    let budget=200000
    function zones(head,offset,stride,bags,gens,link) {
      check(offset>=0&&offset+stride+2<=head.length,'SF2 乐器或预设索引越界')
      const first=head.readUInt16LE(offset),end=head.readUInt16LE(offset+stride),out=[]
      check(first<=end&&end*4+4<=bags.length,'SF2 区域索引越界')
      let defaults={}
      for(let i=first;i<end;i++) {
        const a=bags.readUInt16LE(i*4)*4,b=bags.readUInt16LE(i*4+4)*4
        check(a<=b&&b<=gens.length&&(budget-=1+(b-a)/4)>=0,'SF2 generator 越界或展开过多')
        const z={...defaults}
        for(let j=a;j<b;j+=4){
          const op=gens.readUInt16LE(j)
          if(op===43||op===44){
            const lo=gens[j+2],hi=gens[j+3]
            check(lo<=hi&&hi<=127,'SF2 键或力度范围异常');z[op]=[lo,hi]
          }else if(op===link)z.link=gens.readUInt16LE(j+2)
          else if(op<=60)z[op]=gens.readInt16LE(j+2)
        }
        if(z.link!=null)out.push(z)
        else {check(i===first,'SF2 局部分区缺少引用');defaults=z}
      }
      return out
    }
    const rows=[],warnings=new Set()
    for(const p of zones(phdr,index+24,38,pbag,pgen,41)) {
      for(const z of zones(inst,p.link*22+20,22,ibag,igen,53)) {
        const off=z.link*46
        check(off+92<=shdr.length,'SF2 采样引用越界')
        const lo=Math.max(p[43]?.[0]??0,z[43]?.[0]??0),hi=Math.min(p[43]?.[1]??127,z[43]?.[1]??127)
        const min=Math.max(1,p[44]?.[0]??0,z[44]?.[0]??0),max=Math.min(p[44]?.[1]??127,z[44]?.[1]??127)
        if(lo>hi||min>max)continue
        const first=shdr.readUInt32LE(off+20),last=shdr.readUInt32LE(off+24)
        const start=first+(z[0]??0)+32768*(z[4]??0)
        const end=last+(z[1]??0)+32768*(z[12]??0),rate=shdr.readUInt32LE(off+36)
        check(!(shdr.readUInt16LE(off+44)&0x8000),'SF2 外置 ROM 样本未读取','unsupported')
        check(first<last&&last*2<=pcm.length&&start>=0&&start<end&&end*2<=pcm.length&&rate>=400&&rate<=384000,'SF2 PCM 起止或采样率异常')
        const root=z[58]>=0?z[58]:shdr[off+40]
        check(root<=127||root===255,'SF2 原始键超出范围')
        if(root===255)warnings.add('部分样本未声明音高，移调统计仅限已知根键。')
        const track=(z[56]??100)+(p[56]??0),tune=100*((p[51]??0)+(z[51]??0))+(p[52]??0)+(z[52]??0)+shdr.readInt8(off+41)
        const releaseMs=1000*2**(Math.min(8000,(z[38]??-12000)+(p[38]??0))/1200)
        rows.push({lo,hi,min,max,root:root===255?null:root,track,tune,fixed:z[46]>=0?z[46]:undefined,
          sample:`${first}:${last}`,rate,position:pcm.start+start*2,frames:end-start,loop:!!(z[54]&1),releaseMs})
        check(rows.length<=16384,'SF2 展开分区过多')
      }
    }
    return {rows,preset,warnings,bankSampleCount:shdr.length/46-1}
  })
}
