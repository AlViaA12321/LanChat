package com.lanchat.app.server

import android.util.Log
import java.net.NetworkInterface
import java.util.concurrent.atomic.AtomicInteger

class ChatServerService {
	private var running: Boolean = false
	private val messageIdCounter = AtomicInteger(1)

	fun startServer(onStarted: (Boolean) -> Unit) {
		try {
			running = true
			Log.i(TAG, "Stub chat server started (no Ktor)")
			onStarted(true)
		} catch (e: Exception) {
			Log.e(TAG, "Failed to start stub server", e)
			onStarted(false)
		}
	}

	fun stopServer() {
		running = false
		Log.i(TAG, "Stub chat server stopped")
	}

	fun isRunning(): Boolean = running

	fun guessLocalIps(port: Int = 8080): List<String> {
		return try {
			val ips = mutableListOf<String>()
			val interfaces = NetworkInterface.getNetworkInterfaces()
			while (interfaces.hasMoreElements()) {
				val ni = interfaces.nextElement()
				val addrs = ni.inetAddresses
				while (addrs.hasMoreElements()) {
					val a = addrs.nextElement()
					val host = a.hostAddress ?: continue
					if (!a.isLoopbackAddress && host.indexOf(':') < 0) {
						val ip = host
						val parts = ip.split('.')
						val second = parts.getOrNull(1)?.toIntOrNull()
						val isPrivate = ip.startsWith("192.168.") || ip.startsWith("10.") ||
							(ip.startsWith("172.") && second != null && second in 16..31)
						if (isPrivate) {
							ips.add("$ip:$port")
						}
					}
				}
			}
			if (ips.isEmpty()) listOf("192.168.43.1:$port", "192.168.42.1:$port", "192.168.1.1:$port") else ips
		} catch (e: Exception) {
			listOf("192.168.43.1:$port", "192.168.42.1:$port", "192.168.1.1:$port")
		}
	}

	companion object {
		private const val TAG = "ChatServerService"
	}
}
