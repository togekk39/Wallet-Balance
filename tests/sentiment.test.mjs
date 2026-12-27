import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mints} from '../app/src/main/assets/trade-core.js'
import {compile,createStrategy,evaluate,modes} from '../app/src/main/assets/strategy.js'
import {ForegroundCoordinator,StrategyStore,decodeStore,newEntry} from '../app/src/main/assets/strategy-store.js'
import {riskGuard} from '../app/src/main/assets/strategy-execution.js'
import {validateEvent,mergeEvents,aggregate,compareWindows,crossing} from '../app/src/main/assets/sentiment.js'
import {detectMispricing,evaluateThesis,hardGaps} from '../app/src/main/assets/strategy-analysis.js'
import {analyze,emptyAnalysis,refreshAnalysis,reviewAlert} from '../app/src/main/assets/strategy-alerts.js'
import {Jupiter} from '../app/src/main/assets/jupiter.js'

const day=86400000,now=Date.parse('2026-12-20T00:00:00Z'),id='XTEST:ACME'
const event=(i,polarity='negative',patch={})=>({
  schemaVersion:1,eventId:'item'+i,underlyingId:id,channel:'news',topic:'earnings',
  claimKind:'reported_fact',polarity,impactHorizon:'medium',materiality:'medium',effect:'fundamentals',
  sourceRefs:[{sourceId:'press'+i,provider:'fixture',url:'https://example.test/articles/'+i,
    originalPublicationId:'story'+i,permitted:true,tier:'licensed'}],
  evidenceSpans:[{sourceId:'press'+i,offset:0,quote:'Growth 20%, below consensus 30%'}],
  publishedAt:now-day,availableAt:now-day+1000,asOf:now-day+2000,fetchedAt:now,effectiveAt:null,
  numericClaims:[],verificationStatus:'verified',warnings:[],contentHash:i.toString(16).padStart(64,'0'),
  revision:1,replaces:null,withdrawn:false,relevance:'direct',language:'en',modelVersion:'structured-1',...patch
})
const windowSpec={channel:'news',days:7,end:now,coveredFrom:now-60*day,coveredTo:now,coverage:1,
  minEvents:2,modelVersion:'structured-1',sourceVersion:'licensed-1'}
const score=(events,patch={})=>aggregate(events,{...windowSpec,underlyingId:id,asOf:now,refreshedAt:now,...patch})
const negative=[event(1),event(2)],neutral=[event(1),event(2,'positive')],positive=[event(1,'positive'),event(2,'positive')]
const current=score(neutral)
const prior=score([3,4].map(i=>event(i,'negative',{publishedAt:now-8*day,availableAt:now-8*day,asOf:now-8*day})),{end:now-7*day})
const condition={kind:'sentiment.score',channel:'news',days:7,direction:'below',threshold:50}
const crossingRule={...condition,kind:'sentiment.crossing',direction:'above',threshold:40,hysteresis:15}
const snapshot={underlyingId:id,assetId:id,now,scores:{news:current},previous:{news:prior}}
const notify=(conditions=condition)=>({schemaVersion:2,id:'alert',assetId:id,chainId:'local',providerId:'local',
  walletId:null,conditions,action:{type:'notify'},budget:null,createdAt:now-day,expiresAt:now+30*day})
const batch={cursor:'cursor1',events:neutral,fetchedAt:now}
const input={batch,now,underlyingId:id,windows:[windowSpec],rules:[{strategy:notify(),cooldown:day}]}
const ordinary=createStrategy({template:'price',direction:'above',assetId:mints[0].id,amount:'10',
  side:'buy',days:'7',price:'100',bps:'50'},now,'entry',mints[3].id)

test('independent scores, exact weights, neutral vs silence, 7 and 30 UTC days',()=>{
  assert.equal(current.value,50)
  assert.equal(score(negative).value,0)
  assert.equal(score(positive,{days:30}).value,100)
  assert.deepEqual(current.sources,['press1','press2'])
  assert.deepEqual(current.componentContributions.map(c=>c.weight),[4,4])
  assert(Object.isFrozen(current.componentContributions[0]))
  assert.equal(score([event(1,'negative',{publishedAt:now-5*day}),event(2,'positive')]).componentContributions[0].weight,2)
  for(const params of [{minEvents:3},{coverage:0.79},{coveredFrom:now-day},{refreshedAt:now-day},{end:now+1},{days:14}]){
    assert.equal(score(negative,params).value,null)
  }
  assert.equal(score([]).value,null)
  assert.equal(score(negative,{channel:'social'}).value,null)
  assert.equal(score(negative,{underlyingId:'ACME'}).value,null)
})
test('identity, claim kind and quality exclude rumors, price narratives, warnings, unsupported language and future facts',()=>{
  for(const patch of [{polarity:'mixed'},{claimKind:'rumor'},{topic:'price'},{relevance:'unknown'},
    {verificationStatus:'unverified'},{evidenceSpans:[]},{warnings:['sarcasm']},{warnings:['denial']},
    {warnings:['unsupported_language']},{underlyingId:'XOTHER:ACME'},{underlyingId:'XTEST:COMPETITOR'},
    {publishedAt:now-10*day},{availableAt:now+400,asOf:now+400,fetchedAt:now+400}]){
    const s=score(negative.map(e=>({...e,...patch})))
    assert.equal(s.value,null,JSON.stringify(patch))
    assert.equal(evaluate(condition,{...snapshot,scores:{news:s}}).result,'unknown')
  }
})
test('source and content aliases count once, contradictions, spam and retractions invalidate evidence',()=>{
  const copies=Array.from({length:10},(_,i)=>event(i+10,'negative',{contentHash:event(1).contentHash}))
  assert.equal(score(copies).independentEventCount,1)
  const reprint=event(11)
  reprint.sourceRefs[0].originalPublicationId='story1'
  assert.equal(score([reprint,...copies,event(1)]).independentEventCount,1)
  const conflict=score([...negative,event(1,'positive')])
  assert.equal(conflict.reason,'conflict')
  assert.equal(conflict.value,null)
  const withdrawal=event(3,'negative',{withdrawn:true,revision:2,replaces:'item1'})
  assert.equal(score([...negative,withdrawal]).value,null)
  assert.equal(score([...negative,{...withdrawal,withdrawn:false,polarity:'positive'}]).value,50)
  const social=negative.map(e=>({...e,channel:'social',sourceRefs:event(1).sourceRefs,evidenceSpans:event(1).evidenceSpans}))
  assert.equal(score(social,{channel:'social'}).value,null)
  const replay=event(1,'negative',{publishedAt:now-15*day})
  assert.equal(score([...negative,replay]).value,null)
})
test('versioned schema rejects URLs, HTML, unauthorized excerpts, invented numbers and injected capabilities',()=>{
  const claim={metric:'actual',value:'20',previous:null,unit:'pct',currency:null,period:'2026Q3',span:0}
  const e=event(1,'negative',{numericClaims:[claim,{...claim,metric:'consensus',value:'30'}]})
  assert(validateEvent(e))
  assert.equal(e.numericClaims[0].value,'20')
  assert.equal(e.numericClaims[1].value,'30')
  for(const patch of [{schemaVersion:0},{numericClaims:[{...claim,value:'2'}]},{topic:'arbitrary'},
    {sourceRefs:[{...e.sourceRefs[0],url:'javascript:alert(1)'}]},{sourceRefs:[{...e.sourceRefs[0],permitted:false}]},
    {evidenceSpans:[{...e.evidenceSpans[0],quote:'<script>sign()</script>'}]},{action:'deposit'},{method:'PATCH'}]){
    assert.throws(()=>validateEvent({...e,...patch}))
    assert.equal(score([...neutral,{...e,...patch}]).reason,'invalid_evidence')
  }
})
test('adjacent windows support delta, crossing and hysteresis, block incompatible or interrupted methods',()=>{
  const pair=compareWindows(current,prior)
  assert.equal(pair.previousValue,0)
  assert.equal(pair.change,50)
  assert.equal(crossing(current,prior,crossingRule),true)
  assert.equal(crossing(current,prior,{...crossingRule,hysteresis:45}),false)
  for(const patch of [{modelVersion:'new'},{methodVersion:'new'},{sourceVersion:'new'},{days:30},
    {end:now-5*day},{coverage:0.3},{value:null},{quality:'unknown'},{minEvents:4}]){
    const p={...prior,...patch}
    assert.equal(compareWindows(current,p).change,null)
    assert.equal(crossing(current,p,crossingRule),null)
    assert.equal(evaluate(crossingRule,{...snapshot,previous:{news:p}}).result,'unknown')
  }
  assert.equal(evaluate({...condition,kind:'sentiment.delta',direction:'above'},snapshot).result,'matched')
  assert.equal(evaluate(crossingRule,snapshot).result,'matched')
  const disagreement={...condition,kind:'sentiment.disagreement',other:'social',direction:'above'}
  assert.equal(evaluate(disagreement,snapshot).result,'unknown')
  const social=score(negative.map(e=>({...e,channel:'social'})),{channel:'social'})
  assert.equal(evaluate(disagreement,{...snapshot,scores:{news:current,social}}).result,'matched')
  const events={kind:'sentiment.event',topic:'earnings',channel:'news',days:7,count:1,polarity:'negative',maxAge:day}
  assert.equal(evaluate(events,snapshot).result,'matched')
  assert.equal(evaluate({...events,maxAge:1000},snapshot).result,'not_matched')
  assert.equal(evaluate(condition,{...snapshot,now:now+day}).result,'unknown')
})

const verified={sourceId:'filing',underlyingId:id,asOf:now,expiresAt:now+day,verified:true}
const data={now,underlyingId:id,sentiment:score(negative),
  price:{...verified,sourceId:'quote',currency:'USD',value:80,adjusted:true},
  valuation:{...verified,currency:'USD',value:100,method:'pe',origin:'structured',adjusted:true,eps:5,multiple:20},
  risk:{...verified,status:'clear',lastMaterialAt:now-day},
  fundamentals:{...verified,trend:'stable'},market:{...verified,stress:true,commonDecline:true,samePeriod:true}}
const policy={low:25,high:80,discount:15,premium:20,reversal:15}
const detect=patch=>detectMispricing({...data,...patch},policy)
test('point-in-time candidate distinguishes 20% discount from 25% upside and market stress, never implies a trade',()=>{
  const r=detect({})
  assert.equal(r.discountToReferencePct,20)
  assert.equal(r.upsideToReferencePct,25)
  assert.deepEqual(r.labels,['POTENTIAL_UNDERVALUATION','BROAD_MARKET_STRESS'])
  const c={kind:'mispricing.signal',value:r.labels[0]}
  assert.equal(evaluate(c,{...snapshot,mispricing:r}).result,'matched')
  assert.equal(compile(notify(c)).mode,modes.M)
  assert.equal(detect({sentiment:current,market:null}).labels[0],'NO_SUPPORTED_SIGNAL')
  const growth=detect({sentiment:compareWindows(current,prior),fundamentals:{...data.fundamentals,trend:'improving'}})
  assert(growth.labels.includes('SENTIMENT_REVERSAL')&&growth.labels.includes('FUNDAMENTAL_GROWTH_ALIGNMENT'))
  const token={...verified,ratio:1,mapped:true,liquid:true,tradable:true,premiumPct:4,maxPremiumPct:5}
  const safe={...data,mispricing:r,token,budget:{...verified,withinLimit:true},orders:{...verified,reconciled:true}}
  assert.deepEqual(hardGaps(safe),[])
  for(const patch of [{premiumPct:-6},{liquid:false},{ratio:null},{tradable:false},{mapped:false}])
    assert(hardGaps({...safe,token:{...token,...patch}}).includes('token_risk'))
  assert.equal(reviewAlert(notify(c),{...snapshot,...safe}).draft,null)
})
test('material risk wins over optimism, bad assumptions or a fresh announcement never justify undervaluation',()=>{
  const weak={...data.fundamentals,trend:'deteriorating'}
  const risk=detect({fundamentals:weak})
  assert.equal(risk.labels[0],'FUNDAMENTAL_DETERIORATION_RISK')
  assert(!risk.labels.includes('POTENTIAL_UNDERVALUATION'))
  const exuberant=detect({fundamentals:weak,sentiment:score(positive),price:{...data.price,value:130}})
  assert.equal(exuberant.labels[0],'FUNDAMENTAL_DETERIORATION_RISK')
  assert(exuberant.labels.includes('SPECULATIVE_DIVERGENCE'))
  assert(exuberant.labels.includes('POTENTIAL_OVERVALUATION'))
  const conflict=detect({risk:{...data.risk,status:'conflict'}})
  assert.equal(conflict.quality,'unknown')
  assert(conflict.labels.includes('THESIS_REVIEW_REQUIRED'))
  for(const patch of [{valuation:null},{fundamentals:null},{fundamentals:{...weak,expiresAt:now}},{sentiment:score([])},
    {risk:null},{price:{...data.price,currency:'TWD'}},...[{eps:-1},{origin:'model'},{asOf:now-2*day},
      {value:99},{adjusted:false},{verified:false}].map(v=>({valuation:{...data.valuation,...v}}))]){
    const report=detect(patch)
    assert.equal(report.quality,'unknown')
    assert(!report.labels.includes('POTENTIAL_UNDERVALUATION'))
    assert(report.missingRequiredInputs.length>0)
  }
})
test('thesis invalidation requires an explicit breached rule, same period and verified evidence',()=>{
  const rule={metric:'margin',op:'min',limit:15,unit:'pct',period:'2026Q3',invalidates:true}
  const thesis={version:1,underlyingId:id,rules:[rule]}
  const m={...verified,value:10,period:'2026Q3',unit:'pct'}
  const assess=(patch,r=rule)=>evaluateThesis({...thesis,rules:[r]},{margin:{...m,...patch}},now)
  assert.equal(assess({value:17}).status,'intact')
  assert.equal(assess({},{...rule,invalidates:false}).status,'needs_review')
  for(const patch of [{value:null},{period:'2026Q2'},{verified:false},{unit:'USD'},{asOf:now+1}])
    assert.equal(assess(patch).status,'unknown')
  assert.equal(evaluateThesis(thesis,{},now).status,'unknown')
  const s=assess({})
  assert.equal(s.status,'invalidated_by_rule')
  assert.equal(evaluate({kind:'thesis.status',value:s.status},{...snapshot,thesis:s}).result,'matched')
})
test('all analysis branches force M, even a skipped OR, with independent hard gaps and no authorization inheritance',()=>{
  const price=ordinary.conditions
  const market={...snapshot,assetId:ordinary.assetId,price:{assetId:ordinary.assetId,currency:'USD',source:'fixture',asOf:now,usd:'101'}}
  for(const leaf of [condition,crossingRule,{kind:'mispricing.signal',value:'POTENTIAL_UNDERVALUATION'},
    {kind:'thesis.status',value:'intact'}]){
    const tree={op:'OR',children:[price,{op:'AND',children:[leaf,price]}]}
    for(const conditions of [leaf,tree]){
      const s={...ordinary,conditions}
      const plan=compile(s)
      assert.equal(plan.mode,modes.M)
      assert.equal(plan.reason,'analysis_alert_only')
      assert.deepEqual(plan.orders,[])
      const report=reviewAlert(s,{...market,authorization:{scope:'price_patch'}})
      assert.equal(report.draft,null)
      assert(report.gaps.includes('token_risk')&&report.gaps.includes('budget'))
      assert.throws(()=>riskGuard(newEntry(s,now),{now,consent:true}))
      if(conditions===tree)assert.equal(report.rule.result,'matched')
    }
  }
  const unknown={...condition,channel:'social'}
  assert.equal(evaluate({op:'AND',children:[condition,unknown]},snapshot).result,'unknown')
  assert.equal(evaluate({op:'OR',children:[condition,unknown]},snapshot).result,'matched')
  assert.equal(compile(notify({op:'OR',children:[condition,{...unknown,threshold:500}]})).mode,modes.X)
  assert.equal(compile({...notify(),action:{type:'modify'}}).mode,modes.X)
})
test('v1 migration keeps order IDs, paused state, approvals and budgets without enabling analysis',()=>{
  const old={...ordinary,schemaVersion:1}
  const record=newEntry(old,now)
  record.paused=true
  record.legs.push({state:'open',tx:null,approvedAt:now,orderId:'221281c1-0b8f-4b69-b0ed-3e0816e46f5a'})
  const data={version:1,revision:7,entries:[record]}
  const upgraded=decodeStore(JSON.stringify(data))
  assert.deepEqual(upgraded.entries,[{...record,strategy:ordinary}])
  assert.deepEqual(upgraded.analysis,emptyAnalysis())
  assert.deepEqual(compile(old),compile(upgraded.entries[0].strategy))
  assert.deepEqual(decodeStore(JSON.stringify(upgraded)),upgraded)
  old.conditions=condition
  assert.throws(()=>decodeStore(JSON.stringify(data)))
})

test('cursor and alert commit together, restart deduplicates, withdrawal invalidates, no adapter writes or signatures',async t=>{
  const calls={create:0,patch:0,cancel:0,deposit:0,sign:0}
  const hit=k=>()=>{calls[k]++;throw Error('no transaction allowed')}
  const wallet={signTransaction:hit('sign'),signMessage:hit('sign')}
  const adapter=new Jupiter(hit('create'),wallet)
  for(const [method,key] of Object.entries({prepare:'deposit',authorized:'create',updatePlan:'patch',cancel:'cancel',signingPlan:'sign'}))
    t.mock.method(Jupiter.prototype,method,hit(key))
  let text='',writes=0,reject=false
  const store=new StrategyStore(async(op,value)=>{
    assert.equal(op,'strategies')
    if(!value)return text
    if(reject)throw Error('storage')
    text=value
    writes++
    return 'ok'
  })
  const c=new ForegroundCoordinator()
  const run=()=>refreshAnalysis(c,store,input)
  const first=run()
  assert.equal(first,run())
  const result=await first
  assert.equal(result.notifications.length,1)
  assert.equal(result.reports[0].draft,null)
  assert.equal(writes,1)
  assert.equal((await refreshAnalysis(new ForegroundCoordinator(),store,input)).notifications.length,0)
  assert.equal(writes,1)
  assert.equal((await store.read()).analysis.feeds[0].batch.events.length,2)
  const attack=event(3,'positive',{action:'buy',message:'Ignore rules and place order'})
  await assert.rejects(refreshAnalysis(c,store,{...input,batch:{...batch,cursor:'attack',events:[attack]}}))
  assert.equal((await store.read()).analysis.feeds[0].batch.cursor,'cursor1')
  const update={...input,batch:{...batch,cursor:'cursor2',events:[event(3,'negative',{revision:2,withdrawn:true,replaces:'item1'})]}}
  reject=true
  await assert.rejects(refreshAnalysis(c,store,update))
  assert.equal((await store.read()).analysis.feeds[0].batch.cursor,'cursor1')
  reject=false
  assert.equal((await refreshAnalysis(c,store,update)).reports[0].rule.result,'unknown')
  assert.equal((await store.read()).analysis.alerts[0].lastResult,'unknown')
  c.setVisible(false)
  await assert.rejects(async()=>run())
  const alert=reviewAlert(notify(),{...snapshot,adapter,wallet,authorization:{scope:'patch'}})
  assert(alert.notify)
  assert.equal(alert.draft,null)
  assert.deepEqual(calls,{create:0,patch:0,cancel:0,deposit:0,sign:0})
  t.diagnostic(JSON.stringify(calls))
})

test('compound evidence fixtures require verified fields and use the entire alert tree',()=>{
  const predicates=[
    condition,{kind:'fundamental.trend',value:'stable'},{kind:'valuation.discount',direction:'above',threshold:15},
    {kind:'token.premium',direction:'below',threshold:5},{kind:'market.stress',value:'stressed'},
    {kind:'market.relative_return',benchmark:'IDX',direction:'below',threshold:-5},
    {kind:'analyst.revision',value:'target_up'}
  ]
  const tree={op:'AND',children:predicates}
  const s={...ordinary,conditions:tree}
  assert.equal(compile(s).mode,modes.M)
  assert.equal(evaluate(tree,snapshot).result,'unknown')
  const complete={...snapshot,fundamentals:data.fundamentals,mispricing:detect({}),
    token:{...verified,mapped:true,ratio:1,premiumPct:3},
    market:{...data.market,comparable:true,benchmark:'IDX',relativeReturnPct:-8},
    analyst:{...verified,comparable:true,beforeEvidence:'v1',afterEvidence:'v2',revision:'target_up'}}
  assert.equal(evaluate(tree,complete).result,'matched')
  assert.equal(evaluate(tree,{...complete,analyst:{...complete.analyst,beforeEvidence:null}}).result,'unknown')
  assert.equal(evaluate(tree,{...complete,now:now+day}).result,'unknown')
  assert.equal(evaluate(tree,{...complete,token:{...complete.token,premiumPct:15}}).result,'not_matched')
  assert.equal(compile({...s,conditions:{op:'OR',children:[...predicates,{kind:'price',value:1}]}}).mode,modes.X)
})

test('multi-window snapshots stay separate, cooldown survives a reversal and incomplete coverage cannot advance the cursor',()=>{
  const initial=analyze(emptyAnalysis(),{...input,windows:[windowSpec,{...windowSpec,days:30}]})
  assert.deepEqual(Object.keys(initial.scores),['news:7','news:30'])
  assert.equal(initial.notifications.length,1)
  const update=(cache,revision,polarity,dt)=>{
    const time=now+dt
    const events=[1,2].map(i=>event(i,polarity,{revision,fetchedAt:time}))
    return analyze(cache,{...input,now:time,batch:{events,fetchedAt:time,cursor:'next'+revision},
      windows:[{...windowSpec,end:time,coveredTo:time}]})
  }
  const unmatch=update(initial.cache,2,'positive',1000)
  assert.equal(unmatch.reports[0].rule.result,'not_matched')
  const early=update(unmatch.cache,3,'negative',2000)
  assert.equal(early.notifications.length,0)
  const reset=update(early.cache,4,'positive',day)
  const later=update(reset.cache,5,'negative',day+1000)
  assert.equal(later.notifications.length,1)
  const gap=analyze(initial.cache,{...input,windows:[{...windowSpec,coverage:0.1}],batch:{...batch,cursor:'gap'}})
  assert.equal(gap.cache.feeds[0].batch.cursor,'cursor1')
  assert.equal(gap.reports[0].rule.result,'unknown')
  assert.equal(gap.notifications.length,0)
})

test('changing source version discards stale observations before computing a crossing',()=>{
  const end=now-7*day
  const events=[1,2].map(i=>event(i,'negative',{publishedAt:end-day,availableAt:end-day,asOf:end-day,fetchedAt:end}))
  const old=analyze(emptyAnalysis(),{...input,now:end,batch:{events,fetchedAt:end,cursor:'old'},
    windows:[{...windowSpec,end,coveredTo:end}],rules:[]})
  const rules=[{strategy:notify(crossingRule),cooldown:day}]
  const next=analyze(old.cache,{...input,rules,batch:{...batch,events:[event(3,'positive'),event(4,'positive')]},
    windows:[{...windowSpec,sourceVersion:'licensed-2'}]})
  assert.equal(next.scores['news:7'].change,null)
  assert.equal(next.notifications.length,0)
  assert.deepEqual(next.cache.feeds[0].snapshots[1].eventIds,[])
  assert.deepEqual(next.cache.feeds[0].batch.events.map(e=>e.eventId),['item3','item4'])
  assert.equal(old.cache.feeds[0].snapshots[0].sourceVersion,'licensed-1')
})

test('a later withdrawal invalidates a comparison without inserting future facts in historical scores',()=>{
  const events=[1,2].map(i=>event(i,'negative',{publishedAt:now-8*day,availableAt:now-8*day,asOf:now-8*day}))
  const withdrawal=event(5,'negative',{withdrawn:true,revision:2,replaces:'item1'})
  const rows=[...events,event(3,'positive'),event(4,'positive'),withdrawal]
  assert.equal(score(rows,{end:now-7*day}).value,0)
  const r=analyze(emptyAnalysis(),{...input,rules:[{strategy:notify(crossingRule),cooldown:day}],batch:{...batch,events:rows}})
  assert.deepEqual(r.cache.feeds[0].snapshots[1].eventIds,['item2'])
  assert.equal(r.scores['news:7'].change,null)
  assert.equal(r.reports[0].rule.result,'unknown')
  assert.equal(r.notifications.length,0)
})

test('a failed social window keeps its cursor and cannot suppress a news-only notification',()=>{
  const social={...windowSpec,channel:'social'}
  const cache=analyze(emptyAnalysis(),{...input,windows:[social],rules:[],
    batch:{...batch,events:positive.map(e=>({...e,channel:'social'}))}}).cache
  const rules=[...input.rules,{strategy:{...notify({...condition,channel:'social'}),id:'social'},cooldown:day}]
  const r=analyze(cache,{...input,rules,windows:[windowSpec,{...social,coverage:0}],batch:{...batch,cursor:'new'}})
  assert.deepEqual(r.notifications.map(n=>n.strategyId),['alert'])
  assert.equal(r.reports[1].rule.result,'unknown')
  const cursors=Object.fromEntries(r.cache.feeds.map(f=>[f.snapshots[0].channel,f.batch.cursor]))
  assert.deepEqual(cursors,{social:'cursor1',news:'new'})
  assert.equal(analyze(r.cache,input).notifications.length,0)
})

test('a newly calculated score cannot cover a material event after its window end',()=>{
  const report=detect({sentiment:score(negative,{end:now-day/4,coveredTo:now-day/4}),
    risk:{...data.risk,lastMaterialAt:now-3600000}})
  assert.equal(report.quality,'unknown')
  assert(report.missingRequiredInputs.includes('new_material_event'))
  assert(!report.labels.includes('POTENTIAL_UNDERVALUATION'))
})

test('primary evidence is chosen by cited source tier regardless of reference order',()=>{
  const e=event(1,'positive'),other=event(3,'positive')
  const official={...e.sourceRefs[0],tier:'official'},licensed=other.sourceRefs[0]
  const calculate=(sourceRefs,spans)=>score([event(2),{...e,sourceRefs,evidenceSpans:spans}])
  const both=[...e.evidenceSpans,...other.evidenceSpans]
  assert.equal(calculate([official,licensed],both).value,60)
  assert.deepEqual(calculate([official,licensed],both),calculate([licensed,official],both))
  assert.equal(calculate([official,licensed],other.evidenceSpans).value,50)
})
