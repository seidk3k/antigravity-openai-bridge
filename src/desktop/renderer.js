'use strict';

const $ = selector => document.querySelector(selector);
let profiles = [];
let editing;
let prepared = false;
let running = true;
let busy = false;

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function notify(message, error = false) {
  const notice = $('#notice');
  notice.hidden = false;
  notice.className = error ? 'error' : '';
  notice.textContent = message;
}

async function action(fn) {
  if (busy) return;
  busy = true;
  try { await fn(); }
  catch (error) { notify(error.message, true); }
  finally { busy = false; }
}

function render() {
  $('#profile-count').textContent = profiles.length;
  $('#empty').hidden = profiles.length !== 0;
  $('#profiles').replaceChildren();
  for (const profile of profiles) {
    const card = element('article', 'profile-card');
    const top = element('div', 'card-top');
    top.append(element('div', 'provider-icon', '◈'));
    const title = element('div', 'card-title');
    title.append(element('h2', '', profile.name), element('p', '', `${profile.baseUrl}  ·  ${profile.apiMode === 'responses' ? 'Responses' : 'Chat Completions'}  ·  ${profile.keyHint || 'No API key'}`));
    const buttons = element('div', 'card-actions');
    for (const [label, fn] of [['Fetch models', () => discoverModels(profile)], ['Edit', () => openEditor(profile)], ['Delete', async () => {
      if (window.confirm(`Delete provider "${profile.name}" and its saved key?`)) { profiles = await window.bridge.remove(profile.id); render(); }
    }]]) {
      const button = element('button', `small${label === 'Delete' ? ' danger' : ''}`, label);
      button.onclick = () => action(fn);
      buttons.append(button);
    }
    top.append(title, buttons);
    if (profile.spoofOpenCode) title.append(element('span', 'pill', 'OpenCode identity'));
    card.append(top);
    for (const model of profile.models) {
      const row = element('div', 'model-row');
      const info = element('div', 'model-info');
      info.append(element('strong', '', model.label), element('code', '', model.model));
      row.append(info, element('span', 'small muted', `${Math.round(model.contextWindow / 1000)}k context`));
      row.append(element('span', 'pill', profile.enabled && model.enabled ? 'Enabled' : 'Disabled'));
      const test = element('button', 'small', 'Test');
      test.title = 'Sends a short billable API request to this model.';
      test.onclick = () => action(async () => {
        test.disabled = true; test.textContent = 'Testing…';
        try { await window.bridge.testModel(profile.id, model.id); notify(`${model.label}: connection successful.`); }
        finally { test.disabled = false; test.textContent = 'Test'; }
      });
      row.append(test);
      card.append(row);
    }
    $('#profiles').append(card);
  }
}

function addModel(model = {}) {
  const row = element('div', 'model-form');
  row.dataset.id = model.id || '';
  // Static template only. Provider names, model IDs, and URLs are assigned as values.
  row.innerHTML = `<div class="form-grid"><label>Model ID<input class="model-id" required placeholder="gpt-4.1, organization/model, or local model" list="discovered-models"></label><label>Display name<input class="model-label" placeholder="Name in Antigravity"></label></div>
    <details class="model-details"><summary>Model options</summary><div class="form-grid advanced"><label>Context window (tokens)<input class="context-window" type="number" min="4096" max="4000000" required><small>The usage meter reserves the maximum output tokens below.</small></label><label>Maximum output tokens<input class="output-tokens" type="number" min="256" required></label><label>Reasoning effort<select class="reasoning-effort"><option value="">Provider default</option><option>none</option><option>minimal</option><option>low</option><option>medium</option><option>high</option><option>xhigh</option><option>max</option></select><small>Sent as selected; use max only when supported by your provider.</small></label><label>Chat token limit parameter<select class="token-parameter"><option value="auto">Automatic</option><option value="max_tokens">max_tokens</option><option value="max_completion_tokens">max_completion_tokens</option><option value="none">Do not send</option></select></label><label class="checkbox"><input class="supports-images" type="checkbox"> Supports image input</label><label class="checkbox"><input class="model-enabled" type="checkbox"> Enable model</label></div></details><button type="button" class="remove-model">Remove model</button>`;
  row.querySelector('.model-id').value = model.model || '';
  row.querySelector('.model-label').value = model.label || '';
  row.querySelector('.context-window').value = model.contextWindow || 128000;
  row.querySelector('.output-tokens').value = model.maxOutputTokens || 8192;
  row.querySelector('.reasoning-effort').value = model.reasoningEffort || '';
  row.querySelector('.token-parameter').value = model.tokenParameter || 'auto';
  row.querySelector('.supports-images').checked = model.supportsImages === true;
  row.querySelector('.model-enabled').checked = model.enabled !== false;
  row.querySelector('.remove-model').onclick = () => {
    if ($('#model-fields').children.length > 1) row.remove();
    else { row.querySelector('.model-id').value = ''; row.querySelector('.model-label').value = ''; }
  };
  $('#model-fields').append(row);
  return row;
}

function openEditor(profile = null) {
  editing = profile;
  $('#profile-form').reset();
  $('#form-error').hidden = true;
  $('#dialog-title').textContent = profile ? 'Edit provider' : 'Add provider';
  $('#provider-name').value = profile?.name || '';
  $('#preset').value = profile ? 'custom' : 'openai';
  $('#base-url').value = profile?.baseUrl || 'https://api.openai.com/v1';
  $('#api-mode').value = profile?.apiMode || 'chat';
  $('#spoof-opencode').checked = profile?.spoofOpenCode === true;
  $('#api-key').placeholder = profile?.keyHint ? `Saved key ${profile.keyHint} · leave blank to keep` : 'Optional for local servers';
  $('#key-help').textContent = profile?.keyHint ? 'Leave blank to keep the saved key. Enter a new key to replace it.' : 'Encrypted with your operating system.';
  $('#timeout').value = (profile?.timeoutMs || 180000) / 1000;
  $('#profile-enabled').checked = profile?.enabled !== false;
  $('#custom-headers').value = '';
  $('#model-fields').replaceChildren();
  for (const model of profile?.models || [{}]) addModel(model);
  $('#profile-dialog').showModal();
  $('#provider-name').focus();
}

function closeEditor() {
  $('#api-key').value = '';
  $('#custom-headers').value = '';
  $('#profile-dialog').close();
}

async function discoverModels(profile) {
  notify('Fetching provider model IDs…');
  const ids = await window.bridge.listModels(profile.id);
  if (!ids.length) { notify('The provider returned an empty model list.'); return; }
  let list = $('#discovered-models');
  if (!list) { list = element('datalist'); list.id = 'discovered-models'; $('#profile-form').append(list); }
  list.replaceChildren(...ids.map(id => { const option = element('option'); option.value = id; return option; }));
  openEditor(profile);
  const row = addModel();
  row.querySelector('.model-id').focus();
  row.querySelector('.model-id').placeholder = `Choose from ${ids.length} discovered models`;
  notify(`${ids.length} models discovered. Choose an ID in the new model row and save.`);
}

async function inspect() {
  const info = await window.bridge.inspect($('#install-dir').value);
  running = info.running;
  const runtime = info.installed ? `Bridge ${info.bridgeVersion} installed` : 'Bridge not installed';
  const upgrade = info.canUpgrade ? '\nPrepare the update, close Antigravity, restore the original and install the prepared integration. An updated Xingchi adapter also works with the existing integration.' : '';
  $('#install-status').textContent = `Antigravity ${info.version} · ${info.supported ? 'Compatible module layout' : 'Unsupported version or modified layout'}\n${runtime} · ${running ? 'Antigravity is running.' : 'Antigravity is closed.'}${upgrade}`;
  $('#apply').disabled = !prepared || running || info.installed || !info.supported;
  $('#restore').disabled = !info.installed || running;
  $('#prepare').disabled = !info.supported || (info.installed && !info.canUpgrade);
  return info;
}

for (const button of document.querySelectorAll('.nav')) button.onclick = () => {
  for (const nav of document.querySelectorAll('.nav')) nav.classList.toggle('active', nav === button);
  $('#providers-page').hidden = button.dataset.page !== 'providers';
  $('#integration-page').hidden = button.dataset.page !== 'integration';
  if (button.dataset.page === 'integration' && $('#install-dir').value) void action(inspect);
};
$('#add-profile').onclick = $('#empty-add').onclick = () => openEditor();
$('#close-dialog').onclick = closeEditor;
$('#profile-dialog').addEventListener('cancel', () => { $('#api-key').value = ''; $('#custom-headers').value = ''; });
$('#add-model').onclick = () => addModel();
$('#preset').onchange = () => {
  const preset = { openai: ['OpenAI', 'https://api.openai.com/v1'], openrouter: ['OpenRouter', 'https://openrouter.ai/api/v1'],
    ollama: ['Ollama', 'http://localhost:11434/v1'], lmstudio: ['LM Studio', 'http://localhost:1234/v1'] }[$('#preset').value];
  if (preset) { $('#provider-name').value = preset[0]; $('#base-url').value = preset[1]; $('#api-mode').value = 'chat'; }
};
$('#profile-form').onsubmit = async event => {
  event.preventDefault();
  $('#save-profile').disabled = true;
  try {
    const models = [...document.querySelectorAll('.model-form')].map(row => ({
      id: row.dataset.id || undefined, model: row.querySelector('.model-id').value, label: row.querySelector('.model-label').value,
      contextWindow: Number(row.querySelector('.context-window').value), maxOutputTokens: Number(row.querySelector('.output-tokens').value),
      reasoningEffort: row.querySelector('.reasoning-effort').value, tokenParameter: row.querySelector('.token-parameter').value,
      supportsImages: row.querySelector('.supports-images').checked, enabled: row.querySelector('.model-enabled').checked,
    }));
    profiles = await window.bridge.save({ id: editing?.id, revision: editing?.revision, name: $('#provider-name').value, baseUrl: $('#base-url').value,
      apiMode: $('#api-mode').value, spoofOpenCode: $('#spoof-opencode').checked, apiKey: $('#api-key').value, clearKey: $('#clear-key').checked,
      headers: $('#custom-headers').value.trim() ? JSON.parse($('#custom-headers').value) : undefined,
      enabled: $('#profile-enabled').checked, timeoutMs: Number($('#timeout').value) * 1000, models });
    closeEditor(); render(); notify('Provider saved. Restart Antigravity to refresh the model list and context windows. The meter updates on the next response.');
  } catch (error) { $('#form-error').textContent = error.message; $('#form-error').hidden = false; }
  finally { $('#save-profile').disabled = false; }
};
$('#browse').onclick = () => action(async () => {
  const directory = await window.bridge.chooseInstall();
  if (directory) { $('#install-dir').value = directory; prepared = false; await inspect(); }
});
$('#install-dir').oninput = () => { prepared = false; $('#apply').disabled = true; };
$('#inspect').onclick = () => action(inspect);
$('#prepare').onclick = () => action(async () => {
  notify('Preparing and verifying a separate integration archive…');
  const plan = await window.bridge.prepare($('#install-dir').value);
  prepared = true;
  $('#plan').hidden = false;
  $('#plan').textContent = `Prepared for Antigravity ${plan.version}\n${plan.directory}\n\nChanged entries:\n${plan.files.join('\n')}\n\nOriginal SHA-256: ${plan.sourceSha256}\nPrepared SHA-256: ${plan.stagedSha256}`;
  await inspect();
  notify(plan.upgradeFrom ? 'Update prepared from the verified backup. Close Antigravity, restore the original, check again, then install the prepared update.' : 'Integration prepared. Antigravity keeps running. Install after its work finishes and you close it.');
});
$('#apply').onclick = () => action(async () => {
  const result = await window.bridge.apply();
  if (!result.canceled) { prepared = false; await inspect(); notify('Integration installed. Open Antigravity normally and select a custom model.'); }
});
$('#restore').onclick = () => action(async () => {
  const result = await window.bridge.restore($('#install-dir').value);
  if (!result.canceled) { await inspect(); notify(prepared ? 'Original restored. You can now install the prepared update.' : 'Original Antigravity archive restored. API profiles were kept.'); }
});
$('#docs').onclick = () => action(() => window.bridge.openDocs());
$('#enable-context').onclick = () => action(async () => {
  await window.bridge.enableContextMeter();
  notify('Context meter enabled in Antigravity. Look next to the send button; click it for token usage and capacity.');
});
window.addEventListener('focus', () => {
  if (busy || $('#profile-dialog').open) return;
  void action(async () => { profiles = (await window.bridge.initial()).profiles; render(); });
});
void action(async () => {
  const initial = await window.bridge.initial();
  profiles = initial.profiles;
  $('#install-dir').value = initial.installDir;
  $('#supported-version').textContent = initial.supportedVersion;
  $('#app-version').textContent = `v${initial.version} · Experimental`;
  if (!initial.secureStorage) notify('OS credential encryption is unavailable. Enable your system keychain before saving a provider.', true);
  render();
});
