const {_electron:electron}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const Mail=require('../mail');
(async()=>{
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'delta-mail-ui-'));const env={...process.env,DELTA_LEDGER_DATA:dataDir,DELTA_HISTORY_SYNC:'0'};delete env.ELECTRON_RUN_AS_NODE;
 const launch=process.env.DELTA_TEST_PACKAGED?{executablePath:path.resolve('dist',`三角洲子弹账本-v${require('../package.json').version}`,'DeltaLedger.exe'),args:[],env}:{args:[path.resolve(__dirname,'..')],env};
 let app;
 try{
  app=await electron.launch(launch);const page=await app.firstWindow();page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.locator('.pnl-stats .stat').first().waitFor();await page.evaluate(()=>{showUnquoted=true;render();});
  await page.locator('#quick-buy').click();await page.locator('#ammo-search').fill('M855A1');await page.locator('#entry-ammo').selectOption('556x45mmm855a1-636');
  assert.equal(await page.locator('#entry-unit').inputValue(),'mail');assert.equal(await page.locator('#entry-stack').inputValue(),'60');assert.match(await page.locator('#unit-conversion').innerText(),/4,620/);
  await page.locator('#entry-qty').fill('2');await page.locator('#entry-price').fill('100');await page.locator('#entry-date').fill(Mail.localTime(new Date(Date.now()-35*Mail.DAY_MS)));
  await page.screenshot({path:path.resolve('test-results','mail-purchase.png')});await page.locator('#submit-entry').click();await page.locator('#modal').waitFor({state:'hidden'});
  let snap=await page.evaluate(()=>window.ledgerAPI.snapshot());assert.equal(snap.data.state.batches.length,2);assert.equal(snap.data.state.totals.stock,9240);assert.ok(await page.locator('.mail-alert').isVisible());
  await page.locator('[data-action="expand"]').click();const batchId=snap.data.state.batches[0].id;
  await page.locator(`[data-action="renewal"][data-id="${batchId}"]`).click();await page.locator('#renewal-date').fill(Mail.localTime(new Date(Date.now()-5*Mail.DAY_MS)));assert.equal(await page.locator('#renewal-fee').count(),0);await page.locator('#submit-entry').click();await page.locator('#modal').waitFor({state:'hidden'});
  snap=await page.evaluate(()=>window.ledgerAPI.snapshot());assert.equal(snap.data.state.renewals.length,1);assert.equal(snap.data.state.batches[0].mailCostRemaining,0);
  await page.locator(`[data-action="batch-sale"][data-id="${batchId}"]`).click();await page.locator('#entry-unit').selectOption('slot');await page.locator('#entry-qty').fill('1');await page.locator('#entry-price').fill('200');await page.locator('#entry-fee').fill('10');assert.equal(await page.locator('#expiry-review').isVisible(),false);await page.locator('#submit-entry').click();await page.locator('#modal').waitFor({state:'hidden'});
  snap=await page.evaluate(()=>window.ledgerAPI.snapshot());assert.equal(snap.data.state.sales[0].qty,60);assert.equal(snap.data.state.sales[0].mailCost,0);assert.equal(snap.data.state.sales[0].profit,599000);
  const second=snap.data.state.batches[1].id;await page.locator(`[data-action="batch-sale"][data-id="${second}"]`).click();await page.locator('#entry-price').fill('200');await page.locator('#entry-fee').fill('0');assert.ok(await page.locator('#expiry-review').isVisible());await page.locator('#entry-expiry-confirm').check();await page.locator('#submit-entry').click();await page.locator('#modal').waitFor({state:'hidden'});
  snap=await page.evaluate(()=>window.ledgerAPI.snapshot());assert.equal(snap.data.state.sales[1].profit,46200000);assert.equal(snap.data.state.sales[1].extraMailFee,0);assert.equal(snap.data.state.totals.stock,4560);
  await page.locator('[data-view="history"]').click();await page.locator('#individual-history').evaluate(el=>el.open=true);await page.locator('[data-action="detail"]').first().click();assert.match(await page.locator('#modal-body').innerText(),/每满封/);await page.screenshot({path:path.resolve('test-results','mail-profit.png')});await page.locator('#submit-entry').click();
  await page.locator('[data-view="inventory"]').click();await page.screenshot({path:path.resolve('test-results','mail-inventory.png')});
  for(const caliber of ['12 Gauge','复合弓箭矢']){const id=snap.data.catalog.find(a=>a.caliber===caliber).id;await page.locator('#quick-buy').click();await page.locator('#entry-ammo').selectOption(id);assert.equal(await page.locator('#entry-stack').inputValue(),'20');assert.equal(await page.locator('#entry-unit').inputValue(),'mail');await page.locator('#entry-price').fill('100');await page.locator('#submit-entry').click();await page.locator('#modal').waitFor({state:'hidden'});}
  snap=await page.evaluate(()=>window.ledgerAPI.snapshot());assert.deepEqual(snap.data.state.batches.slice(-2).map(b=>b.qty),[1540,1540]);assert.deepEqual(errors,[]);
  await app.close();app=null;app=await electron.launch(launch);const reopened=await app.firstWindow();await reopened.locator('.pnl-stats .stat').first().waitFor();snap=await reopened.evaluate(()=>window.ledgerAPI.snapshot());assert.equal(snap.data.state.renewals.length,1);assert.equal(snap.data.state.sales[0].profit,599000);
  console.log('邮件桌面流程通过：按封拆分、77格换算、霰弹/箭矢20发、到期提醒、再次卡邮件、按格部分卖出、过期核对、无费用再次卡邮件、每封收益与重启持久化。');
 }finally{if(app)await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
