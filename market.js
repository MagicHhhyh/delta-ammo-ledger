const fs = require('node:fs');
const path = require('node:path');
const {gunzipSync} = require('node:zlib');

const SOURCE_URL = 'https://moligod.com/ammo-realtime';
const ENDPOINT = 'https://moligod.com/api/market/ammo-catalog';
const REFRESH_MS = 60_000;
const STALE_MS = 5 * 60_000;
const MAX_BYTES = 2 * 1024 * 1024;
// Moligod 使用旧称“紫.300BLK”。固定来源编号、名称、口径与等级共同校验，不能仅凭颜色匹配。
const MARKET_ALIASES={'300blk4-1222':{sourceId:'1351',name:'紫.300BLK',caliber:'.300',level:4}};
const normalizeName = name => name.toUpperCase().replace(/[×Ｘ]/g,'X').replace(/[^A-Z0-9\u4e00-\u9fff]/g,'');
function amount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const cents = Math.round(value * 100);
  return Number.isSafeInteger(cents) && cents <= 9e15 ? cents : null;
}
function timestamp(value, now) {
  return Number.isSafeInteger(value) && value > 946684800000 && value <= now + 5 * 60_000 ? value : null;
}
function parseMarket(payload, catalog, now = Date.now()) {
  if (!payload || !Array.isArray(payload.items) || !payload.items.length || payload.items.length > 5000) throw new Error('行情返回格式不正确，已保留上次报价');
  const generatedAt = timestamp(payload.generated_at,now);
  if (!generatedAt) throw new Error('行情时间无效，已保留上次报价');
  const byName = new Map();
  for (const item of payload.items) {
    if (!item || typeof item.name !== 'string' || item.name.length > 150) continue;
    const key = normalizeName(item.name);
    if (!byName.has(key)) byName.set(key,[]);
    byName.get(key).push(item);
  }
  const quotes = {};
  for (const a of catalog) {
    if(a.id.startsWith('custom-')) continue;
    let matches = byName.get(normalizeName(a.name)) || [];
    const alias=MARKET_ALIASES[a.id];
    if(!matches.length&&alias&&a.level===alias.level)matches=payload.items.filter(item=>item&&String(item.id)===alias.sourceId&&typeof item.name==='string'&&normalizeName(item.name)===normalizeName(alias.name)&&Number(item.grade)===alias.level&&(item.subcategory===alias.caliber||item.subcategory_label===alias.caliber));
    // 同名优先；否则只接受明确配置且完整校验的来源别名。
    if(matches.length !== 1) continue;
    const item=matches[0],price=amount(item.latest_price),quotedAt=timestamp(item.created_at,now);
    if(!price || !quotedAt || Number(item.grade)!==a.level) continue;
    quotes[a.id] = {price,quotedAt,low:amount(item.today_low_price),high:amount(item.today_high_price),day:typeof item.today_price_day_key==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(item.today_price_day_key)?item.today_price_day_key:null,sourceId:String(item.id),sourceName:item.name};
  }
  if(!Object.keys(quotes).length) throw new Error('未匹配到有效子弹报价，已保留上次数据');
  return {generatedAt,quotes};
}
async function readPayload(response) {
  if(!response.ok) throw new Error(response.status===429?'行情来源请求过于频繁，请稍后再试':`行情来源暂不可用（HTTP ${response.status}）`);
  if(Number(response.headers.get('content-length'))>MAX_BYTES)throw new Error('行情响应过大');
  const reader=response.body.getReader(),chunks=[];let size=0;
  try { while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES){await reader.cancel();throw new Error('行情响应过大');}chunks.push(Buffer.from(value));} } finally { reader.releaseLock(); }
  let bytes=Buffer.concat(chunks);
  const encoding=response.headers.get('x-ammo-catalog-wire');
  if(encoding==='gzip')bytes=gunzipSync(bytes,{maxOutputLength:MAX_BYTES});
  else if(encoding)throw new Error('行情来源更改了数据格式');
  return JSON.parse(bytes.toString('utf8'));
}
class MarketService {
  constructor({dataDir,catalog,fetchImpl=fetch,now=()=>Date.now()}) {
    this.file=path.join(dataDir,'market-cache.json');this.catalog=catalog;this.fetchImpl=fetchImpl;this.now=now;
    this.data=null;this.error=null;this.inflight=null;this.lastAttempt=null;
    try {
      if(fs.statSync(this.file).size<=MAX_BYTES){const saved=JSON.parse(fs.readFileSync(this.file,'utf8'));if(saved.version===1){const parsed=parseMarket(saved.payload,catalog,now());if(timestamp(saved.fetchedAt,now()))this.data={...parsed,fetchedAt:saved.fetchedAt};}}
    } catch { /* 行情缓存损坏不影响账本。 */ }
  }
  snapshot() {return {source:'Moligod',sourceUrl:SOURCE_URL,refreshMs:REFRESH_MS,staleMs:STALE_MS,...(this.data||{quotes:{},generatedAt:null,fetchedAt:null}),lastAttempt:this.lastAttempt,error:this.error};}
  refresh() {
    if(this.inflight)return this.inflight;
    // 连续点击、多个窗口与定时刷新共用限流；失败后也避免密集重试。
    if(this.lastAttempt!==null && this.now()-this.lastAttempt<REFRESH_MS)return Promise.resolve(this.snapshot());
    this.lastAttempt=this.now();
    this.inflight=this.fetchLatest().finally(()=>{this.inflight=null;});return this.inflight;
  }
  async fetchLatest() {
    try {
      const response=await this.fetchImpl(ENDPOINT,{headers:{Accept:'application/json, application/octet-stream','User-Agent':'DeltaAmmoLedger/1.1'},signal:AbortSignal.timeout(10_000),redirect:'error'});
      const payload=await readPayload(response),parsed=parseMarket(payload,this.catalog,this.now());
      if(this.data && parsed.generatedAt<this.data.generatedAt)throw new Error('行情来源返回旧快照，已保留较新报价');
      this.data={...parsed,fetchedAt:this.now()};this.error=null;
      try{fs.mkdirSync(path.dirname(this.file),{recursive:true});const tmp=this.file+'.tmp';fs.writeFileSync(tmp,JSON.stringify({version:1,fetchedAt:this.data.fetchedAt,payload}));fs.renameSync(tmp,this.file);}catch{this.error='报价已更新，但本地行情缓存未能保存';}
    }catch(e){this.error=e.name==='TimeoutError'||e.name==='AbortError'?'行情请求超时，已保留上次报价':'行情更新失败，已保留上次报价。'+(e instanceof SyntaxError?'来源数据格式已变化':String(e.message).slice(0,160));}
    return this.snapshot();
  }
}
module.exports={MarketService,parseMarket,readPayload,normalizeName,REFRESH_MS,STALE_MS};
