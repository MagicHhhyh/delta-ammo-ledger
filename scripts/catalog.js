const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(process.env.TEMP,'delta-ammo-source.html'),'utf8');
const decode = s => s.replace(/&quot;/g,'"').replace(/&#039;/g,"'").replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>');
const items = [...html.matchAll(/<a class="item-card grade-(\d+)" href="\/ammo\/([^/]+)\/">[\s\S]*?<h3>(.*?)<\/h3>[\s\S]*?<p class="muted">(.*?)<\/p><\/a>/g)]
  .map(m => ({id:m[2],name:decode(m[3]),caliber:decode(m[4]),level:Number(m[1])}));
if (items.length < 100) throw new Error('子弹清单提取失败');
fs.writeFileSync(path.join(__dirname,'..','catalog.json'), JSON.stringify({source:'https://sjz.u79.cn/ammo/',checkedAt:'2026-12-14',items},null,2));
console.log(`内置 ${items.length} 种子弹`);
