
const GOOGLE_CLIENT_ID =
    '562380402936-m266d1cfohine2ncra34oo8kjaqn7mvq.apps.googleusercontent.com';

const $ = (selector) => document.querySelector(selector);

const loginScreen = $('#login-screen');
const appScreen = $('#app-screen');
const loginStatus = $('#login-status');
const googleButton = $('#google-signin');
const signOutButton = $('#sign-out');
const searchInput = $('#search');
const conversationList = $('#conversation-list');
const newChatButton = $('#new-chat');
const chatPanel = $('.chat-panel');

let currentUser = null;
let conversations = [];
let activeConversationId = null;
let socket = null;
let signingIn = false;
let chatRequest = 0;

let currentCall = null;
let localStream = null;
let peerConnection = null;
let remoteAudio = null;
let callOverlay = null;
let pendingIceCandidates = [];
let callActionInProgress = false;

const originalWelcome = chatPanel.innerHTML;

const rtcConfig = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
    ]
};

function setLoginStatus(message, type = '') {
    if (!loginStatus) return;
    loginStatus.textContent = message;
    loginStatus.className = `login-status ${type}`.trim();
}

function showLogin() {
    appScreen.hidden = true;
    loginScreen.hidden = false;
    initializeGoogleSignIn();
}

function api(url, options = {}) {
    return fetch(url, {
        credentials: 'same-origin',
        ...options,
        headers: {
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...options.headers
        }
    }).then(async (response) => {
        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
            throw new Error(data.error || `Request failed (${response.status}).`);
        }

        return data;
    });
}

function initializeGoogleSignIn() {
    if (!googleButton || !window.google?.accounts?.id) {
        setLoginStatus('Google sign-in is loading. Refresh in a moment.', 'error');
        return;
    }

    google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: handleGoogleCredential
    });

    googleButton.replaceChildren();

    google.accounts.id.renderButton(googleButton, {
        type: 'standard',
        theme: 'filled_black',
        size: 'large',
        shape: 'pill',
        text: 'signin_with',
        width: 300
    });
}

async function handleGoogleCredential(response) {
    if (signingIn || !response?.credential) return;

    signingIn = true;
    setLoginStatus('Connecting securely to Relay...');

    try {
        const data = await api('/api/auth/google', {
            method: 'POST',
            body: JSON.stringify({ credential: response.credential })
        });

        if (!data.user) throw new Error('Sign-in response was invalid.');

        await showApp(data.user);
    } catch (error) {
        setLoginStatus(error.message, 'error');
    } finally {
        signingIn = false;
    }
}

function addChatStyles() {
    if ($('#relay-chat-styles')) return;

    const style = document.createElement('style');
    style.id = 'relay-chat-styles';
    style.textContent = `
        .relay-chat {
            display:flex; flex-direction:column; height:100%;
            min-height:0; width:100%;
        }
        .relay-chat-header {
            display:flex; align-items:center; gap:12px;
            padding:18px 22px; border-bottom:1px solid var(--border);
            background:var(--panel);
        }
        .relay-chat-avatar {
            display:grid; place-items:center; flex-shrink:0;
            width:42px; height:42px; border-radius:14px;
            background:#ff71381c; color:var(--accent); font-weight:700;
        }
        .relay-chat-heading { min-width:0; flex:1; }
        .relay-chat-heading h2 { margin:0; font-size:16px; }
        .relay-chat-heading p {
            margin:5px 0 0; color:var(--muted); font-size:12px;
        }
        .relay-messages {
            flex:1; min-height:0; overflow-y:auto; padding:22px;
            display:flex; flex-direction:column; gap:12px;
        }
        .relay-message {
            max-width:min(76%,520px); align-self:flex-start;
            padding:11px 14px; border:1px solid var(--border);
            border-radius:14px 14px 14px 4px;
            background:var(--panel-soft);
            overflow-wrap:anywhere; white-space:pre-wrap;
        }
        .relay-message.mine {
            align-self:flex-end; background:#ff71381c;
            border-color:#ff71384d;
            border-radius:14px 14px 4px 14px;
        }
        .relay-message-meta {
            display:flex; gap:10px; margin-top:6px;
            color:var(--muted); font-size:10px;
        }
        .relay-composer {
            display:flex; gap:10px; padding:16px;
            border-top:1px solid var(--border);
        }
        .relay-composer textarea {
            flex:1; min-width:0; resize:none; min-height:44px;
            max-height:120px; padding:12px;
            border:1px solid var(--border); border-radius:12px;
            background:var(--panel-soft); color:var(--text);
            font:inherit; outline:none;
        }
        .relay-composer textarea:focus { border-color:var(--accent); }
        .relay-tool { min-width:42px; border:1px solid var(--border); border-radius:12px; background:var(--panel-soft); color:var(--text); cursor:pointer; font-size:19px; }
        .relay-emoji-tray { display:flex; gap:6px; padding:8px 12px; flex-wrap:wrap; border-top:1px solid var(--border); }
        .relay-emoji-tray button { border:0; background:transparent; font-size:22px; cursor:pointer; padding:5px; }
        .relay-voice { display:flex; align-items:center; gap:8px; min-width:210px; }
        .relay-voice audio { width:min(100%,260px); height:34px; }
        .relay-call-duration { font-variant-numeric:tabular-nums; }
        .relay-call-history { position:fixed; inset:0; z-index:100000; display:grid; place-items:center; padding:20px; background:#08090dcc; backdrop-filter:blur(12px); }
        .relay-call-history-card { width:min(100%,440px); max-height:80vh; overflow:auto; padding:22px; border:1px solid var(--border); border-radius:20px; background:var(--panel); color:var(--text); }
        .relay-call-history-card button { float:right; }
        .relay-call-history-item { padding:12px 0; border-bottom:1px solid var(--border); font-size:13px; }
        .relay-send {
            border:0; border-radius:12px; padding:0 20px;
            background:var(--accent); color:#17100c;
            font-weight:700; cursor:pointer;
        }
        .relay-send:disabled { opacity:.5; cursor:default; }
        .relay-notice {
            margin:auto; padding:24px; text-align:center;
            color:var(--muted);
        }
        .relay-conversation-copy {
            display:flex; flex-direction:column; gap:5px;
            min-width:0; text-align:left;
        }
        .relay-conversation-copy strong,
        .relay-conversation-copy span {
            overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
        }
        .relay-conversation-copy span {
            font-size:12px; color:var(--muted);
        }
        .conversation-item.active { border-color:var(--accent); }

        .relay-call-button {
            display:grid; place-items:center; flex-shrink:0;
            width:42px; height:42px; border:1px solid var(--border);
            border-radius:13px; background:var(--panel-soft);
            color:var(--accent); font-size:21px; cursor:pointer;
            transition:background .2s, transform .2s;
        }
        .relay-call-button:hover {
            background:#ff71381c; transform:translateY(-1px);
        }
        .relay-call-button:disabled { opacity:.45; cursor:not-allowed; }

        .relay-call-overlay {
            position:fixed; inset:0; z-index:99999;
            display:grid; place-items:center; padding:20px;
            background:rgba(8,9,13,.82);
            backdrop-filter:blur(16px);
        }
        .relay-call-card {
            width:min(100%,360px); padding:32px 24px;
            text-align:center; color:var(--text);
            background:var(--panel);
            border:1px solid var(--border); border-radius:26px;
            box-shadow:0 24px 90px rgba(0,0,0,.5);
        }
        .relay-call-orb {
            display:grid; place-items:center;
            width:94px; height:94px; margin:0 auto 22px;
            border-radius:30px; background:#ff71381c;
            border:1px solid #ff71384d;
            color:var(--accent); font-size:36px; font-weight:700;
            box-shadow:0 0 45px #ff713814;
        }
        .relay-call-title {
            margin:0; font-size:22px; overflow-wrap:anywhere;
        }
        .relay-call-status {
            margin:10px 0 25px; color:var(--muted);
            font-size:13px; line-height:1.6; overflow-wrap:anywhere;
        }
        .relay-call-actions {
            display:flex; align-items:center;
            justify-content:center; gap:14px; flex-wrap:wrap;
        }
        .relay-call-action {
            min-width:76px; min-height:48px; padding:12px 17px;
            border:1px solid var(--border); border-radius:15px;
            background:var(--panel-soft); color:var(--text);
            font:inherit; font-size:13px; font-weight:700;
            cursor:pointer;
        }
        .relay-call-action.accept {
            background:#238b58; color:white; border-color:#238b58;
        }
        .relay-call-action.end {
            background:#dc424b; color:white; border-color:#dc424b;
        }
        .relay-call-action:disabled { opacity:.5; cursor:wait; }
        .relay-call-error {
            margin:0 0 18px; color:#ff8b8b;
            font-size:12px; line-height:1.5;
        }
        .relay-call-overlay[hidden] { display:none; }

        @media(max-width:600px) {
            .relay-chat-header { padding:14px; }
            .relay-messages { padding:14px; }
            .relay-message { max-width:90%; }
            .relay-composer { padding:10px; }
            .relay-call-card { padding:28px 20px; }
        }
    `;
    document.head.appendChild(style);
}

async function showApp(user) {
    currentUser = user;
    loginScreen.hidden = true;
    appScreen.hidden = false;

    // The responsive design system now owns all application styling.
    connectSocket();
    await loadConversations();
}

function connectSocket() {
    if (socket) socket.disconnect();

    if (typeof io !== 'function') {
        console.error('Socket.IO client failed to load.');
        return;
    }

    socket = io();

    socket.on('connect', () => {
        if (activeConversationId !== null) {
            joinConversation(activeConversationId);
        }
    });

    socket.on('connect_error', (error) => {
        console.error('Relay connection error:', error.message);
    });

    socket.on('chat:message', (message) => {
        if (Number(message.conversationId) === Number(activeConversationId)) {
            appendMessage(message);
        }
        loadConversations().catch(console.error);
    });

    socket.on('call:incoming', (payload) => {
        if (!payload?.callId || currentCall) {
            if (payload?.callId) {
                socket.emit('call:reject', {
                    callId: payload.callId
                });
            }
            return;
        }

        currentCall = {
            callId: payload.callId,
            conversationId: Number(payload.conversationId),
            role: 'recipient',
            peerName: payload.callerName || payload.fromName || 'Relay contact',
            status: 'ringing'
        };

        showCallScreen('incoming');
    });

    socket.on('call:accepted', async (payload) => {
        if (!currentCall ||
            currentCall.callId !== payload?.callId ||
            currentCall.role !== 'caller') return;

        currentCall.status = 'connecting';
        updateCallScreen('Connecting securely…');

        try {
            await createPeerConnection();
            const offer = await peerConnection.createOffer();
            await peerConnection.setLocalDescription(offer);

            socket.emit('call:offer', {
                callId: currentCall.callId,
                description: peerConnection.localDescription.toJSON()
            });
        } catch (error) {
            console.error('Could not create call offer:', error);
            showCallError(error.message || 'Could not start the voice connection.');
            await endVoiceCall();
        }
    });

    socket.on('call:offer', async (payload) => {
        if (!currentCall ||
            currentCall.callId !== payload?.callId ||
            currentCall.role !== 'recipient') return;

        try {
            currentCall.status = 'connecting';
            updateCallScreen('Connecting securely…');

            await createPeerConnection();
            await peerConnection.setRemoteDescription(
                new RTCSessionDescription(payload.description)
            );

            await flushIceCandidates();

            const answer = await peerConnection.createAnswer();
            await peerConnection.setLocalDescription(answer);

            socket.emit('call:answer', {
                callId: currentCall.callId,
                description: peerConnection.localDescription.toJSON()
            });
        } catch (error) {
            console.error('Could not answer voice call:', error);
            showCallError(error.message || 'Could not connect the call.');
            await endVoiceCall();
        }
    });

    socket.on('call:answer', async (payload) => {
        if (!currentCall ||
            currentCall.callId !== payload?.callId ||
            currentCall.role !== 'caller') return;

        try {
            await peerConnection.setRemoteDescription(
                new RTCSessionDescription(payload.description)
            );
            await flushIceCandidates();
        } catch (error) {
            console.error('Could not apply call answer:', error);
            showCallError('Could not complete the voice connection.');
            await endVoiceCall();
        }
    });

    socket.on('call:ice-candidate', async (payload) => {
        if (!currentCall || currentCall.callId !== payload?.callId) return;

        try {
            const candidate = new RTCIceCandidate(payload.candidate);

            if (peerConnection?.remoteDescription) {
                await peerConnection.addIceCandidate(candidate);
            } else {
                pendingIceCandidates.push(candidate);
            }
        } catch (error) {
            console.warn('Could not apply ICE candidate:', error);
        }
    });

    socket.on('call:rejected', (payload) => {
        if (!currentCall || currentCall.callId !== payload?.callId) return;
        updateCallScreen('The call was declined.');
        setTimeout(cleanupCall, 1200);
    });

    socket.on('call:ended', (payload) => {
        if (!currentCall || currentCall.callId !== payload?.callId) return;
        updateCallScreen('Call ended.');
        setTimeout(cleanupCall, 700);
    });
}

async function loadConversations() {
    try {
        const data = await api('/api/conversations');
        conversations = Array.isArray(data)
            ? data
            : (data.conversations || []);

        renderConversations(searchInput?.value || '');
    } catch (error) {
        console.error('Could not load conversations:', error);
    }
}

function renderConversations(query = '') {
    if (!conversationList) return;

    const normalized = query.trim().toLowerCase();

    const filtered = conversations.filter((conversation) => {
        const name = (
            conversation.title ||
            conversation.otherName ||
            ''
        ).toLowerCase();

        const email = (conversation.otherEmail || '').toLowerCase();
        const message = (conversation.lastMessage || '').toLowerCase();

        return !normalized ||
            name.includes(normalized) ||
            email.includes(normalized) ||
            message.includes(normalized);
    });

    conversationList.replaceChildren();

    if (!filtered.length) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';

        const icon = document.createElement('div');
        icon.className = 'empty-icon';
        icon.textContent = '✳';

        const heading = document.createElement('h3');
        heading.textContent = normalized
            ? 'No conversations found.'
            : 'Your space, your people.';

        const description = document.createElement('p');
        description.textContent = normalized
            ? 'Try another search.'
            : 'Start a conversation with someone on Relay.';

        empty.append(icon, heading, description);
        conversationList.append(empty);
        return;
    }

    filtered.forEach((conversation) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'conversation-item';
        const conversationName =
            conversation.title || conversation.otherName || 'Conversation';
        item.dataset.avatar = conversationName.trim().charAt(0).toUpperCase();

        if (Number(conversation.id) === Number(activeConversationId)) {
            item.classList.add('active');
        }

        const copy = document.createElement('span');
        copy.className = 'relay-conversation-copy';

        const name = document.createElement('strong');
        name.textContent =
            conversation.title || conversation.otherName || 'Conversation';

        const preview = document.createElement('span');
        preview.textContent =
            conversation.lastMessage ||
            conversation.otherEmail ||
            'Start chatting';

        copy.append(name, preview);
        item.append(copy);
        item.addEventListener('click', () => openConversation(conversation));
        conversationList.append(item);
    });
}

function showWelcome() {
    activeConversationId = null;
    chatPanel.innerHTML = originalWelcome;
    renderConversations(searchInput?.value || '');

    $('#start-chat')?.addEventListener('click', openUserSearch);
}

function joinConversation(id) {
    if (!socket?.connected) return;

    socket.emit('chat:join', { conversationId: Number(id) }, (result) => {
        if (!result?.ok) {
            console.error('Could not join conversation:', result?.error);
        }
    });
}

function formatTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';

    return date.toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit'
    });
}

function appendMessage(message) {
    const list = $('#relay-messages');
    if (!list) return;

    list.querySelector('.relay-notice')?.remove();

    if (list.querySelector(`[data-message-id="${Number(message.id)}"]`)) {
        return;
    }

    const bubble = document.createElement('div');
    bubble.className = 'relay-message';
    bubble.dataset.messageId = String(message.id);

    if (Number(message.senderId) === Number(currentUser?.id)) {
        bubble.classList.add('mine');
    }

    if (message.messageType === 'audio' && message.mediaData) {
        const voice = document.createElement('div');
        voice.className = 'relay-voice';
        const icon = document.createElement('span'); icon.textContent = '🎤';
        const audio = document.createElement('audio'); audio.controls = true; audio.preload = 'metadata';
        audio.src = `data:${message.mediaMime || 'audio/webm'};base64,${message.mediaData}`;
        voice.append(icon, audio); bubble.append(voice);
    } else {
        const body = document.createElement('div'); body.textContent = message.body; bubble.append(body);
    }

    const meta = document.createElement('div');
    meta.className = 'relay-message-meta';

    if (!bubble.classList.contains('mine')) {
        const sender = document.createElement('span');
        sender.textContent = message.senderName || 'Relay user';
        meta.append(sender);
    }

    const time = document.createElement('span');
    time.textContent = formatTime(message.createdAt);
    meta.append(time);

    bubble.append(body, meta);
    list.append(bubble);
    list.scrollTop = list.scrollHeight;
}

async function openConversation(conversation) {
    const id = Number(conversation.id);
    if (!Number.isSafeInteger(id) || id < 1) return;

    activeConversationId = id;
    const requestId = ++chatRequest;
    renderConversations(searchInput?.value || '');

    chatPanel.replaceChildren();

    const layout = document.createElement('section');
    layout.className = 'relay-chat';

    const header = document.createElement('header');
    header.className = 'relay-chat-header';

    const avatar = document.createElement('div');
    avatar.className = 'relay-chat-avatar';
    avatar.textContent = (
        conversation.title || conversation.otherName || 'R'
    ).trim().charAt(0).toUpperCase();

    const heading = document.createElement('div');
    heading.className = 'relay-chat-heading';

    const title = document.createElement('h2');
    title.textContent =
        conversation.title || conversation.otherName || 'Conversation';

    const subtitle = document.createElement('p');
    subtitle.textContent = 'Private conversation';

    heading.append(title, subtitle);

    const historyButton = document.createElement('button');
    historyButton.type = 'button'; historyButton.className = 'relay-call-button';
    historyButton.textContent = '◷'; historyButton.title = 'Call history';
    historyButton.setAttribute('aria-label', 'Call history');
    historyButton.addEventListener('click', showCallHistory);

    const callButton = document.createElement('button');
    callButton.type = 'button';
    callButton.className = 'relay-call-button';
    callButton.textContent = '☎';
    callButton.title = 'Start voice call';
    callButton.setAttribute('aria-label', 'Start voice call');
    callButton.addEventListener('click', () => startVoiceCall(conversation));

    header.append(avatar, heading, historyButton, callButton);

    const messages = document.createElement('div');
    messages.className = 'relay-messages';
    messages.id = 'relay-messages';

    const loading = document.createElement('div');
    loading.className = 'relay-notice';
    loading.textContent = 'Loading messages...';
    messages.append(loading);

    const composer = document.createElement('form');
    composer.className = 'relay-composer';

    const input = document.createElement('textarea');
    input.placeholder = 'Write a message...';
    input.maxLength = 4000;
    input.rows = 1;
    input.setAttribute('aria-label', 'Message');

    const send = document.createElement('button');
    send.className = 'relay-send';
    send.type = 'submit';
    send.textContent = 'Send';

    const emojiButton = document.createElement('button');
    emojiButton.type = 'button'; emojiButton.className = 'relay-tool'; emojiButton.textContent = '😊'; emojiButton.title = 'Add emoji';
    const voiceButton = document.createElement('button');
    voiceButton.type = 'button'; voiceButton.className = 'relay-tool'; voiceButton.textContent = '🎙️'; voiceButton.title = 'Record voice message';
    composer.append(emojiButton, voiceButton, input, send);
    emojiButton.addEventListener('click', () => {
        let tray = layout.querySelector('.relay-emoji-tray');
        if (tray) { tray.remove(); return; }
        tray = document.createElement('div'); tray.className = 'relay-emoji-tray';
        ['😀','😂','🥹','😍','😎','😭','🔥','❤️','👍','🎉','🤝','✨','👀','🙏','💀','🚀'].forEach(emoji => {
            const choice = document.createElement('button'); choice.type = 'button'; choice.textContent = emoji;
            choice.addEventListener('click', () => { input.value += emoji; input.focus(); }); tray.append(choice);
        });
        layout.insertBefore(tray, composer);
    });
    let recorder = null, recordingStream = null;
    voiceButton.addEventListener('click', async () => {
        if (recorder?.state === 'recording') { recorder.stop(); voiceButton.textContent = '🎙️'; return; }
        if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { alert('Voice recording is not supported in this browser.'); return; }
        try {
            recordingStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const formats = ['audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus'];
            const format = formats.find(type => MediaRecorder.isTypeSupported(type));
            recorder = new MediaRecorder(recordingStream, format ? { mimeType: format } : undefined);
            const chunks = [];
            recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
            recorder.onstop = () => {
                recordingStream?.getTracks().forEach(track => track.stop()); recordingStream = null; voiceButton.textContent = '🎙️';
                const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
                if (!blob.size) return;
                if (blob.size > 1300000) { alert('That recording is too large. Please record a shorter clip.'); return; }
                const reader = new FileReader();
                reader.onload = () => {
                    const mime = (blob.type || 'audio/webm').split(';')[0];
                    const data = String(reader.result).replace(/^data:[^,]+,/, `data:${mime};base64,`);
                    socket.emit('chat:send', { conversationId: id, messageType: 'audio', mediaData: data, mediaMime: mime, body: 'Voice message' }, result => { if (!result?.ok) alert(result?.error || 'Voice message could not be sent.'); });
                };
                reader.readAsDataURL(blob);
            };
            recorder.start(); voiceButton.textContent = '⏹️';
            setTimeout(() => { if (recorder?.state === 'recording') recorder.stop(); }, 60000);
        } catch (error) { alert(error.message || 'Microphone access was denied.'); }
    });
    layout.append(header, messages, composer);
    chatPanel.append(layout);

    joinConversation(id);

    try {
        const data = await api(`/api/conversations/${id}/messages`);
        if (requestId !== chatRequest || id !== activeConversationId) return;

        messages.replaceChildren();

        const messageHistory = Array.isArray(data)
            ? data
            : (Array.isArray(data.messages) ? data.messages : []);

        if (!messageHistory.length) {
            const notice = document.createElement('div');
            notice.className = 'relay-notice';
            notice.textContent =
                'This is the beginning of your conversation. Say hello!';
            messages.append(notice);
        } else {
            messageHistory.forEach(appendMessage);
        }
    } catch (error) {
        if (requestId === chatRequest) {
            messages.replaceChildren();
            const notice = document.createElement('div');
            notice.className = 'relay-notice';
            notice.textContent = error.message;
            messages.append(notice);
        }
    }

    composer.addEventListener('submit', (event) => {
        event.preventDefault();

        const body = input.value.trim();
        if (!body || !socket) return;

        send.disabled = true;

        socket.emit('chat:send', { conversationId: id, body }, (result) => {
            send.disabled = false;

            if (!result?.ok) {
                alert(result?.error || 'Message could not be sent.');
                return;
            }

            input.value = '';
            input.focus();
        });
    });

    input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            composer.requestSubmit();
        }
    });

    input.focus();
}

// VOICE CALLING

function showCallHistory() {
    document.querySelector('.relay-call-history')?.remove();
    let history = []; try { history = JSON.parse(localStorage.getItem('relay_call_history') || '[]'); } catch {}
    const overlay = document.createElement('div'); overlay.className = 'relay-call-history';
    const card = document.createElement('section'); card.className = 'relay-call-history-card';
    const close = document.createElement('button'); close.type = 'button'; close.textContent = 'Close'; close.addEventListener('click', () => overlay.remove());
    const title = document.createElement('h2'); title.textContent = '📞 Call history'; card.append(close, title);
    if (!history.length) { const empty = document.createElement('p'); empty.textContent = 'No calls yet.'; card.append(empty); }
    history.slice(0,30).forEach(item => { const row = document.createElement('div'); row.className = 'relay-call-history-item'; row.textContent = `${item.name} · ${item.result} · ${new Date(item.at).toLocaleString()}${item.duration ? ` · ${item.duration}` : ''}`; card.append(row); });
    overlay.addEventListener('click', event => { if (event.target === overlay) overlay.remove(); }); overlay.append(card); document.body.append(overlay);
}

function socketRequest(eventName, payload) {
    return new Promise((resolve, reject) => {
        if (!socket?.connected) {
            reject(new Error('Relay is disconnected. Refresh and try again.'));
            return;
        }

        socket.emit(eventName, payload, (result) => {
            if (result?.ok) {
                resolve(result);
            } else {
                reject(new Error(result?.error || 'The call request failed.'));
            }
        });
    });
}

async function startVoiceCall(conversation) {
    if (currentCall) {
        showCallError('You are already in a call.');
        return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
        alert('Voice calling is not available in this browser.');
        return;
    }

    try {
        const result = await socketRequest('call:start', {
            conversationId: Number(conversation.id)
        });

        currentCall = {
            callId: result.callId,
            conversationId: Number(conversation.id),
            role: 'caller',
            peerName: conversation.title || conversation.otherName || 'Relay contact',
            status: 'ringing'
        };

        showCallScreen('outgoing');
    } catch (error) {
        alert(error.message);
    }
}

function makeCallButton(label, className, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `relay-call-action ${className}`.trim();
    button.textContent = label;
    button.addEventListener('click', handler);
    return button;
}

async function acceptIncomingCall() {
    if (!currentCall || currentCall.role !== 'recipient' || callActionInProgress) {
        return;
    }

    callActionInProgress = true;

    const button = callOverlay?.querySelector('[data-call-accept]');
    if (button) button.disabled = true;

    try {
        await socketRequest('call:accept', { callId: currentCall.callId });
        currentCall.status = 'connecting';
        updateCallScreen('Waiting for the other person…');
    } catch (error) {
        showCallError(error.message);
        if (button) button.disabled = false;
    } finally {
        callActionInProgress = false;
    }
}

async function createPeerConnection() {
    if (!currentCall) throw new Error('There is no active call.');

    if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone access is not supported in this browser.');
    }

    if (!localStream) {
        localStream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: false
        });
    }

    const pc = new RTCPeerConnection(rtcConfig);
    peerConnection = pc;

    localStream.getTracks().forEach((track) => {
        pc.addTrack(track, localStream);
    });

    pc.onicecandidate = (event) => {
        if (!event.candidate || !currentCall || !socket?.connected) return;

        socket.emit('call:ice-candidate', {
            callId: currentCall.callId,
            candidate: event.candidate.toJSON()
        });
    };

    pc.ontrack = (event) => {
        if (!remoteAudio) return;

        if (event.streams?.[0]) {
            remoteAudio.srcObject = event.streams[0];
        } else {
            const stream = remoteAudio.srcObject || new MediaStream();
            stream.addTrack(event.track);
            remoteAudio.srcObject = stream;
        }

        remoteAudio.play().catch((error) => {
            console.warn('Remote audio playback needs user interaction:', error);
            updateCallScreen('Connected. Tap the page if audio does not play.');
        });
    };

    pc.onconnectionstatechange = () => {
        if (peerConnection !== pc || !currentCall) return;

        if (pc.connectionState === 'connected') {
            currentCall.status = 'connected'; currentCall.startedAt ||= Date.now();
            updateCallScreen('Connected • Voice call');
        } else if (pc.connectionState === 'connecting') {
            updateCallScreen('Connecting audio…');
        } else if (pc.connectionState === 'failed') {
            updateCallScreen('Connection failed. Hang up and try again.');
        } else if (pc.connectionState === 'disconnected') {
            updateCallScreen('Connection interrupted. Trying to reconnect…');
        }
    };

    return pc;
}

async function ensurePeerConnection() {
    if (peerConnection) return peerConnection;
    return createPeerConnection();
}

async function flushIceCandidates() {
    if (!peerConnection?.remoteDescription) return;

    const candidates = pendingIceCandidates.splice(0);

    for (const candidate of candidates) {
        try {
            await peerConnection.addIceCandidate(candidate);
        } catch (error) {
            console.warn('Could not apply queued ICE candidate:', error);
        }
    }
}

function showCallScreen(mode) {
    removeCallScreen();

    if (!currentCall) return;

    callOverlay = document.createElement('div');
    callOverlay.className = 'relay-call-overlay';
    callOverlay.setAttribute('role', 'dialog');
    callOverlay.setAttribute('aria-modal', 'true');
    callOverlay.setAttribute('aria-label', 'Relay voice call');

    const card = document.createElement('section');
    card.className = 'relay-call-card';

    const orb = document.createElement('div');
    orb.className = 'relay-call-orb';
    orb.textContent = (currentCall.peerName || 'R').trim().charAt(0).toUpperCase();

    const title = document.createElement('h2');
    title.className = 'relay-call-title';
    title.textContent = currentCall.peerName || 'Relay contact';

    const status = document.createElement('p');
    status.className = 'relay-call-status';
    status.dataset.callStatus = '';
    status.textContent = mode === 'incoming'
        ? 'Incoming voice call…'
        : 'Calling…';

    const error = document.createElement('p');
    error.className = 'relay-call-error';
    error.dataset.callError = '';
    error.hidden = true;

    const actions = document.createElement('div');
    actions.className = 'relay-call-actions';

    if (mode === 'incoming') {
        const reject = makeCallButton('Reject', 'end', () => rejectIncomingCall());
        const accept = makeCallButton('Accept', 'accept', () => acceptIncomingCall());
        accept.dataset.callAccept = '';
        actions.append(reject, accept);
    } else {
        const end = makeCallButton('End call', 'end', () => endVoiceCall());
        actions.append(end);
    }

    card.append(orb, title, status, error, actions);
    callOverlay.append(card);

    remoteAudio = document.createElement('audio');
    remoteAudio.autoplay = true;
    remoteAudio.playsInline = true;
    remoteAudio.setAttribute('aria-label', 'Remote call audio');
    remoteAudio.style.display = 'none';
    card.append(remoteAudio);

    document.body.append(callOverlay);
}

function updateCallScreen(message) {
    if (!callOverlay) return;

    const status = callOverlay.querySelector('[data-call-status]');
    if (status) status.textContent = message;

    const actions = callOverlay.querySelector('.relay-call-actions');
    if (!actions || !currentCall) return;

    if (currentCall.status === 'connected' ||
        currentCall.status === 'connecting') {
        if (!actions.querySelector('[data-call-mute]')) {
            actions.replaceChildren();

            const mute = makeCallButton('Mute', '', toggleMute);
            mute.dataset.callMute = '';

            const speaker = makeCallButton('Speaker on', '', toggleSpeaker); speaker.dataset.callSpeaker = '';
            const duration = document.createElement('span'); duration.className = 'relay-call-duration'; duration.dataset.callDuration = ''; duration.textContent = '00:00';
            const end = makeCallButton('End call', 'end', () => endVoiceCall());
            actions.append(mute, speaker, duration, end); startCallDurationTicker();
        }
    }
}

function showCallError(message) {
    if (!callOverlay) return;

    const error = callOverlay.querySelector('[data-call-error]');
    if (!error) return;

    error.textContent = message;
    error.hidden = false;
}

let callDurationTicker = null;
function startCallDurationTicker() {
    if (callDurationTicker) return;
    callDurationTicker = setInterval(() => {
        if (!currentCall?.startedAt || !callOverlay) return;
        const seconds = Math.floor((Date.now() - currentCall.startedAt) / 1000);
        const node = callOverlay.querySelector('[data-call-duration]');
        if (node) node.textContent = `${String(Math.floor(seconds / 60)).padStart(2,'0')}:${String(seconds % 60).padStart(2,'0')}`;
    }, 1000);
}
function toggleSpeaker() {
    if (!remoteAudio) return; remoteAudio.muted = !remoteAudio.muted;
    const button = callOverlay?.querySelector('[data-call-speaker]'); if (button) button.textContent = remoteAudio.muted ? 'Speaker off' : 'Speaker on';
}

function toggleMute() {
    if (!localStream) return;

    const tracks = localStream.getAudioTracks();
    if (!tracks.length) return;

    const shouldEnable = tracks.some((track) => !track.enabled);
    tracks.forEach((track) => {
        track.enabled = shouldEnable;
    });

    const button = callOverlay?.querySelector('[data-call-mute]');
    if (button) button.textContent = shouldEnable ? 'Mute' : 'Unmute';
}

async function rejectIncomingCall() {
    if (!currentCall || currentCall.role !== 'recipient') return;

    const callId = currentCall.callId;

    try {
        await socketRequest('call:reject', { callId });
    } catch (error) {
        console.warn('Could not reject call on server:', error.message);
    }

    cleanupCall();
}

async function endVoiceCall() {
    if (!currentCall) {
        cleanupCall();
        return;
    }

    const callId = currentCall.callId;

    cleanupCall();

    if (socket?.connected) {
        try {
            await socketRequest('call:end', { callId });
        } catch (error) {
            console.warn('Could not notify the other participant:', error.message);
        }
    }
}

function removeCallScreen() {
    callOverlay?.remove();
    callOverlay = null;
    remoteAudio = null;
}

function cleanupCall() {
    if (callDurationTicker) { clearInterval(callDurationTicker); callDurationTicker = null; }
    if (currentCall) {
        let history = []; try { history = JSON.parse(localStorage.getItem('relay_call_history') || '[]'); } catch {}
        const seconds = currentCall.startedAt ? Math.max(0, Math.floor((Date.now() - currentCall.startedAt) / 1000)) : 0;
        history.unshift({ name: currentCall.peerName || 'Relay contact', result: currentCall.startedAt ? 'Completed' : 'Missed / ended', at: new Date().toISOString(), duration: seconds ? `${Math.floor(seconds/60)}m ${seconds%60}s` : '' });
        try { localStorage.setItem('relay_call_history', JSON.stringify(history.slice(0,50))); } catch {}
    }
    if (peerConnection) {
        peerConnection.onicecandidate = null;
        peerConnection.ontrack = null;
        peerConnection.onconnectionstatechange = null;
        peerConnection.close();
        peerConnection = null;
    }

    if (localStream) {
        localStream.getTracks().forEach((track) => track.stop());
        localStream = null;
    }

    if (remoteAudio) {
        remoteAudio.pause();
        remoteAudio.srcObject = null;
    }

    removeCallScreen();
    pendingIceCandidates = [];
    currentCall = null;
    callActionInProgress = false;
}

// USER SEARCH

let userSearchTimer = null;
let userSearchRequest = 0;

function openUserSearch() {
    const modal = $('#user-search-modal');
    const input = $('#user-search-input');
    const results = $('#user-search-results');
    const status = $('#user-search-status');

    if (!modal || !input || !results || !status) return;

    modal.hidden = false;
    modal.setAttribute('aria-hidden', 'false');
    input.value = '';
    results.replaceChildren();

    status.textContent = 'Search by name, username, or email.';
    input.focus();
}

function closeUserSearch() {
    const modal = $('#user-search-modal');
    if (!modal) return;

    modal.hidden = true;
    modal.setAttribute('aria-hidden', 'true');
    clearTimeout(userSearchTimer);
    userSearchRequest++;
}

function renderUserSearchState(message, className = '') {
    const results = $('#user-search-results');
    if (!results) return;

    results.replaceChildren();

    const state = document.createElement('div');
    state.className = `user-search-state ${className}`.trim();
    state.textContent = message;
    results.append(state);
}

function renderUserResults(users) {
    const results = $('#user-search-results');
    if (!results) return;

    results.replaceChildren();

    if (!users.length) {
        renderUserSearchState(
            'No Relay accounts found. Ask the person to sign in first.'
        );
        return;
    }

    users.forEach((user) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'user-search-result';

        const avatar = document.createElement('span');
        avatar.className = 'user-search-avatar';
        avatar.textContent = (
            user.displayName || user.username || 'R'
        ).trim().charAt(0).toUpperCase();

        const copy = document.createElement('span');
        copy.className = 'user-search-copy';

        const name = document.createElement('strong');
        name.textContent = user.displayName || user.username || 'Relay user';

        const detail = document.createElement('span');
        detail.textContent = user.username
            ? `@${user.username}`
            : (user.email || 'Relay member');

        copy.append(name, detail);

        const arrow = document.createElement('span');
        arrow.className = 'user-search-arrow';
        arrow.textContent = '↗';

        button.append(avatar, copy, arrow);
        button.addEventListener('click', () => startConversationWith(user, button));
        results.append(button);
    });
}

async function searchRelayUsers(query) {
    const requestId = ++userSearchRequest;
    const status = $('#user-search-status');

    if (query.length < 2) {
        renderUserSearchState('Type at least 2 characters to search.');
        if (status) status.textContent = 'Find people already on Relay.';
        return;
    }

    if (status) status.textContent = 'Searching Relay…';
    renderUserSearchState('Looking for people…', 'loading');

    try {
        const data = await api(`/api/users?search=${encodeURIComponent(query)}`);

        if (requestId !== userSearchRequest || $('#user-search-modal')?.hidden) {
            return;
        }

        const users = Array.isArray(data)
            ? data
            : (Array.isArray(data.users) ? data.users : []);

        renderUserResults(users);

        if (status) {
            status.textContent = users.length
                ? `${users.length} ${users.length === 1 ? 'person' : 'people'} found`
                : 'Search complete';
        }
    } catch (error) {
        if (requestId !== userSearchRequest) return;
        renderUserSearchState(
            error.message || 'Search failed. Please try again.',
            'error'
        );
        if (status) status.textContent = 'Could not complete search';
    }
}

async function startConversationWith(recipient, button) {
    if (!recipient?.id) return;

    const status = $('#user-search-status');
    const originalText =
        button.querySelector('.user-search-copy strong')?.textContent;

    button.disabled = true;
    button.classList.add('is-loading');

    if (status) {
        status.textContent = `Opening ${originalText || 'conversation'}…`;
    }

    try {
        const result = await api('/api/conversations', {
            method: 'POST',
            body: JSON.stringify({ recipientUserId: recipient.id })
        });

        await loadConversations();

        const conversationId =
            result.conversation?.id ??
            result.conversationId ??
            result.id;

        let conversation = conversations.find(
            (item) => Number(item.id) === Number(conversationId)
        );

        closeUserSearch();

        if (!conversation) {
            await loadConversations();
            conversation = conversations.find(
                (item) => Number(item.id) === Number(conversationId)
            );
        }

        if (conversation) {
            await openConversation(conversation);
        } else {
            showWelcome();
        }
    } catch (error) {
        button.disabled = false;
        button.classList.remove('is-loading');

        if (status) {
            status.textContent =
                error.message || 'Could not start conversation.';
        }
    }
}

searchInput?.addEventListener('input', () => {
    renderConversations(searchInput.value);
});

newChatButton?.addEventListener('click', openUserSearch);

$('#start-chat')?.addEventListener('click', openUserSearch);

$('#close-user-search')?.addEventListener('click', closeUserSearch);

$('#user-search-modal')?.addEventListener('click', (event) => {
    if (event.target.matches('[data-close-user-search]')) {
        closeUserSearch();
    }
});

$('#user-search-input')?.addEventListener('input', (event) => {
    const query = event.target.value.trim();

    clearTimeout(userSearchTimer);
    userSearchTimer = setTimeout(() => searchRelayUsers(query), 250);
});

document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('#user-search-modal')?.hidden) {
        closeUserSearch();
    }
});

signOutButton?.addEventListener('click', async () => {
    if (currentCall) {
        await endVoiceCall();
    }

    try {
        await api('/api/auth/logout', { method: 'POST' });
    } catch (error) {
        console.error('Sign-out request failed:', error);
    }

    if (socket) {
        socket.disconnect();
        socket = null;
    }

    currentUser = null;
    conversations = [];
    activeConversationId = null;
    chatPanel.innerHTML = originalWelcome;

    if (window.google?.accounts?.id) {
        google.accounts.id.disableAutoSelect();
    }

    showLogin();
    setLoginStatus('Sign in with your Google account.');
});

async function boot() {
    try {
        const data = await api('/api/auth/me');

        if (data.user) {
            await showApp(data.user);
            return;
        }
    } catch {
        // No active session: show the sign-in screen.
    }

    loginScreen.hidden = false;
    appScreen.hidden = true;

    if (window.google?.accounts?.id) {
        initializeGoogleSignIn();
    } else {
        setLoginStatus('Loading Google sign-in...');
        window.addEventListener('load', initializeGoogleSignIn, { once: true });
    }
}

boot();
