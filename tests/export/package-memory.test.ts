import {setFlagsFromString} from 'node:v8';
import {runInNewContext} from 'node:vm';
import {expect,test} from 'vitest';
import type {ExtractedItem,SourceText} from '../../src/domain/types';
import {projectPrivacy} from '../../src/privacy';
import {buildContinuityPackage} from '../../src/export/package';

setFlagsFromString('--expose_gc');
const gc=runInNewContext('gc') as ()=>void;

// A text-heavy export yields millions of review items. Writing the package must
// not first render a record for every item and every cited range, or the
// worker runs out of memory before the first byte is written.
test('keeps little per item while the package streams out',async()=>{
  const count=20000;
  const sources:SourceText[]=Array.from({length:count},(_,i)=>({
    id:`S${i}`,text:`We decided to use build tool number ${i} for the release pipeline of module ${i}.`,
    role:'assistant',branch:'active',conversation:`c${i>>4}`,node:`n${i}`,part:0,parent:null,file:'conversations.json',time:1700000000+i,
  }));
  const projection=projectPrivacy(sources,{},true);
  const items:ExtractedItem[]=projection.sources.map((source,i)=>({
    id:`I${i}`,text:source.text,category:'decisions',sourceIds:[source.id],role:'assistant',branch:'active',
    spans:[{sourceId:source.id,start:0,end:source.text.length}],included:true,approvedForReuse:false,reviewed:false,method:'local rule',decisionStatus:'unconfirmed',
  }));
  gc();
  const before=process.memoryUsage().heapUsed;
  let peak=0;
  const watched={...projection,fork(){
    const fork=projection.fork();
    return {...fork,safetyCheck(){
      const check=fork.safetyCheck();
      // Sample at whole-chunk checks only; JSON values are checked one short string at a time.
      return (text:string)=>{if(text.length>=64*1024){gc();peak=Math.max(peak,process.memoryUsage().heapUsed-before);}check(text);};
    }};
  }} as typeof projection;
  const built=await buildContinuityPackage({sources,items,policy:{},removal:true,format:'zip',projection:watched,chunkChars:128*1024});
  expect(built.manifest.itemCount).toBe(count);
  expect(peak).toBeGreaterThan(0);
  // Rendering every record first kept about 920 bytes per item here; streaming keeps about 340.
  expect(peak/count).toBeLessThan(450);
},60000);
