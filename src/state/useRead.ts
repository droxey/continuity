import {useEffect,useState} from "react";
import type {AnalysisClient} from "./worker";

export function useRead<T>(client:AnalysisClient,operation:string,fields:Record<string,unknown>,version=0): {value?:T,error?:string} {
  const key=JSON.stringify([operation,fields,version]);
  const [record,setRecord]=useState<{key:string,value?:T,error?:string}>({key:""});
  useEffect(()=>{
    let current=true;
    const [op, args]=JSON.parse(key);
    client.call<T>(op,args).then(value=>{if(current)setRecord({key,value});})
      .catch(error=>{if(current)setRecord({key,error:error.message});});
    return ()=>{current=false;};
  },[client,key]);
  return record.key===key ? record : {};
}
