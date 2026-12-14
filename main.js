const {app,BrowserWindow,ipcMain,dialog,shell} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const ledger = require('./ledger');
const catalog = require('./catalog.json');
const {MarketService} = require('./market');
const {PriceHistory} = require('./price-history');
app.setName('三角洲子弹账本');
const dataDir = process.env.DELTA_LEDGER_DATA || path.join(app.getPath('appData'),'DeltaAmmoLedger');
const dataFile = path.join(dataDir,'ledger.json');
fs.mkdirSync(path.join(dataDir,'window-state'),{recursive:true});
app.setPath('userData',path.join(dataDir,'window-state'));
const market = new MarketService({dataDir,catalog:catalog.items});
let priceHistory;
const historySyncEnabled=process.env.DELTA_HISTORY_SYNC!=='0';
let doc, win, queue = Promise.resolve();
if(!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance',()=>{ if(win){if(win.isMinimized())win.restore();win.focus();} });
  app.whenReady().then(()=>{
    try {
      fs.mkdirSync(dataDir,{recursive:true});
      doc = fs.existsSync(dataFile) ? JSON.parse(fs.readFileSync(dataFile,'utf8')) : ledger.blank();
      ledger.validateDoc(doc,catalog.items);
      priceHistory=new PriceHistory(dataDir,catalog.items);priceHistory.record(market.snapshot().quotes);if(historySyncEnabled)void priceHistory.syncAll(market.snapshot().quotes);
      if(!fs.existsSync(dataFile)) save(doc,false);
    } catch(error) { dialog.showErrorBox('账本未能读取','为保护原始记录，已停止启动。请从数据文件夹的 backups 恢复备份。\n'+dataFile+'\n'+error.message); app.quit(); return; }
    win = new BrowserWindow({width:1360,height:900,minWidth:1020,minHeight:720,title:'三角洲子弹账本',backgroundColor:'#101514',icon:path.join(__dirname,'app.ico'),webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
    win.setMenuBarVisibility(false);
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('will-navigate',e=>e.preventDefault());
    win.loadFile('index.html');
  });
}
app.on('window-all-closed',()=>app.quit());
app.on('before-quit',()=>{priceHistory?.close();});
function save(next, backup=true) {
  ledger.validateDoc(next,catalog.items);
  const dir = path.join(dataDir,'backups');
  fs.mkdirSync(dir,{recursive:true});
  if(backup && fs.existsSync(dataFile)) {
    fs.copyFileSync(dataFile,path.join(dir,`ledger-${Date.now()}-${randomUUID().slice(0,8)}.json`));
  }
  const tmp = dataFile+'.tmp';
  const fd = fs.openSync(tmp,'w');
  try { fs.writeFileSync(fd,JSON.stringify(next,null,2),'utf8');fs.fsyncSync(fd); } finally {fs.closeSync(fd);}
  fs.renameSync(tmp,dataFile); doc = next;
  try { const files=fs.readdirSync(dir).filter(f=>/^ledger-\d+-[\da-f]+\.json$/.test(f)).sort(); for(const f of files.slice(0,-50))fs.unlinkSync(path.join(dir,f)); } catch {}
}
function snapshot() { return {doc,state:ledger.validateDoc(doc,catalog.items),catalog:[...catalog.items,...doc.customAmmo],dataDir,source:catalog.source,checkedAt:catalog.checkedAt,market:market.snapshot(),history:priceHistory?.status(),version:app.getVersion()}; }
function handle(name,fn) { ipcMain.handle(name,(_event,arg)=>{const work=queue.then(async()=>{try{return {ok:true,data:await fn(arg)};}catch(e){return {ok:false,error:e.message};}});queue=work.then(()=>{});return work;}); }
handle('snapshot',snapshot);
// 网络请求独立于账本写入队列，断网或慢响应不阻塞买卖记录。
ipcMain.handle('market-refresh',async()=>{const data=await market.refresh();priceHistory.record(data.quotes);if(historySyncEnabled)void priceHistory.syncAll(data.quotes);return {ok:true,data};});
ipcMain.handle('price-history',async(_event,arg)=>{try{const id=typeof arg==='string'?arg:arg?.id,range=typeof arg==='string'?'7d':arg?.range||'7d';const cached=priceHistory.get(id,range);if(historySyncEnabled)await priceHistory.sync(id,market.snapshot().quotes[id]);return {ok:true,data:priceHistory.get(id,range)};}catch(e){return {ok:false,error:e.message};}});
handle('market-source',()=>shell.openExternal('https://moligod.com/ammo-realtime'));
handle('record',command=>{save(ledger.append(doc,command,catalog.items));return snapshot();});
handle('batch-action',async command=>{
  const next=ledger.batchAction(doc,command,catalog.items),group=ledger.purchaseGroups(doc,catalog.items).find(g=>g.id===command.groupId);
  const action={edit:'修改',void:'撤销',delete:'撤销并删除'}[command.action],items=[...catalog.items,...doc.customAmmo],oldName=items.find(a=>a.id===group.ammoId)?.name;
  const detail=command.action==='edit'?`改为：${items.find(a=>a.id===command.entry.ammoId)?.name}\n数量：${command.entry.quantity} ${ {mail:'封',slot:'格',round:'发'}[command.entry.unit]}\n购入单价：${command.entry.price} / 发\n购入时间：${command.entry.date.replace('T',' ')}`:'整批操作会同时处理本次录入的全部邮件。';
  const result=await dialog.showMessageBox(win,{type:command.action==='edit'?'question':'warning',title:`整批${action}`,buttons:['取消',`确认${action}`],defaultId:0,cancelId:0,message:`${action}这批 ${oldName}？`,detail:`原记录：${group.batches.length} 封／批，共 ${group.qty.toLocaleString('zh-CN')} 发\n${detail}\n\n保存前自动备份；任一邮件校验不通过时整批不修改。`});
  if(result.response!==1)return null;save(next);return snapshot();
});
handle('delete-record',async id=>{
  const next=ledger.deleteVoided(doc,id,catalog.items);
  const event=doc.events.find(e=>e.id===id),name=[...catalog.items,...doc.customAmmo].find(a=>a.id===event.ammoId)?.name||'再次卡邮件记录';
  const result=await dialog.showMessageBox(win,{type:'warning',title:'删除已撤销记录',buttons:['取消','删除记录'],defaultId:0,cancelId:0,message:`删除这条已撤销的${{purchase:'购入',sale:'卖出',renewal:'再次卡邮件'}[event.type]}记录？`,detail:`${name}\n时间：${event.date.replace('T',' ')}\n编号：${event.id.slice(0,8)}\n\n删除后不再显示在账本和导出明细中，不影响当前库存及收益。删除前会自动备份，可从备份恢复。`});
  if(result.response!==1)return null;
  save(next);return snapshot();
});
handle('custom-ammo',a=>{
  const next = structuredClone(doc);
  next.customAmmo.push({id:'custom-'+randomUUID(),name:String(a.name||'').trim(),caliber:String(a.caliber||'').trim(),level:Number(a.level)});
  save(next); return snapshot();
});
handle('export-json',async()=>{
  const {filePath,canceled} = await dialog.showSaveDialog(win,{title:'导出完整账本备份',defaultPath:`三角洲账本-${new Date().toISOString().slice(0,10)}.json`,filters:[{name:'账本备份',extensions:['json']}]});
  if(canceled)return null;
  if(path.resolve(filePath).toLowerCase()===path.resolve(dataFile).toLowerCase())throw new Error('请选择数据目录以外的备份位置');
  fs.writeFileSync(filePath,JSON.stringify(doc,null,2),'utf8');return filePath;
});
handle('import-json',async()=>{
  const {filePaths,canceled} = await dialog.showOpenDialog(win,{title:'恢复账本备份',properties:['openFile'],filters:[{name:'账本备份',extensions:['json']}]});
  if(canceled)return null;
  if(fs.statSync(filePaths[0]).size>30*1024*1024)throw new Error('备份文件过大');
  const next = JSON.parse(fs.readFileSync(filePaths[0],'utf8'));
  const state = ledger.validateDoc(next,catalog.items);
  const result = await dialog.showMessageBox(win,{type:'warning',buttons:['取消','恢复这份备份'],defaultId:0,cancelId:0,title:'确认恢复账本',message:`备份包含 ${state.batches.filter(b=>!b.voided).length} 封／批有效购入、${state.sales.filter(s=>!s.voided).length} 笔有效卖出、${state.renewals.filter(r=>!r.voided).length} 次有效再次卡邮件。`,detail:'恢复会替换当前账本。当前账本会先自动备份至数据目录的 backups 文件夹。'});
  if(result.response!==1)return null;
  save(next);return snapshot();
});
handle('export-csv',async()=>{
  const {filePath,canceled}=await dialog.showSaveDialog(win,{title:'导出交易明细',defaultPath:'三角洲交易明细.csv',filters:[{name:'CSV 表格',extensions:['csv']}]});
  if(canceled)return null;
  if(path.resolve(filePath).toLowerCase()===path.resolve(dataFile).toLowerCase())throw new Error('不能覆盖账本文件');
  const s=ledger.validateDoc(doc,catalog.items), items=[...catalog.items,...doc.customAmmo];
  const rows=[['编号','类型','状态','时间','子弹','数量','单价','总额或历史额外费用','卖出手续费','已售原始成本','已售历史额外费用','净收益','折合每满封收益','备注','成本邮件分摊','关联邮件','每格发数','当前到期日','每封每轮收益','每封日均收益','加权满封轮数','加权满封天数']];
  for(const e of [...s.batches,...s.sales,...s.renewals].sort((a,b)=>a.date.localeCompare(b.date)||a.eventIndex-b.eventIndex)) {
    const sale=e.type==='sale',renew=e.type==='renewal',price=e.type==='purchase'?e.unitCost:e.unitPrice;
    rows.push([e.id,{purchase:'购入',sale:'卖出',renewal:'再次卡邮件'}[e.type],e.voided?'已撤销':'有效',e.date,items.find(a=>a.id===e.ammoId)?.name,e.qty,renew?'':price/100,renew?e.fee/100:e.qty*price/100,sale?e.fee/100:'',sale?e.cost/100:'',sale?e.mailCost/100:'',sale?e.profit/100:'',sale?e.profit/e.mailEquivalent/100:'',e.note,e.allocations?.map(a=>`${a.batchId}: ${a.qty}发 @ ${a.unitCost/100}; 历史额外费用${a.mailCost/100}`).join(' / ')||'',e.batchId||'',e.stackSize||'',e.expiresAt||'',sale?e.profit/e.mailCycles/100:'',sale?e.profit/e.mailDays/100:'',sale?e.mailCycles:'',sale?e.mailDays:'']);
  }
  const cell=x=>'"'+String(x??'').replace(/^[=+@\-\t\r]/,"'$&").replace(/"/g,'""')+'"';
  fs.writeFileSync(filePath,'\uFEFF'+rows.map(r=>r.map(cell).join(',')).join('\r\n'),'utf8');return filePath;
});
handle('open-data',async()=>{const error=await shell.openPath(dataDir);if(error)throw new Error(error);return true;});
