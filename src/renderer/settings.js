'use strict';

const api = window.settings;
const $ = id => document.getElementById(id);
let cfg, timer;

$('close').onclick = api.close;
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') api.close();
});

const tabs = document.querySelectorAll('nav button');
for (const tab of tabs) {
  tab.onclick = () => {
    for (const button of tabs) {
      button.setAttribute('aria-pressed', button === tab);
      $(button.getAttribute('aria-controls')).hidden = button !== tab;
    }
    document.querySelector('main').scrollTop = 0;
  };
}

function showTimer(data) {
  timer = data;
  const seconds = timer.running ? timer.remaining : cfg.pomodoroFocusMin * 60;
  $('clock').textContent = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
  $('phase').textContent = !timer.running ? 'Ready to focus' : timer.phase === 'focus' ? 'Focus session' : 'Take a break';
  $('toggleTimer').textContent = timer.running ? 'Stop timer' : 'Start focus';
}

function showConfig(data) {
  cfg = data;
  for (const field of document.querySelectorAll('section input[id], section select')) {
    if (field === document.activeElement && field.type !== 'checkbox') continue;
    if (field.type === 'checkbox') field.checked = !!cfg[field.id];
    else field.value = cfg[field.id] ?? '';
  }
  $('visible').checked = !cfg.hidden;
  for (const button of document.querySelectorAll('[data-value]')) {
    const key = button.parentElement.id === 'gallery' ? 'character' : 'size';
    button.setAttribute('aria-pressed', cfg[key] === button.dataset.value);
  }
  $('command').textContent = 'curl.exe http://127.0.0.1:' + cfg.agentPort + '/thinking';
  if (timer) showTimer(timer);
}

function renderReminders() {
  $('reminders').replaceChildren();
  for (const item of cfg.reminders) {
    const row = document.createElement('div');
    row.className = 'rem';
    for (const key of ['time', 'text']) {
      const input = document.createElement('input');
      input.type = key;
      input.setAttribute('aria-label', key === 'time' ? 'Reminder time' : 'Message');
      input.value = item[key];
      input.placeholder = 'Drink water, {name}!';
      input.maxLength = 90;
      input.onchange = () => {
        const current = cfg.reminders.find(r => r.id === item.id);
        if (key === 'time' && !input.value) { input.value = current.time; return; }
        current[key] = input.value;
        api.set({ reminders: cfg.reminders });
      };
      row.append(input);
    }
    const remove = document.createElement('button');
    remove.textContent = 'Remove';
    remove.onclick = () => {
      cfg.reminders = cfg.reminders.filter(r => r.id !== item.id);
      api.set({ reminders: cfg.reminders });
      renderReminders();
    };
    row.append(remove);
    $('reminders').append(row);
  }
}

async function init() {
  const [characters, data, state] = await Promise.all([api.characters(), api.get(), api.getTimer()]);
  for (const {id, label} of characters) {
    const button = document.createElement('button');
    const image = document.createElement('img');
    image.src = 'previews/' + id + '.png';
    image.alt = '';
    button.dataset.value = id;
    button.append(image, label);
    button.onclick = () => api.set({character: id});
    $('gallery').append(button);
    $('assistant').add(new Option(label, id));
  }
  showConfig(data);
  showTimer(state);
  renderReminders();
  api.onConfig(showConfig);
  api.onTimer(showTimer);
  $('toggleTimer').onclick = api.toggleTimer;
  $('visible').onchange = () => api.set({hidden: !$('visible').checked});
  $('resetPos').onclick = api.resetPosition;
  for (const button of $('size').children) button.onclick = () => api.set({size: button.dataset.value});
  for (const field of document.querySelectorAll('section input[id], section select')) {
    field.onchange = () => {
      if (!field.validity.valid) { field.value = cfg[field.id]; return; }
      const value = field.type === 'checkbox' ? field.checked : field.type === 'number' ? field.valueAsNumber : field.value;
      api.set({[field.id]: value});
    };
  }
  $('addRem').onclick = () => {
    cfg.reminders.push({id: Date.now(), time: '09:00', text: ''});
    api.set({reminders: cfg.reminders});
    renderReminders();
    $('reminders').lastElementChild.querySelector('input[type=text]').focus();
  };
}
init();