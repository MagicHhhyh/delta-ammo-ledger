const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('ledgerAPI',Object.freeze(Object.fromEntries(['snapshot','record','batch-action','delete-record','custom-ammo','export-json','import-json','export-csv','open-data','market-refresh','market-source','price-history'].map(name=>[name,arg=>ipcRenderer.invoke(name,arg)]))));
