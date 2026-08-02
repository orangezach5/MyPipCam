'use strict';

const stage = document.getElementById('stage');
const bubble = document.getElementById('bubble');
const clip = document.getElementById('clip');
const border = document.getElementById('border');
const preview = document.getElementById('preview');
const btnMenu = document.getElementById('btnMenu');
const btnRecord = document.getElementById('btnRecord');
const btnClose = document.getElementById('btnClose');
const recBadge = document.getElementById('recBadge');
const recTime = document.getElementById('recTime');

let currentStream = null;
let currentDeviceId = null;
let latestState = null;

function applyState(state) {
  latestState = state;
  const { settings, resolvedBorderColor, effectiveBorderWidth, effectiveBubbleOpacity, contentSize, cornerRadius, recording } = state;

  bubble.style.width = `${contentSize.width}px`;
  bubble.style.height = `${contentSize.height}px`;

  const radius = settings.bubbleShape === 'circle' && !settings.useWidescreen ? '50%' : `${cornerRadius}px`;
  bubble.style.borderRadius = radius;

  bubble.classList.toggle('shadow-on', !!settings.showShadow);
  bubble.style.opacity = String(effectiveBubbleOpacity);

  if (resolvedBorderColor && effectiveBorderWidth > 0) {
    border.style.border = `${effectiveBorderWidth}px solid ${resolvedBorderColor}`;
  } else {
    border.style.border = 'none';
  }

  preview.classList.toggle('mirrored', !!settings.mirrorCamera);

  recBadge.classList.toggle('visible', !!recording.isRecording);
  btnRecord.classList.toggle('active', !!recording.isRecording);
  if (recording.isRecording) {
    const total = Math.max(0, Math.round(recording.elapsedSeconds || 0));
    const m = Math.floor(total / 60);
    const sec = total % 60;
    recTime.textContent = `${m}:${String(sec).padStart(2, '0')}`;
  }

  ensureCamera(settings.selectedCameraId);
}

async function ensureCamera(deviceId) {
  const wantId = deviceId || null;
  if (wantId === currentDeviceId && currentStream) return;
  currentDeviceId = wantId;

  stopCamera();

  try {
    const constraints = {
      audio: false,
      video: wantId ? { deviceId: { exact: wantId } } : true
    };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    currentStream = stream;
    preview.srcObject = stream;
    bubble.classList.remove('no-camera');
    await refreshDeviceList();
  } catch (err) {
    console.error('[bubble] camera error', err);
    bubble.classList.add('no-camera');
  }
}

function stopCamera() {
  if (currentStream) {
    currentStream.getTracks().forEach((t) => t.stop());
    currentStream = null;
  }
  preview.srcObject = null;
}

async function refreshDeviceList() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const cameras = all
      .filter((d) => d.kind === 'videoinput')
      .map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }));
    const microphones = all
      .filter((d) => d.kind === 'audioinput')
      .map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
    window.bubbleApi.reportDevices({ cameras, microphones });
  } catch (err) {
    console.error('[bubble] enumerateDevices failed', err);
  }
}

navigator.mediaDevices.addEventListener?.('devicechange', refreshDeviceList);

// --- Interaction ---------------------------------------------------------

let wheelAccum = 0;
stage.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    wheelAccum += e.deltaY;
    const threshold = 40;
    while (Math.abs(wheelAccum) >= threshold) {
      const step = wheelAccum > 0 ? -1 : 1; // scroll down shrinks, up grows
      window.bubbleApi.resize(step);
      wheelAccum += wheelAccum > 0 ? -threshold : threshold;
    }
  },
  { passive: false }
);

stage.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.bubbleApi.showContextMenu();
});

btnMenu.addEventListener('click', () => window.bubbleApi.showContextMenu());
btnClose.addEventListener('click', () => window.bubbleApi.hide());
btnRecord.addEventListener('click', () => window.bubbleApi.toggleRecord());

window.bubbleApi.onState(applyState);
window.bubbleApi.getState().then((state) => {
  if (state) applyState(state);
});

// Kick off an initial permission-triggering enumeration/camera start.
ensureCamera(null);
