package com.piezoperny.valora.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.piezoperny.valora.data.local.AccountEntity
import com.piezoperny.valora.data.local.AccountSnapshotEntity
import com.piezoperny.valora.data.local.CategoryEntity
import com.piezoperny.valora.data.local.EtfHoldingEntity
import com.piezoperny.valora.data.local.EtfSnapshotEntity
import com.piezoperny.valora.data.local.TransactionEntity
import com.piezoperny.valora.ui.FormatUtils
import java.time.LocalDate
import java.time.YearMonth
import kotlin.math.abs

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun AddEditTransactionSheet(
    existing: TransactionEntity?,
    categories: List<CategoryEntity>,
    currency: String,
    onDismiss: () -> Unit,
    onSave: (TransactionEntity) -> Unit,
    onDelete: ((TransactionEntity) -> Unit)? = null
) {
    var isDeposit by remember { mutableStateOf(existing?.type == "deposit") }
    var amountText by remember {
        mutableStateOf(existing?.let { abs(it.amount).toString() }.orEmpty())
    }
    var dateText by remember {
        mutableStateOf(existing?.date ?: LocalDate.now().toString())
    }
    var notes by remember { mutableStateOf(existing?.notes.orEmpty()) }

    val filteredCats = remember(categories, isDeposit) {
        val targetType = if (isDeposit) "income" else "expense"
        categories.filter { it.type == targetType }.ifEmpty { categories }
    }
    val primaryNames = remember(filteredCats) {
        filteredCats.map { it.primaryName }.distinct().sorted()
    }

    var selectedPrimary by remember(isDeposit, primaryNames) {
        mutableStateOf(
            existing?.primaryCategory?.takeIf { it in primaryNames }
                ?: primaryNames.firstOrNull()
                ?: "miscellaneous"
        )
    }
    val secondaryOptions = remember(filteredCats, selectedPrimary) {
        filteredCats.filter { it.primaryName == selectedPrimary }.map { it.secondaryName }.distinct()
    }
    var selectedSecondary by remember(selectedPrimary, secondaryOptions) {
        mutableStateOf(
            existing?.secondaryCategory?.takeIf { it in secondaryOptions }
                ?: secondaryOptions.firstOrNull()
                ?: ""
        )
    }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp)
                .padding(bottom = 28.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Text(
                text = if (existing == null) "Log Transaction" else "Edit Transaction",
                style = MaterialTheme.typography.titleLarge
            )

            SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
                SegmentedButton(
                    selected = !isDeposit,
                    onClick = { isDeposit = false },
                    shape = SegmentedButtonDefaults.itemShape(0, 2)
                ) { Text("Expense") }
                SegmentedButton(
                    selected = isDeposit,
                    onClick = { isDeposit = true },
                    shape = SegmentedButtonDefaults.itemShape(1, 2)
                ) { Text("Income") }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = amountText,
                    onValueChange = { amountText = it },
                    label = { Text("Amount ($currency)") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    singleLine = true,
                    modifier = Modifier.weight(1.2f)
                )
                OutlinedTextField(
                    value = dateText,
                    onValueChange = { dateText = it },
                    label = { Text("Date (YYYY-MM-DD)") },
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
            }

            Text(
                text = "Category",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                primaryNames.forEach { p ->
                    FilterChip(
                        selected = p == selectedPrimary,
                        onClick = { selectedPrimary = p },
                        label = { Text(p.replaceFirstChar { it.uppercase() }) }
                    )
                }
            }

            if (secondaryOptions.isNotEmpty()) {
                Text(
                    text = "Subcategory",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    secondaryOptions.forEach { sec ->
                        FilterChip(
                            selected = sec == selectedSecondary,
                            onClick = { selectedSecondary = sec },
                            label = { Text(sec.replaceFirstChar { it.uppercase() }) }
                        )
                    }
                }
            }

            OutlinedTextField(
                value = notes,
                onValueChange = { notes = it },
                label = { Text("Notes (optional)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                if (existing != null && onDelete != null) {
                    OutlinedButton(
                        onClick = { onDelete(existing) },
                        modifier = Modifier.weight(1f)
                    ) { Text("Delete") }
                }
                Button(
                    onClick = {
                        val rawAmount = amountText.replace(",", ".").toDoubleOrNull() ?: return@Button
                        val signed = if (isDeposit) abs(rawAmount) else -abs(rawAmount)
                        val matchedCat = filteredCats.find {
                            it.primaryName == selectedPrimary && it.secondaryName == selectedSecondary
                        }
                        onSave(
                            (existing ?: TransactionEntity(
                                date = dateText,
                                type = if (isDeposit) "deposit" else "withdrawal",
                                amount = signed,
                                primaryCategory = selectedPrimary
                            )).copy(
                                date = dateText.trim(),
                                type = if (isDeposit) "deposit" else "withdrawal",
                                amount = signed,
                                categoryId = matchedCat?.id,
                                primaryCategory = selectedPrimary,
                                secondaryCategory = selectedSecondary,
                                notes = notes.trim()
                            )
                        )
                    },
                    enabled = (amountText.replace(",", ".").toDoubleOrNull() ?: 0.0) > 0.0,
                    modifier = Modifier.weight(1.5f)
                ) {
                    Text(if (existing == null) "Save" else "Update")
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MonthlyCheckInSheet(
    accounts: List<AccountEntity>,
    etfHoldings: List<EtfHoldingEntity>,
    accountSnapshots: List<AccountSnapshotEntity>,
    etfSnapshots: List<EtfSnapshotEntity>,
    currency: String,
    onDismiss: () -> Unit,
    onAddAccount: (String) -> Unit,
    onAddEtf: (symbol: String, ticker: String) -> Unit,
    onSaveCheckIn: (
        yearMonth: String,
        accountBalances: Map<Long, Double>,
        etfValues: Map<Long, Triple<Double, Double, Double>>,
        notes: String
    ) -> Unit
) {
    var yearMonth by remember { mutableStateOf(YearMonth.now().toString()) }
    var notes by remember { mutableStateOf("") }
    var showAddAccount by remember { mutableStateOf(false) }
    var showAddEtf by remember { mutableStateOf(false) }

    val accInputs = remember(accounts, accountSnapshots, yearMonth) {
        mutableStateMapOf<Long, String>().apply {
            accounts.forEach { acc ->
                val monthSnap = accountSnapshots.find { it.accountId == acc.id && it.yearMonth == yearMonth }
                    ?: accountSnapshots.lastOrNull { it.accountId == acc.id }
                put(acc.id, monthSnap?.balance?.toString() ?: "0")
            }
        }
    }

    val etfSharesInputs = remember(etfHoldings, etfSnapshots, yearMonth) {
        mutableStateMapOf<Long, String>().apply {
            etfHoldings.forEach { etf ->
                val snap = etfSnapshots.find { it.holdingId == etf.id && it.yearMonth == yearMonth }
                put(etf.id, (snap?.shares ?: etf.currentShares).toString())
            }
        }
    }
    val etfPriceInputs = remember(etfHoldings, etfSnapshots, yearMonth) {
        mutableStateMapOf<Long, String>().apply {
            etfHoldings.forEach { etf ->
                val snap = etfSnapshots.find { it.holdingId == etf.id && it.yearMonth == yearMonth }
                put(etf.id, (snap?.unitPrice?.takeIf { it > 0 } ?: etf.lastUnitPrice).toString())
            }
        }
    }

    val liveLiquidity = accInputs.values.sumOf { it.replace(",", ".").toDoubleOrNull() ?: 0.0 }
    val liveStocks = etfHoldings.sumOf { etf ->
        val sh = etfSharesInputs[etf.id]?.replace(",", ".")?.toDoubleOrNull() ?: 0.0
        val pr = etfPriceInputs[etf.id]?.replace(",", ".")?.toDoubleOrNull() ?: 0.0
        sh * pr
    }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp)
                .padding(bottom = 28.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text("Monthly Net Worth Check-In", style = MaterialTheme.typography.titleLarge)
            OutlinedTextField(
                value = yearMonth,
                onValueChange = { yearMonth = it },
                label = { Text("Month (YYYY-MM)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            Text(
                text = "Preview: ${FormatUtils.formatMoney(liveLiquidity + liveStocks, currency)} " +
                    "(Cash ${FormatUtils.formatCompactMoney(liveLiquidity, currency)} · Stocks ${FormatUtils.formatCompactMoney(liveStocks, currency)})",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.primary,
                fontWeight = FontWeight.SemiBold
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text("Stocks / ETFs", style = MaterialTheme.typography.titleMedium)
                TextButton(onClick = { showAddEtf = true }) { Text("+ Add ETF") }
            }
            etfHoldings.forEach { etf ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutlinedTextField(
                        value = etfSharesInputs[etf.id].orEmpty(),
                        onValueChange = { etfSharesInputs[etf.id] = it },
                        label = { Text("${etf.symbol} shares") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        singleLine = true,
                        modifier = Modifier.weight(1f)
                    )
                    OutlinedTextField(
                        value = etfPriceInputs[etf.id].orEmpty(),
                        onValueChange = { etfPriceInputs[etf.id] = it },
                        label = { Text("Price ($currency)") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        singleLine = true,
                        modifier = Modifier.weight(1f)
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text("Cash & Accounts", style = MaterialTheme.typography.titleMedium)
                TextButton(onClick = { showAddAccount = true }) { Text("+ Add Account") }
            }
            accounts.forEach { acc ->
                OutlinedTextField(
                    value = accInputs[acc.id].orEmpty(),
                    onValueChange = { accInputs[acc.id] = it },
                    label = { Text("${acc.name} ($currency)") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            }

            OutlinedTextField(
                value = notes,
                onValueChange = { notes = it },
                label = { Text("Month note (optional)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            Button(
                onClick = {
                    val accMap = accounts.associate { acc ->
                        acc.id to (accInputs[acc.id]?.replace(",", ".")?.toDoubleOrNull() ?: 0.0)
                    }
                    val etfMap = etfHoldings.associate { etf ->
                        val sh = etfSharesInputs[etf.id]?.replace(",", ".")?.toDoubleOrNull() ?: 0.0
                        val pr = etfPriceInputs[etf.id]?.replace(",", ".")?.toDoubleOrNull() ?: 0.0
                        etf.id to Triple(sh, pr, sh * pr)
                    }
                    onSaveCheckIn(yearMonth.trim(), accMap, etfMap, notes.trim())
                },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Save $yearMonth Snapshot")
            }
        }
    }

    if (showAddAccount) {
        var accName by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showAddAccount = false },
            title = { Text("Add Cash Account") },
            text = {
                OutlinedTextField(
                    value = accName,
                    onValueChange = { accName = it },
                    label = { Text("e.g. ES - Trade Republic") },
                    singleLine = true
                )
            },
            confirmButton = {
                Button(onClick = {
                    if (accName.isNotBlank()) onAddAccount(accName.trim())
                    showAddAccount = false
                }) { Text("Add") }
            },
            dismissButton = {
                TextButton(onClick = { showAddAccount = false }) { Text("Cancel") }
            }
        )
    }

    if (showAddEtf) {
        var sym by remember { mutableStateOf("") }
        var ticker by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showAddEtf = false },
            title = { Text("Add ETF / Stock") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = sym,
                        onValueChange = { sym = it.uppercase() },
                        label = { Text("Symbol (e.g. SWRD)") },
                        singleLine = true
                    )
                    OutlinedTextField(
                        value = ticker,
                        onValueChange = { ticker = it.uppercase() },
                        label = { Text("Yahoo Ticker (e.g. SWRD.AS)") },
                        singleLine = true
                    )
                }
            },
            confirmButton = {
                Button(onClick = {
                    if (sym.isNotBlank()) {
                        onAddEtf(sym.trim(), ticker.trim().ifBlank { "${sym.trim()}.AS" })
                    }
                    showAddEtf = false
                }) { Text("Add") }
            },
            dismissButton = {
                TextButton(onClick = { showAddEtf = false }) { Text("Cancel") }
            }
        )
    }
}

@Composable
fun ManageCategoriesDialog(
    categories: List<CategoryEntity>,
    onAddCategory: (primary: String, secondary: String, type: String) -> Unit,
    onArchiveCategory: (Long) -> Unit,
    onDismiss: () -> Unit
) {
    var primary by remember { mutableStateOf("") }
    var secondary by remember { mutableStateOf("") }
    var type by remember { mutableStateOf("expense") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Manage Categories") },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(340.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = primary,
                    onValueChange = { primary = it },
                    label = { Text("Primary (e.g. food)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = secondary,
                    onValueChange = { secondary = it },
                    label = { Text("Secondary (e.g. groceries)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(
                        selected = type == "expense",
                        onClick = { type = "expense" },
                        label = { Text("Expense") }
                    )
                    FilterChip(
                        selected = type == "income",
                        onClick = { type = "income" },
                        label = { Text("Income") }
                    )
                    Spacer(Modifier.weight(1f))
                    Button(
                        onClick = {
                            if (primary.isNotBlank() && secondary.isNotBlank()) {
                                onAddCategory(primary, secondary, type)
                                primary = ""
                                secondary = ""
                            }
                        }
                    ) { Text("Add") }
                }

                categories.forEach { cat ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = "${cat.primaryName} / ${cat.secondaryName}",
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.weight(1f)
                        )
                        TextButton(onClick = { onArchiveCategory(cat.id) }) {
                            Text("Hide")
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("Done") }
        }
    )
}
