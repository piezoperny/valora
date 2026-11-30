package com.piezoperny.valora.domain

import com.piezoperny.valora.data.local.MonthlySnapshotEntity
import com.piezoperny.valora.data.local.TransactionEntity
import java.time.YearMonth
import kotlin.math.abs

data class TimelinePoint(
    val yearMonth: String,
    val netWorth: Double,
    val liquidity: Double,
    val stocks: Double,
    val income: Double,
    val expenses: Double, // positive magnitude
    val movingAvgExpenses12m: Double?,
    val projectedNoIncomeNw: Double? = null
)

data class CategoryBreakdownItem(
    val primaryCategory: String,
    val totalAmount: Double,
    val percentage: Float,
    val colorHex: String,
    val subcategories: List<SubcategoryBreakdownItem>
)

data class SubcategoryBreakdownItem(
    val secondaryCategory: String,
    val totalAmount: Double
)

data class NetWorthSummary(
    val currentNetWorth: Double,
    val liquidity: Double,
    val stocks: Double,
    val momChange: Double,
    val momChangePct: Double,
    val yoyChange: Double?,
    val yoyChangePct: Double?,
    val avgBurn18m: Double,
    val runwayMonths: Double?
)

object AnalyticsEngine {

    fun buildTimeline(
        snapshots: List<MonthlySnapshotEntity>,
        transactions: List<TransactionEntity>
    ): List<TimelinePoint> {
        val txByMonth = transactions.groupBy { it.date.take(7) }
        val sortedSnapshots = snapshots.sortedBy { it.yearMonth }

        // Merge months from snapshots and transactions
        val allMonths = (sortedSnapshots.map { it.yearMonth } + txByMonth.keys)
            .distinct()
            .sorted()

        if (allMonths.isEmpty()) return emptyList()

        val snapshotMap = sortedSnapshots.associateBy { it.yearMonth }
        val basePoints = mutableListOf<TimelinePoint>()
        var lastNw = 0.0
        var lastLiq = 0.0
        var lastStocks = 0.0

        for (ym in allMonths) {
            val snap = snapshotMap[ym]
            val txs = txByMonth[ym].orEmpty()
            val txIncome = txs.filter { it.amount > 0 }.sumOf { it.amount }
            val txExpenses = txs.filter { it.amount < 0 }.sumOf { abs(it.amount) }

            val income = if (snap != null && snap.totalIncome > 0.0 && txs.isEmpty()) snap.totalIncome else txIncome
            val expenses = if (snap != null && snap.totalExpenses > 0.0 && txs.isEmpty()) abs(snap.totalExpenses) else txExpenses

            val nw = snap?.totalNetWorth ?: lastNw
            val liq = snap?.totalLiquidity ?: lastLiq
            val stocks = snap?.totalStocks ?: lastStocks
            if (snap != null) {
                lastNw = nw
                lastLiq = liq
                lastStocks = stocks
            }

            basePoints.add(
                TimelinePoint(
                    yearMonth = ym,
                    netWorth = nw,
                    liquidity = liq,
                    stocks = stocks,
                    income = income,
                    expenses = expenses,
                    movingAvgExpenses12m = null
                )
            )
        }

        // Compute 12-month moving average expenses
        val withMovingAvg = basePoints.mapIndexed { index, point ->
            val ma12 = if (index >= 11) {
                basePoints.subList(index - 11, index + 1).map { it.expenses }.average()
            } else {
                null
            }
            point.copy(movingAvgExpenses12m = ma12)
        }.toMutableList()

        // Append 12-month no-income runway projection using 18-month average burn
        val nonZeroNwPoints = withMovingAvg.filter { it.netWorth > 0.0 }
        if (nonZeroNwPoints.isNotEmpty()) {
            val latest = nonZeroNwPoints.last()
            val burnWindow = withMovingAvg.takeLast(18).filter { it.expenses > 0.0 }
            val avgBurn = if (burnWindow.isNotEmpty()) burnWindow.map { it.expenses }.average() else 0.0
            if (avgBurn > 0.0) {
                var ym = runCatching { YearMonth.parse(latest.yearMonth) }.getOrNull()
                if (ym != null) {
                    var projected = latest.netWorth
                    for (step in 1..12) {
                        ym = ym!!.plusMonths(1)
                        projected = (projected - avgBurn).coerceAtLeast(0.0)
                        withMovingAvg.add(
                            TimelinePoint(
                                yearMonth = ym.toString(),
                                netWorth = latest.netWorth,
                                liquidity = 0.0,
                                stocks = 0.0,
                                income = 0.0,
                                expenses = avgBurn,
                                movingAvgExpenses12m = null,
                                projectedNoIncomeNw = projected
                            )
                        )
                    }
                }
            }
        }

        return withMovingAvg
    }

    fun computeNetWorthSummary(timeline: List<TimelinePoint>): NetWorthSummary {
        val actual = timeline.filter { it.projectedNoIncomeNw == null && it.netWorth > 0.0 }
        if (actual.isEmpty()) {
            return NetWorthSummary(
                currentNetWorth = 0.0,
                liquidity = 0.0,
                stocks = 0.0,
                momChange = 0.0,
                momChangePct = 0.0,
                yoyChange = null,
                yoyChangePct = null,
                avgBurn18m = 0.0,
                runwayMonths = null
            )
        }
        val latest = actual.last()
        val prev = actual.getOrNull(actual.lastIndex - 1)
        val momChange = if (prev != null) latest.netWorth - prev.netWorth else 0.0
        val momPct = if (prev != null && prev.netWorth != 0.0) (momChange / prev.netWorth) * 100.0 else 0.0

        val latestYm = runCatching { YearMonth.parse(latest.yearMonth) }.getOrNull()
        val yoyTarget = latestYm?.minusYears(1)?.toString()
        val yoyPoint = if (yoyTarget != null) actual.find { it.yearMonth == yoyTarget } else null
        val yoyChange = yoyPoint?.let { latest.netWorth - it.netWorth }
        val yoyPct = if (yoyPoint != null && yoyPoint.netWorth != 0.0 && yoyChange != null) {
            (yoyChange / yoyPoint.netWorth) * 100.0
        } else null

        val burnWindow = timeline.filter { it.projectedNoIncomeNw == null && it.expenses > 0.0 }.takeLast(18)
        val avgBurn18m = if (burnWindow.isNotEmpty()) burnWindow.map { it.expenses }.average() else 0.0
        val runwayMonths = if (avgBurn18m > 0.0) latest.netWorth / avgBurn18m else null

        return NetWorthSummary(
            currentNetWorth = latest.netWorth,
            liquidity = latest.liquidity,
            stocks = latest.stocks,
            momChange = momChange,
            momChangePct = momPct,
            yoyChange = yoyChange,
            yoyChangePct = yoyPct,
            avgBurn18m = avgBurn18m,
            runwayMonths = runwayMonths
        )
    }

    fun computeExpenseBreakdown(
        transactions: List<TransactionEntity>,
        yearPrefix: String, // e.g. "2026" or "2026-11" or "ALL"
        colorMap: Map<String, String>
    ): List<CategoryBreakdownItem> {
        val filtered = transactions.filter { tx ->
            tx.amount < 0 && when {
                yearPrefix == "ALL" -> true
                else -> tx.date.startsWith(yearPrefix)
            }
        }
        val grandTotal = filtered.sumOf { abs(it.amount) }
        if (grandTotal <= 0.0) return emptyList()

        return filtered
            .groupBy { it.primaryCategory.ifBlank { "miscellaneous" } }
            .map { (primary, items) ->
                val primaryTotal = items.sumOf { abs(it.amount) }
                val subs = items
                    .groupBy { it.secondaryCategory.ifBlank { primary } }
                    .map { (sec, subItems) ->
                        SubcategoryBreakdownItem(
                            secondaryCategory = sec,
                            totalAmount = subItems.sumOf { abs(it.amount) }
                        )
                    }
                    .sortedByDescending { it.totalAmount }

                CategoryBreakdownItem(
                    primaryCategory = primary,
                    totalAmount = primaryTotal,
                    percentage = ((primaryTotal / grandTotal) * 100.0).toFloat(),
                    colorHex = colorMap[primary.lowercase()] ?: "#9AA5B1",
                    subcategories = subs
                )
            }
            .sortedByDescending { it.totalAmount }
    }
}
