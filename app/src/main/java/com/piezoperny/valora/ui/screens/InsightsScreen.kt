package com.piezoperny.valora.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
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
import com.piezoperny.valora.domain.AnalyticsEngine
import com.piezoperny.valora.ui.FormatUtils
import com.piezoperny.valora.ui.ValoraUiState
import com.piezoperny.valora.ui.components.CashflowBarChart
import com.piezoperny.valora.ui.components.CategoryDonutChart
import com.piezoperny.valora.ui.theme.AmberWarm
import com.piezoperny.valora.ui.theme.CoralExpense
import com.piezoperny.valora.ui.theme.SageMint
import com.piezoperny.valora.ui.theme.parseHexColor
import kotlin.math.roundToInt

@Composable
fun InsightsScreen(
    state: ValoraUiState,
    modifier: Modifier = Modifier
) {
    val yearsAndMonths = remember(state.transactions) {
        val years = state.transactions.map { it.date.take(4) }.distinct().sortedDescending()
        val months = state.transactions.map { it.date.take(7) }.distinct().sortedDescending()
        listOf("ALL") + years + months
    }
    var selectedPeriod by remember { mutableStateOf(yearsAndMonths.getOrElse(1) { "ALL" }) }
    var expandedPrimary by remember { mutableStateOf<String?>(null) }

    val colorMap = remember(state.categories) {
        state.categories.associate { it.primaryName.lowercase() to it.colorHex }
    }
    val breakdown = remember(state.transactions, selectedPeriod, colorMap) {
        AnalyticsEngine.computeExpenseBreakdown(state.transactions, selectedPeriod, colorMap)
    }

    val summary = state.netWorthSummary
    val currency = state.currencySymbol

    LazyColumn(
        modifier = modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 104.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        // 1-Year No-Income Runway & 18M Avg Burn Card
        item {
            Card(
                shape = MaterialTheme.shapes.large,
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
            ) {
                Column(
                    modifier = Modifier.padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        text = "Runway & Burn Rate (18M Avg)",
                        style = MaterialTheme.typography.titleMedium
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column {
                            Text("Avg Monthly Burn", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(
                                FormatUtils.formatMoney(summary.avgBurn18m, currency),
                                style = MaterialTheme.typography.titleLarge,
                                color = CoralExpense
                            )
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text("No-Income Runway", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(
                                text = summary.runwayMonths?.let { "${it.roundToInt()} months" } ?: "—",
                                style = MaterialTheme.typography.titleLarge,
                                color = SageMint
                            )
                        }
                    }
                    val projected1Y = state.timeline.lastOrNull { it.projectedNoIncomeNw != null }?.projectedNoIncomeNw
                    if (projected1Y != null) {
                        Text(
                            text = "Projected NW in 12M with €0 income: ${FormatUtils.formatMoney(projected1Y, currency)}",
                            style = MaterialTheme.typography.labelMedium,
                            color = AmberWarm
                        )
                    }
                }
            }
        }

        // Cashflow & 12M Moving Average
        item {
            Card(
                shape = MaterialTheme.shapes.large,
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
            ) {
                Column(modifier = Modifier.padding(18.dp)) {
                    Text("Monthly Cashflow & 12M Moving Avg", style = MaterialTheme.typography.titleMedium)
                    Text(
                        "Green = Income · Coral = Expenses · Amber = 12M Moving Avg",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.height(8.dp))
                    CashflowBarChart(points = state.timeline)
                }
            }
        }

        // Expenses Breakdown (Year or Month)
        item {
            Card(
                shape = MaterialTheme.shapes.large,
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
            ) {
                Column(modifier = Modifier.padding(18.dp)) {
                    Text("Expenses Breakdown", style = MaterialTheme.typography.titleLarge)
                    Spacer(Modifier.height(8.dp))
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        yearsAndMonths.take(18).forEach { period ->
                            FilterChip(
                                selected = selectedPeriod == period,
                                onClick = { selectedPeriod = period },
                                label = { Text(if (period == "ALL") "All Time" else period) }
                            )
                        }
                    }
                    CategoryDonutChart(items = breakdown, currency = currency)
                }
            }
        }

        items(breakdown, key = { it.primaryCategory }) { item ->
            val isExpanded = expandedPrimary == item.primaryCategory
            val catColor = parseHexColor(item.colorHex)
            Card(
                shape = MaterialTheme.shapes.small,
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable {
                        expandedPrimary = if (isExpanded) null else item.primaryCategory
                    }
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                modifier = Modifier
                                    .size(12.dp)
                                    .clip(CircleShape)
                                    .background(catColor)
                            )
                            Spacer(Modifier.width(10.dp))
                            Text(
                                item.primaryCategory.replaceFirstChar { it.uppercase() },
                                style = MaterialTheme.typography.titleMedium
                            )
                        }
                        Text(
                            "${FormatUtils.formatMoney(item.totalAmount, currency)} (${String.format("%.1f", item.percentage)}%)",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold
                        )
                    }

                    LinearProgressIndicator(
                        progress = { (item.percentage / 100f).coerceIn(0f, 1f) },
                        color = catColor,
                        trackColor = MaterialTheme.colorScheme.surfaceVariant,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(6.dp)
                            .clip(RoundedCornerShape(50))
                    )

                    AnimatedVisibility(visible = isExpanded) {
                        Column(
                            modifier = Modifier.padding(top = 4.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            item.subcategories.forEach { sub ->
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text(
                                        "· ${sub.secondaryCategory}",
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                    Text(
                                        FormatUtils.formatMoney(sub.totalAmount, currency),
                                        style = MaterialTheme.typography.bodyMedium
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
