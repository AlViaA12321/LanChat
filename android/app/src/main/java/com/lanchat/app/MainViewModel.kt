package com.lanchat.app

import android.app.Application
import android.content.Intent
import android.os.Build
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.LiveData
import androidx.lifecycle.MutableLiveData
import com.lanchat.app.server.HttpServerService
import java.net.NetworkInterface

class MainViewModel(application: Application) : AndroidViewModel(application) {
	private val _isServerRunning = MutableLiveData(false)
	val isServerRunning: LiveData<Boolean> = _isServerRunning

	private val _serverUrl = MutableLiveData<String?>()
	val serverUrl: LiveData<String?> = _serverUrl

	private val _localIps = MutableLiveData<List<String>>()
	val localIps: LiveData<List<String>> = _localIps

	private val _errorMessage = MutableLiveData<String?>()
	val errorMessage: LiveData<String?> = _errorMessage

	init {
		updateLocalIps()
	}

	fun startServer() {
		try {
			val ctx = getApplication<Application>()
			val intent = Intent(ctx, HttpServerService::class.java)
			if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
				ctx.startForegroundService(intent)
			} else {
				ctx.startService(intent)
			}
			_isServerRunning.postValue(true)
			_serverUrl.postValue(guessFirstUrl())
			updateLocalIps()
		} catch (e: Exception) {
			_errorMessage.postValue("Ошибка запуска: ${e.message}")
		}
	}

	fun stopServer() {
		try {
			val ctx = getApplication<Application>()
			ctx.stopService(Intent(ctx, HttpServerService::class.java))
		} catch (_: Exception) {}
		_isServerRunning.postValue(false)
		_serverUrl.postValue(null)
	}

	private fun updateLocalIps() {
		_localIps.postValue(findPrivateIps())
	}

	private fun guessFirstUrl(): String? = findPrivateIps().firstOrNull()?.let { "http://$it" }

	private fun findPrivateIps(): List<String> {
		val ips = mutableListOf<String>()
		try {
			val interfaces = NetworkInterface.getNetworkInterfaces()
			while (interfaces.hasMoreElements()) {
				val networkInterface = interfaces.nextElement()
				val addresses = networkInterface.inetAddresses
				while (addresses.hasMoreElements()) {
					val address = addresses.nextElement()
					val host = address.hostAddress ?: continue
					if (!address.isLoopbackAddress && host.indexOf(':') < 0) {
						val parts = host.split('.')
						val second = parts.getOrNull(1)?.toIntOrNull()
						val isPrivate = host.startsWith("192.168.") || host.startsWith("10.") ||
							(host.startsWith("172.") && second != null && second in 16..31)
						if (isPrivate) ips.add("$host:8080")
					}
				}
			}
		} catch (_: Exception) {}
		if (ips.isEmpty()) {
			ips.addAll(listOf("192.168.43.1:8080", "192.168.42.1:8080", "192.168.1.1:8080"))
		}
		return ips
	}
}
