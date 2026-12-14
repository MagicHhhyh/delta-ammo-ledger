const { randomUUID } = require('node:crypto');
const MAX_MONEY = 9_000_000_000_000_000;
function assert(ok, message) { if (!ok) throw new Error(message); }
function integer(n, label, min = 0, max = MAX_MONEY) { assert(Number.isSafeInteger(n) && n >= min && n <= max, `${label}超出范围或格式不正确`); return n; }
function money(value) {
  assert(typeof value === 'string' && /^(0|[1-9]\d*)(\.\d{1,2})?$/.test(value.trim()), '金额需为非负数字，最多两位小数');
  const [a,b = ''] = value.trim().split('.');
  return integer(Number(a) * 100 + Number(b.padEnd(2, '0')), '金额');
}
function date(value) {
  assert(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value), '请填写有效的交易时间');
  const d = new Date(value);
  assert(Number.isFinite(d.getTime()), '交易时间不正确');
  const pad = n => String(n).padStart(2,'0');
  assert(`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` === value, '交易时间不存在');
  return value;
}
function blank() { return {schemaVersion: 1, customAmmo: [], events: []}; }
function validateDoc(doc, catalog) {
  assert(doc && doc.schemaVersion === 1 && Array.isArray(doc.events) && Array.isArray(doc.customAmmo), '备份格式或版本不支持');
  assert(doc.events.length <= 100000 && doc.customAmmo.length <= 1000, '记录过多');
  const known = new Set(catalog.map(a => a.id));
  for (const a of doc.customAmmo) {
    assert(a && typeof a.id === 'string' && /^custom-[\w-]+$/.test(a.id) && !known.has(a.id), '自定义子弹编号不正确或重复');
    assert(typeof a.name === 'string' && a.name.trim().length > 0 && a.name.length <= 100, '子弹名称不正确');
    assert(typeof a.caliber === 'string' && a.caliber.length > 0 && a.caliber.length <= 40, '口径不正确');
    integer(a.level, '等级', 0, 7); known.add(a.id);
  }
  const batches = [], sales = [], byId = new Map(), used = new Set();
  for (const e of doc.events) {
    assert(e && typeof e.id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(e.id) && !used.has(e.id), '交易编号重复或无效'); used.add(e.id);
    date(e.date); assert(typeof e.note === 'string' && e.note.length <= 500, '备注最多500字');
    if (e.type === 'purchase') {
      assert(known.has(e.ammoId), '存在未知子弹，请先添加到子弹库');
      integer(e.qty, '数量', 1, 10000000); integer(e.unitCost, '购入单价', 1);
      integer(e.qty * e.unitCost, '购入总成本');
      const b = {...e, remaining:e.qty, voided:false}; batches.push(b); byId.set(e.id,b);
    } else if (e.type === 'sale') {
      integer(e.qty,'卖出数量',1,10000000); integer(e.unitPrice,'卖出单价',1); integer(e.fee,'手续费');
      integer(e.qty * e.unitPrice,'卖出总额'); assert(e.fee <= e.qty * e.unitPrice,'手续费不能超过卖出总额');
      assert(known.has(e.ammoId),'子弹不存在');
      assert(e.batchId === null || typeof e.batchId === 'string','购入批次格式不正确');
      let left = e.qty, cost = 0;
      const allocations = [];
      const candidates = batches.filter(b => !b.voided && b.ammoId === e.ammoId && (!e.batchId || b.id === e.batchId) && b.date <= e.date)
        .sort((a,b) => a.date.localeCompare(b.date) || batches.indexOf(a)-batches.indexOf(b));
      for (const b of candidates) {
        const qty = Math.min(left,b.remaining);
        if (qty) { allocations.push({batchId:b.id,qty,unitCost:b.unitCost}); b.remaining -= qty; left -= qty; cost += qty*b.unitCost; }
        if (!left) break;
      }
      assert(left === 0,'该时间或所选批次的可售库存不足，请检查数量和交易时间');
      integer(cost,'已售成本');
      const s = {...e,cost,allocations,profit:e.qty*e.unitPrice-e.fee-cost,voided:false}; sales.push(s); byId.set(e.id,s);
    } else if (e.type === 'void') {
      const target = byId.get(e.targetId); assert(target && !target.voided,'这条记录不存在或已撤销');
      if (target.type === 'purchase') { assert(target.remaining === target.qty,'该购入批次已有卖出，请先撤销对应卖出'); target.remaining = 0; }
      else for (const a of target.allocations) byId.get(a.batchId).remaining += a.qty;
      target.voided = true;
    } else throw new Error('交易类型不支持');
  }
  const active = batches.filter(b=>!b.voided), completed = sales.filter(s=>!s.voided);
  const totals = {
    stock: active.reduce((s,b)=>s+b.remaining,0),
    inventoryCost: active.reduce((s,b)=>s+b.remaining*b.unitCost,0),
    purchaseCost: active.reduce((s,b)=>s+b.qty*b.unitCost,0),
    revenue: completed.reduce((s,e)=>s+e.qty*e.unitPrice,0),
    fees: completed.reduce((s,e)=>s+e.fee,0),
    soldCost: completed.reduce((s,e)=>s+e.cost,0),
    profit: completed.reduce((s,e)=>s+e.profit,0),
    sold: completed.reduce((s,e)=>s+e.qty,0)
  };
  for (const [key,val] of Object.entries(totals)) assert(Number.isSafeInteger(val) && Math.abs(val)<=MAX_MONEY, `汇总 ${key} 超出范围`);
  return {batches,sales,totals};
}
function append(doc, command, catalog) {
  const next = structuredClone(doc);
  const e = {id:randomUUID(),date:command.date,note:command.note || '',type:command.type};
  if(e.type === 'purchase') Object.assign(e,{ammoId:command.ammoId,qty:Number(command.qty),unitCost:money(command.price)});
  else if(e.type === 'sale') Object.assign(e,{ammoId:command.ammoId,qty:Number(command.qty),unitPrice:money(command.price),fee:money(command.fee),batchId:command.batchId || null});
  else if(e.type === 'void') e.targetId = command.targetId;
  next.events.push(e); validateDoc(next,catalog); return next;
}
module.exports = {blank,validateDoc,append,money};
