// The bridge for the hidden phone connection page (src/renderer/phone-host.html), and nothing else.
import { contextBridge, ipcRenderer } from 'electron'
import type { PhoneHostApi } from '../shared/types'

function listen<T>(channel: string, listener: (value: T) => void): () => void {
  const handler = (_: Electron.IpcRendererEvent, value: T) => listener(value)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: PhoneHostApi = {
  config: () => ipcRenderer.invoke('phone-host:config'),
  report: report => ipcRenderer.invoke('phone-host:report', report),
  rpc: (device, method, params) => ipcRenderer.invoke('phone-host:rpc', device, method, params),
  deviceKey: device => ipcRenderer.invoke('phone-host:device-key', device),
  pairing: () => ipcRenderer.invoke('phone-host:current-pairing'),
  onPairing: listener => listen('phone-host:pairing', listener),
  pair: phone => ipcRenderer.invoke('phone-host:pair', phone),
  pairLeft: () => ipcRenderer.invoke('phone-host:pair-left'),
  onRemoved: listener => listen('phone-host:removed', listener),
  open: request => ipcRenderer.invoke('phone-host:open', request),
  read: id => ipcRenderer.invoke('phone-host:read', id),
  close: id => ipcRenderer.invoke('phone-host:close', id),
  onChanged: listener => listen('phone-host:changed', listener),
}
contextBridge.exposeInMainWorld('rollaHost', api)
