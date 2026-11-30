package com.piezoperny.valora

import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.piezoperny.valora.ui.ValoraMainScreen
import com.piezoperny.valora.ui.ValoraViewModel
import com.piezoperny.valora.ui.theme.ValoraTheme

class MainActivity : FragmentActivity() {
    private val viewModel: ValoraViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        setContent {
            val state by viewModel.uiState.collectAsState()
            ValoraTheme(themeMode = state.themeMode) {
                ValoraMainScreen(
                    viewModel = viewModel,
                    onRequestBiometric = { showBiometricPrompt() }
                )
            }
        }
    }

    private fun showBiometricPrompt() {
        val manager = BiometricManager.from(this)
        val canAuth = manager.canAuthenticate(
            BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.BIOMETRIC_WEAK
        )
        if (canAuth != BiometricManager.BIOMETRIC_SUCCESS) return

        val executor = ContextCompat.getMainExecutor(this)
        val prompt = BiometricPrompt(
            this,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    viewModel.unlockWithBiometric()
                }
            }
        )
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle("Unlock Valora")
            .setSubtitle("Authenticate to access your financial vault")
            .setNegativeButtonText("Use PIN")
            .build()
        prompt.authenticate(info)
    }
}
