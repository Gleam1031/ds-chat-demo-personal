/* 由 deepseek-shell/scripts/apply-shell-ui.mjs 注入到 dist/
 *
 * 语音通话 Web 层：
 *  - UI / 通话状态机（idle → listening → thinking → speaking → listening，预留 interrupted）
 *  - WebSocket /ws/voice-chat 信令与 PCM 转发、断线重连
 *  - 原生插件 VoiceCall 负责采集、播放、路由、权限、前台服务
 *  - 半双工：思考/播放阶段关闭原生采集；准备/回答阶段左侧按钮变为「打断」
 */
(() => {
  'use strict';

  if (window.__dshVoiceInstalled) return;
  window.__dshVoiceInstalled = true;

  const STORE_KEY = 'dsh.voice.gateway.v1';
  const DEFAULT_GATEWAY = 'ws://127.0.0.1:8787/ws/voice-chat';
  const ENGINE_STORE_KEY = 'dsh.voice.engine.v1';
  const NATIVE_MOCK_KEY = 'dsh.voice.native.mock.v1';
  const API_KEY_STORE_KEY = 'chat-demo:api-key';
  const MAX_RECONNECT_ATTEMPTS = 6;
  // 与 chat-demo 自动朗读设置共用同一个值：stella（海星）/ tide（暗潮）。
  const TTS_VOICE_KEY = 'chat-demo:tts-voice';
  const readTtsVoice = () => {
    try {
      return localStorage.getItem(TTS_VOICE_KEY) === 'stella' ? 'stella' : 'tide';
    } catch {
      return 'tide';
    }
  };
  const canUseNativeEngine = () => {
    try {
      return window.Capacitor?.getPlatform?.() === 'android' && !!window.Capacitor?.Plugins?.VoiceCall;
    } catch {
      return false;
    }
  };
  /** Android 原生插件可用时默认本机直连；桌面浏览器 / 未内嵌引擎的 iOS 默认保留外部网关调试。 */
  const readEngine = () => {
    let stored = '';
    try {
      stored = localStorage.getItem(ENGINE_STORE_KEY) || '';
    } catch {
      stored = '';
    }
    if (stored === 'gateway') return 'gateway';
    if (stored === 'native') return canUseNativeEngine() ? 'native' : 'gateway';
    return canUseNativeEngine() ? 'native' : 'gateway';
  };
  const saveEngine = (engine) => {
    try {
      localStorage.setItem(ENGINE_STORE_KEY, engine);
    } catch {
      // ignore
    }
  };
  const readApiKey = () => {
    try {
      return (localStorage.getItem(API_KEY_STORE_KEY) || '').trim();
    } catch {
      return '';
    }
  };
  const nativeMockRequested = () => {
    try {
      return localStorage.getItem(NATIVE_MOCK_KEY) === '1';
    } catch {
      return false;
    }
  };
  const STATE_TEXT = {
    idle: '准备就绪',
    connecting: '正在连接',
    listening: '正在聆听',
    thinking: '正在思考',
    speaking: '正在回答',
    interrupted: '已打断，继续聆听',
    reconnecting: '正在重连',
  };
  const ROUTE_LABEL = {
    speaker: '扬声器',
    earpiece: '听筒',
    headset: '耳机',
    bluetooth: '蓝牙耳机',
    usb: 'USB 耳机',
  };

  let gateway = DEFAULT_GATEWAY;
  try {
    gateway = localStorage.getItem(STORE_KEY) || DEFAULT_GATEWAY;
  } catch {
    gateway = DEFAULT_GATEWAY;
  }

  const S = {
    // UI / 状态机
    view: 'sheet', // sheet（语音通话/设置通话）| setup（网关设置）| call（通话中）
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
    engine: readEngine(),
    listenersBound: false,
    nativeSnapshotSyncing: false,
  };

  let ui = null;
  let rafPending = false;
  let announcedVoice = null;
  let voiceFollowTimer = null;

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

  const startVoiceFollow = () => {
    if (voiceFollowTimer) return;
    // 设置页的自动朗读音色写入 localStorage；通话期间在下一轮朗读前同步到网关/原生会话。
    voiceFollowTimer = window.setInterval(() => {
      if (!S.callActive) return;
      const voice = readTtsVoice();
      if (voice === announcedVoice) return;
      if (S.engine === 'native') {
        announcedVoice = voice;
        void nativeCall('setVoice', { voice }).catch(() => {
          if (announcedVoice === voice) announcedVoice = null;
        });
        return;
      }
      if (!S.wsReady) return;
      if (sendControl({ type: 'set_voice', voice })) announcedVoice = voice;
    }, 700);
  };

  const stopVoiceFollow = () => {
    if (voiceFollowTimer) {
      window.clearInterval(voiceFollowTimer);
      voiceFollowTimer = null;
    }
    announcedVoice = null;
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
          const voice = readTtsVoice();
          announcedVoice = voice;
          ws.send(
            JSON.stringify({
              type: 'start',
              sessionId: S.sessionId,
              audioFormat: 'pcm_s16le',
              sampleRate: 16000,
              channels: 1,
              voice,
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
    ui.userText.textContent = user;
    ui.assistantText.textContent = assistant;
    ui.userLine.hidden = !user;
    ui.assistantLine.hidden = !assistant;
    ui.currentTurn.hidden = !user && !assistant;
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
        plugin.addListener('callState', (data) => {
          if (S.engine !== 'native' || !S.callActive || !data || typeof data.state !== 'string') return;
          if (!STATE_TEXT[data.state]) return;
          S.state = data.state;
          render();
        }),
        plugin.addListener('caption', (data) => {
          if (S.engine !== 'native' || !S.callActive || !data) return;
          S.current = {
            user: typeof data.userText === 'string' ? data.userText : '',
            assistant: typeof data.assistantText === 'string' ? data.assistantText : '',
          };
          scheduleTranscript();
        }),
        plugin.addListener('callError', (data) => {
          if (S.engine !== 'native' || !S.callActive || !data) return;
          const message = String(data.message || '语音服务异常');
          if (data.fatal) {
            fatalCall(message);
            return;
          }
          setError(message);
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

  /** 本机直连：VAD/ASR/LLM/TTS/播放全部由 Android 原生 NativeVoiceSession 完成。 */
  async function startNativeCall() {
    const epoch = ++S.epoch;
    S.startBusy = true;
    S.manualClose = false;
    S.callActive = false;
    S.view = 'call';
    S.state = 'connecting';
    S.sessionId = null;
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
      await bindNativeEvents(plugin);
      if (epoch !== S.epoch) return;
      const permissions = await plugin.requestPermissions();
      if (epoch !== S.epoch) return;
      if (!permissions || permissions.microphone !== 'granted') {
        throw new Error('未获得麦克风权限，请在系统设置中允许后重试');
      }
      stopVoiceFollow();
      announcedVoice = readTtsVoice();
      S.callActive = true;
      startVoiceFollow();
      const storedKey = readApiKey();
      const mock = !storedKey || nativeMockRequested();
      const nativeState = await plugin.startEmbedded({
        apiKey: mock ? '' : storedKey,
        voice: announcedVoice,
        mock,
      });
      if (epoch !== S.epoch) {
        try {
          await plugin.stop();
        } catch {
          // ignore
        }
        return;
      }
      applyNativeState(nativeState);
      if (nativeState && typeof nativeState.state === 'string' && STATE_TEXT[nativeState.state]) {
        S.state = nativeState.state;
      }
      S.startBusy = false;
      render();
    } catch (error) {
      if (epoch !== S.epoch) return;
      stopVoiceFollow();
      S.startBusy = false;
      S.callActive = false;
      S.state = 'idle';
      S.view = 'setup';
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

  async function startCall() {
    if (S.startBusy) return;
    S.engine = readEngine();
    if (S.engine === 'native') {
      await startNativeCall();
      return;
    }
    const epoch = ++S.epoch;
    S.startBusy = true;
    stopVoiceFollow();
    startVoiceFollow();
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
      stopVoiceFollow();
      S.startBusy = false;
      S.callActive = false;
      S.state = 'idle';
      S.view = 'setup';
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
    stopVoiceFollow();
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
    S.view = error ? 'setup' : 'sheet';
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
    if (S.engine === 'native') {
      // 原生会话自己停止播放、关闭 HTTP、恢复采集并用原生定时器回到 listening。
      S.turnId = null;
      S.ttsEnded = false;
      S.hasAudio = false;
      S.playChain = Promise.resolve();
      void nativeCall('interrupt').catch((error) => {
        setError(friendlyError(error));
        render();
      });
      return;
    }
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
    if (!ui) return;
    const view = S.view;
    const callView = view === 'call';
    ui.overlay.setAttribute('data-view', view);
    ui.overlay.setAttribute('data-state', S.state);
    ui.top.hidden = view !== 'setup';
    ui.sheetPanel.hidden = view !== 'sheet';
    ui.idlePanel.hidden = view !== 'setup';
    ui.callPanel.hidden = !callView;

    ui.stateText.textContent = STATE_TEXT[S.state] || S.state;
    ui.error.hidden = !S.error || view !== 'setup';
    ui.error.textContent = S.error || '';

    ui.start.disabled = S.startBusy;
    ui.start.textContent = S.startBusy ? '正在开始…' : '开始通话';
    ui.gateway.disabled = S.startBusy;
    if (document.activeElement !== ui.gateway) ui.gateway.value = S.gateway;

    const nativeAvailable = canUseNativeEngine();
    const selectedNative = S.engine === 'native' && nativeAvailable;
    ui.btnEngineNative.disabled = !nativeAvailable;
    ui.btnEngineNative.dataset.selected = String(selectedNative);
    ui.btnEngineNative.setAttribute('aria-pressed', String(selectedNative));
    ui.btnEngineGateway.dataset.selected = String(!selectedNative);
    ui.btnEngineGateway.setAttribute('aria-pressed', String(!selectedNative));
    ui.gatewayConfig.hidden = selectedNative;
    ui.engineHint.textContent = selectedNative
      ? '本机直连：VAD / ASR / LLM / TTS / 播放由 App 内置引擎直连 DeepSeek 云端，复用已保存的 API Key，不需要电脑网关。'
      : nativeAvailable
        ? '外部网关（调试）：连接电脑或服务器上的 /ws/voice-chat；切回本机直连即可脱离电脑独立通话。'
        : '外部网关：当前环境没有 Android 本机引擎，使用下方 WebSocket 网关地址。';

    const canInterrupt = S.callActive && (S.state === 'thinking' || S.state === 'speaking');
    ui.btnMute.disabled = !S.callActive;
    ui.btnMute.dataset.mode = canInterrupt ? 'interrupt' : 'mute';
    ui.btnMute.dataset.off = String(S.muted);
    ui.btnMute.setAttribute('aria-label', canInterrupt ? '打断' : S.muted ? '取消静音' : '静音');

    const route = Object.prototype.hasOwnProperty.call(ROUTE_LABEL, S.output)
      ? S.output
      : S.speaker
        ? 'speaker'
        : 'earpiece';
    const routeLabel = ROUTE_LABEL[route] || '扬声器';
    ui.btnSpeaker.disabled = !S.callActive;
    ui.btnSpeaker.dataset.off = 'false';
    ui.btnSpeaker.dataset.route = route;
    ui.btnSpeaker.setAttribute('aria-pressed', String(S.speaker));
    ui.btnSpeaker.setAttribute(
      'aria-label',
      S.speaker ? '当前为扬声器，点击切换到耳机或听筒' : `当前为${routeLabel}，点击切换到扬声器`
    );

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
      <div class="dsh-voice-top" data-role="top">
        <button type="button" class="dsh-voice-top-btn" data-role="back" aria-label="返回语音通话菜单">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M14.5 5 7.5 12l7 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <div class="dsh-voice-top-title">设置通话</div>
        <button type="button" class="dsh-voice-top-btn" data-role="close" aria-label="关闭语音通话">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
      </div>
      <div class="dsh-voice-error" data-role="error" role="alert" hidden></div>

      <div class="dsh-voice-sheet" data-role="sheetPanel" hidden>
        <div class="dsh-voice-sheet-group">
          <button type="button" class="dsh-voice-sheet-row" data-role="callNow">
            <span class="dsh-voice-sheet-icon" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M6.6 4h2.7l1.4 3.7-1.9 1.6a12.2 12.2 0 0 0 5.4 5.4l1.6-1.9L19.5 14v2.7a2 2 0 0 1-2.1 1.9A16 16 0 0 1 4.5 6a2 2 0 0 1 2.1-2Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>
            </span>
            <span>语音通话</span>
          </button>
          <button type="button" class="dsh-voice-sheet-row" data-role="setup">
            <span class="dsh-voice-sheet-icon" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.5"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>
            </span>
            <span>设置通话</span>
          </button>
        </div>
        <button type="button" class="dsh-voice-sheet-cancel" data-role="cancel">取消</button>
      </div>

      <div class="dsh-voice-idle" data-role="idlePanel" hidden>
        <div class="dsh-voice-idle-icon" aria-hidden="true">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none"><path d="M6.6 3.8h2.9l1.5 4-2 1.7a12.4 12.4 0 0 0 5.5 5.5l1.7-2 4 1.5v2.9a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 6a2 2 0 0 1 2-2.2Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>
        </div>
        <h2>和 DeepSeek 通话</h2>
        <p class="dsh-voice-desc">直接说话，停顿后会自动发送；DeepSeek 的回答会实时显示字幕并朗读。通话期间可以切换到后台或锁屏。</p>
        <div class="dsh-voice-engine" role="group" aria-label="通话引擎">
          <button type="button" class="dsh-voice-engine-btn" data-role="engineNative" aria-pressed="true">本机直连</button>
          <button type="button" class="dsh-voice-engine-btn" data-role="engineGateway" aria-pressed="false">外部网关</button>
        </div>
        <p class="dsh-voice-engine-hint" data-role="engineHint"></p>
        <div class="dsh-voice-gateway-config" data-role="gatewayConfig">
          <label class="dsh-voice-field-label" for="dsh-voice-gateway-input">语音网关 WebSocket 地址（仅外部网关模式）</label>
          <input id="dsh-voice-gateway-input" class="dsh-voice-gateway" data-role="gateway" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${DEFAULT_GATEWAY}" />
          <p class="dsh-voice-gateway-hint">桌面调试：Android 真机可先执行 <code>adb reverse tcp:8787 tcp:8787</code>，默认地址即可直连电脑上的网关；也可填写局域网/公网 wss:// 地址。本机直连模式不需要这个地址。</p>
        </div>
        <button type="button" class="dsh-voice-start" data-role="start">开始通话</button>
      </div>

      <div class="dsh-voice-call" data-role="callPanel" hidden>
        <div class="dsh-voice-hero">
          <div class="dsh-voice-avatar" aria-hidden="true"></div>
          <div class="dsh-voice-name">DeepSeek</div>
        </div>
        <div class="dsh-voice-transcript" data-role="transcript" aria-live="polite">
          <div data-role="history"></div>
          <div class="dsh-voice-turn" data-role="currentTurn" hidden>
            <div class="dsh-voice-line user" data-role="userLine">
              <p data-role="userText"></p>
            </div>
            <div class="dsh-voice-line assistant" data-role="assistantLine">
              <p data-role="assistantText"></p>
            </div>
          </div>
        </div>
        <div class="dsh-voice-status" role="status" aria-live="polite">
          <span class="dsh-voice-dots" aria-hidden="true"><i></i><i></i><i></i></span>
          <span class="dsh-voice-state" data-role="state">正在聆听</span>
        </div>
        <div class="dsh-voice-controls">
          <button type="button" class="dsh-voice-ctrl" data-role="mute" data-mode="mute" data-off="false" aria-label="静音">
            <svg class="dsh-voice-ico-mic" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3.6a3 3 0 0 0-3 3v5.2a3 3 0 0 0 6 0V6.6a3 3 0 0 0-3-3Z" fill="currentColor"/><path d="M6.4 11.4a5.6 5.6 0 0 0 11.2 0M12 17v3.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
            <svg class="dsh-voice-ico-interrupt" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2.4"/></svg>
            <svg class="dsh-voice-ico-slash" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
          </button>
          <button type="button" class="dsh-voice-ctrl is-end" data-role="end" aria-label="结束通话">
            <svg class="dsh-voice-ico-end" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 9.2c-1.6 0-3.1.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.4c-.18-.18-.29-.43-.29-.71 0-.28.11-.53.29-.71C3.34 9.1 7.46 7.3 12 7.3s8.66 1.8 11.71 4.68c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.47c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28-.79-.74-1.69-1.36-2.67-1.85-.33-.16-.56-.5-.56-.9v-3.1c-1.5-.46-3-.71-4.6-.71Z" fill="currentColor"/></svg>
          </button>
          <button type="button" class="dsh-voice-ctrl" data-role="speaker" data-off="false" data-route="speaker" aria-label="扬声器">
            <svg class="dsh-voice-ico-speaker" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 9.4v5.2h3.6L12.8 18.6V5.4L7.6 9.4H4Z" fill="currentColor"/><path d="M15.8 9.2a4.1 4.1 0 0 1 0 5.6M18.2 6.8a7.6 7.6 0 0 1 0 10.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
            <svg class="dsh-voice-ico-bluetooth" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6.5 6.5l11 11L12 23V1l5.5 5.5-11 11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <svg class="dsh-voice-ico-headset" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 18v-6a9 9 0 0 1 18 0v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <svg class="dsh-voice-ico-earpiece" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6.6 4h2.7l1.4 3.7-1.9 1.6a12.2 12.2 0 0 0 5.4 5.4l1.6-1.9L19.5 14v2.7a2 2 0 0 1-2.1 1.9A16 16 0 0 1 4.5 6a2 2 0 0 1 2.1-2Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>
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
      top: refs.top,
      sheetPanel: refs.sheetPanel,
      idlePanel: refs.idlePanel,
      callPanel: refs.callPanel,
      gateway: refs.gateway,
      start: refs.start,
      error: refs.error,
      stateText: refs.state,
      transcript: refs.transcript,
      history: refs.history,
      currentTurn: refs.currentTurn,
      userLine: refs.userLine,
      assistantLine: refs.assistantLine,
      userText: refs.userText,
      assistantText: refs.assistantText,
      btnMute: refs.mute,
      btnSpeaker: refs.speaker,
      btnEnd: refs.end,
      btnClose: refs.close,
      btnBack: refs.back,
      btnCallNow: refs.callNow,
      btnSetup: refs.setup,
      btnCancel: refs.cancel,
      btnEngineNative: refs.engineNative,
      btnEngineGateway: refs.engineGateway,
      engineHint: refs.engineHint,
      gatewayConfig: refs.gatewayConfig,
    };

    ui.start.addEventListener('click', () => {
      S.error = '';
      void startCall();
    });
    ui.btnEngineNative.addEventListener('click', () => {
      if (!canUseNativeEngine()) return;
      S.engine = 'native';
      saveEngine('native');
      S.error = '';
      render();
    });
    ui.btnEngineGateway.addEventListener('click', () => {
      S.engine = 'gateway';
      saveEngine('gateway');
      S.error = '';
      render();
    });
    ui.btnCallNow.addEventListener('click', () => {
      S.error = '';
      void startCall();
    });
    ui.btnSetup.addEventListener('click', () => {
      S.error = '';
      S.view = 'setup';
      render();
    });
    ui.btnCancel.addEventListener('click', () => {
      S.error = '';
      closeOverlayUi();
    });
    ui.btnBack.addEventListener('click', () => {
      S.error = '';
      S.view = 'sheet';
      render();
    });
    ui.btnEnd.addEventListener('click', () => {
      void endCallByUser();
    });
    ui.btnMute.addEventListener('click', () => {
      if (ui.btnMute.dataset.mode === 'interrupt') {
        interrupt();
        return;
      }
      void toggleMute();
    });
    ui.btnSpeaker.addEventListener('click', () => {
      void toggleSpeaker();
    });
    ui.btnClose.addEventListener('click', () => {
      void endCallByUser();
    });
    overlay.addEventListener('click', (event) => {
      // 操作表模式下点击遮罩空白处收起
      if (event.target === overlay && S.view === 'sheet') {
        S.error = '';
        closeOverlayUi();
      }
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
        S.error = '';
        void startCall();
      }
    });
    ui.gateway.value = S.gateway;
    render();
  }

  async function syncNativeSnapshot() {
    if (S.nativeSnapshotSyncing || S.startBusy) return;
    if (readEngine() !== 'native') return;
    const plugin = getPlugin();
    if (!plugin || typeof plugin.getEmbeddedSnapshot !== 'function') return;
    S.nativeSnapshotSyncing = true;
    try {
      const snap = await plugin.getEmbeddedSnapshot();
      if (!snap) return;
      if (!S.callActive) {
        if (!snap.active) return;
        // WebView 重载后接管原生仍在进行的通话（状态和字幕以原生快照为准）。
        S.engine = 'native';
        S.callActive = true;
        S.startBusy = false;
        S.view = 'call';
        S.state = STATE_TEXT[snap.state] ? snap.state : 'listening';
        S.current = { user: snap.userText || '', assistant: snap.assistantText || '' };
        S.error = '';
        applyNativeState(snap);
        stopVoiceFollow();
        announcedVoice = readTtsVoice();
        startVoiceFollow();
        if (!ui) buildOverlay();
        ui.overlay.hidden = false;
        render();
        scheduleTranscript();
        return;
      }
      if (S.engine !== 'native') return;
      if (!snap.active) {
        fatalCall(snap.fatalError || '语音通话已结束');
        return;
      }
      if (STATE_TEXT[snap.state]) S.state = snap.state;
      S.current = { user: snap.userText || '', assistant: snap.assistantText || '' };
      applyNativeState(snap);
      render();
      scheduleTranscript();
    } catch {
      // 快照只是锁屏/WebView 挂起后的恢复兜底；失败时继续依赖事件流。
    } finally {
      S.nativeSnapshotSyncing = false;
    }
  }

  function openOverlay() {
    if (!ui) buildOverlay();
    S.error = '';
    S.engine = readEngine();
    S.view = S.callActive || S.startBusy ? 'call' : 'sheet';
    ui.overlay.hidden = false;
    ui.gateway.value = S.gateway;
    render();
    void syncNativeSnapshot();
  }

  function closeOverlayUi() {
    if (!ui) return;
    ui.overlay.hidden = true;
  }

  // ---------------------------------------------------------------------------
  // 入口：由输入栏「+」菜单派发 dsh:voice:open 事件打开全屏通话层
  // ---------------------------------------------------------------------------

  const install = () => {
    window.addEventListener('dsh:voice:open', openOverlay);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void syncNativeSnapshot();
    });
    void syncNativeSnapshot();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', install, { once: true });
  } else {
    install();
  }
})();
