/* 由 deepseek-shell/scripts/apply-shell-ui.mjs 注入到 dist/
 *
 * 语音通话 Web 层：
 *  - UI / 通话状态机（idle → listening → thinking → speaking → listening，预留 interrupted）
 *  - WebSocket /ws/voice-chat 信令与 PCM 转发、断线重连
 *  - 原生插件 VoiceCall 负责采集、播放、路由、权限、前台服务
 *  - 半双工：思考/播放阶段关闭原生采集；手动打断按钮为 barge-in 预留入口
 */
(() => {
  'use strict';

  if (window.__dshVoiceInstalled) return;
  window.__dshVoiceInstalled = true;

  const ENTRY_ID = 'dsh-voice-entry';
  const STORE_KEY = 'dsh.voice.gateway.v1';
  const DEFAULT_GATEWAY = 'ws://127.0.0.1:8787/ws/voice-chat';
  const MAX_RECONNECT_ATTEMPTS = 6;
  const ROUTE_TEXT = {
    speaker: '扬声器',
    earpiece: '听筒',
    headset: '有线耳机',
    bluetooth: '蓝牙',
    usb: 'USB 耳机',
  };
  const STATE_TEXT = {
    idle: '准备就绪',
    connecting: '正在连接…',
    listening: '正在聆听',
    thinking: '正在思考…',
    speaking: '正在回答…',
    interrupted: '已打断，继续聆听',
    reconnecting: '连接中断，正在重连…',
  };

  let gateway = DEFAULT_GATEWAY;
  try {
    gateway = localStorage.getItem(STORE_KEY) || DEFAULT_GATEWAY;
  } catch {
    gateway = DEFAULT_GATEWAY;
  }

  const S = {
    // UI / 状态机
    view: 'idle', // idle | call
    state: 'idle',
    callActive: false,
    startBusy: false,
    epoch: 0,
    manualClose: false,
    // 传输
    ws: null,
    wsReady: false,
    sessionId: null,
    reconnectAttempts: 0,
    reconnectTimer: null,
    pendingConnect: null,
    // 本轮
    turnId: null,
    ttsEnded: false,
    hasAudio: false,
    playChain: Promise.resolve(),
    interruptTimer: null,
    // 音频路由/控制
    muted: false,
    speaker: true,
    output: 'speaker',
    headset: false,
    // 字幕
    current: { user: '', assistant: '' },
    history: [],
    error: '',
    gateway,
    listenersBound: false,
    drawerOpen: false,
  };

  let ui = null;
  let entry = null;
  let rafPending = false;

  // ---------------------------------------------------------------------------
  // 基础工具
  // ---------------------------------------------------------------------------

  const sendControl = (payload) => {
    if (S.ws && S.ws.readyState === 1 && S.wsReady) {
      try {
        S.ws.send(JSON.stringify(payload));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  };

  const getPlugin = () => window.Capacitor?.Plugins?.VoiceCall || null;

  const nativeCall = (method, options) => {
    const plugin = getPlugin();
    if (!plugin || typeof plugin[method] !== 'function') {
      return Promise.reject(new Error('原生语音插件不可用（需要在 Capacitor 壳内运行）'));
    }
    return plugin[method](options || {});
  };

  const makeSessionId = () => {
    try {
      const bytes = new Uint8Array(12);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      return Math.random().toString(36).slice(2) + Date.now().toString(36);
    }
  };

  const normalizeGateway = (value) => {
    const raw = (value || '').trim() || DEFAULT_GATEWAY;
    let url;
    try {
      url = new URL(raw);
    } catch {
      throw new Error('网关地址格式不正确，例如 ws://127.0.0.1:8787/ws/voice-chat');
    }
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
      throw new Error('网关地址必须以 ws:// 或 wss:// 开头');
    }
    return url.toString();
  };

  const friendlyError = (error) => {
    if (!error) return '语音通话发生未知错误';
    const message = error.message || String(error);
    if (/Permission denied|MICROPHONE_PERMISSION_DENIED|未获得麦克风权限/i.test(message)) {
      return '未获得麦克风权限，请在系统设置中允许后重试';
    }
    if (/not implemented|not available/i.test(message)) {
      return '原生语音插件尚未就绪，请稍后重试';
    }
    return message;
  };

  const setError = (message) => {
    S.error = message || '';
    if (ui) {
      ui.error.hidden = !S.error;
      ui.error.textContent = S.error;
    }
  };

  const applyNativeState = (state) => {
    if (!state) return;
    if (typeof state.muted === 'boolean') S.muted = state.muted;
    if (typeof state.speaker === 'boolean') S.speaker = state.speaker;
    if (typeof state.output === 'string') S.output = state.output;
    if (typeof state.headset === 'boolean') S.headset = state.headset;
  };

  // ---------------------------------------------------------------------------
  // WebSocket
  // ---------------------------------------------------------------------------

  function openSocket() {
    return new Promise((resolve, reject) => {
      let ws;
      try {
        ws = new WebSocket(S.gateway);
      } catch (error) {
        reject(error);
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        finishReject(new Error('连接语音网关超时'));
        try {
          ws.close();
        } catch {
          // ignore
        }
      }, 8000);

      const finishReject = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (S.pendingConnect && S.pendingConnect.reject === finishReject) S.pendingConnect = null;
        reject(error);
      };
      const finishResolve = (message) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (S.pendingConnect && S.pendingConnect.resolve === finishResolve) S.pendingConnect = null;
        resolve(message);
      };
      S.pendingConnect = {
        reject: finishReject,
        resolve: finishResolve,
        clear: () => clearTimeout(timer),
      };

      S.ws = ws;
      S.wsReady = false;

      ws.onopen = () => {
        if (S.ws !== ws) return;
        try {
          ws.send(
            JSON.stringify({
              type: 'start',
              sessionId: S.sessionId,
              audioFormat: 'pcm_s16le',
              sampleRate: 16000,
              channels: 1,
            })
          );
        } catch (error) {
          finishReject(error);
        }
      };

      ws.onmessage = (event) => {
        if (S.ws !== ws) return;
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (!message || typeof message.type !== 'string') return;
        if (message.type === 'start' && !S.wsReady) {
          S.wsReady = true;
          finishResolve(message);
        }
        handleServerMessage(message, ws);
      };

      // onclose 一定会跟随 onerror；重连在 onclose 里统一处理
      ws.onerror = () => {};

      ws.onclose = () => {
        finishReject(new Error('无法连接语音网关'));
        if (S.ws === ws) {
          S.ws = null;
          S.wsReady = false;
          if (S.callActive && !S.manualClose) scheduleReconnect();
        }
      };
    });
  }

  const disposeSocket = (sendEnd) => {
    if (S.pendingConnect) {
      const pending = S.pendingConnect;
      S.pendingConnect = null;
      pending.clear();
      pending.reject(new Error('连接已取消'));
    }
    if (S.reconnectTimer) {
      clearTimeout(S.reconnectTimer);
      S.reconnectTimer = null;
    }
    const ws = S.ws;
    S.ws = null;
    S.wsReady = false;
    if (!ws) return;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try {
      if (sendEnd && ws.readyState === 1) ws.send(JSON.stringify({ type: 'end' }));
    } catch {
      // ignore
    }
    setTimeout(() => {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }, 80);
  };

  function scheduleReconnect() {
    if (!S.callActive || S.manualClose || S.reconnectTimer) return;
    if (S.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      fatalCall('与语音网关断开连接，重连失败');
      return;
    }
    S.reconnectAttempts += 1;
    const delay = Math.min(8000, 500 * 2 ** (S.reconnectAttempts - 1));
    S.state = 'reconnecting';
    S.turnId = null;
    S.ttsEnded = false;
    S.hasAudio = false;
    S.playChain = Promise.resolve();
    void nativeCall('stopPlayback').catch(() => {});
    void nativeCall('setCaptureEnabled', { enabled: false }).catch(() => {});
    render();
    S.reconnectTimer = setTimeout(() => {
      S.reconnectTimer = null;
      void reconnectNow();
    }, delay);
  }

  async function reconnectNow() {
    const epoch = S.epoch;
    try {
      await openSocket();
      if (epoch !== S.epoch || !S.callActive) return;
      S.reconnectAttempts = 0;
      S.turnId = null;
      S.ttsEnded = false;
      S.hasAudio = false;
      S.playChain = Promise.resolve();
      S.state = 'listening';
      render();
      await nativeCall('setCaptureEnabled', { enabled: true });
    } catch (error) {
      if (epoch !== S.epoch || !S.callActive) return;
      if (!S.reconnectTimer) scheduleReconnect();
    }
  }

  // ---------------------------------------------------------------------------
  // 状态机 / 服务端消息
  // ---------------------------------------------------------------------------

  function setState(next) {
    if (S.state === next) {
      render();
      return;
    }
    S.state = next;
    render();
  }

  function pushHistory() {
    if (!S.current.user && !S.current.assistant) return;
    S.history.push({ user: S.current.user, assistant: S.current.assistant });
    if (S.history.length > 2) S.history.splice(0, S.history.length - 2);
    renderHistory();
  }

  function renderHistory() {
    if (!ui) return;
    ui.history.replaceChildren();
    for (const turn of S.history) {
      const block = document.createElement('div');
      block.className = 'dsh-voice-turn is-past';
      block.appendChild(makeLine('你', turn.user, 'user'));
      block.appendChild(makeLine('DeepSeek', turn.assistant, 'assistant'));
      ui.history.appendChild(block);
    }
  }

  function makeLine(who, text, kind) {
    const line = document.createElement('div');
    line.className = `dsh-voice-line ${kind}`;
    const label = document.createElement('span');
    label.className = 'dsh-voice-who';
    label.textContent = who;
    const p = document.createElement('p');
    p.textContent = text || '';
    line.appendChild(label);
    line.appendChild(p);
    return line;
  }

  function scheduleTranscript() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      renderCurrent();
    });
  }

  function renderCurrent() {
    if (!ui) return;
    const { user, assistant } = S.current;
    ui.userText.textContent = user || '说出你想问的…';
    ui.userText.classList.toggle('is-placeholder', !user);
    ui.assistantText.textContent = assistant;
    ui.assistantText.classList.toggle('is-placeholder', !assistant);
    const empty = !S.history.length && !user && !assistant;
    ui.emptyHint.hidden = !empty;
    ui.currentTurn.hidden = empty;
    ui.transcript.scrollTop = ui.transcript.scrollHeight;
  }

  function finishListening() {
    S.turnId = null;
    S.ttsEnded = false;
    S.hasAudio = false;
    S.playChain = Promise.resolve();
    setState('listening');
    void nativeCall('setCaptureEnabled', { enabled: true }).catch(() => {});
  }

  function handleServerMessage(message, ws) {
    if (ws !== S.ws) return;
    if (!S.callActive) {
      return;
    }
    switch (message.type) {
      case 'asr_partial': {
        if (S.current.assistant) {
          pushHistory();
          S.current = { user: '', assistant: '' };
          renderHistory();
        }
        S.current.user = message.text || '';
        scheduleTranscript();
        break;
      }
      case 'asr_final': {
        if (S.current.assistant) {
          pushHistory();
          S.current = { user: '', assistant: '' };
          renderHistory();
        }
        S.current.user = message.text || '';
        S.current.assistant = '';
        S.turnId = message.turnId || null;
        S.ttsEnded = false;
        S.hasAudio = false;
        S.playChain = Promise.resolve();
        setError('');
        setState('thinking');
        void nativeCall('setCaptureEnabled', { enabled: false }).catch(() => {});
        scheduleTranscript();
        break;
      }
      case 'llm_delta': {
        if (message.turnId !== S.turnId) break;
        S.current.assistant += message.delta || '';
        scheduleTranscript();
        break;
      }
      case 'tts_audio_chunk': {
        if (message.turnId !== S.turnId) break;
        if (S.state !== 'speaking') setState('speaking');
        S.hasAudio = true;
        const pcm = message.pcm;
        const sampleRate = Number(message.sampleRate) || 24000;
        if (!pcm) break;
        S.playChain = S.playChain
          .then(() => {
            if (!S.callActive) return undefined;
            return nativeCall('play', { pcm, sampleRate });
          })
          .catch((error) => {
            if (S.callActive) fatalCall(`播放失败：${friendlyError(error)}`);
          });
        break;
      }
      case 'tts_end': {
        if (message.turnId !== S.turnId) break;
        S.ttsEnded = true;
        const expectedTurn = S.turnId;
        S.playChain = S.playChain
          .then(() => {
            if (!S.callActive || S.turnId !== expectedTurn) return undefined;
            return nativeCall('finishPlayback', { token: expectedTurn });
          })
          .catch(() => {
            if (S.callActive && S.turnId === expectedTurn) finishListening();
          });
        break;
      }
      case 'error': {
        S.error = message.message || '语音服务异常';
        if (S.state === 'thinking' || S.state === 'speaking') {
          S.turnId = null;
          S.ttsEnded = false;
          S.hasAudio = false;
          S.playChain = Promise.resolve();
          void nativeCall('stopPlayback').catch(() => {});
          setState('listening');
          void nativeCall('setCaptureEnabled', { enabled: true }).catch(() => {});
        }
        if (message.code === 'NO_SPEECH' && !S.current.assistant) {
          S.current = { user: '', assistant: '' };
          renderHistory();
          scheduleTranscript();
        }
        setError(S.error);
        break;
      }
      case 'end':
      case 'start':
      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // 原生事件
  // ---------------------------------------------------------------------------

  async function bindNativeEvents(plugin) {
    if (S.listenersBound) return;
    S.listenersBound = true;
    try {
      await Promise.all([
        plugin.addListener('audioFrame', (data) => {
          if (!S.callActive || !S.wsReady || S.muted || !data || !data.pcm) return;
          if (S.state !== 'listening' && S.state !== 'interrupted') return;
          const ws = S.ws;
          if (!ws || ws.readyState !== 1) return;
          if (ws.bufferedAmount > 64 * 1024) return;
          try {
            ws.send(JSON.stringify({ type: 'audio_chunk', seq: data.seq || 0, pcm: data.pcm }));
          } catch {
            // 连接断开后由 onclose 统一重连
          }
        }),
        plugin.addListener('playbackDrained', (data) => {
          if (!S.callActive || !S.ttsEnded) return;
          if (!data || data.token !== S.turnId) return;
          S.ttsEnded = false;
          finishListening();
        }),
        plugin.addListener('routeChange', (data) => {
          if (!S.callActive || !data) return;
          if (typeof data.speaker === 'boolean') S.speaker = data.speaker;
          if (typeof data.output === 'string') S.output = data.output;
          if (typeof data.headset === 'boolean') S.headset = data.headset;
          render();
        }),
        plugin.addListener('audioInterruption', (data) => {
          if (!S.callActive) return;
          fatalCall(`系统音频被占用（${data?.reason || 'interruption'}），通话已结束`);
        }),
        plugin.addListener('error', (data) => {
          if (!S.callActive) return;
          fatalCall(`原生音频错误：${data?.message || '未知错误'}`);
        }),
      ]);
    } catch (error) {
      S.listenersBound = false;
      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // 通话控制
  // ---------------------------------------------------------------------------

  async function startCall() {
    if (S.startBusy) return;
    const epoch = ++S.epoch;
    S.startBusy = true;
    S.manualClose = false;
    S.callActive = false;
    S.view = 'call';
    S.state = 'connecting';
    S.sessionId = makeSessionId();
    S.history = [];
    S.current = { user: '', assistant: '' };
    S.turnId = null;
    S.ttsEnded = false;
    S.hasAudio = false;
    S.playChain = Promise.resolve();
    S.reconnectAttempts = 0;
    S.muted = false;
    S.speaker = true;
    S.output = 'speaker';
    S.headset = false;
    S.error = '';
    renderHistory();
    scheduleTranscript();
    render();

    let plugin = null;
    try {
      plugin = getPlugin();
      if (!plugin) throw new Error('原生语音插件不可用（需要在 Capacitor 壳内运行）');
      S.gateway = normalizeGateway(S.gateway);
      try {
        localStorage.setItem(STORE_KEY, S.gateway);
      } catch {
        // ignore
      }
      await bindNativeEvents(plugin);
      if (epoch !== S.epoch) return;
      const permissions = await plugin.requestPermissions();
      if (epoch !== S.epoch) return;
      if (!permissions || permissions.microphone !== 'granted') {
        throw new Error('未获得麦克风权限，请在系统设置中允许后重试');
      }

      await openSocket();
      if (epoch !== S.epoch) {
        disposeSocket(false);
        return;
      }

      S.callActive = true;
      S.state = 'listening';
      render();

      const nativeState = await plugin.start();
      if (epoch !== S.epoch) {
        try {
          await plugin.stop();
        } catch {
          // ignore
        }
        disposeSocket(true);
        return;
      }
      applyNativeState(nativeState);
      await plugin.setCaptureEnabled({ enabled: true });
      if (epoch !== S.epoch) {
        try {
          await plugin.stop();
        } catch {
          // ignore
        }
        disposeSocket(true);
        return;
      }
      S.startBusy = false;
      S.state = 'listening';
      if (ui) ui.gateway.blur();
      render();
    } catch (error) {
      if (epoch !== S.epoch) return;
      S.startBusy = false;
      S.callActive = false;
      S.state = 'idle';
      S.view = 'idle';
      disposeSocket(true);
      if (plugin) {
        try {
          await plugin.stop();
        } catch {
          // ignore
        }
      }
      if (epoch === S.epoch) {
        S.error = friendlyError(error);
        render();
      }
    }
  }

  async function finishCall({ closeOverlay = true, error = '' } = {}) {
    S.epoch += 1;
    S.manualClose = true;
    S.callActive = false;
    S.startBusy = false;
    S.turnId = null;
    S.ttsEnded = false;
    S.hasAudio = false;
    S.playChain = Promise.resolve();
    if (S.interruptTimer) {
      clearTimeout(S.interruptTimer);
      S.interruptTimer = null;
    }
    const wasInCall = S.view === 'call';
    disposeSocket(true);
    S.state = 'idle';
    S.view = 'idle';
    void Promise.resolve()
      .then(() => nativeCall('stopPlayback'))
      .catch(() => {})
      .then(() => nativeCall('stop'))
      .catch(() => {});
    if (error) S.error = error;
    if (closeOverlay) {
      S.error = '';
      closeOverlayUi();
    } else {
      if (!wasInCall && !error) S.error = '';
      render();
    }
  }

  function fatalCall(message) {
    if (!S.callActive && S.view !== 'call') {
      setError(message);
      return;
    }
    if (S.manualClose) return;
    void finishCall({ closeOverlay: false, error: message });
  }

  async function endCallByUser() {
    if (S.callActive || S.startBusy || S.view === 'call') {
      await finishCall({ closeOverlay: true });
    } else {
      closeOverlayUi();
    }
  }

  async function toggleMute() {
    if (!S.callActive) return;
    const next = !S.muted;
    try {
      const state = await nativeCall('setMuted', { muted: next });
      if (!S.callActive) return;
      applyNativeState(state);
      if (typeof state?.muted !== 'boolean') S.muted = next;
      render();
    } catch (error) {
      setError(friendlyError(error));
      render();
    }
  }

  async function toggleSpeaker() {
    if (!S.callActive) return;
    const next = !S.speaker;
    try {
      const state = await nativeCall('setSpeaker', { enabled: next });
      if (!S.callActive) return;
      applyNativeState(state);
      if (typeof state?.speaker !== 'boolean') S.speaker = next;
      render();
    } catch (error) {
      setError(friendlyError(error));
      render();
    }
  }

  function interrupt() {
    if (!S.callActive) return;
    if (!(S.state === 'thinking' || S.state === 'speaking' || S.state === 'interrupted')) return;
    sendControl({ type: 'interrupt' });
    S.turnId = null;
    S.ttsEnded = false;
    S.hasAudio = false;
    S.playChain = Promise.resolve();
    if (S.interruptTimer) clearTimeout(S.interruptTimer);
    void nativeCall('stopPlayback').catch(() => {});
    void nativeCall('setCaptureEnabled', { enabled: true }).catch(() => {});
    S.state = 'interrupted';
    render();
    S.interruptTimer = setTimeout(() => {
      S.interruptTimer = null;
      if (S.callActive && S.state === 'interrupted') setState('listening');
    }, 450);
  }

  // ---------------------------------------------------------------------------
  // UI
  // ---------------------------------------------------------------------------

  function render() {
    if (entry) syncEntry();
    if (!ui) return;
    const callView = S.view === 'call';
    ui.idlePanel.hidden = callView;
    ui.callPanel.hidden = !callView;

    ui.overlay.setAttribute('data-state', S.state);
    ui.stateText.textContent = STATE_TEXT[S.state] || S.state;
    const route = ROUTE_TEXT[S.output] || '扬声器';
    ui.meta.textContent = `半双工 · ${route}${S.muted ? ' · 已静音' : ''}${S.headset ? ' · 检测到耳机' : ''}`;

    ui.error.hidden = !S.error;
    ui.error.textContent = S.error || '';

    ui.start.disabled = S.startBusy;
    ui.start.textContent = S.startBusy ? '正在开始…' : '开始通话';
    ui.gateway.disabled = S.startBusy;
    if (document.activeElement !== ui.gateway) ui.gateway.value = S.gateway;

    ui.btnMute.disabled = !S.callActive;
    ui.btnMute.dataset.active = String(S.muted);
    ui.btnMuteLabel.textContent = S.muted ? '取消静音' : '静音';

    ui.btnSpeaker.disabled = !S.callActive;
    ui.btnSpeaker.dataset.active = String(S.speaker);
    ui.btnSpeakerLabel.textContent = S.speaker ? '扬声器' : '听筒';

    ui.btnInterrupt.disabled = !(S.callActive && (S.state === 'thinking' || S.state === 'speaking'));
    ui.btnEnd.disabled = !(S.callActive || S.startBusy || callView);

    renderCurrent();
  }

  function buildOverlay() {
    const overlay = document.createElement('div');
    overlay.className = 'dsh-voice';
    overlay.id = 'dsh-voice-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '语音通话');
    overlay.hidden = true;
    overlay.innerHTML = `
      <div class="dsh-voice-top">
        <div class="dsh-voice-brand">
          <span class="dsh-voice-brand-dot" aria-hidden="true"></span>
          <span>语音通话</span>
          <span class="dsh-voice-badge">半双工</span>
        </div>
        <button type="button" class="dsh-voice-close" data-role="close" aria-label="关闭语音通话">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
      </div>
      <div class="dsh-voice-error" data-role="error" role="alert" hidden></div>
      <div class="dsh-voice-idle" data-role="idlePanel">
        <div class="dsh-voice-idle-icon" aria-hidden="true">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none"><path d="M6.6 3.8h2.9l1.5 4-2 1.7a12.4 12.4 0 0 0 5.5 5.5l1.7-2 4 1.5v2.9a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 6a2 2 0 0 1 2-2.2Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>
        </div>
        <h2>和 DeepSeek 通话</h2>
        <p class="dsh-voice-desc">直接说话，停顿后会自动发送；DeepSeek 的回答会实时显示字幕并朗读。通话期间可以切换到后台或锁屏。</p>
        <label class="dsh-voice-field-label" for="dsh-voice-gateway-input">语音网关 WebSocket 地址</label>
        <input id="dsh-voice-gateway-input" class="dsh-voice-gateway" data-role="gateway" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${DEFAULT_GATEWAY}" />
        <p class="dsh-voice-gateway-hint">Android 真机可先执行 <code>adb reverse tcp:8787 tcp:8787</code>，默认地址即可直连电脑上的网关；也可填写局域网/公网 wss:// 地址。</p>
        <button type="button" class="dsh-voice-start" data-role="start">开始通话</button>
      </div>
      <div class="dsh-voice-call" data-role="callPanel" hidden>
        <div class="dsh-voice-stage">
          <div class="dsh-voice-orb" aria-hidden="true">
            <span class="dsh-voice-ring"></span>
            <div class="dsh-voice-bars"><i></i><i></i><i></i><i></i><i></i></div>
          </div>
          <div class="dsh-voice-state" data-role="state" role="status" aria-live="polite">正在聆听</div>
          <div class="dsh-voice-meta" data-role="meta"></div>
        </div>
        <div class="dsh-voice-transcript" data-role="transcript" aria-live="polite">
          <div data-role="history"></div>
          <div class="dsh-voice-turn" data-role="currentTurn" hidden>
            <div class="dsh-voice-line user">
              <span class="dsh-voice-who">你</span>
              <p data-role="userText"></p>
            </div>
            <div class="dsh-voice-line assistant">
              <span class="dsh-voice-who">DeepSeek</span>
              <p data-role="assistantText"></p>
            </div>
          </div>
          <div class="dsh-voice-empty" data-role="emptyHint">开始说话后，字幕会显示在这里</div>
        </div>
        <div class="dsh-voice-controls">
          <button type="button" class="dsh-voice-ctrl" data-role="mute" data-active="false">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="9" y="3.5" width="6" height="11" rx="3" stroke="currentColor" stroke-width="1.6"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
            <span data-role="muteLabel">静音</span>
          </button>
          <button type="button" class="dsh-voice-ctrl" data-role="speaker" data-active="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 9.5v5h3.4l4.6 3.6V5.9L7.4 9.5H4Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M15.5 9.2a4 4 0 0 1 0 5.6M18 6.8a7.5 7.5 0 0 1 0 10.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
            <span data-role="speakerLabel">扬声器</span>
          </button>
          <button type="button" class="dsh-voice-ctrl" data-role="interrupt" disabled>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2" stroke="currentColor" stroke-width="1.6"/></svg>
            <span>打断</span>
          </button>
          <button type="button" class="dsh-voice-ctrl is-end" data-role="end">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4.5 14.5c4.6-4.4 10.4-4.4 15 0l-2.4 2.6-3-1.2-.4-2a13 13 0 0 0-3.4 0l-.4 2-3 1.2-2.4-2.6Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>
            <span>结束</span>
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const refs = {};
    overlay.querySelectorAll('[data-role]').forEach((el) => {
      refs[el.getAttribute('data-role')] = el;
    });
    ui = {
      overlay,
      refs,
      idlePanel: refs.idlePanel,
      callPanel: refs.callPanel,
      gateway: refs.gateway,
      start: refs.start,
      error: refs.error,
      stateText: refs.state,
      meta: refs.meta,
      transcript: refs.transcript,
      history: refs.history,
      currentTurn: refs.currentTurn,
      userText: refs.userText,
      assistantText: refs.assistantText,
      emptyHint: refs.emptyHint,
      btnMute: refs.mute,
      btnMuteLabel: refs.muteLabel,
      btnSpeaker: refs.speaker,
      btnSpeakerLabel: refs.speakerLabel,
      btnInterrupt: refs.interrupt,
      btnEnd: refs.end,
      btnClose: refs.close,
    };

    ui.start.addEventListener('click', () => {
      void startCall();
    });
    ui.btnEnd.addEventListener('click', () => {
      void endCallByUser();
    });
    ui.btnMute.addEventListener('click', () => {
      void toggleMute();
    });
    ui.btnSpeaker.addEventListener('click', () => {
      void toggleSpeaker();
    });
    ui.btnInterrupt.addEventListener('click', interrupt);
    ui.btnClose.addEventListener('click', () => {
      void endCallByUser();
    });
    ui.gateway.addEventListener('input', () => {
      S.gateway = ui.gateway.value;
      try {
        localStorage.setItem(STORE_KEY, S.gateway.trim());
      } catch {
        // ignore
      }
    });
    ui.gateway.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !S.startBusy) {
        event.preventDefault();
        void startCall();
      }
    });
    ui.gateway.value = S.gateway;
    render();
  }

  function openOverlay() {
    if (!ui) buildOverlay();
    S.error = '';
    S.view = S.callActive ? 'call' : 'idle';
    ui.overlay.hidden = false;
    ui.gateway.value = S.gateway;
    render();
  }

  function closeOverlayUi() {
    if (!ui) return;
    ui.overlay.hidden = true;
    syncEntry();
  }

  function syncEntry() {
    if (!entry) return;
    const overlayOpen = !!ui && !ui.overlay.hidden;
    entry.classList.toggle('dsh-drawer-hidden', S.drawerOpen);
    entry.classList.toggle('dsh-voice-entry-hidden', overlayOpen);
  }

  // ---------------------------------------------------------------------------
  // 挂载入口
  // ---------------------------------------------------------------------------

  const mountHost = () => document.querySelector('[class*="frame-"]') || document.body;

  const ENTRY_ICON =
    '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<path d="M7.4 4.2h2.8l1.4 3.6-1.9 1.5a11.6 11.6 0 0 0 5 5l1.5-1.9 3.6 1.4v2.8a1.9 1.9 0 0 1-2.1 1.9A15.6 15.6 0 0 1 5.5 6.3a1.9 1.9 0 0 1 1.9-2.1Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>' +
    '</svg>';

  const install = () => {
    if (document.getElementById(ENTRY_ID)) return;
    entry = document.createElement('button');
    entry.id = ENTRY_ID;
    entry.type = 'button';
    entry.className = 'dsh-voice-entry';
    entry.setAttribute('aria-label', '语音通话');
    entry.setAttribute('title', '语音通话');
    entry.innerHTML = ENTRY_ICON;
    entry.addEventListener('click', openOverlay);
    S.drawerOpen = !!document.querySelector('[class*="drawer-"]');
    mountHost().append(entry);
    syncEntry();

    window.addEventListener('dsh:drawer', (event) => {
      S.drawerOpen = !!event.detail;
      syncEntry();
    });

    setInterval(() => {
      const el = document.getElementById(ENTRY_ID);
      const host = mountHost();
      if (!el) return;
      if (el.parentElement !== host) host.append(el);
    }, 1000);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', install, { once: true });
  } else {
    install();
  }
})();
