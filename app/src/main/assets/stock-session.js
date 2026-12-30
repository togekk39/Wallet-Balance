// Scheduled US equity sessions only. A DEX may still quote outside these
// hours. No equity quote permission or device time zone is required.
const day=86_400_000,hour=3_600_000
const easternHour=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',hour12:false})
const days=new Map()

// Gregorian Easter (Meeus/Jones/Butcher), minus two days for Good Friday.
function goodFriday(year){
  const a=year%19,b=Math.floor(year/100),c=year%100
  const f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3)
  const h=(19*a+b-Math.floor(b/4)-g+15)%30
  const l=(32+2*(b%4)+2*Math.floor(c/4)-h-c%4)%7
  const m=Math.floor((a+11*h+22*l)/451)
  const n=h+l-7*m+114
  return Date.UTC(year,Math.floor(n/31)-1,n%31+1)-2*day
}

function schedule(date){
  const d=new Date(date),weekday=d.getUTCDay()
  if(weekday===0||weekday===6)return null
  const year=d.getUTCFullYear(),month=d.getUTCMonth()+1,num=d.getUTCDate()
  const monday=weekday===1,friday=weekday===5
  const observed=n=>num===n||monday&&num===n+1||friday&&num===n-1
  // New Year's Day on Saturday does not close the prior calendar year.
  if(month===1&&(num===1||monday&&num===2)||
     (month===1||month===2)&&monday&&num>=15&&num<=21||
     date===goodFriday(year)||month===5&&monday&&num>=25||
     year>=2022&&month===6&&observed(19)||month===7&&observed(4)||
     month===9&&monday&&num<=7||month===11&&weekday===4&&num>=22&&num<=28||
     month===12&&observed(25))return null
  const early=month===7&&num===3||month===11&&friday&&num>=23&&num<=29||month===12&&num===24
  // Both boundaries fall on the same UTC date. Noon UTC is 07:00 or
  // 08:00 in New York, including on either side of a DST weekend.
  const midnight=date+(12-Number(easternHour.format(date+12*hour)))*hour
  return {open:midnight+9.5*hour,close:midnight+(early?13:16)*hour}
}

export function hours(time){
  const date=Math.floor(time/day)*day
  if(!days.has(date)){
    if(days.size>=12)days.clear()
    days.set(date,schedule(date))
  }
  return days.get(date)
}

export function stockSession(time){
  const session=hours(time)
  return session&&time>=session.open&&time<session.close?session.open:0
}

export function lastStockClose(time){
  for(let i=0;i<=7;i++){
    const session=hours(time-i*day)
    if(session&&session.close<=time)return session.close
  }
  return 0
}

export function nextStockBoundary(time){
  const session=hours(time)
  if(time<session?.open)return session.open
  if(time<session?.close)return session.close
  for(let i=1;i<=7;i++){
    const next=hours(time+i*day)
    if(next)return next.open
  }
  return time+day
}
