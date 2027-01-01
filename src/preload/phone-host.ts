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
  access: device => ipcRenderer.invoke('phone-host:access', device),
  deviceRooms: () => ipcRenderer.invoke('phone-host:device-rooms'),
  onDeviceRooms: listener => listen('phone-host:device-rooms', listener),
  endedRooms: () => ipcRenderer.invoke('phone-host:ended-rooms'),
  onEndedRooms: listener => listen('phone-host:ended-rooms', listener),
  roomEnded: room => ipcRenderer.invoke('phone-host:room-ended', room),
  codes: () => ipcRenderer.invoke('phone-host:codes'),
  onCodes: listener => listen('phone-host:codes', listener),
  signedIn: phone => ipcRenderer.invoke('phone-host:signed-in', phone),
  endedSessions: () => ipcRenderer.invoke('phone-host:ended-sessions'),
  onEndedSessions: listener => listen('phone-host:ended-sessions', listener),
  offer: code => ipcRenderer.invoke('phone-host:offer', code),
  accept: phone => ipcRenderer.invoke('phone-host:accept', phone),
  accountTouched: () => ipcRenderer.invoke('phone-host:account-touched'),
  onAway: listener => listen('phone-host:away', listener),
  awayTold: () => ipcRenderer.invoke('phone-host:away-told'),
  onHangUp: listener => listen('phone-host:hang-up', listener),
  open: (asker, request) => ipcRenderer.invoke('phone-host:open', asker, request),
  read: id => ipcRenderer.invoke('phone-host:read', id),
  close: id => ipcRenderer.invoke('phone-host:close', id),
  onChanged: listener => listen('phone-host:changed', listener),
}
contextBridge.exposeInMainWorld('rollaHost', api)
