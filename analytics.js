(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.Analytics=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 function summarize(sales){const active=sales.filter(s=>!s.voided);const profit=active.reduce((n,s)=>n+s.profit,0),rounds=active.reduce((n,s)=>n+s.qty,0),mails=active.reduce((n,s)=>n+s.mailEquivalent,0);return {profit,rounds,mails,trades:active.length,perRound:rounds?profit/rounds:null,perMail:mails?profit/mails:null};}
 function byDay(sales){const days={};for(const s of sales.filter(s=>!s.voided)){const key=s.date.slice(0,10);(days[key]??=[]).push(s);}return Object.fromEntries(Object.entries(days).map(([key,list])=>[key,{...summarize(list),sales:list}]));}
 return {summarize,byDay};
});
