const $ = (id) => document.getElementById(id);

const statusEl = $("status");
const txEl = $("transcript");
const activityEl = $("activity");
const connBadge = $("connBadge");
const sessionClock = $("sessionClock");
const talkBtn = $("talk");
const muteBtn = $("muteBtn");
const interruptBtn = $("interruptBtn");
const stopBtn = $("stopBtn");
const clearTxBtn = $("clearTxBtn");
const exportBtn = $("exportBtn");
const toolCounter = $("toolCounter");
const statePill = $("statePill");
const rmsReadout = $("rmsReadout");
const portInput = $("portInput");
const portChip = $("portChip");
const scopeCanvas = $("oscilloscope");
const scopeCtx = scopeCanvas ? scopeCanvas.getContext("2d") : null;
const vuContainer = $("vuBars");

const BARGE_RMS = 0.02;

let ws = null;
let audioCtx = null;
let workletNode = null;
let micStream = null;
let aiAnalyser = null;

let nextStart = 0;
let activeSources = [];
let speaking = false;
let started = false;
let isMuted = false;

let visualState = "idle"; // idle | listening | thinking | speaking
let currentRms = 0;
let actionCount = 0;
let clockTimer = null;
let elapsedSec = 0;

let activeTranscriptBubble = null;
let activeTranscriptRole = null;

/* =========================================================
   BUILD 28-LED VU METER & OSCILLOSCOPE RENDERER
========================================================= */
const vuBars = [];
if (vuContainer) {
  for (let i = 0; i < 28; i++) {
    const bar = document.createElement("div");
    bar.className = "vu-bar";
    vuContainer.appendChild(bar);
    vuBars.push(bar);
  }
}

const timeDomainData = new Uint8Array(128);
let wavePhase = 0;

function drawOscilloscope() {
  if (!scopeCtx || !scopeCanvas) return;

  const w = scopeCanvas.width;
  const h = scopeCanvas.height;
  const midY = h / 2;

  scopeCtx.clearRect(0, 0, w, h);
  wavePhase += 0.08;

  // Subtle horizontal center reference line
  scopeCtx.beginPath();
  scopeCtx.moveTo(0, midY);
  scopeCtx.lineTo(w, midY);
  scopeCtx.strokeStyle = "rgba(255, 255, 255, 0.08)";
  scopeCtx.lineWidth = 1;
  scopeCtx.stroke();

  let level = 0;

  if (speaking && aiAnalyser) {
    aiAnalyser.getByteTimeDomainData(timeDomainData);
    scopeCtx.beginPath();
    const sliceWidth = w / timeDomainData.length;
    let x = 0;
    let peak = 0;

    for (let i = 0; i < timeDomainData.length; i++) {
      const v = (timeDomainData[i] - 128) / 128;
      if (Math.abs(v) > peak) peak = Math.abs(v);
      const y = midY + v * (h * 0.44);
      if (i === 0) scopeCtx.moveTo(x, y);
      else scopeCtx.lineTo(x, y);
      x += sliceWidth;
    }

    scopeCtx.strokeStyle = "#ff4d00";
    scopeCtx.lineWidth = 2.2;
    scopeCtx.stroke();
    level = Math.min(1, peak * 1.8);
  } else {
    const micAmp = visualState === "listening" && !isMuted ? Math.min(1, currentRms * 10) : 0;
    const idleAmp = visualState === "thinking" ? 0.18 : 0.03;
    const amp = Math.max(micAmp, idleAmp);

    scopeCtx.beginPath();
    for (let x = 0; x <= w; x += 6) {
      const norm = x / w;
      const envelope = Math.sin(norm * Math.PI); // taper edges smoothly
      const y =
        midY +
        Math.sin(norm * 14 + wavePhase) * amp * (h * 0.38) * envelope +
        Math.cos(norm * 27 - wavePhase * 1.4) * amp * (h * 0.14) * envelope;
      if (x === 0) scopeCtx.moveTo(x, y);
      else scopeCtx.lineTo(x, y);
    }

    scopeCtx.strokeStyle = visualState === "listening" && !isMuted ? "#22c55e" : "#ff4d00";
    scopeCtx.lineWidth = 2;
    scopeCtx.stroke();
    level = micAmp;
  }

  // Update 28-segment LED VU strip
  const litCount = Math.round(level * vuBars.length);
  for (let i = 0; i < vuBars.length; i++) {
    if (i < litCount) {
      vuBars[i].className =
        visualState === "listening" && !speaking ? "vu-bar lit-green" : "vu-bar lit";
    } else {
      vuBars[i].className = "vu-bar";
    }
  }

  requestAnimationFrame(drawOscilloscope);
}
requestAnimationFrame(drawOscilloscope);

/* =========================================================
   UI STATE & CLOCK HELPERS
========================================================= */

function setOrb(state) {
  visualState = state;
  if (!statePill) return;

  statePill.className = "state-indicator " + state;
  const labelMap = {
    idle: "STANDBY",
    listening: isMuted ? "MIC MUTED" : "LISTENING",
    thinking: "PROCESSING",
    speaking: "VOICEOPS SPEAKING",
  };
  statePill.textContent = labelMap[state] || state.toUpperCase();
}

function setStatus(text) {
  if (statusEl) statusEl.textContent = text;
}

function startClock() {
  stopClock();
  elapsedSec = 0;
  if (sessionClock) sessionClock.textContent = "00:00";
  clockTimer = setInterval(() => {
    elapsedSec++;
    const m = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
    const s = String(elapsedSec % 60).padStart(2, "0");
    if (sessionClock) sessionClock.textContent = `${m}:${s}`;
  }, 1000);
}

function stopClock() {
  if (clockTimer) {
    clearInterval(clockTimer);
    clockTimer = null;
  }
}

function setConnection(connected) {
  if (connBadge) {
    connBadge.className = connected ? "status-tag online" : "status-tag";
    connBadge.innerHTML = connected
      ? `<span class="dot"></span><span>Connected</span>`
      : `<span class="dot"></span><span>Offline</span>`;
  }

  [muteBtn, interruptBtn, stopBtn].forEach((btn) => {
    if (!btn) return;
    btn.classList.toggle("hidden", !connected);
  });

  if (connected) startClock();
  else stopClock();
}

function clearEmptyState(container) {
  if (!container) return;
  const empty = container.querySelector(".empty-box");
  if (empty) empty.remove();
}

function timestamp() {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/* =========================================================
   TRANSCRIPT STREAMING & CHUNK MERGING
========================================================= */

function mergeTranscriptText(current, incoming) {
  current = String(current || "");
  incoming = String(incoming || "");

  if (!incoming) return current;
  if (!current) return incoming;
  if (incoming.startsWith(current)) return incoming;
  if (current === incoming || current.endsWith(incoming)) return current;

  const maxOverlap = Math.min(current.length, incoming.length);
  for (let i = maxOverlap; i > 0; i--) {
    if (current.slice(-i) === incoming.slice(0, i)) {
      return current + incoming.slice(i);
    }
  }

  const currentEndsWithSpace = /\s$/.test(current);
  const incomingStartsWithSpace = /^\s/.test(incoming);
  const incomingStartsWithPunctuation = /^[,.;!?)}\]]/.test(incoming);

  if (currentEndsWithSpace || incomingStartsWithSpace || incomingStartsWithPunctuation) {
    return current + incoming;
  }

  return current + " " + incoming;
}

function addLine(role, text) {
  if (!text || !txEl) return;

  clearEmptyState(txEl);

  if (activeTranscriptBubble && activeTranscriptRole === role) {
    const p = activeTranscriptBubble.querySelector("p");
    p.textContent = mergeTranscriptText(p.textContent, text);
    txEl.scrollTop = txEl.scrollHeight;
    return;
  }

  const row = document.createElement("div");
  row.className = `msg-row ${role}`;
  row.innerHTML = `
    <div class="msg-header">
      <span>${role === "agent" ? "VoiceOps" : "You"}</span>
      <span>${timestamp()}</span>
    </div>
    <p></p>
  `;

  row.querySelector("p").textContent = text;
  txEl.appendChild(row);

  activeTranscriptBubble = row;
  activeTranscriptRole = role;
  txEl.scrollTop = txEl.scrollHeight;
}

/* =========================================================
   DIAGNOSTIC TOOL ACTIVITY CARDS
========================================================= */

function addActivity(item) {
  if (!activityEl) return;
  clearEmptyState(activityEl);

  actionCount++;
  if (toolCounter) {
    toolCounter.textContent = `${actionCount} Action${actionCount === 1 ? "" : "s"}`;
  }

  const ok = item.ok !== false;
  const card = document.createElement("div");
  card.className = ok ? "tool-item" : "tool-item error";

  const cmdHtml = item.command
    ? `
      <div class="shell-block">
        <code>${escapeHtml(item.command)}</code>
        <button class="copy-shell" data-cmd="${escapeHtml(item.command)}">Copy</button>
      </div>
    `
    : "";

  const detailsHtml = item.details
    ? `<div class="tool-footnote">${escapeHtml(item.details)}</div>`
    : "";

  card.innerHTML = `
    <div class="tool-head">
      <span>${escapeHtml(item.title || item.name || "Diagnostic Check")}</span>
      <span class="tool-status-pill">${ok ? "OK · " + timestamp() : "ERR · " + timestamp()}</span>
    </div>
    <div class="tool-desc">${escapeHtml(item.summary || "Completed.")}</div>
    ${cmdHtml}
    ${detailsHtml}
  `;

  const copyBtn = card.querySelector(".copy-shell");
  if (copyBtn) {
    copyBtn.addEventListener("click", () => {
      navigator.clipboard?.writeText(copyBtn.dataset.cmd);
      copyBtn.textContent = "Copied";
      setTimeout(() => (copyBtn.textContent = "Copy"), 1200);
    });
  }

  activityEl.appendChild(card);
  activityEl.scrollTop = activityEl.scrollHeight;
}

/* =========================================================
   ASSISTANT 24KHZ PCM AUDIO PLAYBACK
========================================================= */

function playVoice(buf) {
  if (!audioCtx) return;

  const int16 = new Int16Array(buf);
  const f32 = new Float32Array(int16.length);

  for (let i = 0; i < int16.length; i++) {
    f32[i] = int16[i] / 0x8000;
  }

  const ab = audioCtx.createBuffer(1, f32.length, 24000);
  ab.getChannelData(0).set(f32);

  const src = audioCtx.createBufferSource();
  src.buffer = ab;

  // Connect directly to speakers (exact original working path)
  src.connect(audioCtx.destination);

  // Tap analyser in parallel solely for oscilloscope visualization
  if (aiAnalyser) {
    try {
      src.connect(aiAnalyser);
    } catch {}
  }

  const now = audioCtx.currentTime;
  if (nextStart < now) nextStart = now;

  src.start(nextStart);
  nextStart += ab.duration;
  activeSources.push(src);

  src.onended = () => {
    activeSources = activeSources.filter((s) => s !== src);
    if (!activeSources.length) {
      speaking = false;
      setOrb("listening");
      setStatus(isMuted ? "Microphone muted." : "Listening for your next question...");
    }
  };

  speaking = true;
  setOrb("speaking");
  setStatus("VoiceOps is responding...");
}

function stopVoice() {
  activeSources.forEach((source) => {
    try {
      source.stop();
    } catch {}
  });

  activeSources = [];
  nextStart = 0;
  speaking = false;
  setOrb("listening");
  setStatus(isMuted ? "Microphone muted." : "Listening...");
}

/* =========================================================
   WEBSOCKET & MICROPHONE LIFECYCLE
========================================================= */

function endSession(message = "Session disconnected. Click Start VoiceOps to reconnect.") {
  stopVoice();

  if (ws) {
    try {
      ws.onclose = null;
      ws.close();
    } catch {}
    ws = null;
  }

  if (micStream) {
    micStream.getTracks().forEach((track) => track.stop());
    micStream = null;
  }

  if (workletNode) {
    try {
      workletNode.disconnect();
    } catch {}
    workletNode = null;
  }

  if (audioCtx) {
    try {
      audioCtx.close();
    } catch {}
    audioCtx = null;
    aiAnalyser = null;
  }

  started = false;
  isMuted = false;
  currentRms = 0;
  if (rmsReadout) rmsReadout.textContent = "INPUT: 0.0% RMS";

  if (muteBtn) {
    muteBtn.textContent = "Mute";
    muteBtn.classList.remove("muted");
  }

  if (talkBtn) {
    talkBtn.disabled = false;
    talkBtn.textContent = "🎙 Start VoiceOps";
  }

  setConnection(false);
  setOrb("idle");
  setStatus(message);
}

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.binaryType = "arraybuffer";

  ws.onopen = () => {
    setConnection(true);
    setStatus("Live session connected. Speak now.");
    setOrb("listening");
    if (talkBtn) {
      talkBtn.textContent = "● Live Session Active";
      talkBtn.disabled = true;
    }
  };

  ws.onclose = () => {
    endSession("Connection closed. Click Start VoiceOps to start again.");
  };

  ws.onmessage = (evt) => {
    if (typeof evt.data !== "string") {
      playVoice(evt.data);
      return;
    }

    let m;
    try {
      m = JSON.parse(evt.data);
    } catch (err) {
      console.error("Invalid WebSocket message:", evt.data);
      return;
    }

    if (m.type === "transcript") {
      if (m.role === "user") {
        setOrb("thinking");
        setStatus("Processing your request...");
        addLine("you", m.text);
      } else {
        addLine("agent", m.text);
      }
      return;
    }

    if (m.type === "tool_result") {
      addActivity(m);
      return;
    }

    if (m.type === "interrupted") {
      stopVoice();
      return;
    }

    if (m.type === "error") {
      addActivity({
        title: "Application Error",
        ok: false,
        summary: m.message || "Unknown application error",
      });
      setStatus("Error occurred. Check Executed Diagnostics.");
    }
  };

  ws.onerror = (err) => {
    console.error("WebSocket error:", err);
  };
}

async function startMic() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) {
    throw new Error("Web Audio API is not supported by this browser.");
  }

  audioCtx = new AudioContextClass();
  if (audioCtx.state === "suspended") {
    await audioCtx.resume();
  }

  aiAnalyser = audioCtx.createAnalyser();
  aiAnalyser.fftSize = 256;

  if (!audioCtx.audioWorklet) {
    throw new Error("AudioWorklet is not available. Use localhost or HTTPS.");
  }

  await audioCtx.audioWorklet.addModule("/pcm-processor.js");

  micStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const source = audioCtx.createMediaStreamSource(micStream);
  workletNode = new AudioWorkletNode(audioCtx, "pcm-processor");

  workletNode.port.onmessage = (e) => {
    if (isMuted) {
      currentRms = 0;
      if (rmsReadout) rmsReadout.textContent = "INPUT: MUTED";
      return;
    }

    currentRms = e.data.rms || 0;
    if (rmsReadout) {
      rmsReadout.textContent = `INPUT: ${(currentRms * 100).toFixed(1)}% RMS`;
    }

    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(e.data.pcm);
    }

    if (currentRms >= BARGE_RMS && speaking) {
      stopVoice();
    }
  };

  source.connect(workletNode);
  workletNode.connect(audioCtx.destination);
}

/* =========================================================
   CONTROLS & INTERACTIVE EVENTS
========================================================= */

async function go() {
  if (started) return;

  started = true;
  if (talkBtn) {
    talkBtn.disabled = true;
    talkBtn.textContent = "Initializing...";
  }
  setStatus("Preparing microphone and real-time session...");
  setOrb("thinking");

  try {
    await startMic();
    connect();
  } catch (err) {
    endSession(
      err.name === "NotAllowedError"
        ? "Microphone permission was denied."
        : err.name === "NotFoundError"
        ? "No microphone was detected."
        : "Could not start the live session. Check diagnostics."
    );

    addActivity({
      title: "Startup Error",
      ok: false,
      summary: err.message || String(err),
    });

    console.error("Startup error:", err);
  }
}

if (talkBtn) talkBtn.addEventListener("click", go);

if (muteBtn) {
  muteBtn.addEventListener("click", () => {
    isMuted = !isMuted;
    muteBtn.textContent = isMuted ? "Unmute" : "Mute";
    muteBtn.classList.toggle("muted", isMuted);
    if (!speaking) {
      setOrb("listening");
      setStatus(isMuted ? "Microphone muted." : "Listening...");
    }
  });
}

if (interruptBtn) interruptBtn.addEventListener("click", stopVoice);
if (stopBtn) stopBtn.addEventListener("click", () => endSession("Session ended."));

if (clearTxBtn) {
  clearTxBtn.addEventListener("click", () => {
    activeTranscriptBubble = null;
    activeTranscriptRole = null;
    if (txEl) {
      txEl.innerHTML = `<div class="empty-box">Transcript cleared. Continue speaking to log new messages.</div>`;
    }
  });
}

if (exportBtn) {
  exportBtn.addEventListener("click", () => {
    if (!txEl) return;
    const rows = txEl.querySelectorAll(".msg-row");
    if (!rows.length) {
      setStatus("Nothing to export yet.");
      return;
    }
    let md = `# VoiceOps Session Transcript (${new Date().toLocaleString()})\n\n`;
    rows.forEach((r) => {
      const who = r.querySelector(".msg-header span").textContent;
      const body = r.querySelector("p").textContent;
      md += `**${who}:** ${body}\n\n`;
    });
    const blob = new Blob([md], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `voiceops-transcript-${Date.now()}.md`;
    a.click();
  });
}

// Custom port probe updater
if (portInput && portChip) {
  portInput.addEventListener("input", () => {
    const port = portInput.value || "8080";
    portChip.dataset.prompt = `Check localhost port ${port}.`;
  });
}

// Prompt chips
document.querySelectorAll(".prompt-tag").forEach((btn) => {
  btn.addEventListener("click", () => {
    setStatus(`Suggested voice prompt: “${btn.dataset.prompt}” — speak it now.`);
  });
});