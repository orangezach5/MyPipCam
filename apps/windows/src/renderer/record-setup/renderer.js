'use strict';

const setupView = document.getElementById('setupView');
const hudView = document.getElementById('hudView');
const sourceGrid = document.getElementById('sourceGrid');
const tabs = Array.from(document.querySelectorAll('.tab'));
const chkMic = document.getElementById('chkMic');
const micSelect = document.getElementById('micSelect');
const chkSystemAudio = document.getElementById('chkSystemAudio');
const errorMsg = document.getElementById('errorMsg');
const btnStart = document.getElementById('btnStart');
const btnCancel = document.getElementById('btnCancel');
const btnStop = document.getElementById('btnStop');
const recTime = document.getElementById('recTime');

let sources = [];
let selectedSourceId = null;
let activeKind = 'screen';

let mediaRecorder = null;
let recordedChunks = [];
let combinedStream = null;
let rawStreams = [];
let audioContext = null;
let startedAt = null;
let timerHandle = null;

function showError(message) {
  errorMsg.textContent = message;
  errorMsg.hidden = !message;
}

async function loadSources() {
  sources = await window.recordApi.getSources();
  renderSourceGrid();
}

function renderSourceGrid() {
  sourceGrid.innerHTML = '';
  const filtered = sources.filter((s) => s.kind === activeKind);
  if (!filtered.length) {
    const empty = document.createElement('p');
    empty.className = 'sub';
    empty.textContent = activeKind === 'screen' ? 'No screens found.' : 'No open windows found.';
    sourceGrid.appendChild(empty);
    return;
  }
  if (!filtered.some((s) => s.id === selectedSourceId)) {
    selectedSourceId = filtered[0].id;
  }
  for (const source of filtered) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'source-card' + (source.id === selectedSourceId ? ' selected' : '');
    const img = document.createElement('img');
    if (source.thumbnailDataUrl) img.src = source.thumbnailDataUrl;
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = source.name || 'Untitled';
    card.appendChild(img);
    card.appendChild(name);
    card.addEventListener('click', () => {
      selectedSourceId = source.id;
      renderSourceGrid();
    });
    sourceGrid.appendChild(card);
  }
}

tabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    tabs.forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    activeKind = tab.dataset.kind;
    renderSourceGrid();
  });
});

async function loadMicDevices() {
  micSelect.innerHTML = '';
  let devices = { microphones: [] };
  try {
    devices = await window.recordApi.getDevices();
  } catch {
    // fall through to direct enumeration below
  }
  let mics = devices.microphones || [];
  if (!mics.length) {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      mics = all
        .filter((d) => d.kind === 'audioinput')
        .map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
    } catch {
      mics = [];
    }
  }
  for (const mic of mics) {
    const opt = document.createElement('option');
    opt.value = mic.id;
    opt.textContent = mic.label;
    micSelect.appendChild(opt);
  }
  micSelect.disabled = mics.length === 0;
  if (!mics.length) chkMic.checked = false;
}

btnCancel.addEventListener('click', () => window.recordApi.cancel());

btnStart.addEventListener('click', async () => {
  showError('');
  if (!selectedSourceId) {
    showError('Choose a screen or window to record.');
    return;
  }
  btnStart.disabled = true;
  try {
    await startRecording();
  } catch (err) {
    console.error('[record-setup] start failed', err);
    showError(err.message || String(err));
    btnStart.disabled = false;
  }
});

btnStop.addEventListener('click', () => stopRecording());

async function startRecording() {
  const wantSystemAudio = chkSystemAudio.checked;
  const wantMic = chkMic.checked && !micSelect.disabled;

  // Desktop video (+ optional system audio, which Chromium requires to be
  // requested in the same getUserMedia call as the matching desktop video).
  const desktopConstraints = {
    video: {
      mandatory: {
        chromeMediaSource: 'desktop',
        chromeMediaSourceId: selectedSourceId
      }
    }
  };
  if (wantSystemAudio) {
    desktopConstraints.audio = {
      mandatory: {
        chromeMediaSource: 'desktop'
      }
    };
  } else {
    desktopConstraints.audio = false;
  }

  const desktopStream = await navigator.mediaDevices.getUserMedia(desktopConstraints);
  rawStreams.push(desktopStream);

  let micStream = null;
  if (wantMic) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: micSelect.value ? { deviceId: { exact: micSelect.value } } : true,
        video: false
      });
      rawStreams.push(micStream);
    } catch (err) {
      console.warn('[record-setup] microphone unavailable, continuing without it', err);
    }
  }

  const videoTrack = desktopStream.getVideoTracks()[0];
  const desktopAudioTrack = desktopStream.getAudioTracks()[0] || null;
  const micAudioTrack = micStream ? micStream.getAudioTracks()[0] : null;

  const tracks = [videoTrack];
  const finalAudioTrack = mixAudioTracks([desktopAudioTrack, micAudioTrack].filter(Boolean));
  if (finalAudioTrack) tracks.push(finalAudioTrack);

  combinedStream = new MediaStream(tracks);

  const mimeType = pickSupportedMimeType();
  mediaRecorder = new MediaRecorder(combinedStream, mimeType ? { mimeType } : undefined);
  recordedChunks = [];
  mediaRecorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) recordedChunks.push(e.data);
  };
  mediaRecorder.onstop = handleStopped;
  mediaRecorder.start(1000);

  startedAt = Date.now();
  window.recordApi.setHudMode();
  setupView.hidden = true;
  hudView.hidden = false;
  timerHandle = setInterval(updateTimer, 250);
  updateTimer();
}

function mixAudioTracks(tracks) {
  if (tracks.length === 0) return null;
  if (tracks.length === 1) return tracks[0];

  audioContext = new AudioContext();
  const destination = audioContext.createMediaStreamDestination();
  for (const track of tracks) {
    const src = audioContext.createMediaStreamSource(new MediaStream([track]));
    src.connect(destination);
  }
  return destination.stream.getAudioTracks()[0];
}

function pickSupportedMimeType() {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ];
  for (const c of candidates) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(c)) return c;
  }
  return null;
}

function updateTimer() {
  if (!startedAt) return;
  const seconds = (Date.now() - startedAt) / 1000;
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  recTime.textContent = `${m}:${String(s).padStart(2, '0')}`;
  window.recordApi.reportElapsed(seconds);
}

function stopRecording() {
  if (!mediaRecorder) return;
  btnStop.disabled = true;
  mediaRecorder.stop();
}

async function handleStopped() {
  clearInterval(timerHandle);
  timerHandle = null;
  const durationMs = startedAt ? Date.now() - startedAt : 0;

  for (const stream of rawStreams) {
    stream.getTracks().forEach((t) => t.stop());
  }
  rawStreams = [];
  if (combinedStream) combinedStream.getTracks().forEach((t) => t.stop());
  combinedStream = null;
  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
  }

  const blob = new Blob(recordedChunks, { type: mediaRecorder.mimeType || 'video/webm' });
  recordedChunks = [];
  const buffer = await blob.arrayBuffer();

  await window.recordApi.save({
    buffer,
    mimeType: mediaRecorder.mimeType || 'video/webm',
    durationMs
  });
  mediaRecorder = null;
}

loadSources();
loadMicDevices();
