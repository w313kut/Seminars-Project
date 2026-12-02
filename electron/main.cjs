const { app, BrowserWindow, shell } = require('electron');
const path = require('path');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    title: 'نظام إدارة الندوات الجامعية',
    icon: path.join(__dirname, '../public/seminars-icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs')
    },
    autoHideMenuBar: true
  });

  const indexPath = path.join(__dirname, '../dist/index.html');
  mainWindow.loadFile(indexPath);

  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow.webContents.insertCSS(`
      #add-seminar-modal {
        padding: 12px !important;
        box-sizing: border-box !important;
      }
      #add-seminar-modal .modal-content {
        display: flex !important;
        flex-direction: column !important;
        max-height: calc(100vh - 24px) !important;
        overflow: hidden !important;
      }
      #add-seminar-modal #seminar-modal-header {
        flex-shrink: 0 !important;
      }
      #add-seminar-modal .modal-content > div:last-child {
        flex: 1 1 auto !important;
        min-height: 0 !important;
        overflow-y: auto !important;
        padding: 16px 22px 0 22px !important;
        box-sizing: border-box !important;
      }
      #add-seminar-modal .seminar-form-actions {
        position: sticky !important;
        bottom: 0 !important;
        background: var(--surface, #ffffff) !important;
        margin: 12px -22px 0 -22px !important;
        padding: 12px 22px 16px 22px !important;
        border-top: 1px solid var(--border-color, #e5e7eb) !important;
        z-index: 5 !important;
        flex-shrink: 0 !important;
        flex-wrap: wrap !important;
      }
      #add-seminar-modal .seminar-form-actions .btn-modern {
        min-width: 100px !important;
      }
    `).catch(() => {});
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http:') || url.startsWith('https:')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
