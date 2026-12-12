// Run: node scripts/evaluation-preview.mjs preview ROOT < selection.json
// Run: node scripts/evaluation-preview.mjs verify ROOT < preview.json
// Local only. stdin supplies a JSON selection (preview) or a prior preview (verify).
// stdout contains evidence in preview mode. Treat it as sensitive and store it safely.
import {assembleEvaluation,verifyEvaluation} from './evidence-packet.mjs';
import {digest} from '../server/contract.mjs';

const maxInput=512*1024;
const notice='This is a local preview. A future TypeSafe request may incur a provider charge. No request has been sent.';
async function inputJson() {
  const chunks=[];let size=0;
  for await (const chunk of process.stdin) {
    size+=chunk.length;
    if(size>maxInput) throw Error('Input too large.');
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}
async function main() {
  if(process.argv.length!==4||!['preview','verify'].includes(process.argv[2])) throw Error('Invalid arguments.');
  const [, ,mode,root]=process.argv;
  const input=await inputJson();
  if(mode==='preview') {
    const snapshot=await assembleEvaluation(root,input);
    const body=JSON.stringify(snapshot.packet);
    const result={provider:'TypeSafe',purpose:snapshot.packet.purpose,model:snapshot.packet.model,notice,body,fingerprint:snapshot.packetFingerprint,limitations:snapshot.limitations,snapshot};
    process.stdout.write(JSON.stringify(result)+'\n');
    return;
  }
  if(!input||typeof input!=='object'||Array.isArray(input)||!input.snapshot||typeof input.body!=='string'||typeof input.fingerprint!=='string') throw Error('Invalid preview.');
  const matches=input.provider==='TypeSafe' && input.notice===notice && input.purpose===input.snapshot.packet?.purpose && input.model===input.snapshot.packet?.model && input.limitations===input.snapshot.limitations && input.body===JSON.stringify(input.snapshot.packet) && input.fingerprint===input.snapshot.packetFingerprint && digest(input.body)===input.fingerprint && (await verifyEvaluation(root,input.snapshot)).matches;
  process.stdout.write(JSON.stringify({matches})+'\n');
}
main().catch(()=>{process.stderr.write('Evaluation preview could not be completed. Check the input and selected files.\n');process.exitCode=1;});
