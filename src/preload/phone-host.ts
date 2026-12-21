// The bridge for the hidden phone connection page (src/renderer/phone-host.html), and nothing else.
import { contextBridge, ipcRenderer } from 'electron'
import type { PhoneHostApi } from '../shared/types'

const api: PhoneHostApi = {
  config: () => ipcRenderer.invoke('phone-host:config'),
  report: report => ipcRenderer.invoke('phone-host:report', report),
  rpc: (method, params) => ipcRenderer.invoke('phone-host:rpc', method, params),
  open: request => ipcRenderer.invoke('phone-host:open', request),
  read: id => ipcRenderer.invoke('phone-host:read', id),
  close: id => ipcRenderer.invoke('phone-host:close', id),
  onChanged: listener => {
    const handler = (_: Electron.IpcRendererEvent, change: Parameters<typeof listener>[0]) => listener(change)
    ipcRenderer.on('phone-host:changed', handler)
    return () => ipcRenderer.removeListener('phone-host:changed', handler)
  },
}
contextBridge.exposeInMainWorld('rollaHost', api)
