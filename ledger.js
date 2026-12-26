const {randomUUID}=require('node:crypto');
const Mail=require('./mail');
const MAX_MONEY=9_000_000_000_000_000;
function assert(ok,message){if(!ok)throw new Error(message);}
function integer(n,label,min=0,max=MAX_MONEY){assert(Number.isSafeInteger(n)&&n>=min&&n<=max,`${label}超出范围或格式不正确`);return n;}
function money(value){
  assert(typeof value==='string'&&/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(value.trim()),'金额需为非负数字，最多两位小数');
  const [a,b='']=value.trim().split('.');return integer(Number(a)*100+Number(b.padEnd(2,'0')),'金额');
}
function date(value){
  assert(typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value),'请填写有效的交易时间');
  const d=new Date(value);assert(Number.isFinite(d.getTime())&&Mail.localTime(d)===value,'交易时间不存在');return value;
}
function blank(){return {schemaVersion:1,customAmmo:[],events:[]};}
function validateDoc(doc,catalog){
  assert(doc&&doc.schemaVersion===1&&Array.isArray(doc.events)&&Array.isArray(doc.customAmmo),'备份格式或版本不支持');
  assert(doc.events.length<=100000&&doc.customAmmo.length<=1000,'记录过多');
  const known=new Map(catalog.map(a=>[a.id,a]));
  for(const a of doc.customAmmo){
    assert(a&&typeof a.id==='string'&&/^custom-[\w-]+$/.test(a.id)&&!known.has(a.id),'自定义子弹编号不正确或重复');
    assert(typeof a.name==='string'&&a.name.trim().length>0&&a.name.length<=100,'子弹名称不正确');
    assert(typeof a.caliber==='string'&&a.caliber.length>0&&a.caliber.length<=40,'口径不正确');
    integer(a.level,'等级',0,7);known.set(a.id,a);
  }
  const batches=[],sales=[],renewals=[],byId=new Map(),used=new Set();
  const soldFrom=(id,after=-1)=>sales.some(s=>!s.voided&&s.eventIndex>after&&s.allocations.some(a=>a.batchId===id));
  const renewedAfter=(id,after=-1)=>renewals.some(r=>!r.voided&&r.batchId===id&&r.eventIndex>after);
  for(let eventIndex=0;eventIndex<doc.events.length;eventIndex++){
    const e=doc.events[eventIndex];
    assert(e&&typeof e.id==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(e.id)&&!used.has(e.id),'交易编号重复或无效');used.add(e.id);
    date(e.date);assert(typeof e.note==='string'&&e.note.length<=500,'备注最多500字');
    if(e.type==='purchase'){
      assert(known.has(e.ammoId),'存在未知子弹，请先添加到子弹库');integer(e.qty,'数量',1,10000000);integer(e.unitCost,'购入单价',1);integer(e.qty*e.unitCost,'购入总成本');
      const size=e.mail?.stackSize??Mail.stackSize(known.get(e.ammoId));integer(size,'每格发数',1,10000);
      if(e.mail!==undefined){assert(e.mail&&typeof e.mail==='object','邮件格式不正确');if(e.mail.groupId!==undefined)assert(typeof e.mail.groupId==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(e.mail.groupId),'购入批次编号无效');assert(e.qty<=Mail.capacity(size),'单封邮件超过77格容量');}
      const b={...e,eventIndex,remaining:e.qty,voided:false,stackSize:size,capacity:Mail.capacity(size),expiresAt:Mail.expiresAt(e.date),mailCostRemaining:0,renewalIds:[]};batches.push(b);byId.set(e.id,b);
    }else if(e.type==='renewal'){
      const b=byId.get(e.batchId);assert(b&&b.type==='purchase'&&!b.voided&&b.remaining>0,'该邮件不存在或已售罄');integer(e.fee,'再次卡邮件总损耗');
      const last=b.renewalIds.length?byId.get(b.renewalIds.at(-1)).date:b.date;assert(e.date>=last,'再次卡邮件时间不能早于购入或上次再次卡邮件时间');
      assert(!sales.some(s=>!s.voided&&s.date>e.date&&s.allocations.some(a=>a.batchId===b.id)),'请先撤销时间晚于本次再次卡邮件的卖出，再补录再次卡邮件');
      const r={...e,ammoId:b.ammoId,eventIndex,qty:b.remaining,previousExpiry:b.expiresAt,expiresAt:Mail.expiresAt(e.date),voided:false};
      b.mailCostRemaining+=e.fee;integer(b.mailCostRemaining,'库存历史额外费用');b.renewalIds.push(e.id);b.expiresAt=r.expiresAt;renewals.push(r);byId.set(e.id,r);
    }else if(e.type==='sale'){
      integer(e.qty,'卖出数量',1,10000000);integer(e.unitPrice,'卖出单价',1);integer(e.fee,'手续费');integer(e.qty*e.unitPrice,'卖出总额');assert(e.fee<=e.qty*e.unitPrice,'手续费不能超过卖出总额');
      const extraMailFee=e.extraMailFee??0;integer(extraMailFee,'卖出补记历史额外费用');assert(known.has(e.ammoId),'子弹不存在');assert(e.batchId===null||typeof e.batchId==='string','购入批次格式不正确');
      let left=e.qty,cost=0,mailCost=extraMailFee,mailEquivalent=0;const allocations=[],expiredBatchIds=[];
      const candidates=batches.filter(b=>!b.voided&&b.ammoId===e.ammoId&&(!e.batchId||b.id===e.batchId)&&b.date<=e.date).sort((a,b)=>a.date.localeCompare(b.date)||a.eventIndex-b.eventIndex);
      for(const b of candidates){
        const qty=Math.min(left,b.remaining);if(qty){
          assert(!b.renewalIds.some(id=>byId.get(id).date>e.date),'卖出时间早于已记录再次卡邮件，请先撤销后续再次卡邮件再补录卖出');if(b.expiresAt<=e.date)expiredBatchIds.push(b.id);
          const allocated=Mail.allocatedFee(b.mailCostRemaining,qty,b.remaining);
          const heldDays=Math.max(1,(new Date(e.date)-new Date(b.date))/Mail.DAY_MS),mailEquivalentPart=qty/b.capacity;
          allocations.push({batchId:b.id,qty,unitCost:b.unitCost,mailCost:allocated,heldDays,recardCount:b.renewalIds.length,mailDays:heldDays*mailEquivalentPart,mailCycles:mailEquivalentPart*(1+b.renewalIds.length)});b.remaining-=qty;b.mailCostRemaining-=allocated;left-=qty;cost+=qty*b.unitCost;mailCost+=allocated;mailEquivalent+=mailEquivalentPart;
        }if(!left)break;
      }
      assert(left===0,'该时间或所选批次的可售库存不足，请检查数量和交易时间');integer(cost,'已售成本');integer(mailCost,'已售历史额外费用');
      let feeLeft=e.fee,extraLeft=extraMailFee,qtyLeft=e.qty;
      for(const a of allocations){
        a.saleFee=Mail.allocatedFee(feeLeft,a.qty,qtyLeft);a.extraMailFee=Mail.allocatedFee(extraLeft,a.qty,qtyLeft);
        a.profit=a.qty*e.unitPrice-a.qty*a.unitCost-a.mailCost-a.saleFee-a.extraMailFee;
        feeLeft-=a.saleFee;extraLeft-=a.extraMailFee;qtyLeft-=a.qty;
      }
      if(e.mailAccounting===true&&expiredBatchIds.length)assert(e.mailReviewConfirmed===true,'存在超过30天有效期的邮件，请核对有效期及再次卡邮件记录');
      const s={...e,eventIndex,cost,mailCost,extraMailFee,mailEquivalent,mailDays:allocations.reduce((sum,a)=>sum+a.mailDays,0),mailCycles:allocations.reduce((sum,a)=>sum+a.mailCycles,0),allocations,expiredBatchIds,profit:e.qty*e.unitPrice-e.fee-cost-mailCost,voided:false};sales.push(s);byId.set(e.id,s);
    }else if(e.type==='void'){
      const target=byId.get(e.targetId);assert(target&&!target.voided,'这条记录不存在或已撤销');
      if(target.type==='purchase'){
        assert(target.remaining===target.qty,'该购入批次已有卖出，请先撤销对应卖出');assert(!target.renewalIds.length,'该邮件已有再次卡邮件，请先撤销对应再次卡邮件');target.remaining=0;
      }else if(target.type==='renewal'){
        assert(!soldFrom(target.batchId,target.eventIndex),'再次卡邮件后已有卖出，请先撤销对应卖出');assert(!renewedAfter(target.batchId,target.eventIndex),'请先撤销该邮件更晚的再次卡邮件');
        const b=byId.get(target.batchId);b.mailCostRemaining-=target.fee;b.renewalIds=b.renewalIds.filter(id=>id!==target.id);b.expiresAt=b.renewalIds.length?byId.get(b.renewalIds.at(-1)).expiresAt:Mail.expiresAt(b.date);
      }else{
        assert(!target.allocations.some(a=>renewedAfter(a.batchId,target.eventIndex)),'卖出后已有再次卡邮件，请先撤销对应再次卡邮件再撤销卖出');for(const a of target.allocations){const b=byId.get(a.batchId);b.remaining+=a.qty;b.mailCostRemaining+=a.mailCost;}
      }target.voided=true;
    }else throw new Error('交易类型不支持');
  }
  const active=batches.filter(b=>!b.voided),completed=sales.filter(s=>!s.voided),activeRenewals=renewals.filter(r=>!r.voided),sum=(rows,fn)=>rows.reduce((s,e)=>s+fn(e),0);
  const totals={stock:sum(active,b=>b.remaining),inventoryCost:sum(active,b=>b.remaining*b.unitCost+b.mailCostRemaining),purchaseCost:sum(active,b=>b.qty*b.unitCost),revenue:sum(completed,e=>e.qty*e.unitPrice),fees:sum(completed,e=>e.fee),mailFees:sum(activeRenewals,e=>e.fee)+sum(completed,e=>e.extraMailFee),soldMailFees:sum(completed,e=>e.mailCost),inventoryMailFees:sum(active,b=>b.mailCostRemaining),soldCost:sum(completed,e=>e.cost),profit:sum(completed,e=>e.profit),sold:sum(completed,e=>e.qty)};
  for(const [key,val]of Object.entries(totals))assert(Number.isSafeInteger(val)&&Math.abs(val)<=MAX_MONEY,`汇总 ${key} 超出范围`);
  return {batches,sales,renewals,totals};
}
function append(doc,command,catalog){
  const next=structuredClone(doc),base=()=>({id:randomUUID(),date:command.date,note:command.note||'',type:command.type});
  if(command.type==='purchase'){
    const unitCost=money(command.price);
    if(command.unit!==undefined){
      const a=[...catalog,...doc.customAmmo].find(a=>a.id===command.ammoId);assert(a,'未知子弹');const size=Number(command.stackSize??Mail.stackSize(a));integer(size,'每格发数',1,10000);
      let remaining=Mail.quantity(command.quantity,command.unit,size);const cap=Mail.capacity(size),groupId=randomUUID();let number=0;assert(Math.ceil(remaining/cap)<=1000,'一次最多记录1000封邮件');
      while(remaining){const qty=Math.min(remaining,cap);next.events.push({...base(),ammoId:command.ammoId,qty,unitCost,mail:{stackSize:size,groupId,number:++number}});remaining-=qty;}
    }else next.events.push({...base(),ammoId:command.ammoId,qty:Number(command.qty),unitCost});
  }else if(command.type==='sale')next.events.push({...base(),ammoId:command.ammoId,qty:Number(command.qty),unitPrice:money(command.price),fee:command.feePerRound!==undefined?money(command.feePerRound)*Number(command.qty):money(command.fee),...(command.feePerRound!==undefined?{feePerRound:money(command.feePerRound)}:{}),batchId:command.batchId||null,extraMailFee:money(command.extraMailFee??'0'),mailAccounting:command.mailAccounting===true,mailReviewConfirmed:command.mailReviewConfirmed===true});
  else if(command.type==='renewal')next.events.push({...base(),batchId:command.batchId,fee:money(command.fee??'0')});
  else if(command.type==='void')next.events.push({...base(),targetId:command.targetId});
  else throw new Error('交易类型不支持');validateDoc(next,catalog);return next;
}
function deleteVoided(doc,id,catalog){
  const before=validateDoc(doc,catalog),records=[...before.batches,...before.sales,...before.renewals];
  const target=records.find(e=>e.id===id);assert(target&&target.voided,'只能删除已撤销的记录，请先撤销再删除');
  const next=structuredClone(doc);next.events=next.events.filter(e=>e.id!==id&&!(e.type==='void'&&e.targetId===id));
  let after;try{after=validateDoc(next,catalog);}catch{throw new Error('该记录仍有关联历史，请先删除关联的已撤销卖出或再次卡邮件记录');}
  const active=state=>JSON.stringify({totals:state.totals,...Object.fromEntries(['batches','sales','renewals'].map(key=>[key,state[key].filter(e=>!e.voided).map(e=>{const item={...e};delete item.eventIndex;return item;})]))});
  assert(active(before)===active(after),'删除会改变有效交易或库存，请先处理关联记录');
  return next;
}
function purchaseGroups(doc,catalog){
  const state=validateDoc(doc,catalog),map=new Map();
  for(const b of state.batches){const key=b.mail?.groupId||b.id;if(!map.has(key))map.set(key,{id:key,ammoId:b.ammoId,date:b.date,unitCost:b.unitCost,stackSize:b.stackSize,note:b.note,batches:[],qty:0,remaining:0,cost:0});const g=map.get(key);g.batches.push(b);g.qty+=b.qty;g.remaining+=b.remaining;g.cost+=b.qty*b.unitCost;}
  return [...map.values()];
}
function batchAction(doc,command,catalog){
  const group=purchaseGroups(doc,catalog).find(g=>g.id===command.groupId);assert(group,'该购入批次不存在');
  const ids=new Set(group.batches.map(b=>b.id)),before=validateDoc(doc,catalog);
  const linked=before.sales.some(s=>s.allocations.some(a=>ids.has(a.batchId)))||before.renewals.some(r=>ids.has(r.batchId));
  if(command.action==='void'){
    let next=structuredClone(doc);for(const b of group.batches.filter(b=>!b.voided))next=append(next,{type:'void',targetId:b.id,date:command.date,note:'整批撤销'},catalog);return next;
  }
  if(command.action==='delete'){
    assert(!linked,'该批次有关联卖出或再次卡邮件记录，请先处理关联记录后再整批删除');
    let next=batchAction(doc,{...command,action:'void'},catalog);for(const b of group.batches)next=deleteVoided(next,b.id,catalog);return next;
  }
  assert(command.action==='edit','批次操作不支持');assert(!group.batches.some(b=>b.voided),'该批次已有撤销记录，请重新购入或先整批删除');assert(!linked,'该批次有关联卖出或再次卡邮件记录，请先处理关联记录后再修改');
  const generated=append({...blank(),customAmmo:doc.customAmmo},{...command.entry,type:'purchase'},catalog).events;
  for(let i=0;i<generated.length;i++){if(group.batches[i])generated[i].id=group.batches[i].id;if(generated[i].mail)generated[i].mail.groupId=group.id;}
  const next=structuredClone(doc),index=next.events.findIndex(e=>ids.has(e.id));next.events=next.events.filter(e=>!ids.has(e.id));next.events.splice(index,0,...generated);
  const after=validateDoc(next,catalog),newIds=new Set(generated.map(e=>e.id));
  const outside=(state,excluded)=>JSON.stringify(['batches','sales','renewals'].map(key=>state[key].filter(e=>!excluded.has(e.id)).map(e=>{const copy={...e};delete copy.eventIndex;return copy;})));
  assert(outside(before,ids)===outside(after,newIds),'修改会影响其他交易的成本分摊，请先处理关联卖出');
  return next;
}
module.exports={blank,validateDoc,append,money,deleteVoided,purchaseGroups,batchAction};
