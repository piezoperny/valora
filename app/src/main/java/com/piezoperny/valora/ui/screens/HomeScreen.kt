package com.piezoperny.valora.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.EditCalendar
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.piezoperny.valora.domain.TimelinePoint
import com.piezoperny.valora.ui.FormatUtils
import com.piezoperny.valora.ui.ValoraUiState
import com.piezoperny.valora.ui.components.NetWorthScrubChart
import com.piezoperny.valora.ui.theme.CoralExpense
import com.piezoperny.valora.ui.theme.SageMint
import com.piezoperny.valora.ui.theme.SoftLavender

private enum class HomeChartRange(val label: String) {
    M6("6M"),
    Y1("1Y"),
    ALL("ALL"),
    RUNWAY("+1Y Runway")
}

@Composable
fun HomeScreen(
    state: ValoraUiState,
    onOpenCheckIn: () -> Unit,
    onRefreshPrices: () -> Unit,
    modifier: Modifier = Modifier
) {
    var range by remember { mutableStateOf(HomeChartRange.Y1) }
    var scrubbedPoint by remember { mutableStateOf<TimelinePoint?>(null) }

    val chartPoints = remember(state.timeline, range) {
        val actual = state.timeline.filter { it.projectedNoIncomeNw == null }
        when (range) {
            HomeChartRange.M6 -> actual.takeLast(6)
            HomeChartRange.Y1 -> actual.takeLast(12)
            HomeChartRange.ALL -> actual
            HomeChartRange.RUNWAY -> actual.takeLast(12) + state.timeline.filter { it.projectedNoIncomeNw != null }
        }
    }

    val summary = state.netWorthSummary
    val displayNw = scrubbedPoint?.let { it.projectedNoIncomeNw ?: it.netWorth } ?: summary.currentNetWorth
    val currency = state.currencySymbol

    val latestAccountBalances = remember(state.accountSnapshots, state.accounts) {
        val latestByAcc = state.accountSnapshots.groupBy { it.accountId }
            .mapValues { (_, list) -> list.maxByOrNull { it.yearMonth }?.balance ?: 0.0 }
        state.accounts.map { it to (latestByAcc[it.id] ?: 0.0) }
    }

    LazyColumn(
        modifier = modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 104.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        // Trade Republic-inspired Hero Net Worth Card
        item {
            Card(
                shape = MaterialTheme.shapes.large,
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
            ) {
                Column(modifier = Modifier.padding(20.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = scrubbedPoint?.let {
                                if (it.projectedNoIncomeNw != null) "Runway · ${it.yearMonth}" else it.yearMonth
                            } ?: "Net Worth",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        summary.yoyChangePct?.let { yoy ->
                            Surface(
                                shape = RoundedCornerShape(50),
                                color = if (yoy >= 0) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.errorContainer
                            ) {
                                Text(
                                    text = "YoY ${FormatUtils.formatPct(yoy)}",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = if (yoy >= 0) SageMint else CoralExpense,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                                )
                            }
                        }
                    }

                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = FormatUtils.formatMoney(displayNw, currency),
                        style = MaterialTheme.typography.displaySmall
                    )

                    Spacer(Modifier.height(4.dp))
                    val momColor = if (summary.momChange >= 0) SageMint else CoralExpense
                    Text(
                        text = "${FormatUtils.formatMoney(summary.momChange, currency, showPlus = true)} (${FormatUtils.formatPct(summary.momChangePct)}) vs last month",
                        style = MaterialTheme.typography.labelMedium,
                        color = momColor
                    )

                    Spacer(Modifier.height(14.dp))
                    NetWorthScrubChart(
                        points = chartPoints,
                        includeRunway = range == HomeChartRange.RUNWAY,
                        currency = currency,
                        onScrubPoint = { scrubbedPoint = it }
                    )

                    Spacer(Modifier.height(10.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        HomeChartRange.entries.forEach { option ->
                            FilterChip(
                                selected = range == option,
                                onClick = {
                                    range = option
                                    scrubbedPoint = null
                                },
                                label = { Text(option.label) }
                            )
                        }
                    }
                }
            }
        }

        // Stocks vs Liquidity Split + Monthly Check-In CTA
        item {
            val total = (summary.stocks + summary.liquidity).coerceAtLeast(1.0)
            val stocksRatio = (summary.stocks / total).toFloat().coerceIn(0f, 1f)

            Card(
                shape = MaterialTheme.shapes.medium,
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column {
                            Text("Stocks / ETFs", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(
                                FormatUtils.formatMoney(summary.stocks, currency),
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold
                            )
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text("Cash & Liquidity", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(
                                FormatUtils.formatMoney(summary.liquidity, currency),
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }

                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(10.dp)
                            .clip(RoundedCornerShape(50))
                            .background(SageMint.copy(alpha = 0.25f))
                    ) {
                        if (stocksRatio > 0f) {
                            Box(
                                modifier = Modifier
                                    .weight(stocksRatio.coerceAtLeast(0.01f))
                                    .height(10.dp)
                                    .background(SoftLavender)
                            )
                        }
                        if (1f - stocksRatio > 0f) {
                            Box(
                                modifier = Modifier
                                    .weight((1f - stocksRatio).coerceAtLeast(0.01f))
                                    .height(10.dp)
                                    .background(SageMint)
                            )
                        }
                    }

                    Button(
                        onClick = onOpenCheckIn,
                        shape = RoundedCornerShape(50),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Rounded.EditCalendar, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text("Monthly Check-In")
                    }
                }
            }
        }

        // ETF Holdings
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Stocks & ETFs", style = MaterialTheme.typography.titleLarge)
                IconButton(onClick = onRefreshPrices) {
                    Icon(Icons.Rounded.Refresh, contentDescription = "Refresh ETF Prices")
                }
            }
        }

        if (state.etfHoldings.isEmpty()) {
            item {
                Text(
                    "No ETF holdings yet — add them in Monthly Check-In or import mpnwt.xlsx in Vault.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        } else {
            items(state.etfHoldings, key = { "etf_${it.id}" }) { etf ->
                val value = etf.currentShares * etf.lastUnitPrice
                Card(
                    shape = MaterialTheme.shapes.small,
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column {
                            Text(etf.symbol, style = MaterialTheme.typography.titleMedium)
                            Text(
                                "${String.format("%.2f", etf.currentShares)} sh × ${FormatUtils.formatMoney(etf.lastUnitPrice, currency)}",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Text(
                            FormatUtils.formatMoney(value, currency),
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }
            }
        }

        // Cash Accounts
        item {
            Text("Cash & Liquidity", style = MaterialTheme.typography.titleLarge)
        }

        if (latestAccountBalances.isEmpty()) {
            item {
                Text(
                    "No accounts yet — add them in Monthly Check-In or import mpnwt.xlsx in Vault.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        } else {
            items(latestAccountBalances, key = { "acc_${it.first.id}" }) { (acc, bal) ->
                Card(
                    shape = MaterialTheme.shapes.small,
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(acc.name, style = MaterialTheme.typography.titleMedium)
                        Text(
                            FormatUtils.formatMoney(bal, currency),
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }
            }
        }
    }
}
