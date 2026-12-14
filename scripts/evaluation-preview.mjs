// Run: node scripts/evaluation-preview.mjs preview ROOT < selection.json
// Run: node scripts/evaluation-preview.mjs verify ROOT < preview.json
// Run: node scripts/evaluation-preview.mjs report ROOT < saved-response.json
// The report input contains the prior `preview`, provider-shaped `response`, and `requestId` (or null).
// stdout contains evidence in preview mode. Treat it as sensitive and store it safely.
import {assembleEvaluation,verifyEvaluation} from './evidence-packet.mjs';
import {evaluationReceipt,evaluationRequest,exact} from '../server/contract.mjs';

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
  if(process.argv.length!==4||!['preview','verify','report'].includes(process.argv[2])) throw Error('Invalid arguments.');
  const [, ,mode,root]=process.argv;
  const input=await inputJson();
  if(mode==='preview') {
    const snapshot=await assembleEvaluation(root,input);
    const body=JSON.stringify(snapshot.packet);
    const {providerBody,providerFingerprint,packetFingerprint}=evaluationRequest(body);
    const result={provider:'TypeSafe',purpose:snapshot.packet.purpose,model:snapshot.packet.model,notice,body,fingerprint:packetFingerprint,providerBody,providerFingerprint,limitations:snapshot.limitations,snapshot};
    process.stdout.write(JSON.stringify(result)+'\n');
    return;
  }
  if(mode==='verify') {
    const matches=await matchesPreview(root,input);
    process.stdout.write(JSON.stringify({matches})+'\n');
    return;
  }
  if(!exact(input,['preview','response','requestId'])||!(await matchesPreview(root,input.preview))) throw Error('Invalid or changed preview.');
  const receipt=evaluationReceipt(input.response,input.preview.body,input.requestId);
  const report={provenance:'locally-supplied-response',providerAuthenticated:false,receipt};
  process.stdout.write(JSON.stringify(report)+'\n');
}

async function matchesPreview(root,input) {
  if(!input||typeof input!=='object'||Array.isArray(input)||!input.snapshot||typeof input.body!=='string'||typeof input.fingerprint!=='string') throw Error('Invalid preview.');
  if(input.provider!=='TypeSafe'||input.notice!==notice||input.purpose!==input.snapshot.packet?.purpose||
    input.model!==input.snapshot.packet?.model||input.limitations!==input.snapshot.limitations||
    input.body!==JSON.stringify(input.snapshot.packet)||input.fingerprint!==input.snapshot.packetFingerprint)return false;
  const {providerBody,providerFingerprint,packetFingerprint}=evaluationRequest(input.body);
  return input.fingerprint===packetFingerprint&&input.providerBody===providerBody&&input.providerFingerprint===providerFingerprint&&
    (await verifyEvaluation(root,input.snapshot)).matches;
}
main().catch(()=>{process.stderr.write('Evaluation preview could not be completed. Check the input and selected files.\n');process.exitCode=1;});
