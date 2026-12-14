const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('ledgerAPI',Object.freeze(Object.fromEntries(['snapshot','record','custom-ammo','export-json','import-json','export-csv','open-data'].map(name=>[name,arg=>ipcRenderer.invoke(name,arg)]))));
