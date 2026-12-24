// Model the route service's private bridge on a second WebView. A reload
// replaces only the Activity, leaving the real quote worker and queue alive.
const assert=require('node:assert/strict')
module.exports=async function routeService(browser,assets,native,errors,clock=()=>0){
  const worker=await browser.newPage()
  await worker.route('**/*',assets)
  worker.on('pageerror',e=>errors.push(e.message))
  let run,listener,serial=0
  const snapshot=()=>JSON.stringify(run.status)
  function publish(patch={}){
    Object.assign(run.status,patch,{token:String(++serial)})
    const reply=listener
    listener=null
    reply?.(snapshot())
  }
  function add(value){
    const {routes,priority,manual}=JSON.parse(value)
    const {tickers}=require('../app/src/main/assets/stock-mints.json')
    assert(routes.every(code=>tickers[code]||routes.length===1&&priority&&manual))
    assert(routes.length&&routes.every(t=>/^[A-Z]{1,6}(-[A-Z])?$/.test(t)))
    for(const ticker of routes)run.pending.add(ticker)
    if(priority&&run.current!==routes[0])run.priority=routes[0]
    publish({total:run.results.length+run.pending.size})
  }
  await worker.exposeFunction('routeCall',async(id,op,value)=>{
    const job=run
    if(!job||job.status.id!==id||job.status.finished)return null
    if(op==='plan')return '{"routes":true}'
    if(op==='routeNext'){
      if(value){
        const item=JSON.parse(value)
        assert.equal(item.ticker,job.current)
        job.pending.delete(job.current)
        job.results.push(item)
        if(item.rows.length)job.status.hits++
        if(item.failed)job.status.errors++
      }
      job.current=job.priority||job.pending.values().next().value
      job.priority=null
      publish({done:job.results.length,finished:!job.current})
      return job.current||null
    }
    assert(['stockTokens','stockTokenRoute','stockRoutes'].includes(op),op)
    const result=await native(op,value)
    return run===job&&!job.status.finished?result:null
  })
  await worker.addInitScript(()=>{
    const fixed=Number(new URL(location.href).searchParams.get('time'))
    if(fixed)Date.now=()=>fixed
    const session=location.hash.slice(1)
    window.Luma={
      async post(id,op,value){
        const data=await window.routeCall(session,op,value)
        if(data==null)return
        if(data.status)window.receive(id,false,btoa('HTTP '+data.status),data.status,data.retryAfterMs)
        else window.receive(id,true,btoa(unescape(encodeURIComponent(data))))
      },
      finish:()=>{throw Error('Unexpected route worker termination')}
    }
  })
  return async(op,value)=>{
    if(op==='revoke'){
      if(run&&!run.status.finished)publish({finished:true,reason:'cancel'})
      run=null
      listener=null
      return ''
    }
    if(op==='quoteRoutesStart'){
      assert(!run,'duplicate route start '+value+' while '+JSON.stringify(run?.status))
      const id=String(++serial)
      run={status:{id,done:0,hits:0,errors:0,visible:true,finished:false},pending:new Set(),results:[]}
      add(value)
      const initial=snapshot()
      worker.goto('https://appassets.androidplatform.net/quote-worker.html?routes='+id+'&time='+clock()+'#'+id)
        .catch(error=>{if(run?.status.id===id)errors.push(error.message)})
      return initial
    }
    if(op==='quoteRoutesAdd'){
      if(!run||run.status.finished)return ''
      add(value)
      return run.status.id
    }
    if(op==='quoteRoutesWatch'){
      if(!run)return ''
      if(run.status.finished||run.status.token!==value)return snapshot()
      return new Promise(resolve=>listener=resolve)
    }
    if(op==='quoteRoutesRead'){
      const [id,offset]=value.split(':')
      assert.equal(id,run.status.id)
      return JSON.stringify({results:run.results.slice(+offset),pending:[...run.pending]})
    }
    assert.equal(run.status.id,value)
    if(op==='quoteRoutesCancel')publish({finished:true,reason:'cancel'})
    else{
      assert.equal(op,'quoteRoutesAck')
      assert(run.status.finished)
      run=null
    }
    return ''
  }
}
