'use strict';

const grid = document.getElementById('grid');
const empty = document.getElementById('empty');
const folderPath = document.getElementById('folderPath');
const player = document.getElementById('player');
const playerVideo = document.getElementById('playerVideo');

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.round((ms || 0) / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function formatSize(bytes) {
  if (!bytes) return '';
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.round(bytes / 1024)} KB`;
  return `${mb.toFixed(1)} MB`;
}

async function refreshFolder() {
  const info = await window.libraryApi.getFolder();
  folderPath.textContent = info.hasLibrary ? info.path : 'No folder set — choose one to get started.';
}

async function refreshList() {
  await refreshFolder();
  const recordings = await window.libraryApi.list();
  grid.innerHTML = '';
  empty.hidden = recordings.length > 0;
  grid.hidden = recordings.length === 0;

  for (const rec of recordings) {
    grid.appendChild(renderCard(rec));
  }
}

function renderCard(rec) {
  const card = document.createElement('div');
  card.className = 'card';

  const thumb = document.createElement('div');
  thumb.className = 'thumb';
  thumb.textContent = '▶';
  thumb.title = 'Play';
  thumb.addEventListener('click', () => openPlayer(rec.id));
  card.appendChild(thumb);

  const body = document.createElement('div');
  body.className = 'body';

  const title = document.createElement('input');
  title.className = 'title';
  title.value = rec.title;
  title.addEventListener('change', async () => {
    await window.libraryApi.rename(rec.id, title.value);
  });
  body.appendChild(title);

  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.innerHTML = `<span>${formatDuration(rec.durationMs)}</span><span>${formatSize(rec.sizeBytes)}</span>`;
  body.appendChild(meta);

  const dateEl = document.createElement('div');
  dateEl.className = 'meta';
  dateEl.innerHTML = `<span>${formatDate(rec.createdAt)}</span><span>${(rec.mimeType || '').replace('video/', '')}</span>`;
  body.appendChild(dateEl);

  const row = document.createElement('div');
  row.className = 'row';

  const revealBtn = document.createElement('button');
  revealBtn.textContent = 'Reveal';
  revealBtn.addEventListener('click', () => window.libraryApi.reveal(rec.id));
  row.appendChild(revealBtn);

  const deleteBtn = document.createElement('button');
  deleteBtn.textContent = 'Delete';
  deleteBtn.className = 'danger';
  deleteBtn.addEventListener('click', async () => {
    const deleted = await window.libraryApi.remove(rec.id);
    if (deleted) refreshList();
  });
  row.appendChild(deleteBtn);

  body.appendChild(row);
  card.appendChild(body);
  return card;
}

async function openPlayer(id) {
  const url = await window.libraryApi.videoUrl(id);
  if (!url) return;
  playerVideo.src = url;
  player.hidden = false;
  playerVideo.play().catch(() => {});
}

document.getElementById('playerClose').addEventListener('click', () => {
  player.hidden = true;
  playerVideo.pause();
  playerVideo.src = '';
});

document.getElementById('btnChoose').addEventListener('click', async () => {
  const result = await window.libraryApi.chooseFolder();
  if (result.chose) refreshList();
});
document.getElementById('btnReveal').addEventListener('click', () => window.libraryApi.revealRoot());
document.getElementById('btnChrome').addEventListener('click', () => window.libraryApi.openInChrome());

window.libraryApi.onRefresh(() => refreshList());
refreshList();
