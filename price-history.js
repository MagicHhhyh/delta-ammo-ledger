const fs=require('node:fs'),path=require('node:path');
const DAYS=30,MAX_POINTS=2000,MAX_BYTES=32*1024*1024;
class PriceHistory{
 constructor(dataDir,catalog,now=()=>Date.now()){
  this.file=path.join(dataDir,'price-history.json');this.known=new Set(catalog.map(a=>a.id));this.now=now;this.series={};this.error=null;
  try{if(fs.existsSync(this.file)){if(fs.statSync(this.file).size>MAX_BYTES)throw new Error('历史文件过大');const data=JSON.parse(fs.readFileSync(this.file,'utf8'));if(data.version!==1||!data.series||typeof data.series!=='object')throw new Error('历史格式不支持');for(const [id,points]of Object.entries(data.series)){if(!this.known.has(id)||!Array.isArray(points))continue;const map=new Map();for(const p of points)if(this.valid(p))map.set(p[0],p);this.series[id]=[...map.values()].sort((a,b)=>a[0]-b[0]).slice(-MAX_POINTS);}}}catch{this.error='价格历史文件无法读取，已保留原文件；本次历史仅在内存中记录';this.readOnly=true;}
 }
 valid(p){return Array.isArray(p)&&p.length===2&&Number.isSafeInteger(p[0])&&p[0]>this.now()-DAYS*86400000&&p[0]<=this.now()+300000&&Number.isSafeInteger(p[1])&&p[1]>0&&p[1]<=9e15;}
 record(quotes){let changed=false;for(const [id,q]of Object.entries(quotes||{})){const p=[q.quotedAt,q.price];if(!this.known.has(id)||!this.valid(p))continue;const points=this.series[id]??=[];const last=points.at(-1);if(last&&last[0]>=p[0])continue;points.push(p);this.series[id]=points.filter(p=>this.valid(p)).slice(-MAX_POINTS);changed=true;}if(changed&&!this.readOnly){try{const tmp=this.file+'.tmp';fs.writeFileSync(tmp,JSON.stringify({version:1,series:this.series}));fs.renameSync(tmp,this.file);this.error=null;}catch{this.error='价格历史未能保存到本地，当前会话仍可查看';}}}
 get(id){if(!this.known.has(id))throw new Error('未知子弹型号');return {points:(this.series[id]||[]).filter(p=>this.valid(p)),error:this.error,days:DAYS,maxPoints:MAX_POINTS};}
}
module.exports={PriceHistory};
