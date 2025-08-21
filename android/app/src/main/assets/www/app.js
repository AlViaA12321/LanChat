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
	let ws = null;

	function getUserId() {
		return localStorage.getItem('userId') || '';
	}
	function setUserId(id) {
		localStorage.setItem('userId', id);
	}

	function renderServerInfo(info) {
		if (!info || !info.addresses) return;
		const lines = [];
		lines.push('<div class="info-title">Адреса сервера (поделитесь с одногруппниками):</div>');
		for (const a of info.addresses) lines.push(`<div class="addr">http://${a}</div>`);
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

	function scrollIfNeeded() { if (isAutoScroll) messagesEl.scrollTop = messagesEl.scrollHeight; }
	messagesEl.addEventListener('scroll', () => {
		const atBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 150;
		isAutoScroll = atBottom;
	});

	async function loadInitial() {
		const res = await fetch('/api/messages?limit=200');
		const data = await res.json();
		messagesEl.innerHTML = '';
		for (const m of data) { renderMessage(m); lastTs = Math.max(lastTs, m.ts || 0); }
		scrollIfNeeded();
	}

	async function pollNew() {
		try {
			const res = await fetch(`/api/messages?since=${lastTs}`);
			const data = await res.json();
			if (Array.isArray(data) && data.length) {
				for (const m of data) { renderMessage(m); lastTs = Math.max(lastTs, m.ts || 0); }
				scrollIfNeeded();
			}
		} catch {}
	}

	async function uploadImageIfAny() {
		const file = imageInput.files && imageInput.files[0];
		if (!file) return null;
		const formData = new FormData();
		formData.append('image', file);
		const res = await fetch('/api/upload', { method: 'POST', body: formData });
		const data = await res.json();
		return data && data.url ? data.url : null;
	}

	function clearForm() { textInput.value=''; imageInput.value=''; }

	function connectWebSocket() {
		const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
		ws = new WebSocket(`${proto}//${location.host}/ws`);
		ws.onmessage = (ev) => {
			try {
				const data = JSON.parse(ev.data);
				if (data && data.type === 'newMessage' && data.message) {
					renderMessage(data.message);
					lastTs = Math.max(lastTs, data.message.ts || 0);
					scrollIfNeeded();
				}
			} catch {}
		};
	}

	formEl.addEventListener('submit', async (e) => {
		e.preventDefault();
		const userId = getUserId() || 'Гость';
		const name = (nameInput.value || userId).trim() || userId;
		const text = (textInput.value || '').trim();
		let imageUrl = null;
		try { imageUrl = await uploadImageIfAny(); } catch {}
		if (!text && !imageUrl) return;
		if (ws && ws.readyState === 1) {
			ws.send(JSON.stringify({ type: 'send', name, text, imageUrl }));
			clearForm();
		}
	});

	loginBtn.addEventListener('click', () => {
		authError.style.display = 'none';
		authOk.style.display = 'none';
		const id = (emailInput.value || '').trim();
		const pwd = (passwordInput.value || '').trim();
		if (!id) {
			authError.textContent = 'Введите имя/ID';
			authError.style.display = 'block';
			return;
		}
		// Локальная авторизация: используем введённый ID как видимое имя
		setUserId(id);
		authOk.textContent = 'Готово';
		authOk.style.display = 'block';
		authBox.style.display = 'none';
		chatBox.style.display = '';
		nameInput.value = id;
		connectWebSocket();
		loadInitial();
	});

	// Init
	fetch('/api/info').then(r => r.json()).then(renderServerInfo).catch(() => {});
	const savedId = getUserId();
	if (savedId) {
		authBox.style.display = 'none';
		chatBox.style.display = '';
		nameInput.value = savedId;
		connectWebSocket();
		loadInitial();
	}
	setInterval(() => fetch('/api/info').then(r => r.json()).then(renderServerInfo).catch(() => {}), 15000);
	setInterval(pollNew, 3000);
})();
