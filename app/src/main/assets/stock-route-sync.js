// The service owns the queue and the encrypted checkpoints. The screen
// watches counts and asks only for results it has not already consumed.
export function stockRouteSync(call,feed,{enabled,paint,finish,fail}){
  let active,paused=false

  function follow(ready,tickers=[],restoring=false){
    const run=active={ready,pending:new Set(tickers),offset:0,restoring}
    async function watch(){
      try{
        let data=await ready
        while(data){
          const s=run.snapshot=JSON.parse(data)
          if(enabled()&&(run.restoring||s.done>run.offset)){
            const changes=JSON.parse(await call('quoteRoutesRead',s.id+':'+run.offset))
            if(enabled()){
              for(const ticker of changes.pending)run.pending.add(ticker)
              for(const item of changes.results){
                run.pending.delete(item.ticker)
                feed.accept(item)
              }
              run.offset+=changes.results.length
            }
          }
          if(s.finished)break
          paint(s,run.restoring)
          run.restoring=false
          data=await call('quoteRoutesWatch',s.token)
        }
      }finally{
        const s=run.snapshot
        run.closing=true
        if(!s?.finished||s.reason)paused=true
        if(s){
          if(!s.finished)await call('quoteRoutesCancel',s.id).catch(fail)
          await call('quoteRoutesAck',s.id).catch(fail)
        }
        active=null
        finish(s,run.cancelled)
      }
    }
    run.task=watch().catch(fail)
  }

  function request(tickers,detail=false,force=false){
    const {routes,delay}=feed.plan(tickers,detail,force)
    if(!enabled()||!routes.length||paused&&!force||active?.cancelled)return delay
    paused=false
    const run=active
    const add=routes.filter(ticker=>!run?.pending.has(ticker))
    if(!add.length&&!detail)return delay
    const batch=JSON.stringify({routes:detail?routes:add,priority:detail||undefined,manual:force||undefined})
    if(!run)follow(call('quoteRoutesStart',batch),routes)
    else{
      for(const ticker of add)run.pending.add(ticker)
      // An addition racing the final result must wait for the old service
      // to be acknowledged before starting another session.
      const append=async()=>{
        await run.ready
        if(!enabled()||run.cancelled)return
        if(!run.closing&&await call('quoteRoutesAdd',batch))return
        await run.task
        if(enabled()&&!run.cancelled&&add.length)request(add,detail,force)
      }
      append().catch(fail)
    }
    return delay
  }

  async function stop(){
    paused=true
    const run=active
    if(!run)return
    run.cancelled=true
    await run.ready.catch(()=>{})
    if(run.snapshot&&!run.snapshot.finished)await call('quoteRoutesCancel',run.snapshot.id)
    await run.task
  }

  return {request,stop,restore:data=>follow(Promise.resolve(data),[],true),
    get snapshot(){return active?.snapshot},
    pending:ticker=>active?.pending.has(ticker),resume:()=>{paused=false}}
}
