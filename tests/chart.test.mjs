import test from 'node:test'
import assert from 'node:assert/strict'
import {chartWindow, plot} from '../app/src/main/assets/chart.js'
import {chartHoldings, buildPortfolio} from '../app/src/main/assets/portfolio.js'

const now=Date.UTC(2026,1,10,12), day=86400000

test('a cached day cannot fill the x-axis or masquerade as a year',()=>{
  const series=[[now-day,91],[now-day/2,105],[now,92]]
  const daily=chartWindow(series,1,now)
  const annual=chartWindow(series,365,now)
  assert.equal(daily.low,91)
  assert.equal(daily.high,105)
  assert.equal(daily.partial,false)
  assert.equal(annual.partial,true)
  assert.equal(annual.to-annual.from,365*day)
  assert.deepEqual(annual.points,series)
  assert.match(plot(daily,false),/d="M0,/)
  assert.match(plot(annual,false),/d="M359\.01,/)
  assert.notEqual(plot(daily,false),plot(annual,false))
  assert.equal(chartWindow(series,999,now).from,series[0][0])
})

test('all fixed windows omit stale observations and bound the high and low to that period',()=>{
  const spans=[1,7,30,90,365]
  const series=[...spans].reverse().map(days=>[now-days*day,days])
  series.push([now,0.5])
  for(const [i,days] of spans.entries()){
    const range=chartWindow(series,days,now)
    assert.equal(range.points.length,i+2)
    assert.equal(range.high,days)
    assert.equal(range.low,0.5)
    assert.equal(range.to-range.from,days*day)
    assert.equal(range.partial,false)
  }
  assert.equal(chartWindow(series,1,now+2*day).points.length,0)
})

test('a single current quote cannot destroy the history of a priced basket or enter its historic value',()=>{
  const solana={tokens:{X:{symbol:'NVDAx',coingecko:'nvidia-xstock'}}}
  const model=buildPortfolio({solana},{solana:{'@native':3,X:2}},[],a=>({
    series:a.stock?[[now-day,100],[now,110]]:[[now,50]]
  }),'USD',now)
  const plot=chartHoldings(model.total,now-day,now)
  assert.equal(model.total.value,370)
  assert.match(plot.subset,/1 \/ 2/)
  assert.deepEqual(plot.series,[[now-day,200],[now,220]])
})
