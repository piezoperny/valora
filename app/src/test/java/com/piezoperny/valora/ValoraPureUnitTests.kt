package com.piezoperny.valora

import com.piezoperny.valora.data.export.CsvExportFormatter
import com.piezoperny.valora.data.local.MonthlySnapshotEntity
import com.piezoperny.valora.data.local.TransactionEntity
import com.piezoperny.valora.domain.AnalyticsEngine
import com.piezoperny.valora.security.Aes256CryptoManager
import com.piezoperny.valora.sync.SyncConflictDetector
import com.piezoperny.valora.sync.SyncResolutionState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ValoraPureUnitTests {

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
    fun `analytics engine expense breakdown groups primary and secondary`() {
        val txs = listOf(
            TransactionEntity(id = 1, date = "2026-11-01", type = "withdrawal", amount = -50.0, primaryCategory = "food", secondaryCategory = "groceries"),
            TransactionEntity(id = 2, date = "2026-11-05", type = "withdrawal", amount = -30.0, primaryCategory = "dining out", secondaryCategory = "dining out"),
            TransactionEntity(id = 3, date = "2026-11-10", type = "withdrawal", amount = -20.0, primaryCategory = "food", secondaryCategory = "groceries"),
            TransactionEntity(id = 4, date = "2026-11-15", type = "deposit", amount = 1500.0, primaryCategory = "income", secondaryCategory = "salary")
        )
        val breakdown = AnalyticsEngine.computeExpenseBreakdown(txs, "2026-11", mapOf("food" to "#6BCB77"))
        assertEquals(2, breakdown.size)
        assertEquals("food", breakdown[0].primaryCategory)
        assertEquals(70.0, breakdown[0].totalAmount, 0.01)
        assertEquals(70f, breakdown[0].percentage, 0.01f)
    }
}
