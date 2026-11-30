package com.piezoperny.valora.sync

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.Instant
import java.util.concurrent.TimeUnit

data class DriveFileMetadata(
    val id: String,
    val name: String,
    val modifiedTimeMs: Long
)

class GoogleDriveApiClient(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .build()
) {
    companion object {
        const val FOLDER_NAME = "Valora"
        const val DB_FILE_NAME = "valora.db"
        const val CSV_FILE_NAME = "transactions.csv"
        private const val FOLDER_MIME = "application/vnd.google-apps.folder"
    }

    suspend fun getOrCreateValoraFolder(accessToken: String): String = withContext(Dispatchers.IO) {
        val existing = findFileInParent(accessToken, FOLDER_NAME, parentId = "root", mimeType = FOLDER_MIME)
        if (existing != null) return@withContext existing.id

        val meta = JSONObject().apply {
            put("name", FOLDER_NAME)
            put("mimeType", FOLDER_MIME)
        }
        val req = Request.Builder()
            .url("https://www.googleapis.com/drive/v3/files?fields=id,name")
            .header("Authorization", "Bearer $accessToken")
            .post(meta.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
            .build()

        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) error("Failed to create Valora folder: HTTP ${resp.code}")
            val json = JSONObject(resp.body?.string() ?: error("Empty folder response"))
            json.getString("id")
        }
    }

    suspend fun findFileInParent(
        accessToken: String,
        name: String,
        parentId: String,
        mimeType: String? = null
    ): DriveFileMetadata? = withContext(Dispatchers.IO) {
        val qParts = mutableListOf(
            "name = '$name'",
            "'$parentId' in parents",
            "trashed = false"
        )
        if (mimeType != null) {
            qParts.add("mimeType = '$mimeType'")
        }
        val q = java.net.URLEncoder.encode(qParts.joinToString(" and "), "UTF-8")
        val url = "https://www.googleapis.com/drive/v3/files?q=$q&fields=files(id,name,modifiedTime)&spaces=drive"
        val req = Request.Builder()
            .url(url)
            .header("Authorization", "Bearer $accessToken")
            .get()
            .build()

        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) error("Drive query failed: HTTP ${resp.code}")
            val body = resp.body?.string() ?: return@withContext null
            val files = JSONObject(body).optJSONArray("files") ?: return@withContext null
            if (files.length() == 0) return@withContext null
            val first = files.getJSONObject(0)
            val modIso = first.optString("modifiedTime", "")
            val modMs = runCatching { Instant.parse(modIso).toEpochMilli() }.getOrDefault(0L)
            DriveFileMetadata(
                id = first.getString("id"),
                name = first.getString("name"),
                modifiedTimeMs = modMs
            )
        }
    }

    suspend fun uploadOrUpdateFile(
        accessToken: String,
        folderId: String,
        fileName: String,
        mimeType: String,
        file: File,
        existingFileId: String?
    ): DriveFileMetadata = withContext(Dispatchers.IO) {
        val metaJson = JSONObject().apply {
            put("name", fileName)
            if (existingFileId == null) {
                put("parents", JSONArray(listOf(folderId)))
            }
        }
        val multipart = MultipartBody.Builder()
            .setType(MultipartBody.FORM)
            .addPart(
                okhttp3.Headers.headersOf("Content-Type", "application/json; charset=UTF-8"),
                metaJson.toString().toRequestBody("application/json; charset=utf-8".toMediaType())
            )
            .addPart(
                okhttp3.Headers.headersOf("Content-Type", mimeType),
                file.asRequestBody(mimeType.toMediaType())
            )
            .build()

        val url = if (existingFileId != null) {
            "https://www.googleapis.com/upload/drive/v3/files/$existingFileId?uploadType=multipart&fields=id,name,modifiedTime"
        } else {
            "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime"
        }

        val reqBuilder = Request.Builder()
            .url(url)
            .header("Authorization", "Bearer $accessToken")
        val req = if (existingFileId != null) {
            reqBuilder.patch(multipart).build()
        } else {
            reqBuilder.post(multipart).build()
        }

        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) error("Drive upload failed for $fileName: HTTP ${resp.code}")
            val json = JSONObject(resp.body?.string() ?: error("Empty upload response"))
            val modMs = runCatching { Instant.parse(json.getString("modifiedTime")).toEpochMilli() }
                .getOrDefault(System.currentTimeMillis())
            DriveFileMetadata(
                id = json.getString("id"),
                name = json.getString("name"),
                modifiedTimeMs = modMs
            )
        }
    }

    suspend fun downloadFile(
        accessToken: String,
        fileId: String,
        targetFile: File
    ): Result<File> = withContext(Dispatchers.IO) {
        runCatching {
            val url = "https://www.googleapis.com/drive/v3/files/$fileId?alt=media"
            val req = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $accessToken")
                .get()
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) error("Drive download failed: HTTP ${resp.code}")
                val body = resp.body ?: error("Empty download body")
                targetFile.outputStream().use { out ->
                    body.byteStream().copyTo(out)
                }
            }
            targetFile
        }
    }
}
