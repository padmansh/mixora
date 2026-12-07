import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type MixoraApi } from '@shared/ipc'

// The renderer only sees this API; it never touches Node or Electron directly.
const api: MixoraApi = {
  app: {
    info: () => ipcRenderer.invoke(IPC.appInfo)
  },
  library: {
    list: () => ipcRenderer.invoke(IPC.libraryList),
    analysis: (songId) => ipcRenderer.invoke(IPC.songAnalysis, songId)
  },
  set: {
    begin: (songId) => ipcRenderer.invoke(IPC.setBegin, songId),
    next: (currentId, notBefore) => ipcRenderer.invoke(IPC.setNext, currentId, notBefore),
    reset: () => ipcRenderer.invoke(IPC.setReset),
    random: (currentId) => ipcRenderer.invoke(IPC.setRandom, currentId)
  }
}

contextBridge.exposeInMainWorld('api', api)
