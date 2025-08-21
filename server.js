"use strict";

const path = require("path");
const fs = require("fs");
const os = require("os");
const express = require("express");
const http = require("http");
const multer = require("multer");
const { Server } = require("socket.io");
const sqlite3 = require("sqlite3").verbose();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const APP_PORT = process.env.PORT ? Number(process.env.PORT) : 8080;
const UPLOADS_DIR = path.join(__dirname, "uploads");
const PUBLIC_DIR = path.join(__dirname, "public");
const DB_FILE = path.join(__dirname, "chat.db");
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-me";
const TOKEN_EXPIRES = "7d";
const USE_JSON_DB = process.env.USE_JSON_DB === "1";
const DATA_FILE = path.join(__dirname, "data.json");

if (!fs.existsSync(UPLOADS_DIR)) {
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
cors: { origin: false },
});

app.use(express.json({ limit: "2mb" }));
app.use("/uploads", express.static(UPLOADS_DIR));
app.use(express.static(PUBLIC_DIR));

// Database setup
const db = new sqlite3.Database(DB_FILE);

function ensureJsonStore() {
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ users: [], messages: [] }, null, 2));
  }
}

function readJson() {
  ensureJsonStore();
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch {
    return { users: [], messages: [] };
  }
}

function writeJson(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

if (!USE_JSON_DB) {
  db.serialize(() => {
    db.run(
      `CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT,
        text TEXT,
        imageUrl TEXT,
        ts INTEGER NOT NULL
      )`
    );
    db.run(
      `CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_ts INTEGER NOT NULL
      )`
    );
  });
} else {
  ensureJsonStore();
}

// Storage wrappers (SQLite or JSON)
function storageGetUserByEmail(email, cb) {
  if (!USE_JSON_DB) {
    db.get(`SELECT id, email, password_hash FROM users WHERE email = ?`, [email], cb);
  } else {
    const data = readJson();
    const u = data.users.find(u => u.email === email) || null;
    cb(null, u ? { id: u.id, email: u.email, password_hash: u.password_hash } : undefined);
  }
}

function storageInsertUser(email, password_hash, created_ts, cb) {
  if (!USE_JSON_DB) {
    db.run(
      `INSERT INTO users (email, password_hash, created_ts) VALUES (?, ?, ?)`,
      [email, password_hash, created_ts],
      function (err) { cb(err, this && this.lastID); }
    );
  } else {
    const data = readJson();
    if (data.users.some(u => u.email === email)) return cb(new Error("UNIQUE"));
    const id = (data.users.reduce((m, u) => Math.max(m, u.id || 0), 0) + 1) || 1;
    data.users.push({ id, email, password_hash, created_ts });
    writeJson(data);
    cb(null, id);
  }
}

function storageListMessages(since, limit, cb) {
  if (!USE_JSON_DB) {
    if (since > 0) {
      db.all(
        `SELECT id, name, text, imageUrl, ts FROM messages WHERE ts > ? ORDER BY ts ASC`,
        [since],
        cb
      );
    } else {
      db.all(
        `SELECT id, name, text, imageUrl, ts FROM messages ORDER BY ts DESC LIMIT ?`,
        [limit],
        (err, rows) => cb(err, (rows || []).reverse())
      );
    }
  } else {
    const data = readJson();
    let msgs = data.messages.slice();
    if (since > 0) msgs = msgs.filter(m => m.ts > since).sort((a,b)=>a.ts-b.ts);
    else msgs = msgs.sort((a,b)=>b.ts-a.ts).slice(0, limit).reverse();
    cb(null, msgs);
  }
}

function storageInsertMessage(name, text, imageUrl, ts, cb) {
  if (!USE_JSON_DB) {
    db.run(
      `INSERT INTO messages (name, text, imageUrl, ts) VALUES (?, ?, ?, ?)`,
      [name, text, imageUrl, ts],
      function (err) { cb(err, this && this.lastID); }
    );
  } else {
    const data = readJson();
    const id = (data.messages.reduce((m, u) => Math.max(m, u.id || 0), 0) + 1) || 1;
    const message = { id, name, text, imageUrl, ts };
    data.messages.push(message);
    writeJson(data);
    cb(null, id);
  }
}

function storageDeleteOldMessages(cutoff) {
  if (!USE_JSON_DB) {
    db.run(`DELETE FROM messages WHERE ts < ?`, [cutoff], () => {});
  } else {
    const data = readJson();
    const before = data.messages.length;
    data.messages = data.messages.filter(m => m.ts >= cutoff);
    if (data.messages.length !== before) writeJson(data);
  }
}

// Multer setup for image uploads
const storage = multer.diskStorage({
destination: (req, file, cb) => {
cb(null, UPLOADS_DIR);
},
filename: (req, file, cb) => {
const ext = path.extname(file.originalname) || "";
const safeBase = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, "_");
cb(null, `${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${safeBase}${ext}`);
},
});

const upload = multer({
storage,
fileFilter: (req, file, cb) => {
const isImage = /^image\//.test(file.mimetype);
cb(isImage ? null : new Error("Only image uploads are allowed"), isImage);
},
limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
});

// Helper: get local IP addresses (likely hotspot IP among them)
function getLocalPrivateIPv4() {
const interfaces = os.networkInterfaces();
const addresses = [];
for (const [name, nets] of Object.entries(interfaces)) {
if (!nets) continue;
for (const net of nets) {
if (net.family === "IPv4" && !net.internal) {
const ip = net.address;
if (
ip.startsWith("192.168.") ||
ip.startsWith("10.") ||
(ip.startsWith("172.") && (() => {
const second = Number(ip.split(".")[1]);
return second >= 16 && second <= 31;
})())
) {
addresses.push({ interface: name, ip });
}
}
}
}
// Fallbacks commonly used by hotspot devices
const defaults = ["192.168.43.1", "192.168.42.1", "192.168.1.1"];
for (const ip of defaults) {
if (!addresses.find(a => a.ip === ip)) {
addresses.push({ interface: "default", ip });
}
}
return addresses;
}

// API: get info (IPs, port)
app.get("/api/info", (req, res) => {
res.json({ port: APP_PORT, addresses: getLocalPrivateIPv4() });
});

// Auth helpers and endpoints
function normalizeEmail(email) {
	return String(email || "").trim().toLowerCase();
}

function signToken(user) {
	return jwt.sign({ uid: user.id, email: user.email }, JWT_SECRET, { expiresIn: TOKEN_EXPIRES });
}

function authRequired(req, res, next) {
	try {
		const header = String(req.headers["authorization"] || "");
		const token = header.startsWith("Bearer ") ? header.slice(7) : null;
		if (!token) return res.status(401).json({ error: "unauthorized" });
		const payload = jwt.verify(token, JWT_SECRET);
		req.user = { id: payload.uid, email: payload.email };
		next();
	} catch (e) {
		return res.status(401).json({ error: "unauthorized" });
	}
}

// Login or register (gmail only)
app.post("/api/auth/login_or_register", (req, res) => {
	const emailRaw = req.body && req.body.email;
	const password = req.body && req.body.password;

	const email = normalizeEmail(emailRaw);
	const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.endsWith("@gmail.com");
	if (!isEmail || !password || String(password).length < 6) {
		return res.status(400).json({ error: "invalid_credentials" });
	}

	if (USE_JSON_DB) {
		storageGetUserByEmail(email, (err, row) => {
			if (err) return res.status(500).json({ error: "db_error" });
			if (!row) {
				const hash = bcrypt.hashSync(String(password), 10);
				const now = Date.now();
				storageInsertUser(email, hash, now, (insErr, newId) => {
					if (insErr) {
						if (String(insErr.message || "").includes("UNIQUE")) {
							return res.status(409).json({ error: "email_exists" });
						}
						return res.status(500).json({ error: "db_error" });
					}
					const user = { id: newId, email };
					const token = signToken(user);
					return res.json({ token, user });
				});
			} else {
				const ok = bcrypt.compareSync(String(password), row.password_hash);
				if (!ok) return res.status(401).json({ error: "invalid_credentials" });
				const user = { id: row.id, email: row.email };
				const token = signToken(user);
				return res.json({ token, user });
			}
		});
	} else {
		db.get(`SELECT id, email, password_hash FROM users WHERE email = ?`, [email], (err, row) => {
			if (err) return res.status(500).json({ error: "db_error" });
			if (!row) {
				const hash = bcrypt.hashSync(String(password), 10);
				const now = Date.now();
				db.run(
					`INSERT INTO users (email, password_hash, created_ts) VALUES (?, ?, ?)`,
					[email, hash, now],
					function (insErr) {
						if (insErr) {
							if (String(insErr.message || "").includes("UNIQUE")) {
								return res.status(409).json({ error: "email_exists" });
							}
							return res.status(500).json({ error: "db_error" });
						}
						const user = { id: this.lastID, email };
						const token = signToken(user);
						return res.json({ token, user });
					}
				);
			} else {
				const ok = bcrypt.compareSync(String(password), row.password_hash);
				if (!ok) return res.status(401).json({ error: "invalid_credentials" });
				const user = { id: row.id, email: row.email };
				const token = signToken(user);
				return res.json({ token, user });
			}
		});
	}
});

app.get("/api/me", authRequired, (req, res) => {
	res.json({ user: { id: req.user.id, email: req.user.email } });
});

// API: list messages
app.get("/api/messages", authRequired, (req, res) => {
	const since = Number(req.query.since || 0);
	const limit = Math.min(Number(req.query.limit || 200), 500);
	if (USE_JSON_DB) {
		storageListMessages(since, limit, (err, rows) => {
			if (err) return res.status(500).json({ error: "db_error" });
			res.json(rows || []);
		});
	} else {
		if (since > 0) {
			db.all(
				`SELECT id, name, text, imageUrl, ts FROM messages WHERE ts > ? ORDER BY ts ASC`,
				[since],
				(err, rows) => {
					if (err) return res.status(500).json({ error: "db_error" });
					res.json(rows || []);
				}
			);
		} else {
			db.all(
				`SELECT id, name, text, imageUrl, ts FROM messages ORDER BY ts DESC LIMIT ?`,
				[limit],
				(err, rows) => {
					if (err) return res.status(500).json({ error: "db_error" });
					res.json((rows || []).reverse());
				}
			);
		}
	}
});

// API: upload image
app.post("/api/upload", authRequired, upload.single("image"), (req, res) => {
	if (!req.file) return res.status(400).json({ error: "no_file" });
	const rel = path.join("/uploads", req.file.filename).replace(/\\/g, "/");
	res.json({ url: rel });
});

// Socket.IO: realtime messaging
io.on("connection", (socket) => {
	socket.on("sendMessage", (payload, ack) => {
		try {
			const name = (payload && String(payload.name || "").slice(0, 64)) || "Гость";
			const text = (payload && String(payload.text || "").slice(0, 500)) || "";
			const imageUrl = payload && typeof payload.imageUrl === "string" ? payload.imageUrl.slice(0, 512) : null;
			const ts = Date.now();

			if (!text && !imageUrl) {
				if (ack) ack({ ok: false, error: "empty" });
				return;
			}

			if (USE_JSON_DB) {
				storageInsertMessage(name, text, imageUrl, ts, function (err, lastId) {
					if (err) {
						if (ack) ack({ ok: false, error: "db_error" });
						return;
					}
					const message = { id: lastId, name, text, imageUrl, ts };
					io.emit("newMessage", message);
					if (ack) ack({ ok: true, message });
				});
			} else {
				db.run(
					`INSERT INTO messages (name, text, imageUrl, ts) VALUES (?, ?, ?, ?)`,
					[name, text, imageUrl, ts],
					function (err) {
						if (err) {
							if (ack) ack({ ok: false, error: "db_error" });
							return;
						}
						const message = { id: this.lastID, name, text, imageUrl, ts };
						io.emit("newMessage", message);
						if (ack) ack({ ok: true, message });
					}
				);
			}
		} catch (e) {
			if (ack) ack({ ok: false, error: "server_error" });
		}
	});
});

// Enhance Socket.IO with JWT check
io.use((socket, next) => {
	try {
		const auth = (socket.handshake && socket.handshake.auth) || {};
		let token = auth.token;
		if (!token) {
			const header = socket.handshake.headers && socket.handshake.headers["authorization"];
			if (header && String(header).startsWith("Bearer ")) token = String(header).slice(7);
		}
		if (!token) return next(new Error("unauthorized"));
		const payload = jwt.verify(token, JWT_SECRET);
		socket.user = { id: payload.uid, email: payload.email };
		next();
	} catch (e) {
		next(new Error("unauthorized"));
	}
});

// Cleanup: delete messages older than 24h, and old files in uploads
function cleanupOldData() {
	const cutoff = Date.now() - ONE_DAY_MS;
	if (USE_JSON_DB) {
		storageDeleteOldMessages(cutoff);
	} else {
		// Delete DB rows older than cutoff
		db.run(`DELETE FROM messages WHERE ts < ?`, [cutoff], (err) => {
			if (err) console.error("DB cleanup failed:", err.message);
		});
	}

	// Delete files older than cutoff in uploads (best-effort)
	fs.readdir(UPLOADS_DIR, (err, files) => {
		if (err) return;
		files.forEach((file) => {
			const filePath = path.join(UPLOADS_DIR, file);
			fs.stat(filePath, (errStat, stat) => {
				if (errStat || !stat || !stat.isFile()) return;
				if (Date.now() - stat.mtimeMs > ONE_DAY_MS) {
					fs.unlink(filePath, () => {});
				}
			});
		});
	});
}

setInterval(cleanupOldData, 60 * 60 * 1000); // hourly
cleanupOldData();

server.listen(APP_PORT, '0.0.0.0', () => {
	const addrs = getLocalPrivateIPv4();
	console.log("LAN Chat server is running.");
	console.log(`Port: ${APP_PORT}`);
	if (addrs.length) {
		console.log("Open from clients:");
		for (const a of addrs) {
			console.log(`- http://${a.ip}:${APP_PORT}`);
		}
	} else {
		console.log("Could not detect local IPs. Try defaults: http://192.168.43.1:" + APP_PORT);
	}
});