export type JevReceipt={
  model?:string, requestId?:string|null, packetFingerprint?:string, answers?:{
    category?:{choice?:string,confidence?:number,probabilities?:unknown},
    fits?:{noul?:unknown},quality?:{score?:number,confidence?:number}
  }, usage?:{input_tokens:number|null,output_tokens:number|null}
};
export function Method({receipt}:{receipt?:JevReceipt}) {
  if(!receipt) return <span className="label">Local rules</span>;
  const answer=receipt.answers?.category;
  const fit=receipt.answers?.fits?.noul;
  const validFit=typeof fit==="number" && Number.isFinite(fit) && fit>=0 && fit<=1;
  return <span className="label">Jev · {answer?.choice??"classified"}{typeof answer?.confidence==="number"?" · "+Math.round(answer.confidence*100)+"% choice confidence":""} · {validFit?`${Math.round(fit*100)}% probability that any category fits`:"Fit unavailable"}. Choice confidence does not establish fit.</span>;
}
