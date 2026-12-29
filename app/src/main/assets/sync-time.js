// Discovery/empty-account checks use elapsed time, independent of midnight,
// time zones, and daylight saving. A future timestamp cannot defer a check.
export function scanDue(at,now=Date.now()){
  return !Number.isSafeInteger(at)||at<=0||at>now||now-at>=24*60*60*1000
}

// Usage resets at local midnight. Do not use a UTC date or a rolling 24h.
export function localDay(now=Date.now()){
  const d=new Date(now)
  return d.getFullYear()*10000+(d.getMonth()+1)*100+d.getDate()
}
