package com.piezoperny.valora.sync

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import com.piezoperny.valora.data.local.ValoraDatabase
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.InputStream
import java.io.OutputStream

object SqliteSafetyHelper {

    private val SQLITE_MAGIC = "SQLite format 3\u0000".toByteArray(Charsets.US_ASCII)
    private val REQUIRED_TABLES = setOf(
        "transactions",
        "accounts",
        "etf_holdings",
        "monthly_snapshots",
        "categories"
    )

    fun validateSqliteFile(file: File): Result<Unit> = runCatching {
        require(file.exists() && file.length() >= 100) { "File is missing or too small to be a SQLite database" }
        val header = ByteArray(16)
        file.inputStream().use { input ->
            val read = input.read(header)
            require(read == 16 && header.contentEquals(SQLITE_MAGIC)) {
                "Invalid SQLite file header"
            }
        }
        val db = SQLiteDatabase.openDatabase(file.absolutePath, null, SQLiteDatabase.OPEN_READWRITE)
        db.use { sqlite ->
            sqlite.rawQuery("PRAGMA quick_check", null).use { cursor ->
                require(cursor.moveToFirst() && cursor.getString(0).equals("ok", ignoreCase = true)) {
                    "SQLite integrity check failed"
                }
            }
            val foundTables = mutableSetOf<String>()
            sqlite.rawQuery("SELECT name FROM sqlite_master WHERE type='table'", null).use { cursor ->
                while (cursor.moveToNext()) {
                    foundTables.add(cursor.getString(0))
                }
            }
            val missing = REQUIRED_TABLES - foundTables
            require(missing.isEmpty()) {
                "Missing required Valora tables: ${missing.joinToString(", ")}"
            }
        }
    }

    suspend fun exportDatabaseCopy(context: Context, outputStream: OutputStream): Result<Unit> =
        withContext(Dispatchers.IO) {
            runCatching {
                ValoraDatabase.checkpointWal(context)
                val dbFile = context.getDatabasePath(ValoraDatabase.DB_NAME)
                require(dbFile.exists()) { "Database file does not exist yet" }
                dbFile.inputStream().use { input ->
                    input.copyTo(outputStream)
                }
                outputStream.flush()
            }
        }

    suspend fun withCheckpointSnapshotFile(
        context: Context,
        block: suspend (File) -> Unit
    ) = withContext(Dispatchers.IO) {
        ValoraDatabase.checkpointWal(context)
        val dbFile = context.getDatabasePath(ValoraDatabase.DB_NAME)
        val tempCopy = File(context.cacheDir, "valora_upload_snapshot.db")
        dbFile.copyTo(tempCopy, overwrite = true)
        try {
            block(tempCopy)
        } finally {
            tempCopy.delete()
        }
    }

    suspend fun restoreDatabaseFromStream(context: Context, inputStream: InputStream): Result<Unit> =
        withContext(Dispatchers.IO) {
            val tempIncoming = File(context.cacheDir, "valora_incoming_restore.db")
            tempIncoming.outputStream().use { out ->
                inputStream.copyTo(out)
            }
            try {
                restoreDatabaseFromFile(context, tempIncoming)
            } finally {
                tempIncoming.delete()
            }
        }

    suspend fun restoreDatabaseFromFile(context: Context, incomingFile: File): Result<Unit> =
        withContext(Dispatchers.IO) {
            runCatching {
                validateSqliteFile(incomingFile).getOrThrow()

                ValoraDatabase.checkpointWal(context)
                ValoraDatabase.closeForFileOperation()

                val dbFile = context.getDatabasePath(ValoraDatabase.DB_NAME)
                val walFile = File("${dbFile.absolutePath}-wal")
                val shmFile = File("${dbFile.absolutePath}-shm")
                val backupFile = File("${dbFile.absolutePath}.bak")

                if (dbFile.exists()) {
                    dbFile.copyTo(backupFile, overwrite = true)
                }

                try {
                    walFile.delete()
                    shmFile.delete()
                    incomingFile.copyTo(dbFile, overwrite = true)
                    // Reopen Room to verify
                    ValoraDatabase.getInstance(context).valoraDao().countCategories()
                    Unit
                } catch (e: Exception) {
                    if (backupFile.exists()) {
                        backupFile.copyTo(dbFile, overwrite = true)
                    }
                    ValoraDatabase.closeForFileOperation()
                    throw e
                }
            }
        }
}
