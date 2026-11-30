package com.piezoperny.valora

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.piezoperny.valora.data.export.CsvExportFormatter
import com.piezoperny.valora.data.importer.ExcelMpnwtImporter
import com.piezoperny.valora.data.local.MonthlySnapshotEntity
import com.piezoperny.valora.data.local.TransactionEntity
import com.piezoperny.valora.data.local.ValoraDatabase
import com.piezoperny.valora.domain.AnalyticsEngine
import com.piezoperny.valora.security.Aes256CryptoManager
import com.piezoperny.valora.sync.SqliteSafetyHelper
import com.piezoperny.valora.sync.SyncConflictDetector
import com.piezoperny.valora.sync.SyncResolutionState
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ValoraUnitTests {

    @Test
    fun `csv export neutralizes spreadsheet formula prefixes`() {
        val txs = listOf(
            TransactionEntity(
                id = 1,
                date = "2026-11-30",
                type = "withdrawal",
                amount = -12.50,
                primaryCategory = "food",
                secondaryCategory = "groceries",
                notes = "=SUM(A1:A5)"
            ),
            TransactionEntity(
                id = 2,
                date = "2026-11-29",
                type = "deposit",
                amount = 100.0,
                primaryCategory = "income",
                secondaryCategory = "salary",
                notes = "+bonus"
            )
        )
        val csv = CsvExportFormatter.formatTransactions(txs)
        assertTrue(csv.contains("\"'=SUM(A1:A5)\""))
        assertTrue(csv.contains("\"'+bonus\""))
    }

    @Test
    fun `aes256 json encrypt and decrypt roundtrip`() {
        val payload = """{"net_worth":33980.25,"currency":"EUR"}"""
        val encrypted = Aes256CryptoManager.encryptJsonWithPassphrase(payload, "correct-horse-battery")
        val decrypted = Aes256CryptoManager.decryptJsonWithPassphrase(encrypted, "correct-horse-battery")
        assertEquals(payload, decrypted)
    }

    @Test
    fun `sync conflict detector handles all four states`() {
        assertEquals(
            SyncResolutionState.UP_TO_DATE,
            SyncConflictDetector.evaluate(remoteModifiedMs = 10_000L, lastSyncedMs = 10_000L, lastLocalMutationMs = 10_000L)
        )
        assertEquals(
            SyncResolutionState.PUSH_RECOMMENDED,
            SyncConflictDetector.evaluate(remoteModifiedMs = 10_000L, lastSyncedMs = 10_000L, lastLocalMutationMs = 20_000L)
        )
        assertEquals(
            SyncResolutionState.PULL_RECOMMENDED,
            SyncConflictDetector.evaluate(remoteModifiedMs = 20_000L, lastSyncedMs = 10_000L, lastLocalMutationMs = 10_000L)
        )
        assertEquals(
            SyncResolutionState.CONFLICT,
            SyncConflictDetector.evaluate(remoteModifiedMs = 20_000L, lastSyncedMs = 10_000L, lastLocalMutationMs = 25_000L)
        )
    }

    @Test
    fun `analytics engine computes 12m moving average and 1y runway`() {
        val snaps = (1..14).map { idx ->
            val ym = String.format("2025-%02d", ((idx - 1) % 12) + 1).let {
                if (idx > 12) String.format("2026-%02d", idx - 12) else it
            }
            MonthlySnapshotEntity(
                yearMonth = ym,
                totalLiquidity = 10000.0,
                totalStocks = 2000.0,
                totalNetWorth = 12000.0,
                totalIncome = 2000.0,
                totalExpenses = 1000.0
            )
        }
        val timeline = AnalyticsEngine.buildTimeline(snaps, emptyList())
        val actual = timeline.filter { it.projectedNoIncomeNw == null }
        val projected = timeline.filter { it.projectedNoIncomeNw != null }

        assertEquals(14, actual.size)
        assertEquals(1000.0, actual.last().movingAvgExpenses12m!!, 0.01)
        assertEquals(12, projected.size)
        assertEquals(0.0, projected.last().projectedNoIncomeNw!!, 0.01)

        val summary = AnalyticsEngine.computeNetWorthSummary(timeline)
        assertEquals(12.0, summary.runwayMonths!!, 0.01)
    }

    @Test
    fun `wal safe export and corrupt restore rollback`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val db = ValoraDatabase.getInstance(context)
        db.valoraDao().insertTransaction(
            TransactionEntity(
                date = "2026-11-30",
                type = "withdrawal",
                amount = -42.0,
                primaryCategory = "food",
                secondaryCategory = "groceries",
                notes = "test_item"
            )
        )

        val out = ByteArrayOutputStream()
        val exportRes = SqliteSafetyHelper.exportDatabaseCopy(context, out)
        if (exportRes.isFailure) System.err.println("EXPORT_ERR: " + exportRes.exceptionOrNull()?.stackTraceToString())
        assertTrue(exportRes.isSuccess)
        val exportedBytes = out.toByteArray()
        assertTrue("exportedBytes=${exportedBytes.size}", exportedBytes.size > 100)

        // Corrupt restore should fail and keep existing data intact
        val corruptRes = SqliteSafetyHelper.restoreDatabaseFromStream(
            context,
            ByteArrayInputStream("not a sqlite file".toByteArray())
        )
        assertTrue("corruptRes should fail", corruptRes.isFailure)

        val txsAfterCorrupt = ValoraDatabase.getInstance(context).valoraDao().getAllTransactions()
        assertTrue("txsAfterCorrupt=${txsAfterCorrupt.size}", txsAfterCorrupt.any { it.notes == "test_item" })

        // Valid restore succeeds
        val validRes = SqliteSafetyHelper.restoreDatabaseFromStream(
            context,
            ByteArrayInputStream(exportedBytes)
        )
        if (validRes.isFailure) System.err.println("VALID_ERR: " + validRes.exceptionOrNull()?.stackTraceToString())
        assertTrue(validRes.isSuccess)
    }

    @Test
    fun `mpnwt xlsx importer parses real workbook if present`() {
        val sampleFile = File("/home/antigravity/mpnwt.xlsx")
        if (!sampleFile.exists()) return
        val parsed = sampleFile.inputStream().use { ExcelMpnwtImporter.parse(it) }
        assertTrue(parsed.categories.isNotEmpty())
        assertTrue(parsed.transactions.isNotEmpty())
        assertTrue(parsed.monthlySnapshots.isNotEmpty())
        assertTrue(parsed.accounts.isNotEmpty())
        assertNotNull(parsed.etfHoldings.find { it.symbol == "SWRD" })
    }
}
