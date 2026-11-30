package com.piezoperny.valora.sync

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.piezoperny.valora.data.export.CsvExportFormatter
import com.piezoperny.valora.data.local.ValoraDatabase
import com.piezoperny.valora.data.preferences.VaultPreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.TimeUnit

sealed class DriveSyncResult {
    data class Success(val message: String, val syncedAtMs: Long) : DriveSyncResult()
    data class Conflict(val remoteModifiedMs: Long, val localModifiedMs: Long) : DriveSyncResult()
    data class NeedsAuthResolution(val pendingIntent: android.app.PendingIntent) : DriveSyncResult()
    data class Error(val message: String) : DriveSyncResult()
}

object DriveSyncManager {

    private val api = GoogleDriveApiClient()

    suspend fun pushToDrive(
        context: Context,
        accessToken: String,
        forceOverwrite: Boolean = false
    ): DriveSyncResult = withContext(Dispatchers.IO) {
        try {
            val prefs = VaultPreferences(context)
            val folderId = api.getOrCreateValoraFolder(accessToken)
            val remoteDb = api.findFileInParent(accessToken, GoogleDriveApiClient.DB_FILE_NAME, folderId)

            if (!forceOverwrite) {
                val state = SyncConflictDetector.evaluate(
                    remoteModifiedMs = remoteDb?.modifiedTimeMs,
                    lastSyncedMs = prefs.lastDriveSyncMs,
                    lastLocalMutationMs = prefs.lastLocalMutationMs
                )
                if (state == SyncResolutionState.CONFLICT) {
                    return@withContext DriveSyncResult.Conflict(
                        remoteModifiedMs = remoteDb?.modifiedTimeMs ?: 0L,
                        localModifiedMs = prefs.lastLocalMutationMs
                    )
                }
            }

            var syncedMs = System.currentTimeMillis()
            SqliteSafetyHelper.withCheckpointSnapshotFile(context) { snapshotFile ->
                val uploadedDb = api.uploadOrUpdateFile(
                    accessToken = accessToken,
                    folderId = folderId,
                    fileName = GoogleDriveApiClient.DB_FILE_NAME,
                    mimeType = "application/x-sqlite3",
                    file = snapshotFile,
                    existingFileId = remoteDb?.id
                )
                syncedMs = uploadedDb.modifiedTimeMs
            }

            // Mirror transactions.csv for Google Sheets
            val txs = ValoraDatabase.getInstance(context).valoraDao().getAllTransactions()
            val csvFile = File(context.cacheDir, "valora_transactions_mirror.csv")
            try {
                csvFile.writeText(CsvExportFormatter.formatTransactions(txs))
                val remoteCsv = api.findFileInParent(accessToken, GoogleDriveApiClient.CSV_FILE_NAME, folderId)
                api.uploadOrUpdateFile(
                    accessToken = accessToken,
                    folderId = folderId,
                    fileName = GoogleDriveApiClient.CSV_FILE_NAME,
                    mimeType = "text/csv",
                    file = csvFile,
                    existingFileId = remoteCsv?.id
                )
            } finally {
                csvFile.delete()
            }

            prefs.lastDriveSyncMs = syncedMs
            DriveSyncResult.Success("Pushed valora.db & transactions.csv to Drive", syncedMs)
        } catch (t: Throwable) {
            DriveSyncResult.Error(t.message ?: "Drive push failed")
        }
    }

    suspend fun pullFromDrive(
        context: Context,
        accessToken: String,
        forceOverwrite: Boolean = false
    ): DriveSyncResult = withContext(Dispatchers.IO) {
        try {
            val prefs = VaultPreferences(context)
            val folderId = api.getOrCreateValoraFolder(accessToken)
            val remoteDb = api.findFileInParent(accessToken, GoogleDriveApiClient.DB_FILE_NAME, folderId)
                ?: return@withContext DriveSyncResult.Error("No valora.db found in Drive Valora/ folder")

            if (!forceOverwrite) {
                val state = SyncConflictDetector.evaluate(
                    remoteModifiedMs = remoteDb.modifiedTimeMs,
                    lastSyncedMs = prefs.lastDriveSyncMs,
                    lastLocalMutationMs = prefs.lastLocalMutationMs
                )
                if (state == SyncResolutionState.CONFLICT) {
                    return@withContext DriveSyncResult.Conflict(
                        remoteModifiedMs = remoteDb.modifiedTimeMs,
                        localModifiedMs = prefs.lastLocalMutationMs
                    )
                }
            }

            val tempFile = File(context.cacheDir, "valora_drive_pull.db")
            try {
                api.downloadFile(accessToken, remoteDb.id, tempFile).getOrThrow()
                SqliteSafetyHelper.restoreDatabaseFromFile(context, tempFile).getOrThrow()
            } finally {
                tempFile.delete()
            }

            prefs.lastDriveSyncMs = remoteDb.modifiedTimeMs
            prefs.lastLocalMutationMs = remoteDb.modifiedTimeMs
            DriveSyncResult.Success("Pulled valora.db from Drive", remoteDb.modifiedTimeMs)
        } catch (t: Throwable) {
            DriveSyncResult.Error(t.message ?: "Drive pull failed")
        }
    }

    fun scheduleAutoPush(context: Context) {
        if (!VaultPreferences(context).isAutoPushEnabled) return
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()
        val req = OneTimeWorkRequestBuilder<DriveAutoPushWorker>()
            .setInitialDelay(15, TimeUnit.SECONDS)
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context)
            .enqueueUniqueWork("valora_drive_auto_push", ExistingWorkPolicy.REPLACE, req)
    }
}

class DriveAutoPushWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        if (!VaultPreferences(applicationContext).isAutoPushEnabled) return Result.success()
        return when (val auth = GoogleDriveAuthManager.requestDriveAccessToken(applicationContext)) {
            is DriveAuthOutcome.Authorized -> {
                when (DriveSyncManager.pushToDrive(applicationContext, auth.accessToken)) {
                    is DriveSyncResult.Success -> Result.success()
                    is DriveSyncResult.Conflict -> Result.success() // wait for user resolution
                    else -> Result.retry()
                }
            }
            is DriveAuthOutcome.NeedsResolution -> Result.success()
            is DriveAuthOutcome.Failed -> Result.retry()
        }
    }
}
