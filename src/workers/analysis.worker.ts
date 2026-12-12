import {AnalysisSession} from './session'
import {packedBytes} from './transfer'
import {limits} from '../domain/types'
const current=new AnalysisSession()
let tail:Promise<void>=Promise.resolve()
// Serialize state changes. Terminating this worker cancels queued and active work.
self.addEventListener('message',event=>{
  const request=event.data
  if(!request || !Number.isSafeInteger(request.id) || typeof request.op!=='string') return
  const {id,op,...fields}=request
  tail=tail.then(async()=>{
    try {
      const data=await current.run(op,fields,chunk=>self.postMessage({id,chunk},{transfer:[chunk]}))
      const reply={id,ok:true,data}
      if(packedBytes(reply)>limits.workerBytes) throw new Error('This response exceeds the transfer limit. Choose a smaller page.')
      self.postMessage(reply)
    } catch(e) {
      self.postMessage({id,ok:false,error:e instanceof Error?e.message.slice(0,300):'Local analysis failed. Choose the export again.'})
    }
  })
})
