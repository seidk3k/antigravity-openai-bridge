'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { systemProxy } = require('./system-proxy.cjs');
const patcher = require('./patcher.cjs');
const { CONFIG_DIR } = require('./config.cjs');

function compatibilityReport(snapshot) {
  const checks=[];
  const add=(name,nameRu,status,message,messageRu)=>checks.push({name,nameRu,status,message,messageRu});
  add('DeepSeek stream fix','Исправление потока DeepSeek','ok','This build includes the tested 0.1.8 text/tool stream fixes. No automatic Continue or request replay.',
    'Сборка включает проверенные исправления 0.1.8 для текста и инструментов. Авто-Continue и повторов запросов нет.');
  if(snapshot.installError) add('Application layout','Структура приложения','warning','The installation could not be inspected. No application files were changed.','Не удалось проверить установку. Файлы приложения не изменены.');
  else if(snapshot.install) {
    add('Application layout','Структура приложения',snapshot.install.supported?'ok':'warning',
      snapshot.install.supported?'The known bridge hooks and supported application layout are present.':'Unknown or modified application layout. Do not apply a prepared update until reviewed.',
      snapshot.install.supported?'Известные точки интеграции и поддерживаемая структура присутствуют.':'Неизвестная или изменённая структура. Не устанавливайте обновление до проверки.');
    add('Runtime version','Версия runtime',snapshot.install.bridgeVersion===patcher.RUNTIME_VERSION?'ok':'info',
      snapshot.install.bridgeVersion===patcher.RUNTIME_VERSION?'This runtime is installed.':'The manager is newer than the installed runtime or the bridge is not installed. Prepare and install after closing Antigravity.',
      snapshot.install.bridgeVersion===patcher.RUNTIME_VERSION?'Runtime этой версии установлен.':'Менеджер новее установленного runtime либо мост не установлен. Подготовьте обновление и установите при закрытом Antigravity.');
  }
  add('AI Unlocker detection','Обнаружение AI Unlocker',snapshot.unlockerInstalled?'info':'ok',
    snapshot.unlockerInstalled?'An external AI Unlocker installation was detected. It was not started, configured, inspected for patches, or modified.':'No AI Unlocker installation was detected in its usual locations.',
    snapshot.unlockerInstalled?'Обнаружен внешний AI Unlocker. Он не запускался, не настраивался, его патчи не анализировались и не изменялись.':'AI Unlocker не найден в стандартных папках.');
  if(snapshot.externalPatchMarker) add('External modifications','Внешние изменения','warning','An external patch marker exists. This read-only audit cannot guarantee compatibility with every third-party binary patch.',
    'Найден маркер внешних патчей. Проверка только на чтение не гарантирует совместимость со всеми сторонними бинарными патчами.');
  add('Proxy routing','Маршрутизация прокси',snapshot.systemProxyPresent?'info':'ok',
    snapshot.systemProxyPresent?'A system/environment proxy is configured. Provider relays use only the selected route; local loopback proxies, custom DNS, and OAuth verification URL handling are supported user-controlled options.':'No system proxy was detected. Direct mode, local loopback proxies, and custom DNS remain available when configured explicitly.',
    snapshot.systemProxyPresent?'Обнаружен системный прокси или настройка окружения. Релеи провайдеров используют только выбранный маршрут; локальный прокси, свой DNS и обработка OAuth URL подтверждения поддерживаются как явные пользовательские настройки.':'Системный прокси не найден. Прямой режим, локальный прокси и свой DNS доступны при явной настройке.');
  if(snapshot.lsProxyPresent) add('Legacy proxy variable','Переменная внешнего прокси','info','An external language-server proxy variable is present. It is not overwritten by this manager.',
    'Присутствует внешняя переменная прокси language server. Менеджер её не перезаписывает.');
  if(snapshot.legacyRelayProfiles) add('Legacy relay','Старый релей','warning','Some profiles depend on a separate localhost relay. They are left unchanged; migrate explicitly to the actual upstream URL and built-in relay.',
    'Часть профилей зависит от отдельного localhost-релея. Они сохранены без изменений; миграция на настоящий upstream и встроенный релей выполняется явно.');
  if(snapshot.legacyClientIdentity) add('OpenCode compatibility profile','Профиль совместимости OpenCode','info',
    'Optional client compatibility profiles (OpenCode User-Agent and/or client-state normalization) are enabled for one or more provider profiles. They apply only to those configured providers; use them only where permitted.',
    'Опциональные профили совместимости клиента (User-Agent OpenCode и/или нормализация состояния) включены для одного или нескольких профилей провайдеров. Они применяются только к выбранным провайдерам; используйте их только там, где это разрешено.');
  if(snapshot.legacyAdapter) add('Legacy adapter','Старый адаптер','info','A legacy Responses adapter configuration exists. This build does not automatically start or replace it.',
    'Найдена конфигурация старого Responses-адаптера. Сборка не запускает и не заменяет его автоматически.');
  add('Relay lifecycle','Жизненный цикл релея','ok','Enabled built-in relays start on demand inside the Antigravity bridge. Closing the manager does not stop the runtime relay. No extra login task is needed.',
    'Встроенные релеи запускаются по необходимости внутри моста Antigravity. Закрытие менеджера не останавливает runtime-релей. Отдельная задача автозапуска не нужна.');
  add('Audit limits','Ограничения проверки','info','Local audit only; this check makes no provider requests. Provider profiles can explicitly use local loopback proxies, custom DNS, OpenCode compatibility flags, and OAuth verification URL extraction.',
    'Только локальная проверка: она не делает запросов к провайдерам. Профили провайдеров могут явно использовать локальный прокси, свой DNS, флаги совместимости OpenCode и извлечение OAuth URL подтверждения.');
  return {ok:!checks.some(c=>c.status==='warning'),checks,notes:[]};
}

function auditCompatibility({profiles=[],installDir,directory=CONFIG_DIR,environment=process.env}={}) {
  const local=environment.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local');
  const unlocker=path.join(local,'Programs','AI Unlocker','ag_unlocker.exe');
  const unlockerData=path.join(local,'AGUnlocker');
  const snapshot={
    unlockerInstalled:fs.existsSync(unlocker),
    externalPatchMarker:fs.existsSync(path.join(unlockerData,'desktop_patch_stamp.txt')),
    systemProxyPresent:Boolean(systemProxy(environment)),
    lsProxyPresent:Boolean(environment.AG_LS_PROXY),
    legacyAdapter:fs.existsSync(path.join(directory,'responses-adapter.json')),
    legacyClientIdentity:profiles.some(p=>p.spoofOpenCode===true||p.normalizeCompatState===true),
    legacyRelayProfiles:profiles.filter(p=>{
      try{const url=new URL(p.baseUrl);return ['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&url.port==='17890';}catch{return false;}
    }).length,
  };
  try { const target=installDir||patcher.discoverInstall(); if(target) snapshot.install=patcher.inspect(target); else snapshot.installError=true; }
  catch {snapshot.installError=true;}
  return compatibilityReport(snapshot);
}
module.exports={auditCompatibility,compatibilityReport};
