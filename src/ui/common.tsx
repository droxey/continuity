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
  return (n/1048576).toLocaleString(undefined,{maximumFractionDigits:1})+" MiB";
}
