package com.piezoperny.valora.sync

import android.app.Activity
import android.content.Context
import android.content.Intent
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

sealed class DriveAuthOutcome {
    data class Authorized(val accessToken: String) : DriveAuthOutcome()
    data class NeedsResolution(val pendingIntentSender: android.app.PendingIntent) : DriveAuthOutcome()
    data class Failed(val error: Throwable) : DriveAuthOutcome()
}

object GoogleDriveAuthManager {
    private const val DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file"

    suspend fun requestDriveAccessToken(context: Context): DriveAuthOutcome {
        val request = AuthorizationRequest.builder()
            .setRequestedScopes(listOf(Scope(DRIVE_FILE_SCOPE)))
            .build()

        return try {
            val result = suspendCancellableCoroutine<AuthorizationResult> { cont ->
                Identity.getAuthorizationClient(context)
                    .authorize(request)
                    .addOnSuccessListener { res -> cont.resume(res) }
                    .addOnFailureListener { err -> cont.resumeWithException(err) }
            }
            if (result.hasResolution()) {
                val pending = result.pendingIntent
                if (pending != null) {
                    DriveAuthOutcome.NeedsResolution(pending)
                } else {
                    DriveAuthOutcome.Failed(IllegalStateException("Missing resolution PendingIntent"))
                }
            } else {
                val token = result.accessToken
                if (!token.isNullOrBlank()) {
                    DriveAuthOutcome.Authorized(token)
                } else {
                    DriveAuthOutcome.Failed(IllegalStateException("Empty Google Drive access token"))
                }
            }
        } catch (t: Throwable) {
            DriveAuthOutcome.Failed(t)
        }
    }

    fun extractTokenFromResolutionResult(activity: Activity, resultCode: Int, data: Intent?): String? {
        if (resultCode != Activity.RESULT_OK || data == null) return null
        return runCatching {
            Identity.getAuthorizationClient(activity)
                .getAuthorizationResultFromIntent(data)
                .accessToken
        }.getOrNull()
    }
}
