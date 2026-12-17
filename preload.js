const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('sera', Object.freeze({
  connections: () => ipcRenderer.invoke('connections:list'),
  saveConnection: (entry) => ipcRenderer.invoke('connections:save', entry),
  deleteConnection: (id) => ipcRenderer.invoke('connections:delete', id),
  selectConnection: (id) => ipcRenderer.invoke('connections:select', id),
  api: (action, payload = {}) => ipcRenderer.invoke('server:api', action, payload),
  domainProfiles: () => ipcRenderer.invoke('domains:profiles'),
  saveDomainProfile: (input) => ipcRenderer.invoke('domains:save-profile', input),
  selectDomainProfile: (id) => ipcRenderer.invoke('domains:select-profile', id),
  removeDomainProfile: (id) => ipcRenderer.invoke('domains:remove-profile', id),
  dnsSettings: (id) => ipcRenderer.invoke('dns:settings', id),
  saveDNS: (settings) => ipcRenderer.invoke('dns:save', settings),
  dnsCall: (action, params = {}, id) => ipcRenderer.invoke('dns:call', action, params, id),
  certificates: (id) => ipcRenderer.invoke('certificates:list', id),
  deployCertificate: (certificateID, provider, siteID) => ipcRenderer.invoke('certificates:deploy', certificateID, provider, siteID),
  issueCertificate: (input, id) => ipcRenderer.invoke('certificates:issue', input, id),
  chooseUpload: (kind) => ipcRenderer.invoke('files:choose-upload', kind),
  chooseDirectory: (options = {}) => ipcRenderer.invoke('dialog:choose-directory', options),
  registerDropped: (files) => ipcRenderer.invoke('files:register-drop', Array.from(files, (file) => webUtils.getPathForFile(file)).filter(Boolean)),
  upload: (ids, remoteDir, overwrite) => ipcRenderer.invoke('files:upload', { ids, remoteDir, overwrite }),
  onUploadProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('files:upload-progress', listener);
    return () => ipcRenderer.removeListener('files:upload-progress', listener);
  },
  download: (remotePath) => ipcRenderer.invoke('files:download', remotePath),
  exportInstaller: (architecture) => ipcRenderer.invoke('installer:export', architecture),
  chooseSSHKey: () => ipcRenderer.invoke('installer:choose-key'),
  probeSSH: (input) => ipcRenderer.invoke('installer:probe', input),
  installSSH: (input, fingerprint) => ipcRenderer.invoke('installer:ssh', input, fingerprint),
  clipboardWrite: (value) => ipcRenderer.invoke('clipboard:write', value),
  toolbox: (action, payload = {}) => ipcRenderer.invoke('toolbox:call', action, payload),
  onToolboxEvent: (callback) => {
    const listener = (_event, name, data) => callback(name, data);
    ipcRenderer.on('toolbox:event', listener);
    return () => ipcRenderer.removeListener('toolbox:event', listener);
  },
  platform: process.platform
}));
