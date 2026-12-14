(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.Mail=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const SLOTS=25+45+2+5,DAY_MS=24*60*60*1000,VALID_DAYS=30;
  function stackSize(ammo){return ammo&&(ammo.caliber==='12 Gauge'||ammo.caliber==='复合弓箭矢')?20:60;}
  function capacity(size){if(!Number.isSafeInteger(size)||size<1||size>10000)throw new Error('每格发数需为 1 至 10,000 的整数');return SLOTS*size;}
  function quantity(value,unit,size){const n=Number(value),factor=unit==='mail'?capacity(size):unit==='slot'?size:unit==='round'?1:0;if(!Number.isSafeInteger(n)||n<1||!factor||!Number.isSafeInteger(n*factor)||n*factor>10000000)throw new Error('请输入有效的整数数量，最多一千万发');return n*factor;}
  function localTime(d){const p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;}
  function expiresAt(date){return localTime(new Date(new Date(date).getTime()+VALID_DAYS*DAY_MS));}
  function daysLeft(expiry,now=Date.now()){return Math.ceil((new Date(expiry).getTime()-now)/DAY_MS);}
  function allocatedFee(fee,qty,remaining){if(!Number.isSafeInteger(fee)||fee<0||!Number.isSafeInteger(qty)||qty<0||qty>remaining||!Number.isSafeInteger(remaining)||remaining<1)throw new Error('损耗分摊参数无效');return qty===remaining?fee:Number(BigInt(fee)*BigInt(qty)/BigInt(remaining));}
  return {SLOTS,DAY_MS,VALID_DAYS,stackSize,capacity,quantity,localTime,expiresAt,daysLeft,allocatedFee};
});
