package com.lanchat.app

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.ViewModelProvider
import com.lanchat.app.databinding.ActivityMainBinding

class MainActivity : AppCompatActivity() {
	private lateinit var binding: ActivityMainBinding
	private lateinit var viewModel: MainViewModel

	private val notifPermissionLauncher =
		registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
			if (granted) {
				viewModel.startServer()
			} else {
				Toast.makeText(this, "Разрешение уведомлений отклонено", Toast.LENGTH_SHORT).show()
			}
		}

	override fun onCreate(savedInstanceState: Bundle?) {
		super.onCreate(savedInstanceState)
		binding = ActivityMainBinding.inflate(layoutInflater)
		setContentView(binding.root)

		viewModel = ViewModelProvider(this)[MainViewModel::class.java]

		setupUI()
		observeViewModel()
	}

	private fun setupUI() {
		binding.btnStartServer.setOnClickListener {
			if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
				notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
			} else {
				viewModel.startServer()
			}
		}

		binding.btnStopServer.setOnClickListener { viewModel.stopServer() }
		binding.btnHotspotSettings.setOnClickListener { openHotspotSettings() }
		binding.btnOpenChat.setOnClickListener {
			viewModel.serverUrl.value?.let { url -> openUrl(url) }
		}
	}

	private fun observeViewModel() {
		viewModel.isServerRunning.observe(this) { isRunning ->
			binding.btnStartServer.visibility = if (isRunning) View.GONE else View.VISIBLE
			binding.btnStopServer.visibility = if (isRunning) View.VISIBLE else View.GONE
			binding.serverStatus.text = if (isRunning) "Сервер запущен" else "Сервер остановлен"
		}
		viewModel.serverUrl.observe(this) { url ->
			binding.serverUrl.text = url ?: "Недоступно"
			binding.btnOpenChat.isEnabled = url != null
		}
		viewModel.localIps.observe(this) { ips ->
			binding.localIps.text = ips.joinToString("\n") { "• $it" }
		}
		viewModel.errorMessage.observe(this) { message ->
			message?.let { Toast.makeText(this, it, Toast.LENGTH_LONG).show() }
		}
	}

	private fun openHotspotSettings() {
		try {
			val intent = Intent(Settings.ACTION_WIFI_SETTINGS)
			startActivity(intent)
		} catch (e: Exception) {
			Toast.makeText(this, "Не удалось открыть настройки Wi-Fi", Toast.LENGTH_SHORT).show()
		}
	}

	private fun openUrl(url: String) {
		try {
			val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
			startActivity(intent)
		} catch (e: Exception) {
			Toast.makeText(this, "Не удалось открыть браузер", Toast.LENGTH_SHORT).show()
		}
	}

	override fun onDestroy() {
		super.onDestroy()
		viewModel.stopServer()
	}
}
