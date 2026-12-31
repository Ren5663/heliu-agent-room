'use strict'
const {contextBridge,ipcRenderer}=require('electron')
if(process.isMainFrame){
  contextBridge.exposeInMainWorld('heliu',Object.freeze({
    priorProfile:process.argv.includes('--heliu-prior-profile'),
    request(input){
      if(typeof input!=='string'||input.length>24*1024*1024)throw new Error('Invalid request')
      return ipcRenderer.invoke('heliu:request',input)
    }
  }))
}
