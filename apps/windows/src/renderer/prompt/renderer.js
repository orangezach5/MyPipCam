'use strict';

let currentChannel = null;

window.promptApi.onInit((payload) => {
  currentChannel = payload.channel;
  document.getElementById('title').textContent = payload.title || 'MyPipCam';
  document.getElementById('detail').textContent = payload.detail || '';
  const field = document.getElementById('field');
  field.placeholder = payload.placeholder || '';
  field.value = payload.defaultValue || '';
  field.focus();
  field.select();

  const buttonsEl = document.getElementById('buttons');
  buttonsEl.innerHTML = '';
  payload.buttons.forEach((label, index) => {
    const btn = document.createElement('button');
    btn.textContent = label;
    if (index === 0) btn.className = 'primary';
    btn.addEventListener('click', () => submit(label));
    buttonsEl.appendChild(btn);
  });

  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit(payload.buttons[0]);
    if (e.key === 'Escape') submit(null);
  });
});

function submit(button) {
  const value = document.getElementById('field').value;
  if (currentChannel) {
    window.promptApi.reply(currentChannel, button ? { button, value } : null);
  }
}
