(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.Analytics=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 function summarize(sales){const active=sales.filter(s=>!s.voided);const profit=active.reduce((n,s)=>n+s.profit,0),rounds=active.reduce((n,s)=>n+s.qty,0),mails=active.reduce((n,s)=>n+s.mailEquivalent,0),mailDays=active.reduce((n,s)=>n+(s.mailDays||s.mailEquivalent),0),mailCycles=active.reduce((n,s)=>n+(s.mailCycles||s.mailEquivalent),0);return {profit,rounds,mails,mailDays,mailCycles,trades:active.length,perRound:rounds?profit/rounds:null,perMail:mails?profit/mails:null,perMailDay:mailDays?profit/mailDays:null,perMailCycle:mailCycles?profit/mailCycles:null};}
 function byDay(sales){const days={};for(const s of sales.filter(s=>!s.voided)){const key=s.date.slice(0,10);(days[key]??=[]).push(s);}return Object.fromEntries(Object.entries(days).map(([key,list])=>[key,{...summarize(list),sales:list}]));}
 function estimateSale(qty,price){
  if(!Number.isSafeInteger(qty)||qty<1||!Number.isSafeInteger(price)||price<1)throw new Error('估算数量或价格无效');
  const gross=BigInt(qty)*BigInt(price),fee=(gross*13n+99n)/100n;
  if(gross>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('估算金额超出范围');
  return {gross:Number(gross),fee:Number(fee),net:Number(gross-fee)};
 }
 function estimateInventory(batches,quotes={},manual={},now=Date.now()){
  const map=new Map();for(const b of batches.filter(b=>!b.voided&&b.remaining>0)){
   if(!map.has(b.ammoId))map.set(b.ammoId,{ammoId:b.ammoId,qty:0,cost:0,mailEquivalent:0,mailCycles:0,mailDays:0,batches:[]});
   const r=map.get(b.ammoId),m=b.remaining/b.capacity;r.qty+=b.remaining;r.cost+=b.remaining*b.unitCost+b.mailCostRemaining;r.mailEquivalent+=m;r.mailCycles+=m*(1+b.renewalIds.length);r.mailDays+=m*Math.max(1,(now-new Date(b.date))/86400000);r.batches.push(b);
  }
  const rows=[...map.values()].map(r=>{
   const override=manual[r.ammoId],q=quotes[r.ammoId],manualPrice=Number.isSafeInteger(override)&&override>0,price=manualPrice?override:q?.price;
   const breakEven=Number((BigInt(r.cost)*100n+BigInt(r.qty)*87n-1n)/(BigInt(r.qty)*87n));
   let estimate=null;try{if(price)estimate=estimateSale(r.qty,price);}catch{}
   return {...r,breakEven,price:estimate?price:null,manual:manualPrice,quotedAt:manualPrice?null:q?.quotedAt,...(estimate||{gross:null,fee:null,net:null}),profit:estimate?estimate.net-r.cost:null,returnRate:estimate&&r.cost?(estimate.net-r.cost)/r.cost:null};
  });
  const covered=rows.filter(r=>r.profit!==null),missing=rows.filter(r=>r.profit===null),sum=(list,key)=>list.reduce((n,r)=>n+r[key],0);
  return {rows,totalCost:sum(rows,'cost'),coveredCost:sum(covered,'cost'),excludedCost:sum(missing,'cost'),gross:sum(covered,'gross'),fee:sum(covered,'fee'),net:sum(covered,'net'),profit:sum(covered,'profit'),coveredCount:covered.length,missingCount:missing.length,totalQty:sum(rows,'qty'),coveredQty:sum(covered,'qty')};
 }
 return {summarize,byDay,estimateSale,estimateInventory};
});
