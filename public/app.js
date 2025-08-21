(function () {
const messagesEl = document.getElementById('messages');
const formEl = document.getElementById('sendForm');
const nameInput = document.getElementById('nameInput');
const textInput = document.getElementById('textInput');
const imageInput = document.getElementById('imageInput');
const serverInfoEl = document.getElementById('serverInfo');
const authBox = document.getElementById('authBox');
const chatBox = document.getElementById('chatBox');
const emailInput = document.getElementById('emailInput');
const passwordInput = document.getElementById('passwordInput');
const loginBtn = document.getElementById('loginBtn');
const authError = document.getElementById('authError');
const authOk = document.getElementById('authOk');

let lastTs = 0;
let isAutoScroll = true;

function getToken() {
  return localStorage.getItem('auth_token') || '';
}
function setToken(token) {
  localStorage.setItem('auth_token', token);
}
function authHeaders() {
  const t = getToken();
  return t ? { 'Authorization': 'Bearer ' + t } : {};
}

function renderServerInfo(info) {
if (!info || !info.addresses) return;
const lines = [];
lines.push('<div class="info-title">Адреса сервера (поделитесь с одногруппниками):</div>');
for (const a of info.addresses) {
lines.push(`<div class="addr">http://${a.ip}:${info.port}</div>`);
}
serverInfoEl.innerHTML = lines.join('');
}

function renderMessage(msg) {
const wrapper = document.createElement('div');
wrapper.className = 'message';

const header = document.createElement('div');
header.className = 'message-header';
const date = new Date(msg.ts).toLocaleString();
header.textContent = `${msg.name || 'Гость'} • ${date}`;

const body = document.createElement('div');
body.className = 'message-body';
if (msg.text) {
const p = document.createElement('div');
p.className = 'message-text';
p.innerText = msg.text;
body.appendChild(p);
}
if (msg.imageUrl) {
const img = document.createElement('img');
img.className = 'message-image';
img.src = msg.imageUrl;
img.alt = 'image';
img.loading = 'lazy';
body.appendChild(img);
}

wrapper.appendChild(header);
wrapper.appendChild(body);
messagesEl.appendChild(wrapper);
}

function scrollIfNeeded() {
if (!isAutoScroll) return;
messagesEl.scrollTop = messagesEl.scrollHeight;
}

messagesEl.addEventListener('scroll', () => {
const atBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 150;
isAutoScroll = atBottom;
});

async function loadInitial() {
const res = await fetch('/api/messages?limit=200', { headers: authHeaders() });
const data = await res.json();
messagesEl.innerHTML = '';
for (const m of data) {
renderMessage(m);
lastTs = Math.max(lastTs, m.ts || 0);
}
scrollIfNeeded();
}

async function pollNew() {
try {
const res = await fetch(`/api/messages?since=${lastTs}` , { headers: authHeaders() });
const data = await res.json();
if (Array.isArray(data) && data.length) {
for (const m of data) {
renderMessage(m);
lastTs = Math.max(lastTs, m.ts || 0);
}
scrollIfNeeded();
}
} catch {}
}

async function uploadImageIfAny() {
const file = imageInput.files && imageInput.files[0];
if (!file) return null;
const formData = new FormData();
formData.append('image', file);
const res = await fetch('/api/upload', { method: 'POST', body: formData, headers: authHeaders() });
const data = await res.json();
if (data && data.url) return data.url;
return null;
}

function clearForm() {
textInput.value = '';
imageInput.value = '';
}

// Socket.IO
let socket = null;
function connectSocket() {
  const t = getToken();
  socket = io({ transports: ["websocket", "polling"], auth: { token: t } });
  socket.on('newMessage', (msg) => {
    renderMessage(msg);
    lastTs = Math.max(lastTs, msg.ts || 0);
    scrollIfNeeded();
  });
}
socket.on('newMessage', (msg) => {
renderMessage(msg);
lastTs = Math.max(lastTs, msg.ts || 0);
scrollIfNeeded();
});

formEl.addEventListener('submit', async (e) => {
e.preventDefault();
const name = (nameInput.value || '').trim() || 'Гость';
const text = (textInput.value || '').trim();
let imageUrl = null;
try {
imageUrl = await uploadImageIfAny();
} catch {}
if (!text && !imageUrl) return;

socket.emit('sendMessage', { name, text, imageUrl }, (ack) => {
if (ack && ack.ok) {
clearForm();
}
});
});

loginBtn.addEventListener('click', async () => {
  authError.style.display = 'none';
  authOk.style.display = 'none';
  const email = (emailInput.value || '').trim().toLowerCase();
  const password = (passwordInput.value || '');
  if (!email.endsWith('@gmail.com') || password.length < 6) {
    authError.textContent = 'Введите корректный Gmail и пароль (мин. 6)';
    authError.style.display = 'block';
    return;
  }
  try {
    const res = await fetch('/api/auth/login_or_register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();
    if (!res.ok) {
      authError.textContent = data && data.error ? data.error : 'Ошибка входа';
      authError.style.display = 'block';
      return;
    }
    setToken(data.token);
    authOk.textContent = 'Вход выполнен';
    authOk.style.display = 'block';
    authBox.style.display = 'none';
    chatBox.style.display = '';
    connectSocket();
    await loadInitial();
  } catch (e) {
    authError.textContent = 'Сеть недоступна';
    authError.style.display = 'block';
  }
});

// Init
fetch('/api/info').then(r => r.json()).then(renderServerInfo).catch(() => {});
if (getToken()) {
  authBox.style.display = 'none';
  chatBox.style.display = '';
  connectSocket();
  loadInitial();
}
setInterval(() => fetch('/api/info').then(r => r.json()).then(renderServerInfo).catch(() => {}), 15000);
setInterval(pollNew, 3000);
})();