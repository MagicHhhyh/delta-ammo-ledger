const {_electron:electron}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
(async()=>{
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'delta-market-ui-'));
 const now=Date.now();
 const payload={generated_at:now,items:[{id:636,name:'5.56x45mm M855A1',grade:4,latest_price:1234,today_low_price:1200,today_high_price:1400,today_price_day_key:'2026-12-14',created_at:now},{id:1,name:'5.56x45mm M995',grade:5,latest_price:4321,created_at:now},{id:2,name:'12 Gauge独头 AP-20',grade:4,latest_price:711,created_at:now}]};
 fs.writeFileSync(path.join(dataDir,'market-cache.json'),JSON.stringify({version:1,fetchedAt:now,payload}));
 const env={...process.env,DELTA_LEDGER_DATA:dataDir,DELTA_HISTORY_SYNC:'0'};delete env.ELECTRON_RUN_AS_NODE;
 let app;
 try{
  app=await electron.launch({args:[path.resolve(__dirname,'..')],env});
  const page=await app.firstWindow();page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.locator('.pnl-stats .stat').first().waitFor();await page.evaluate(()=>{showUnquoted=true;render();});
  await page.waitForFunction(()=>!marketBusy);
  await app.evaluate(({BrowserWindow})=>{const window=BrowserWindow.getAllWindows()[0];window.webContents.executeJavaScript('');});
  await page.evaluate(m=>{model.market=m;window.fixtureMarket=m;refreshMarket=async()=>{model.market=window.fixtureMarket;render();};},{...require('../market').parseMarket(payload,require('../catalog.json').items),fetchedAt:now,error:'离线测试：保留缓存报价'});
  await page.locator('[data-view="catalog"]').click();
  assert.equal(await page.locator('.ammo-card').count(),119);
  await page.locator('[data-filter-kind="level"][data-filter-value="4"]').click();
  await page.locator('[data-filter-kind="caliber"][data-filter-value="5.56x45mm"]').click();
  const rows=await page.locator('.ammo-card').evaluateAll(nodes=>nodes.map(n=>({grade:n.dataset.grade,caliber:n.dataset.caliber})));
  assert.ok(rows.length>0&&rows.every(x=>x.grade==='4'&&x.caliber==='5.56x45mm'));
  await page.locator('#quote-filter').selectOption('quoted');assert.equal(await page.locator('.ammo-card').count(),1);assert.match(await page.locator('.quote-price').innerText(),/1,234/);
  await page.locator('[data-action="reset-filters"]').click();await page.locator('#quote-filter').selectOption('quoted');await page.locator('#catalog-sort').selectOption('price-asc');
  const prices=await page.locator('.ammo-card').evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.price)));assert.deepEqual(prices,[71100,123400,432100]);
  await page.screenshot({path:path.resolve('test-results','market-filters.png')});
  await page.locator('#quote-filter').selectOption('missing');assert.equal(await page.locator('.ammo-card').count(),116);
  await page.locator('#search').fill('M855A1');assert.equal(await page.locator('.ammo-card').count(),1);assert.match(await page.locator('.quote-price').innerText(),/暂无报价/);
  await page.locator('[data-action="reset-filters"]').click();
  await page.evaluate(()=>{for(const q of Object.values(model.market.quotes))q.quotedAt=Date.now()-600000;render();});
  assert.match(await page.locator('[data-ammo-id="556x45mmm855a1-636"] .quote-state').innerText(),/过期/);
  assert.equal((await page.evaluate(()=>window.ledgerAPI.snapshot())).data.doc.events.length,0);assert.deepEqual(errors,[]);
  console.log('行情界面通过：等级与种类组合筛选、报价筛选、价格排序、缺失/过期报价、行情不修改账本。');
 }finally{if(app)await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
