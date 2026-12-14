const {_electron:electron}=require('playwright');
const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
(async()=>{
const dataDir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'delta-ledger-test-'));
const env={...process.env,DELTA_LEDGER_DATA:dataDir,DELTA_HISTORY_SYNC:'0'};delete env.ELECTRON_RUN_AS_NODE;
const launchOptions=process.env.DELTA_TEST_PACKAGED?{executablePath:path.resolve('dist',`三角洲子弹账本-v${require('../package.json').version}`,'DeltaLedger.exe'),args:[],env}:{args:[path.resolve(__dirname,'..')],env};
let app;
try{
 app=await electron.launch(launchOptions);
 const page=await app.firstWindow();page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.getByRole('heading',{name:'库存与盈亏',exact:true}).waitFor();
 await page.getByRole('button',{name:'＋ 记录购入',exact:true}).click();
 await page.locator('#ammo-search').fill('M855A1');
 await page.locator('#entry-ammo').selectOption('556x45mmm855a1-636');
 await page.locator('#entry-unit').selectOption('round');await page.locator('#entry-qty').fill('100');await page.locator('#entry-price').fill('1000');await page.locator('.optional-note summary').click();await page.locator('#entry-note').fill('界面测试第一批');await page.locator('#submit-entry').click();
 await page.locator('#modal').waitFor({state:'hidden'});
 await page.locator('#quick-buy').click();
 await page.locator('#entry-price').fill('1500');await page.locator('.optional-note summary').click();await page.locator('#entry-note').fill('界面测试第二批');await page.locator('#submit-entry').click();await page.locator('#modal').waitFor({state:'hidden'});
 await page.getByRole('button',{name:'邮件 · 2'}).click();
 await page.screenshot({path:path.resolve('test-results','inventory.png')});
 await page.locator('#quick-sale').click();await page.locator('#entry-qty').fill('150');await page.locator('#entry-price').fill('2000');await page.locator('#entry-fee').fill('10000');await page.locator('#submit-entry').click();await page.locator('#modal').waitFor({state:'hidden'});
 let snapshot=await page.evaluate(()=>window.ledgerAPI.snapshot());assert.equal(snapshot.data.state.totals.stock,50);assert.equal(snapshot.data.state.totals.inventoryCost,7500000);assert.equal(snapshot.data.state.totals.profit,11500000);
 await page.locator('[data-view="history"]').click();await page.locator('#individual-history').evaluate(el=>el.open=true);await page.getByRole('button',{name:'明细',exact:true}).click();await page.screenshot({path:path.resolve('test-results','sale-detail.png')});await page.locator('#submit-entry').click();
 await page.locator('#history-filter').selectOption('sale');await page.locator('[data-action="void"]').first().click();await page.locator('#submit-entry').click();await page.locator('#modal').waitFor({state:'hidden'});
 snapshot=await page.evaluate(()=>window.ledgerAPI.snapshot());assert.equal(snapshot.data.state.totals.stock,200);assert.equal(snapshot.data.state.totals.profit,0);
 await page.locator('[data-view="catalog"]').click();await page.locator('#show-unquoted').check();await page.locator('[data-action="custom"]').click();await page.locator('#custom-name').fill('UI 自定义弹');await page.locator('#custom-caliber').fill('测试口径');await page.locator('#submit-entry').click();await page.locator('#modal').waitFor({state:'hidden'});await page.locator('#search').fill('UI 自定义弹');assert.equal(await page.locator('.ammo-card').count(),1);
 assert.equal(fs.readdirSync(path.join(dataDir,'backups')).length,5);
 // 使用测试替身选择文件，实际调用同一套主进程导出/恢复逻辑。
 const exportFile=path.join(dataDir,'export-test.json'),csvFile=path.join(dataDir,'export-test.csv');
 await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},exportFile);
 assert.equal((await page.evaluate(()=>window.ledgerAPI['export-json']())).ok,true);
 assert.deepEqual(JSON.parse(fs.readFileSync(exportFile,'utf8')),JSON.parse(fs.readFileSync(path.join(dataDir,'ledger.json'),'utf8')));
 await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},csvFile);
 assert.equal((await page.evaluate(()=>window.ledgerAPI['export-csv']())).ok,true);assert.ok(fs.readFileSync(csvFile,'utf8').includes('已撤销'));
 const before=fs.readFileSync(path.join(dataDir,'ledger.json'),'utf8');
 await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});dialog.showMessageBox=async()=>({response:0});},exportFile);
 assert.equal((await page.evaluate(()=>window.ledgerAPI['import-json']())).data,null);assert.equal(fs.readFileSync(path.join(dataDir,'ledger.json'),'utf8'),before);
 await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1});});
 assert.equal((await page.evaluate(()=>window.ledgerAPI['import-json']())).ok,true);
 fs.writeFileSync(path.join(dataDir,'invalid.json'),'{"schemaVersion":100}');
 await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},path.join(dataDir,'invalid.json'));
 assert.equal((await page.evaluate(()=>window.ledgerAPI['import-json']())).ok,false);assert.equal(fs.readFileSync(path.join(dataDir,'ledger.json'),'utf8'),before);
 await app.close();app=null;
 app=await electron.launch(launchOptions);const reopened=await app.firstWindow();await reopened.locator('.pnl-stats .stat').first().waitFor();snapshot=await reopened.evaluate(()=>window.ledgerAPI.snapshot());assert.equal(snapshot.data.state.totals.stock,200);assert.equal(snapshot.data.doc.customAmmo.length,1);assert.equal(errors.length,0);
 console.log('桌面流程通过：分批购入 → 跨批卖出 → 成本明细 → 撤销恢复 → 自定义子弹 → JSON/CSV 导出 → 取消/确认恢复 → 拒绝坏备份 → 关闭重启持久化。测试数据：'+dataDir);
}finally{if(app)await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
