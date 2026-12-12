import {expect,it} from 'vitest';
import {evaluation,model,receipt,proposedRubricFingerprint} from '../../server/contract.mjs';

const fingerprint='a'.repeat(64);
const packet=()=>({purpose:'evaluate',model,policyFingerprint:fingerprint,rubricFingerprint:proposedRubricFingerprint,artifactFingerprint:fingerprint,datasetFingerprint:fingerprint,requirements:[{reference:'spec.md',content:'The importer validates the selected export.'}],evidence:[{reference:'test-results.json',content:'Synthetic test output: 10 passed.'}]});

it('constructs fixed proposed evaluation questions over bounded evidence with provenance',()=>{
  const result=evaluation(packet());
  expect(Object.keys(result.questions)).toEqual(['functional_completeness','extraction_source_fidelity','privacy_handling','accessibility_error_handling','security_honesty','evidence_sufficiency']);
  expect(result.state.artifactFingerprint).toBe(fingerprint);
  expect(result.state.evidence[0].content).toContain('Synthetic');
  expect(result.state.requirements[0].content).toContain('validates');
  expect(result.questions.evidence_sufficiency.type).toBe('noul');
  expect(result.questions.functional_completeness.criteria).toHaveLength(5);
});
it('requires bounded, secret-free agreed requirements as well as evidence',()=>{
  for(const requirements of [[],[{reference:'spec.md',content:'password = example-only'}],[{reference:'spec.md',content:'x'.repeat(20000)}]]) expect(()=>evaluation({...packet(),requirements})).toThrow();
});
it('rejects unbounded, secret-bearing, or altered packets before provider use',()=>{
  for(const p of [{...packet(),questions:{}},{...packet(),artifactFingerprint:'bad'},{...packet(),evidence:[]},{...packet(),evidence:[{reference:'x',content:'password = example-only'}]},{...packet(),evidence:[{reference:'x',content:'x'.repeat(40000)}]}]) expect(()=>evaluation(p)).toThrow();
});
it('preserves actual provider score probabilities and binds response to packet bytes',()=>{
  const {questions}=evaluation(packet());
  const answers=Object.fromEntries(Object.entries(questions).map(([key,q]:any)=>[key,q.type==='noul'?{type:'noul',noul:.7}:{type:'score',score:3.8,confidence:.8,legend:Object.fromEntries(q.criteria.map((s:string,i:number)=>[i,s])),probabilities:{0:0,1:0,2:0,3:.2,4:.8}}]));
  const result=receipt({model,answers,usage:{input_tokens:10,output_tokens:5}},questions,'synthetic-id',fingerprint);
  expect(result.answers.functional_completeness.probabilities['4']).toBe(.8);
  expect(result.packetFingerprint).toBe(fingerprint);
});
