/** A generated public example. No personal export is bundled with the application. */
export function sampleFile() {
  const messages = [
    'Always include a source reference in the handoff.',
    'I prefer a short morning progress report.',
    'Our project builds a neighborhood reading list.',
    'We decided to pilot the reading list in January.',
    'I need to review the first draft tomorrow.',
    'First collect book suggestions. Then group the list by genre.',
    'The reading room is open on Fridays.',
    'Please send the draft to reader@example.invalid.',
  ]
  const mapping:Record<string,unknown>={root:{id:'root',parent:null,children:['m1'],message:null}}
  messages.forEach((text,i)=>{
    const id=`m${i+1}`
    mapping[id]={id,parent:i===0?'root':`m${i}`,children:i+1===messages.length?[]:[`m${i+2}`],
      message:{id,author:{role:'user'},create_time:null,content:{content_type:'text',parts:[text]}}}
  })
  return new File([JSON.stringify([{id:'example-conversation',mapping,current_node:`m${messages.length}`}])],'conversations.json',{type:'application/json'})
}
