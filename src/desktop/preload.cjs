'use strict';

const { contextBridge, ipcRenderer } = require('electron');
const invoke = async (channel, ...args) => {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};
contextBridge.exposeInMainWorld('bridge', {
  initial: () => invoke('bridge:initial'),
  save: input => invoke('bridge:save', input),
  remove: id => invoke('bridge:delete', id),
  enableContextMeter: () => invoke('bridge:enable-context'),
  chooseInstall: () => invoke('bridge:choose-install'),
  inspect: directory => invoke('bridge:inspect', directory),
  prepare: directory => invoke('bridge:prepare', directory),
  apply: () => invoke('bridge:apply'),
  restore: directory => invoke('bridge:restore', directory),
  listModels: id => invoke('bridge:list-models', id),
  testModel: (profileId, modelId) => invoke('bridge:test-model', profileId, modelId),
  openDocs: () => invoke('bridge:open-docs'),
});
