'use strict';
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('node:path');
const { startHostServer, stopHostServer } = require('../server/host-server');

let mainWindow;
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: 'Cherex Royale',
    backgroundColor: '#12102a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'game', 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

ipcMain.handle('cherex:start-host', async () => {
  try {
    return await startHostServer();
  } catch (error) {
    dialog.showMessageBox(mainWindow, {
      type: 'error', title: 'Não foi possível hospedar',
      message: error.message,
      detail: 'Feche outra instância do Cherex Royale e tente novamente.'
    });
    throw error;
  }
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('before-quit', stopHostServer);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
