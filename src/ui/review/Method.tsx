export type JevReceipt={
  model?:string, requestId?:string|null, packetFingerprint?:string, answers?:{
    category?:{choice?:string,confidence?:number,probabilities?:unknown},
    fits?:{noul?:unknown},quality?:{score?:number,confidence?:number}
  }, usage?:{input_tokens:number|null,output_tokens:number|null}
};
export function Method({receipt}:{receipt?:JevReceipt}) {
  if(!receipt) return <span className="label">Local rules</span>;
  const answer=receipt.answers?.category;
  return <span className="label">Jev · {answer?.choice??"classified"}{typeof answer?.confidence==="number"?" · "+Math.round(answer.confidence*100)+"% confidence":""}</span>;
}
