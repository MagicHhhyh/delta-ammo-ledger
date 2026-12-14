const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {normalizeName}=require('./market');
const DAY=86400000,DAYS=90,MAX_BYTES=6*1024*1024,PERIODS={'5m':300000,'1h':3600000,'1d':DAY};
const RANGES={'1d':{days:1,period:'5m'},'7d':{days:7,period:'1h'},'15d':{days:15,period:'1h'},'30d':{days:30,period:'1d'},'90d':{days:90,period:'1d'}};
function sourceTime(text,anchor){
 if(typeof text!=='string')return null;let match=text.match(/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/),parts;
 if(match)parts=[+match[1],+match[2],+match[3],+(match[4]||0),+(match[5]||0)];
 else{match=text.match(/^(\d{2})-(\d{2}) (\d{2}):(\d{2})$/);if(!match)return null;const year=new Date(anchor+8*3600000).getUTCFullYear();parts=[year,+match[1],+match[2],+match[3],+match[4]];if(Date.UTC(parts[0],parts[1]-1,parts[2],parts[3]-8,parts[4])>anchor+300000)parts[0]--;}
 const [y,m,d,h,n]=parts,ts=Date.UTC(y,m-1,d,h-8,n),check=new Date(ts+8*3600000);
 if(check.getUTCFullYear()!==y||check.getUTCMonth()+1!==m||check.getUTCDate()!==d||check.getUTCHours()!==h||check.getUTCMinutes()!==n)return null;return ts;
}
const money=n=>typeof n==='number'&&Number.isFinite(n)&&n>0&&Number.isSafeInteger(Math.round(n*100))&&n<=9e13?Math.round(n*100):null;
function parseRemoteBars(payload,ammo,quote,now=Date.now()){
 const identity=payload?.identity,anchor=payload?.generated_at;
 if(!identity||identity.category!=='ammo'||String(identity.item_id)!==String(quote.sourceId)||Number(identity.grade)!==ammo.level||typeof identity.name!=='string'||normalizeName(identity.name)!==normalizeName(quote.sourceName||ammo.name))throw new Error('历史行情的物品编号、名称或等级不匹配');
 if(!Number.isSafeInteger(anchor)||anchor>now+300000||anchor<946684800000)throw new Error('历史行情时间无效');
 const ranges=payload.market?.charts?.price?.ranges;if(!ranges||typeof ranges!=='object')throw new Error('来源未提供历史价格');
 const bars=new Map();
 for(const [range,period]of [['1d','5m'],['7d','1h'],['15d','1h'],['90d','1d']]){
  const rows=ranges[range];if(!Array.isArray(rows)||rows.length>10000)continue;
  for(const item of rows){const timestamp=sourceTime(item?.time,anchor),avg=money(item?.avg),min=money(item?.min),max=money(item?.max),last=money(item?.last);if(!timestamp||timestamp<now-DAYS*DAY||timestamp>anchor+300000||!avg||!min||!max||!last||min>avg||max<avg||min>last||max<last)continue;bars.set(period+':'+timestamp,{timestamp,avg,min,max,last,period,source:'remote',lastSample:timestamp});}
 }
 if(!bars.size)throw new Error('来源未返回有效历史价格');return [...bars.values()];
}
async function readJSON(response){
 if(!response.ok)throw new Error(`历史行情 HTTP ${response.status}`);if(!response.headers.get('content-type')?.includes('json'))throw new Error('历史行情返回格式已变化');
 if(Number(response.headers.get('content-length'))>MAX_BYTES)throw new Error('历史响应过大');const reader=response.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>MAX_BYTES){await reader.cancel();throw new Error('历史响应过大');}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function bucket(ts,period){const offset=period==='1d'?8*3600000:0;return Math.floor((ts+offset)/PERIODS[period])*PERIODS[period]-offset;}
function displayTime(ts){return new Date(ts+8*3600000).toISOString().slice(0,16).replace('T',' ');}
class PriceHistory{
 constructor(dataDir,catalog,now=()=>Date.now(),fetchImpl=fetch){
  this.file=path.join(dataDir,'prices.sqlite');this.legacyFile=path.join(dataDir,'price-history.json');this.catalog=new Map(catalog.map(a=>[a.id,a]));this.now=now;this.fetchImpl=fetchImpl;this.error=null;this.inflight=new Map();this.background=null;this.closed=false;
  fs.mkdirSync(dataDir,{recursive:true});try{this.db=new DatabaseSync(this.file);this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;');this.schema();}catch{try{this.db?.close();}catch{}this.db=new DatabaseSync(':memory:');this.schema();this.error='本地价格数据库无法打开，原文件已保留；本次价格仅保存在内存';}
  this.migrate();
 }
 schema(){const version=this.db.prepare('PRAGMA user_version').get().user_version;if(version>1)throw new Error('价格数据库版本不支持');this.db.exec(`CREATE TABLE IF NOT EXISTS price_bars(ammo_id TEXT NOT NULL,period TEXT NOT NULL,time INTEGER NOT NULL,avg INTEGER NOT NULL,min INTEGER NOT NULL,max INTEGER NOT NULL,last INTEGER NOT NULL,source TEXT NOT NULL,samples INTEGER NOT NULL DEFAULT 1,total REAL NOT NULL,last_sample INTEGER NOT NULL,fetched_at INTEGER NOT NULL,PRIMARY KEY(ammo_id,period,time,source));CREATE INDEX IF NOT EXISTS bars_time ON price_bars(time);CREATE INDEX IF NOT EXISTS bars_sample ON price_bars(ammo_id,source,last_sample);CREATE TABLE IF NOT EXISTS history_sync(ammo_id TEXT PRIMARY KEY,source_id TEXT,last_attempt INTEGER,last_success INTEGER,error TEXT);CREATE TABLE IF NOT EXISTS price_meta(key TEXT PRIMARY KEY,value TEXT);INSERT OR IGNORE INTO price_meta(key,value) VALUES('price_unit','0.01 Hafu'),('time_zone','Asia/Shanghai');PRAGMA user_version=1;`);}
 transaction(fn){this.db.exec('BEGIN IMMEDIATE');try{const result=fn();this.db.exec('COMMIT');return result;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 validSample(ts,price){return Number.isSafeInteger(ts)&&ts>this.now()-DAYS*DAY&&ts<=this.now()+300000&&Number.isSafeInteger(price)&&price>0&&price<=9e15;}
 record(quotes){if(this.closed)return;try{this.transaction(()=>{for(const [id,q]of Object.entries(quotes||{})){if(!this.catalog.has(id)||!this.validSample(q.quotedAt,q.price))continue;this.sample(id,q.quotedAt,q.price);}this.db.prepare('DELETE FROM price_bars WHERE time < ?').run(this.now()-DAYS*DAY);});}catch{this.error='价格采样未能写入本地数据库，账本不受影响';}}
 sample(id,ts,price){const latest=this.db.prepare("SELECT MAX(last_sample) AS latest FROM price_bars WHERE ammo_id=? AND source='local'").get(id).latest;if(latest!==null&&ts<=latest)return;
  const time=bucket(ts,'5m'),old=this.db.prepare("SELECT * FROM price_bars WHERE ammo_id=? AND period='5m' AND time=? AND source='local'").get(id,time),samples=(old?.samples||0)+1,total=(old?.total||0)+price;
  this.db.prepare(`INSERT INTO price_bars(ammo_id,period,time,avg,min,max,last,source,samples,total,last_sample,fetched_at) VALUES(?,'5m',?,?,?,?,?,'local',?,?,?,?) ON CONFLICT(ammo_id,period,time,source) DO UPDATE SET avg=excluded.avg,min=excluded.min,max=excluded.max,last=excluded.last,samples=excluded.samples,total=excluded.total,last_sample=excluded.last_sample,fetched_at=excluded.fetched_at`).run(id,time,Math.round(total/samples),Math.min(old?.min??price,price),Math.max(old?.max??price,price),price,samples,total,ts,this.now());
 }
 migrate(){if(this.db.prepare("SELECT value FROM price_meta WHERE key='legacy_migrated'").get()||!fs.existsSync(this.legacyFile))return;
  try{if(fs.statSync(this.legacyFile).size>32*1024*1024)throw new Error('旧文件过大');const old=JSON.parse(fs.readFileSync(this.legacyFile,'utf8'));if(old.version!==1||!old.series||typeof old.series!=='object')throw new Error('旧格式不支持');this.transaction(()=>{for(const [id,points]of Object.entries(old.series)){if(!this.catalog.has(id)||!Array.isArray(points))continue;for(const p of points.slice().filter(p=>Array.isArray(p)&&this.validSample(p[0],p[1])).sort((a,b)=>a[0]-b[0]))this.sample(id,p[0],p[1]);}this.db.prepare("INSERT INTO price_meta(key,value) VALUES('legacy_migrated','1')").run();});}catch{this.error='旧版价格历史无法导入，原文件已保留；新行情仍会写入价格数据库';}
 }
 importRemote(id,payload,quote){if(!this.catalog.has(id))throw new Error('未知子弹型号');const bars=parseRemoteBars(payload,this.catalog.get(id),quote,this.now());this.transaction(()=>{const insert=this.db.prepare(`INSERT INTO price_bars(ammo_id,period,time,avg,min,max,last,source,samples,total,last_sample,fetched_at) VALUES(?,?,?,?,?,?,?,'remote',1,?,?,?) ON CONFLICT(ammo_id,period,time,source) DO UPDATE SET avg=excluded.avg,min=excluded.min,max=excluded.max,last=excluded.last,total=excluded.total,last_sample=excluded.last_sample,fetched_at=excluded.fetched_at`);for(const b of bars)insert.run(id,b.period,b.timestamp,b.avg,b.min,b.max,b.last,b.avg,b.lastSample,this.now());this.db.prepare('DELETE FROM price_bars WHERE time < ?').run(this.now()-DAYS*DAY);this.db.prepare(`INSERT INTO history_sync(ammo_id,source_id,last_attempt,last_success,error) VALUES(?,?,?,?,NULL) ON CONFLICT(ammo_id) DO UPDATE SET source_id=excluded.source_id,last_attempt=excluded.last_attempt,last_success=excluded.last_success,error=NULL`).run(id,String(quote.sourceId),this.now(),this.now());});return bars.length;}
 sync(id,quote){if(this.closed||!this.catalog.has(id)||!quote?.sourceId||!/^\d+$/.test(String(quote.sourceId)))return Promise.resolve();if(this.inflight.has(id))return this.inflight.get(id);
  const meta=this.db.prepare('SELECT * FROM history_sync WHERE ammo_id=?').get(id),same=meta?.source_id===String(quote.sourceId);if(same&&((meta.last_success&&this.now()-meta.last_success<6*3600000)||(meta.last_attempt&&this.now()-meta.last_attempt<10*60000)))return Promise.resolve();
  const request=(async()=>{try{this.db.prepare(`INSERT INTO history_sync(ammo_id,source_id,last_attempt) VALUES(?,?,?) ON CONFLICT(ammo_id) DO UPDATE SET last_success=CASE WHEN source_id<>excluded.source_id THEN NULL ELSE last_success END,source_id=excluded.source_id,last_attempt=excluded.last_attempt`).run(id,String(quote.sourceId),this.now());const response=await this.fetchImpl('https://moligod.com/api/market/item-detail?item_id='+encodeURIComponent(quote.sourceId),{headers:{Accept:'application/json'},signal:AbortSignal.timeout(12000),redirect:'error'});const data=await readJSON(response);if(!this.closed)this.importRemote(id,data,quote);}catch(e){if(!this.closed){try{this.db.prepare('UPDATE history_sync SET error=? WHERE ammo_id=?').run('历史行情同步失败，已保留本地记录。'+String(e.message).slice(0,120),id);}catch{this.error='历史行情状态未能写入数据库，已保留原有记录';}}}finally{this.inflight.delete(id);}})();this.inflight.set(id,request);return request;
 }
 syncAll(quotes){if(this.background||this.closed)return this.background||Promise.resolve();const entries=Object.entries(quotes||{}).filter(([id,q])=>this.catalog.has(id)&&q.sourceId);let next=0;const worker=async()=>{while(next<entries.length&&!this.closed){const [id,quote]=entries[next++];try{await this.sync(id,quote);}catch{this.error='后台历史同步未完成，已保留本地记录';}}};this.background=Promise.all([worker(),worker()]).finally(()=>{this.background=null;});return this.background;}
 get(id,range='7d'){
  if(!this.catalog.has(id))throw new Error('未知子弹型号');if(!RANGES[range])throw new Error('价格时间范围不支持');const spec=RANGES[range],since=this.now()-spec.days*DAY;
  const rows=this.db.prepare('SELECT * FROM price_bars WHERE ammo_id=? AND time>=? AND time<=? AND (period=? OR period=\'5m\') ORDER BY time').all(id,since,this.now()+300000,spec.period),fine=new Map(),direct=new Map();
  for(const row of rows){if(row.period===spec.period&&row.source==='remote'){direct.set(row.time,row);continue;}if(row.period==='5m'){const old=fine.get(row.time);if(!old||row.source==='remote')fine.set(row.time,row);}}
  const grouped=new Map();for(const row of fine.values()){const ts=bucket(row.time,spec.period);if(ts<since)continue;const g=grouped.get(ts);if(!g)grouped.set(ts,{...row,time:ts,period:spec.period,weight:row.samples,totalAvg:row.avg*row.samples});else{g.min=Math.min(g.min,row.min);g.max=Math.max(g.max,row.max);g.weight+=row.samples;g.totalAvg+=row.avg*row.samples;g.avg=Math.round(g.totalAvg/g.weight);if(row.last_sample>=g.last_sample){g.last=row.last;g.last_sample=row.last_sample;}if(g.source!==row.source)g.source='mixed';}}
  for(const [ts,row]of direct)grouped.set(ts,row);
  const records=[...grouped.values()].sort((a,b)=>a.time-b.time).map(r=>({time:displayTime(r.time),timestamp:r.time,avg:r.avg,min:r.min,max:r.max,last:r.last,interval:spec.period,source:r.source})),sync=this.db.prepare('SELECT last_success,error FROM history_sync WHERE ammo_id=?').get(id);
  return {points:records.map(r=>[r.timestamp,r.last]),records,range,interval:spec.period,intervalMs:PERIODS[spec.period],error:sync?.error||this.error,days:DAYS,maxPoints:null,lastSync:sync?.last_success||null,database:this.file,source:'Moligod'};
 }
 status(){return {database:this.file,retentionDays:DAYS,syncing:this.inflight.size,totalBars:this.db.prepare('SELECT COUNT(*) AS count FROM price_bars').get().count,syncedAmmo:this.db.prepare('SELECT COUNT(*) AS count FROM history_sync WHERE last_success IS NOT NULL').get().count,error:this.error};}
 close(){if(this.closed)return;this.closed=true;this.db.close();}
}
module.exports={PriceHistory,parseRemoteBars,sourceTime,RANGES};
