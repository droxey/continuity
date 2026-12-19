import {expect,it} from 'vitest';
import {digest,evaluation,evaluationReceipt,model,receipt,proposedRubricFingerprint} from '../../server/contract.mjs';

const fingerprint='a'.repeat(64);
const packet=()=>({purpose:'evaluate',model,consent:{inputTokenBound:65536,priceUsdPerMillion:'0.042',priceVersion:'typesafe-input-v1',model},policyFingerprint:fingerprint,rubricFingerprint:proposedRubricFingerprint,artifactFingerprint:fingerprint,datasetFingerprint:fingerprint,requirements:[{reference:'spec.md',content:'The importer validates the selected export.'}],evidence:[{reference:'test-results.json',content:'Synthetic test output: 10 passed.'}]});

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

it('binds a typed evaluation receipt to the exact reviewed bytes and scores each dimension separately',()=>{
  const input=packet();
  const request=evaluation(input);
  const body=JSON.stringify(input,null,2);
  const answers=Object.fromEntries(Object.entries(request.questions).map(([key,q]:any)=>[key,q.type==='noul'
    ? {type:'noul',noul:.41}
    : {type:'score',score:4,confidence:1,legend:Object.fromEntries(q.criteria.map((s:string,i:number)=>[i,s])),probabilities:{0:0,1:0,2:0,3:0,4:1}}]));
  answers.extraction_source_fidelity={...answers.extraction_source_fidelity,score:3.8,confidence:.8,probabilities:{0:0,1:0,2:0,3:.2,4:.8}};
  answers.privacy_handling={...answers.privacy_handling,score:3.79,confidence:.79,probabilities:{0:0,1:0,2:0,3:.21,4:.79}};
  answers.accessibility_error_handling={...answers.accessibility_error_handling,score:3.5,confidence:.5,probabilities:{0:0,1:0,2:0,3:.5,4:.5}};
  const data={model,answers,usage:{input_tokens:10,output_tokens:null}};
  const result=evaluationReceipt(data,body,'synthetic-id');
  expect(result).toMatchObject({
    model,purpose:'evaluate',requestId:'synthetic-id',usage:data.usage,
    packetFingerprint:digest(body),providerFingerprint:digest(JSON.stringify({model:request.model,state:request.state,questions:request.questions})),
    artifactFingerprint:input.artifactFingerprint,datasetFingerprint:input.datasetFingerprint,
    policyFingerprint:input.policyFingerprint,rubricFingerprint:input.rubricFingerprint,
    answers,proposedAssessment:{evidenceSufficiency:.41,dimensions:{
      functional_completeness:{normalizedScore:1,highestLevelMostProbable:true,meetsDimensionTarget:true},
      extraction_source_fidelity:{normalizedScore:.95,highestLevelMostProbable:true,meetsDimensionTarget:true},
      privacy_handling:{normalizedScore:.9475,highestLevelMostProbable:true,meetsDimensionTarget:false},
      accessibility_error_handling:{normalizedScore:.875,highestLevelMostProbable:false,meetsDimensionTarget:false},
      security_honesty:{normalizedScore:1,highestLevelMostProbable:true,meetsDimensionTarget:true},
    }},
  });
  expect(result.packetFingerprint).not.toBe(digest(JSON.stringify(input)));
  expect(result).not.toHaveProperty('qualified');
  expect(()=>evaluationReceipt({...data,answers:{...answers,evidence_sufficiency:undefined}},body,'synthetic-id')).toThrow();
  expect(()=>evaluationReceipt(data,JSON.stringify({...input,rubricFingerprint:'b'.repeat(64)}),'synthetic-id')).toThrow();
});
