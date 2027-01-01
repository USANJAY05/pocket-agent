import {NativeEventEmitter, NativeModules} from 'react-native';

const Audio = NativeModules.PocketAudio;
const keyCooldownIdForLive = index => `live:gemini:${index}`;
const liveKeysReady = (keys, cooldowns) => (Array.isArray(keys) ? keys : [keys])
  .map((value, index) => ({key: String(value || '').trim(), index}))
  .filter(entry => entry.key && Number(cooldowns?.[keyCooldownIdForLive(entry.index)] || 0) <= Date.now());
function pauseLiveKeyIfLimited(error, index, options) {
  const status = Number(error?.status) || 0;
  const detail = String(error?.message || '');
  if (status !== 429 && !/quota|resource[_ ]exhausted|rate.?limit|too many requests|requests per (minute|day)|token.*per minute|per.?minute.*token/i.test(detail)) return null;
  const days = Math.max(1, Math.min(30, Number(options.keyCooldownDays?.live) || 2));
  const until = Date.now() + days * 86400000;
  options.onKeyCooldown?.({id: keyCooldownIdForLive(index), provider: 'gemini', category: 'live', index, until});
  return until;
}

function geminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  const converted = {...schema};
  if (typeof converted.type === 'string') converted.type = converted.type.toUpperCase();
  if (converted.properties && typeof converted.properties === 'object') {
    converted.properties = Object.keys(converted.properties).reduce((result, name) => {
      result[name] = geminiSchema(converted.properties[name]);
      return result;
    }, {});
  }
  if (converted.items) converted.items = geminiSchema(converted.items);
  return converted;
}

function liveSetup(model, systemPrompt, tools = []) {
  const functionDeclarations = (tools || []).map(tool => ({
    name: tool.name,
    description: String(tool.description || '').slice(0, 900),
    parameters: geminiSchema(tool.parameters || {type: 'object', properties: {}}),
    behavior: 'BLOCKING',
  }));
  functionDeclarations.push({
    name: 'end_voice_conversation',
    description: 'End the live voice conversation after the user clearly says goodbye, asks to hang up, says they are done, or otherwise explicitly asks to end the call. First give a brief natural goodbye, then call this function so the app can close the audio connection.',
    parameters: {type: 'OBJECT', properties: {}},
    behavior: 'BLOCKING',
  });
  return {
    model: `models/${model}`,
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {voiceConfig: {prebuiltVoiceConfig: {voiceName: 'Fola'}}},
    },
    // The default server VAD waits about 800 ms after speech. A 500 ms tail
    // keeps short pauses intact while trimming avoidable turn-finalization lag.
    realtimeInputConfig: {
      automaticActivityDetection: {
        disabled: false,
        startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
        endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
        prefixPaddingMs: 20,
        silenceDurationMs: 500,
      },
    },
    // These options are part of the constrained token setup. Send the exact
    // same fields in the first WebSocket message so the token and session
    // configuration cannot drift apart.
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    ...(functionDeclarations.length ? {tools: [{functionDeclarations}]} : {}),
    systemInstruction: {parts: [{text: systemPrompt || 'You are Package Agent, a helpful voice assistant. Reply naturally and concisely.'}]},
  };
}

async function createFreeLiveToken(key, model, systemPrompt, signal, tools) {
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'x-goog-api-key': key},
    signal,
    body: JSON.stringify({
      uses: 1,
      bidiGenerateContentSetup: liveSetup(model, systemPrompt, tools),
      // Leave enough time for a slow mobile network to finish the socket setup.
      // The app still enforces a shorter end-to-end startup deadline below.
      newSessionExpireTime: new Date(Date.now() + 2 * 60 * 1000).toISOString(),
    }),
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error?.message || `Gemini token setup failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  if (!result.name) throw new Error('Gemini did not return a voice session token.');
  return result.name;
}

function retryable(error) {
  return /429|401|403|quota|rate.?limit|resource_exhausted|api key not valid|network request failed/i.test(String(error?.message || ''));
}

function decodeSocketBytes(value) {
  const bytes = value instanceof ArrayBuffer
    ? new Uint8Array(value)
    : ArrayBuffer.isView(value)
      ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
      : null;
  if (!bytes) return null;
  if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(bytes);
  // TextDecoder is not present in some Hermes/iOS 12 runtimes. JSON frames are
  // small, so percent-decoding their bytes is a compact UTF-8 fallback.
  let encoded = '';
  for (let index = 0; index < bytes.length; index++) {
    encoded += `%${bytes[index].toString(16).padStart(2, '0')}`;
  }
  try { return decodeURIComponent(encoded); }
  catch (_) { return String.fromCharCode.apply(null, Array.from(bytes)); }
}

export async function startLiveVoice(keys, handlers, systemPrompt, signal, model = 'gemini-live-1', options = {}) {
  if (!Audio) throw new Error('Native microphone audio is not available in this build.');
  const usable = liveKeysReady(keys, options.keyCooldowns || {});
  if (!usable.length) {
    const saved = (Array.isArray(keys) ? keys : [keys]).filter(value => String(value || '').trim());
    const until = Object.keys(options.keyCooldowns || {}).filter(id => id.startsWith('live:gemini:'))
      .map(id => Number(options.keyCooldowns[id]) || 0).filter(time => time > Date.now()).sort((a, b) => a - b)[0];
    if (saved.length && until) throw new Error(`All saved Gemini Live keys are cooling down until ${new Date(until).toLocaleString()}.`);
    throw new Error('Add a Google AI Studio key in Settings first.');
  }
  let token, usedEntry = null, lastError;
  handlers.onStatus?.('Authorizing Gemini Live…');
  // Cover both token minting and WebSocket setup with one startup deadline.
  // Previously the 30 second timer started only after token minting completed,
  // so a stalled authorization request could leave the UI waiting indefinitely.
  let startupTimer;
  let progressTimer;
  let diagnosticsTimer;
  let lastSetupStage = 'requesting an ephemeral token';
  let abortListener;
  const startupDeadline = new Promise((_, reject) => {
    startupTimer = setTimeout(() => reject(new Error(`Gemini Live timed out after 45 seconds during ${lastSetupStage}. No setupComplete confirmation arrived. Close and reopen voice mode; if it repeats, share this stage and any close code shown.`)), 45000);
  });
  const cancelled = new Promise((_, reject) => {
    abortListener = () => reject(new Error('Gemini Live connection cancelled.'));
    if (signal?.aborted) abortListener();
    else signal?.addEventListener?.('abort', abortListener);
  });
  try {
    for (const entry of usable) {
      try { token = await Promise.race([createFreeLiveToken(entry.key, model, systemPrompt, signal, options.tools), startupDeadline, cancelled]); usedEntry = entry; break; }
      catch (error) {
        lastError = error;
        const until = pauseLiveKeyIfLimited(error, entry.index, options);
        if (!retryable(error) || entry === usable[usable.length - 1]) throw error;
        if (until) options.keyCooldowns = {...(options.keyCooldowns || {}), [keyCooldownIdForLive(entry.index)]: until};
      }
    }
    if (!token) throw lastError || new Error('Could not authorize Gemini Live.');

    lastSetupStage = 'WebSocket setup';
    handlers.onStatus?.('Connecting Gemini Live audio…');
    const url = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=' + encodeURIComponent(token);
    const socket = new WebSocket(url);
    // React Native 0.72 defaults binary WebSocket frames to its Blob wrapper.
    // Ask for ArrayBuffers so JSON frames can be decoded consistently on iOS.
    socket.binaryType = 'arraybuffer';
  let closed = false, connected = false, audioSubscription, muted = false, inputPaused = false;
  let endAfterTurnComplete = false, endRequestedFired = false, endTimer = null;
  const seenCallIds = new Set();
  const pendingTranscripts = {user: '', assistant: ''};
  const mergeTranscriptText = (previous, next) => {
    const before = String(previous || '').trim();
    const incoming = String(next || '').trim();
    if (!before) return incoming;
    if (!incoming || before.toLowerCase() === incoming.toLowerCase() || before.startsWith(incoming)) return before;
    if (incoming.startsWith(before)) return incoming;
    return `${before}${/\s$/.test(previous || '') ? '' : ' '}${incoming}`.trim();
  };
  const receiveTranscript = (role, value, finished) => {
    const text = String(value || '').trim();
    if (!text || !Object.prototype.hasOwnProperty.call(pendingTranscripts, role)) return;
    pendingTranscripts[role] = mergeTranscriptText(pendingTranscripts[role], text);
    if (finished) {
      const complete = pendingTranscripts[role].trim();
      pendingTranscripts[role] = '';
      if (complete) handlers.onTranscript?.(complete, role);
    }
  };
  const flushPendingTranscripts = () => {
    ['user', 'assistant'].forEach(role => {
      const complete = String(pendingTranscripts[role] || '').trim();
      pendingTranscripts[role] = '';
      if (complete) handlers.onTranscript?.(complete, role);
    });
  };
  let sentAudioFrames = 0, receivedServerMessages = 0, lastDiagnosticsAt = 0, lastMicLevel = 0, nativeSnapshot = null;
  let lastSpeechAt = 0, responseLatencyMs = null, responseStartedForSpeech = false;
  const reportDiagnostics = () => {
    const now = Date.now();
    if (now - lastDiagnosticsAt < 800) return;
    lastDiagnosticsAt = now;
    handlers.onDiagnostics?.({sentAudioFrames, receivedServerMessages, responseLatencyMs, level: lastMicLevel, native: nativeSnapshot});
  };
  let resolveConnection, rejectConnection;
  const waitForConnect = new Promise((resolve, reject) => { resolveConnection = resolve; rejectConnection = reject; });

  socket.onopen = () => {
    try {
      lastSetupStage = 'waiting for setupComplete after sending the constrained session setup';
      socket.send(JSON.stringify({setup: liveSetup(model, systemPrompt, options.tools)}));
      handlers.onStatus?.('WebSocket open. Waiting for Gemini setup confirmation…');
      progressTimer = setTimeout(() => {
        if (!connected && !closed) handlers.onStatus?.('Gemini has not confirmed the Live setup yet…');
      }, 12000);
    } catch (error) {
      clearTimeout(startupTimer);
      if (progressTimer) clearTimeout(progressTimer);
      rejectConnection(new Error(`Could not send Gemini Live setup: ${error?.message || 'unknown WebSocket error'}`));
    }
  };
  socket.onmessage = async event => {
    let message;
    try {
      let raw = event?.data;
      if (raw && typeof raw === 'object' && (
        Object.prototype.hasOwnProperty.call(raw, 'setupComplete') ||
        Object.prototype.hasOwnProperty.call(raw, 'serverContent') ||
        Object.prototype.hasOwnProperty.call(raw, 'toolCall') ||
        Object.prototype.hasOwnProperty.call(raw, 'toolCallCancellation') ||
        Object.prototype.hasOwnProperty.call(raw, 'error') ||
        Object.prototype.hasOwnProperty.call(raw, 'goAway')
      )) {
        message = raw;
      } else {
      if (typeof raw !== 'string' && typeof raw?.text === 'function') raw = await raw.text();
      if (typeof raw !== 'string') {
        const decoded = decodeSocketBytes(raw);
        if (decoded !== null) raw = decoded;
      }
      if (raw && typeof raw === 'object' && typeof raw.data === 'string') raw = raw.data;
      if (typeof raw !== 'string' && typeof FileReader !== 'undefined' && raw && typeof raw === 'object' && raw.data?.blobId) {
        const blobData = raw.data;
        raw = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(reader.error || new Error('Could not read WebSocket Blob.'));
          reader.readAsText(raw);
        });
      }
      if (typeof raw !== 'string') throw new Error(`unsupported message data (${typeof raw})`);
      message = JSON.parse(raw);
      }
    } catch (error) {
      if (!connected && !closed) {
        lastSetupStage = `reading Gemini's setup response (${error?.message || 'invalid JSON'})`;
        handlers.onStatus?.(`Gemini Live sent an unreadable setup response: ${error?.message || 'invalid JSON'}.`);
      }
      return;
    }
    if (message.setupComplete) {
      if (progressTimer) clearTimeout(progressTimer);
      handlers.onStatus?.('Gemini accepted the session. Starting microphone…');
      try {
        const audioEvents = new NativeEventEmitter(Audio);
        audioSubscription = audioEvents.addListener('PocketAudioFrame', frame => {
          lastMicLevel = Number(frame?.level) || 0;
          if (lastMicLevel > 0.015) {
            if (responseStartedForSpeech) responseLatencyMs = null;
            responseStartedForSpeech = false;
            lastSpeechAt = Date.now();
          }
          if (frame?.mutedByPlayback) {
            reportDiagnostics();
            return;
          }
          if (closed || muted) return;
          if (socket.readyState !== 1 || typeof frame?.data !== 'string' || !frame.data.length) {
            reportDiagnostics();
            return;
          }
          try {
            socket.send(JSON.stringify({realtimeInput: {audio: {mimeType: 'audio/pcm;rate=16000', data: frame.data}}}));
            sentAudioFrames++;
          } catch (error) {
            handlers.onStatus?.(`Could not send microphone audio: ${error?.message || 'WebSocket send failed'}`);
          }
          reportDiagnostics();
        });
        await Audio.start();
        await Audio.setLiveSpeaker?.(options.speaker !== false);
        if (closed || signal?.aborted) {
          audioSubscription?.remove();
          await Audio.stop();
          return;
        }
        const readNativeDiagnostics = async () => {
          try {
            nativeSnapshot = await Audio.liveAudioDiagnostics();
            reportDiagnostics();
          } catch (_) {}
        };
        await readNativeDiagnostics();
        diagnosticsTimer = setInterval(readNativeDiagnostics, 1000);
        connected = true; clearTimeout(startupTimer);
        handlers.onStatus?.('Listening. Speak when ready.'); resolveConnection();
      } catch (error) { clearTimeout(startupTimer); rejectConnection(error); }
      return;
    }
    if (message.toolCall) {
      const calls = Array.isArray(message.toolCall.functionCalls) ? message.toolCall.functionCalls : [];
      const functionResponses = [];
      const liveFrames = [];
      for (const functionCall of calls) {
        const call = {
          id: functionCall.id,
          name: String(functionCall.name || ''),
          arguments: functionCall.args && typeof functionCall.args === 'object' ? functionCall.args : {},
        };
        let ok = false;
        let result;
        let errorText = '';
        if (!call.name) {
          errorText = 'Gemini Live sent a tool call without a name.';
        } else if (call.id && seenCallIds.has(call.id)) {
          errorText = 'This tool call was already handled; it was not run twice.';
        } else {
          if (call.id) seenCallIds.add(call.id);
          handlers.onToolStatus?.(`Running ${call.name.replace(/_/g, ' ')}…`);
          try {
            if (call.name === 'end_voice_conversation') {
              endAfterTurnComplete = true;
              result = 'Say a short goodbye to the user, then finish this turn. The app will end the voice connection after your goodbye audio completes.';
            } else if (typeof handlers.executeTool === 'function') {
              result = await handlers.executeTool(call);
            } else {
              throw new Error('Voice tool execution is unavailable in this session.');
            }
            if (result && typeof result === 'object' && result.liveMedia) {
              const frames = Array.isArray(result.liveMedia.frames) ? result.liveMedia.frames : [];
              for (const frame of frames.slice(0, 20)) {
                if (typeof frame === 'string' && frame.length) liveFrames.push({mimeType: result.liveMedia.mimeType || 'image/jpeg', data: frame});
              }
              result = String(result.message || 'Captured media for analysis. Describe what is visible.');
            }
            ok = true;
          } catch (error) {
            errorText = String(error?.message || 'The requested app action failed.');
          }
        }
        handlers.onToolResult?.({call, ok, result, error: errorText});
        const functionResponse = {
          ...(call.id ? {id: call.id} : {}),
          name: call.name,
          response: ok ? {result: result == null ? 'Completed.' : result} : {error: errorText || 'The requested action was not run.'},
        };
        functionResponses.push(functionResponse);
      }
      if (functionResponses.length && socket.readyState === 1 && !closed) {
        try {
          // Gemini Live video is sent as JPEG frames; sample at at most 1 fps
          // to keep bandwidth and memory use suitable for iPhone 5s.
          for (let index = 0; index < liveFrames.length && socket.readyState === 1 && !closed; index++) {
            const frame = liveFrames[index];
            socket.send(JSON.stringify({realtimeInput: {video: frame}}));
            if (index + 1 < liveFrames.length) await new Promise(resolve => setTimeout(resolve, 1000));
          }
          socket.send(JSON.stringify({toolResponse: {functionResponses}}));
          handlers.onStatus?.(endAfterTurnComplete ? 'Gemini is saying goodbye…' : 'Tool result sent. Waiting for Gemini…');
        } catch (error) {
          handlers.onStatus?.(`Could not return the tool result: ${error?.message || 'WebSocket send failed'}`);
        }
      }
      return;
    }
    if (message.toolCallCancellation) {
      handlers.onStatus?.('Gemini cancelled a pending tool call.');
      return;
    }
    if (message.inputTranscription?.text)
      receiveTranscript('user', message.inputTranscription.text, message.inputTranscription.finished === true);
    if (message.outputTranscription?.text)
      receiveTranscript('assistant', message.outputTranscription.text, message.outputTranscription.finished === true);
    const server = message.serverContent;
    if (server) {
      const inputTranscription = server.inputTranscription || server.interimInputTranscription;
      if (inputTranscription?.text)
        receiveTranscript('user', inputTranscription.text, inputTranscription.finished === true);
      const outputTranscription = server.outputTranscription;
      if (outputTranscription?.text)
        receiveTranscript('assistant', outputTranscription.text, outputTranscription.finished === true);
      if (server.interrupted) {
        try { Audio.stopLivePlayback?.(); } catch (_) {}
        responseStartedForSpeech = false;
        handlers.onStatus?.('Listening. Speak when ready.');
        reportDiagnostics();
        return;
      }
      receivedServerMessages++;
      reportDiagnostics();
      const parts = server.modelTurn?.parts || [];
      parts.forEach(part => {
        const inline = part.inlineData || part.inline_data;
        if (inline?.data && /audio/i.test(inline.mimeType || inline.mime_type || '')) {
          if (!responseStartedForSpeech && lastSpeechAt) {
            responseLatencyMs = Math.max(0, Date.now() - lastSpeechAt);
            responseStartedForSpeech = true;
            reportDiagnostics();
          }
          Audio.playPCM(inline.data);
        }
      });
      if (parts.length) handlers.onStatus?.('Gemini is speaking…');
      if (server.turnComplete || server.interactionStatus === 'IDLE') {
        if (endAfterTurnComplete && !endRequestedFired) {
          endRequestedFired = true;
          handlers.onStatus?.('Goodbye. Ending the voice conversation…');
          endTimer = setTimeout(() => handlers.onEndRequested?.(), 1500);
        } else {
          handlers.onStatus?.('Listening. Speak when ready.');
        }
      }
    }
    if (message.goAway) handlers.onStatus?.('Gemini Live is reconnecting…');
    if (message.error) {
      const code = message.error.code || message.error.status || 'unknown';
      const detail = `Gemini Live setup error ${code}: ${message.error.message || 'The server rejected session setup.'}`;
      handlers.onStatus?.(detail);
      if (!connected) {
        clearTimeout(startupTimer);
        rejectConnection(new Error(detail));
      }
    }
  };
  socket.onerror = () => {
    if (!connected) {
      const detail = 'Gemini Live WebSocket transport error before setup confirmation (no server close code received). Check network access and try once more.';
      handlers.onStatus?.(detail);
      clearTimeout(startupTimer);
      if (progressTimer) clearTimeout(progressTimer);
      rejectConnection(new Error(detail));
    }
  };
  socket.onclose = event => {
    clearTimeout(startupTimer);
    if (progressTimer) clearTimeout(progressTimer);
    if (diagnosticsTimer) clearInterval(diagnosticsTimer);
    const reason = event.reason ? `: ${event.reason}` : '';
    if (!closed) handlers.onStatus?.(`Gemini Live WebSocket closed. Code ${event.code || 'unavailable'}${reason || ' (no reason supplied)'}.`);
    if (!connected) rejectConnection(new Error(`Gemini Live WebSocket closed before setupComplete. Code ${event.code || 'unavailable'}${reason || ' (no reason supplied)'}.`));
  };

  try { await Promise.race([waitForConnect, startupDeadline, cancelled]); }
  catch (error) {
    closed = true; clearTimeout(startupTimer); if (progressTimer) clearTimeout(progressTimer); if (diagnosticsTimer) clearInterval(diagnosticsTimer); audioSubscription?.remove(); try { await Audio.stop(); } catch (_) {} socket.close();
    const until = usedEntry ? pauseLiveKeyIfLimited(error, usedEntry.index, options) : null;
    if (until) {
      const nextCooldowns = {...(options.keyCooldowns || {}), [keyCooldownIdForLive(usedEntry.index)]: until};
      if (liveKeysReady(keys, nextCooldowns).length) {
        return startLiveVoice(keys, handlers, systemPrompt, signal, model, {...options, keyCooldowns: nextCooldowns});
      }
    }
    throw error;
  }
  return {
    async stop() {
      if (closed) return;
      // Gemini transcription can arrive without a final `finished: true` flag.
      // Flush the last partial text before closing so the app can summarize it.
      flushPendingTranscripts();
      closed = true; audioSubscription?.remove();
      if (endTimer) clearTimeout(endTimer);
      if (diagnosticsTimer) clearInterval(diagnosticsTimer);
      try { if (socket.readyState === 1) socket.send(JSON.stringify({realtimeInput: {audioStreamEnd: true}})); } catch (_) {}
      try { await Audio.stop(); } catch (_) {}
      try { socket.close(); } catch (_) {}
    },
    setMuted(value) { muted = !!value; },
    async setSpeaker(value) { await Audio.setLiveSpeaker?.(!!value); },
    async pauseInput() {
      if (closed || inputPaused) return;
      inputPaused = true;
      try { await Audio.stop(); } catch (_) { inputPaused = false; throw _; }
    },
    async resumeInput() {
      if (closed || !inputPaused) return;
      await Audio.start();
      inputPaused = false;
    },
  };
  } finally {
    clearTimeout(startupTimer);
    if (progressTimer) clearTimeout(progressTimer);
    signal?.removeEventListener?.('abort', abortListener);
  }
}
