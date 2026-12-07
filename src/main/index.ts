import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { IPC, type AppInfo } from '@shared/ipc'
import { listLibrary, readAnalysis } from './library'
import { registerFileProtocol, registerSchemes } from './protocol'
import { beginSong, nextPlan, randomSong, resetPlayed } from './set'

registerSchemes()

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: '#0a0a0b',
    titleBarStyle: 'hiddenInset',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      // Mixes must keep time while the window is minimised or hidden.
      backgroundThrottling: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  ipcMain.handle(IPC.appInfo, (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform
  }))
  ipcMain.handle(IPC.libraryList, () => listLibrary())
  ipcMain.handle(IPC.songAnalysis, (_, songId: string) => readAnalysis(String(songId)))
  ipcMain.handle(IPC.setBegin, (_, songId: string) => beginSong(String(songId)))
  ipcMain.handle(IPC.setNext, (_, currentId: string, notBefore: number) =>
    nextPlan(String(currentId), Number(notBefore))
  )
  ipcMain.handle(IPC.setReset, () => resetPlayed())
  ipcMain.handle(IPC.setRandom, (_, currentId: string) => randomSong(String(currentId)))
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.mixora.app')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerFileProtocol()
  registerIpc()
  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
