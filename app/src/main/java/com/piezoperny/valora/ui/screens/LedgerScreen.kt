package com.piezoperny.valora.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.piezoperny.valora.data.local.TransactionEntity
import com.piezoperny.valora.ui.FormatUtils
import com.piezoperny.valora.ui.ValoraUiState
import com.piezoperny.valora.ui.theme.CoralExpense
import com.piezoperny.valora.ui.theme.SageMint
import kotlin.math.abs

@Composable
fun LedgerScreen(
    state: ValoraUiState,
    onEditTransaction: (TransactionEntity) -> Unit,
    modifier: Modifier = Modifier
) {
    var searchQuery by remember { mutableStateOf("") }
    var selectedMonth by remember { mutableStateOf("ALL") }
    var selectedPrimary by remember { mutableStateOf("ALL") }

    val availableMonths = remember(state.transactions) {
        listOf("ALL") + state.transactions.map { it.date.take(7) }.distinct().sortedDescending()
    }
    val availableCategories = remember(state.transactions) {
        listOf("ALL") + state.transactions.map { it.primaryCategory }.distinct().sorted()
    }

    val filtered = remember(state.transactions, searchQuery, selectedMonth, selectedPrimary) {
        state.transactions.filter { tx ->
            (selectedMonth == "ALL" || tx.date.startsWith(selectedMonth)) &&
                (selectedPrimary == "ALL" || tx.primaryCategory.equals(selectedPrimary, ignoreCase = true)) &&
                (searchQuery.isBlank() ||
                    tx.notes.contains(searchQuery, ignoreCase = true) ||
                    tx.primaryCategory.contains(searchQuery, ignoreCase = true) ||
                    tx.secondaryCategory.contains(searchQuery, ignoreCase = true))
        }
    }

    val income = filtered.filter { it.amount > 0 }.sumOf { it.amount }
    val expenses = filtered.filter { it.amount < 0 }.sumOf { abs(it.amount) }
    val savingsRate = if (income > 0) ((income - expenses) / income) * 100.0 else 0.0
    val currency = state.currencySymbol

    LazyColumn(
        modifier = modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 104.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            OutlinedTextField(
                value = searchQuery,
                onValueChange = { searchQuery = it },
                leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                placeholder = { Text("Search notes or categories") },
                singleLine = true,
                shape = MaterialTheme.shapes.large,
                modifier = Modifier.fillMaxWidth()
            )
        }

        item {
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                availableMonths.take(16).forEach { m ->
                    FilterChip(
                        selected = selectedMonth == m,
                        onClick = { selectedMonth = m },
                        label = { Text(if (m == "ALL") "All Months" else m) }
                    )
                }
            }
        }

        item {
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                availableCategories.forEach { cat ->
                    FilterChip(
                        selected = selectedPrimary == cat,
                        onClick = { selectedPrimary = cat },
                        label = { Text(if (cat == "ALL") "All Categories" else cat.replaceFirstChar { it.uppercase() }) }
                    )
                }
            }
        }

        item {
            Card(
                shape = MaterialTheme.shapes.medium,
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column {
                        Text("Income", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(FormatUtils.formatCompactMoney(income, currency), style = MaterialTheme.typography.titleMedium, color = SageMint)
                    }
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("Expenses", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(FormatUtils.formatCompactMoney(expenses, currency), style = MaterialTheme.typography.titleMedium, color = CoralExpense)
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text("Saved", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(FormatUtils.formatPct(savingsRate, showPlus = false), style = MaterialTheme.typography.titleMedium)
                    }
                }
            }
        }

        items(filtered, key = { it.id }) { tx ->
            Card(
                shape = MaterialTheme.shapes.small,
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { onEditTransaction(tx) }
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                        val catTitle = listOf(tx.primaryCategory, tx.secondaryCategory)
                            .filter { it.isNotBlank() }
                            .joinToString(" · ") { it.replaceFirstChar { c -> c.uppercase() } }
                        Text(catTitle, style = MaterialTheme.typography.titleMedium)
                        val sub = listOf(tx.date, tx.notes).filter { it.isNotBlank() }.joinToString(" — ")
                        Text(
                            text = sub,
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Text(
                        text = FormatUtils.formatMoney(tx.amount, currency, showPlus = true),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = if (tx.amount >= 0) SageMint else CoralExpense
                    )
                }
            }
        }
    }
}
