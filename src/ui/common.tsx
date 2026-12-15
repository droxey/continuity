import {useEffect, useRef, type ReactNode} from "react";

export function Arrow() { return <span aria-hidden="true" className="arrow">→</span>; }

export function Dialog({title,children,onClose}:{title:string,children:ReactNode,onClose:()=>void}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el = ref.current;
    el?.showModal();
    return ()=>{el?.close();};
  },[]);
  return <dialog ref={ref} aria-label={title} onCancel={event=>{event.preventDefault();onClose();}}
    onClick={event=>{if(event.target===event.currentTarget) {
      const box = event.currentTarget.getBoundingClientRect();
      if(event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom) onClose();
    }}}>
    <header className="split"><h2>{title}</h2><button type="button" className="quiet" onClick={onClose}>Close</button></header>
    {children}
  </dialog>;
}

export function Pagination({offset,count,total,next,onChange,unit}:{offset:number,count:number,total:number,next:number|null,onChange:(n:number)=>void,unit?:string}) {
  const previous=useRef(new Map<number,number>());
  if (total===0) return null;
  return <div className="pager"><span>{offset+1} to {offset+count} of {total} {unit}</span>
    <button className="quiet" disabled={offset===0} onClick={()=>onChange(previous.current.get(offset)??0)}>Previous</button>
    <button className="quiet" disabled={next===null} onClick={()=>{if(next!==null){previous.current.set(next,offset);onChange(next);}}}>Next</button></div>;
}
export function bytes(n:number) {
  if(n < 1024) return n.toLocaleString()+" B";
  if(n < 1048576) return (n/1024).toLocaleString(undefined,{maximumFractionDigits:1})+" KiB";
  if(n < 1073741824) return (n/1048576).toLocaleString(undefined,{maximumFractionDigits:1})+" MiB";
  return (n/1073741824).toLocaleString(undefined,{maximumFractionDigits:2})+" GiB";
}

export function Busy({label,percent,read,total,onCancel}:{label:string,percent:number|null,read?:number,total?:number,onCancel:()=>void}) {
  const sizes=percent!==null&&read!==undefined&&total?`${bytes(read)} of ${bytes(total)}`:"";
  return <div className="busy"><span role="status">{label}</span>
    <button className="quiet" onClick={onCancel}>Cancel</button>
    {percent!==null&&<div className="progress">
      <div className="progress-track" role="progressbar" aria-label="Bytes read" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
        aria-valuetext={sizes?`${percent}%, ${sizes}`:`${percent}%`}><div className="progress-fill" style={{width:`${percent}%`}}/></div>
      <div className="progress-meta meta" aria-hidden="true"><span>{percent}%</span>{sizes&&<span>{sizes}</span>}</div>
    </div>}
  </div>;
}
