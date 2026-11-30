package com.piezoperny.valora.data.preferences

import android.content.Context
import android.util.Base64
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

enum class ThemeMode { SYSTEM, LIGHT, DARK }

class VaultPreferences(context: Context) {
    private val prefs = context.getSharedPreferences("valora_vault_prefs", Context.MODE_PRIVATE)

    var currencySymbol: String
        get() = prefs.getString("currency_symbol", "€") ?: "€"
        set(value) = prefs.edit().putString("currency_symbol", value).apply()

    var themeMode: ThemeMode
        get() = runCatching {
            ThemeMode.valueOf(prefs.getString("theme_mode", ThemeMode.SYSTEM.name) ?: ThemeMode.SYSTEM.name)
        }.getOrDefault(ThemeMode.SYSTEM)
        set(value) = prefs.edit().putString("theme_mode", value.name).apply()

    var isPinLockEnabled: Boolean
        get() = prefs.getBoolean("pin_lock_enabled", false)
        set(value) = prefs.edit().putBoolean("pin_lock_enabled", value).apply()

    var isBiometricEnabled: Boolean
        get() = prefs.getBoolean("biometric_enabled", false)
        set(value) = prefs.edit().putBoolean("biometric_enabled", value).apply()

    var isAutoPushEnabled: Boolean
        get() = prefs.getBoolean("drive_auto_push", false)
        set(value) = prefs.edit().putBoolean("drive_auto_push", value).apply()

    var driveAccountEmail: String?
        get() = prefs.getString("drive_account_email", null)
        set(value) = prefs.edit().putString("drive_account_email", value).apply()

    var lastDriveSyncMs: Long
        get() = prefs.getLong("last_drive_sync_ms", 0L)
        set(value) = prefs.edit().putLong("last_drive_sync_ms", value).apply()

    var lastLocalMutationMs: Long
        get() = prefs.getLong("last_local_mutation_ms", 0L)
        set(value) = prefs.edit().putLong("last_local_mutation_ms", value).apply()

    fun setPin(pin: String) {
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val hash = pbkdf2(pin, salt)
        prefs.edit()
            .putString("pin_salt", Base64.encodeToString(salt, Base64.NO_WRAP))
            .putString("pin_hash", Base64.encodeToString(hash, Base64.NO_WRAP))
            .putBoolean("pin_lock_enabled", true)
            .apply()
    }

    fun clearPin() {
        prefs.edit()
            .remove("pin_salt")
            .remove("pin_hash")
            .putBoolean("pin_lock_enabled", false)
            .putBoolean("biometric_enabled", false)
            .apply()
    }

    fun verifyPin(pin: String): Boolean {
        val saltB64 = prefs.getString("pin_salt", null) ?: return false
        val hashB64 = prefs.getString("pin_hash", null) ?: return false
        val salt = Base64.decode(saltB64, Base64.NO_WRAP)
        val expected = Base64.decode(hashB64, Base64.NO_WRAP)
        val actual = pbkdf2(pin, salt)
        return MessageDigest.isEqual(expected, actual)
    }

    fun markLocalMutation(timestampMs: Long = System.currentTimeMillis()) {
        lastLocalMutationMs = timestampMs
    }

    companion object {
        private fun pbkdf2(pin: String, salt: ByteArray): ByteArray {
            val spec = PBEKeySpec(pin.toCharArray(), salt, 65536, 256)
            val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
            return factory.generateSecret(spec).encoded
        }
    }
}
