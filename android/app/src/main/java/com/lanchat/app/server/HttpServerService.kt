package com.lanchat.app.server

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.*
import io.ktor.server.cio.*
import io.ktor.server.engine.*
import io.ktor.server.plugins.callloging.*
import io.ktor.server.plugins.contentnegotiation.*
import io.ktor.server.plugins.cors.routing.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.server.websocket.*
import io.ktor.serialization.kotlinx.json.*
import io.ktor.http.content.*
import io.ktor.websocket.*
import kotlinx.serialization.InternalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.net.NetworkInterface
import java.util.Collections
import java.util.concurrent.atomic.AtomicInteger

@OptIn(InternalSerializationApi::class)
class HttpServerService : Service() {
	private var engine: ApplicationEngine? = null

	// In-memory store
	@Serializable
	data class Message(val id: Int, val name: String, val text: String? = null, val imageUrl: String? = null, val ts: Long)
	@Serializable
	data class WsEnvelope(val type: String, val message: Message)
	private val messages = Collections.synchronizedList(mutableListOf<Message>())
	private val nextMsgId = AtomicInteger(1)
	private val sessions = Collections.synchronizedSet(mutableSetOf<DefaultWebSocketServerSession>())

	override fun onBind(intent: Intent?): IBinder? = null

	override fun onCreate() {
		super.onCreate()
		createNotificationChannel()
		startForeground(NOTIF_ID, buildNotification("Сервер запускается..."))
		try {
			startServer()
		} catch (e: Exception) {
			val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
			nm.notify(NOTIF_ID, buildNotification("Ошибка сервера: ${e.message}"))
		}
	}

	override fun onDestroy() {
		super.onDestroy()
		engine?.stop(1000, 2000)
	}

	private fun readAssetText(path: String): String = try {
		assets.open(path).bufferedReader().use { it.readText() }
	} catch (_: Exception) { "" }

	private fun uploadsDir(): File = File(filesDir, "uploads").apply { if (!exists()) mkdirs() }

	private fun startServer() {
		engine = embeddedServer(CIO, port = 8080, host = "0.0.0.0") {
			install(CallLogging)
			install(ContentNegotiation) { json(Json { prettyPrint = false; isLenient = true }) }
			install(CORS) { anyHost() }
			install(WebSockets)

			routing {
				// Info
				get("/api/info") { call.respond(mapOf("addresses" to getLocalIps(), "port" to 8080)) }

				// Auth (минимальная заглушка)
				post("/api/auth/login_or_register") {
					val body = runCatching { call.receive<Map<String, String>>() }.getOrNull()
					val email = body?.get("email")?.trim()?.lowercase()
					val password = body?.get("password")
					if (email == null || password == null || !email.endsWith("@gmail.com") || password.length < 6) {
						call.respond(HttpStatusCode.BadRequest, mapOf("error" to "invalid_credentials"))
						return@post
					}
					val token = "tok_" + email.reversed()
					call.respond(mapOf("token" to token, "user" to mapOf("id" to 1, "email" to email)))
				}

				// Messages
				get("/api/messages") {
					val since = call.request.queryParameters["since"]?.toLongOrNull() ?: 0L
					val limit = call.request.queryParameters["limit"]?.toIntOrNull() ?: 200
					val list = synchronized(messages) { messages.filter { it.ts > since }.sortedBy { it.ts }.take(limit) }
					call.respond(list)
				}

				// Upload (простая реализация)
				post("/api/upload") {
					val multipart = call.receiveMultipart()
					var imageUrl: String? = null
					while (true) {
						val part = multipart.readPart() ?: break
						when (part) {
							is PartData.FileItem -> {
								val fileName = System.currentTimeMillis().toString() + "_" + (part.originalFileName ?: "img")
								val file = File(uploadsDir(), fileName)
								part.streamProvider().use { input -> file.outputStream().use { output -> input.copyTo(output) } }
								imageUrl = "/uploads/$fileName"
							}
							else -> part.dispose()
						}
					}
					if (imageUrl != null) call.respond(mapOf("url" to imageUrl)) else call.respond(HttpStatusCode.BadRequest, mapOf("error" to "no_file"))
				}

				// Serve uploaded files
				get("/uploads/{name}") {
					val name = call.parameters["name"]
					if (name == null) { call.respond(HttpStatusCode.BadRequest); return@get }
					val file = File(uploadsDir(), name)
					if (file.exists()) call.respondFile(file) else call.respond(HttpStatusCode.NotFound)
				}

				// Static assets
				get("/") { call.respondText(readAssetText("www/index.html").ifEmpty { "<h1>LAN Chat</h1>" }, ContentType.Text.Html) }
				get("/styles.css") { call.respondText(readAssetText("www/styles.css"), ContentType.Text.CSS) }
				get("/app.js") { call.respondText(readAssetText("www/app.js"), ContentType.Application.JavaScript) }

				// WebSocket
				webSocket("/ws") {
					sessions.add(this)
					try {
						for (frame in incoming) {
							when (frame) {
								is Frame.Text -> {
									val text = frame.readText()
									val name = Regex("""\"name\"\s*:\s*\"(.*?)\"""").find(text)?.groupValues?.getOrNull(1) ?: "Гость"
									val msgText = Regex("""\"text\"\s*:\s*\"(.*?)\"""").find(text)?.groupValues?.getOrNull(1)
									val imageUrl = Regex("""\"imageUrl\"\s*:\s*\"(.*?)\"""").find(text)?.groupValues?.getOrNull(1)
									val msg = Message(id = nextMsgId.getAndIncrement(), name = name, text = msgText, imageUrl = imageUrl, ts = System.currentTimeMillis())
									synchronized(messages) { messages.add(msg) }
									val payload = Json.encodeToString(WsEnvelope(type = "newMessage", message = msg))
									sessions.forEach { s -> s.send(Frame.Text(payload)) }
								}
								else -> {}
							}
						}
					} finally { sessions.remove(this) }
				}
			}
		}.start(false)

		val url = getLocalIps().firstOrNull()?.let { "http://$it" } ?: "http://localhost:8080"
		val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
		nm.notify(NOTIF_ID, buildNotification("Сервер запущен: $url"))
	}

	private fun getLocalIps(): List<String> {
		return try {
			val result = mutableListOf<String>()
			val en = NetworkInterface.getNetworkInterfaces()
			while (en.hasMoreElements()) {
				val nif = en.nextElement()
				val ias = nif.inetAddresses
				while (ias.hasMoreElements()) {
					val a = ias.nextElement()
					val host = a.hostAddress ?: continue
					if (!a.isLoopbackAddress && host.indexOf(':') < 0) {
						val parts = host.split('.')
						val second = parts.getOrNull(1)?.toIntOrNull()
						val isPrivate = host.startsWith("192.168.") || host.startsWith("10.") ||
							(host.startsWith("172.") && second != null && second in 16..31)
						if (isPrivate) result.add("$host:8080")
					}
				}
			}
			if (result.isEmpty()) listOf("192.168.43.1:8080") else result
		} catch (_: Exception) { listOf("192.168.43.1:8080") }
	}

	private fun createNotificationChannel() {
		if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
			val channel = NotificationChannel(CHANNEL_ID, "LAN Chat Server", NotificationManager.IMPORTANCE_LOW)
			val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
			nm.createNotificationChannel(channel)
		}
	}

	private fun buildNotification(text: String): Notification =
		NotificationCompat.Builder(this, CHANNEL_ID)
			.setSmallIcon(android.R.drawable.stat_notify_sync)
			.setContentTitle("LAN Chat")
			.setContentText(text)
			.setOngoing(true)
			.build()

	companion object {
		private const val CHANNEL_ID = "lanchat_server"
		private const val NOTIF_ID = 1001
	}
}
