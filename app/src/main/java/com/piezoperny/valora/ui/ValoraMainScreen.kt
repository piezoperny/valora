package com.piezoperny.valora.ui

import android.app.Activity
import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AccountBalanceWallet
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.DonutLarge
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.ReceiptLong
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.piezoperny.valora.data.local.AccountEntity
import com.piezoperny.valora.data.local.EtfHoldingEntity
import com.piezoperny.valora.data.local.TransactionEntity
import com.piezoperny.valora.sync.GoogleDriveAuthManager
import com.piezoperny.valora.ui.components.AddEditTransactionSheet
import com.piezoperny.valora.ui.components.ManageCategoriesDialog
import com.piezoperny.valora.ui.components.MonthlyCheckInSheet
import com.piezoperny.valora.ui.screens.HomeScreen
import com.piezoperny.valora.ui.screens.InsightsScreen
import com.piezoperny.valora.ui.screens.LedgerScreen
import com.piezoperny.valora.ui.screens.VaultLockScreen
import com.piezoperny.valora.ui.screens.VaultScreen

enum class ValoraTab(val label: String) {
    HOME("Home"),
    LEDGER("Ledger"),
    INSIGHTS("Insights"),
    VAULT("Vault")
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ValoraMainScreen(
    viewModel: ValoraViewModel,
    onRequestBiometric: () -> Unit
) {
    val context = LocalContext.current
    val state by viewModel.uiState.collectAsState()
    val isLocked by viewModel.isLocked.collectAsState()
    val statusMessage by viewModel.statusMessage.collectAsState()
    val drivePrompt by viewModel.drivePrompt.collectAsState()
    val isBusy by viewModel.isBusy.collectAsState()

    if (isLocked) {
        VaultLockScreen(
            isBiometricEnabled = state.isBiometricEnabled,
            onVerifyPin = { viewModel.unlockWithPin(it) },
            onRequestBiometric = onRequestBiometric
        )
        return
    }

    var currentTab by remember { mutableStateOf(ValoraTab.HOME) }
    var editingTransaction by remember { mutableStateOf<TransactionEntity?>(null) }
    var showAddSheet by remember { mutableStateOf(false) }
    var showCheckInSheet by remember { mutableStateOf(false) }
    var showCategoriesDialog by remember { mutableStateOf(false) }
    var pendingEncryptedPassphrase by remember { mutableStateOf<String?>(null) }

    val snackbarHostState = remember { SnackbarHostState() }
    LaunchedEffect(statusMessage) {
        statusMessage?.let {
            snackbarHostState.showSnackbar(it)
            viewModel.clearStatusMessage()
        }
    }

    // SAF Launchers
    val importExcelLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        uri?.let {
            context.contentResolver.openInputStream(it)?.use { stream ->
                viewModel.importMpnwtExcel(stream)
            }
        }
    }
    val exportDbLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/x-sqlite3")) { uri ->
        uri?.let {
            context.contentResolver.openOutputStream(it)?.use { stream ->
                viewModel.exportRawDb(stream)
            }
        }
    }
    val importDbLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        uri?.let {
            context.contentResolver.openInputStream(it)?.use { stream ->
                viewModel.importRawDb(stream)
            }
        }
    }
    val exportCsvLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/csv")) { uri ->
        uri?.let {
            context.contentResolver.openOutputStream(it)?.use { stream ->
                viewModel.exportCsv(stream)
            }
        }
    }
    val exportJsonLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        val pass = pendingEncryptedPassphrase
        if (uri != null && pass != null) {
            context.contentResolver.openOutputStream(uri)?.use { stream ->
                viewModel.exportEncryptedJson(stream, pass)
            }
        }
        pendingEncryptedPassphrase = null
    }

    // Drive OAuth resolution launcher
    var pendingIsPush by remember { mutableStateOf(true) }
    val driveAuthLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
        val activity = context as? Activity ?: return@rememberLauncherForActivityResult
        val token = GoogleDriveAuthManager.extractTokenFromResolutionResult(activity, result.resultCode, result.data)
        viewModel.onDriveResolutionToken(token, pendingIsPush)
    }

    LaunchedEffect(drivePrompt) {
        val prompt = drivePrompt
        if (prompt is DriveActionPrompt.AuthResolution) {
            pendingIsPush = prompt.isPush
            driveAuthLauncher.launch(IntentSenderRequest.Builder(prompt.pendingIntent.intentSender).build())
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Valora", style = MaterialTheme.typography.titleLarge) },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.background
                )
            )
        },
        snackbarHost = { SnackbarHost(snackbarHostState) },
        floatingActionButton = {
            if (currentTab == ValoraTab.HOME || currentTab == ValoraTab.LEDGER) {
                FloatingActionButton(
                    onClick = {
                        editingTransaction = null
                        showAddSheet = true
                    },
                    containerColor = MaterialTheme.colorScheme.primary,
                    contentColor = MaterialTheme.colorScheme.onPrimary
                ) {
                    Icon(Icons.Rounded.Add, contentDescription = "Log Transaction")
                }
            }
        },
        bottomBar = {
            NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                ValoraTab.entries.forEach { tab ->
                    val icon = when (tab) {
                        ValoraTab.HOME -> Icons.Rounded.AccountBalanceWallet
                        ValoraTab.LEDGER -> Icons.Rounded.ReceiptLong
                        ValoraTab.INSIGHTS -> Icons.Rounded.DonutLarge
                        ValoraTab.VAULT -> Icons.Rounded.Lock
                    }
                    NavigationBarItem(
                        selected = currentTab == tab,
                        onClick = { currentTab = tab },
                        icon = { Icon(icon, contentDescription = tab.label) },
                        label = { Text(tab.label) }
                    )
                }
            }
        }
    ) { innerPadding ->
        Box(modifier = Modifier.fillMaxSize().padding(innerPadding)) {
            if (isBusy) {
                LinearProgressIndicator(modifier = Modifier.padding(horizontal = 16.dp))
            }

            when (currentTab) {
                ValoraTab.HOME -> HomeScreen(
                    state = state,
                    onOpenCheckIn = { showCheckInSheet = true },
                    onRefreshPrices = { viewModel.refreshEtfPrices() }
                )
                ValoraTab.LEDGER -> LedgerScreen(
                    state = state,
                    onEditTransaction = { tx ->
                        editingTransaction = tx
                        showAddSheet = true
                    }
                )
                ValoraTab.INSIGHTS -> InsightsScreen(state = state)
                ValoraTab.VAULT -> VaultScreen(
                    state = state,
                    onPushDrive = { viewModel.pushToDrive() },
                    onPullDrive = { viewModel.pullFromDrive() },
                    onToggleAutoPush = { viewModel.setAutoPushEnabled(it) },
                    onImportExcel = {
                        importExcelLauncher.launch(arrayOf("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "*/*"))
                    },
                    onExportRawDb = { exportDbLauncher.launch("valora.db") },
                    onImportRawDb = { importDbLauncher.launch(arrayOf("*/*")) },
                    onExportCsv = { exportCsvLauncher.launch("transactions.csv") },
                    onExportEncryptedJson = { pass ->
                        pendingEncryptedPassphrase = pass
                        exportJsonLauncher.launch("valora-backup.aes256.json")
                    },
                    onSetPin = { viewModel.setPin(it) },
                    onDisablePin = { viewModel.disablePin() },
                    onToggleBiometric = { viewModel.setBiometricEnabled(it) },
                    onLockNow = { viewModel.lockNow() },
                    onSetCurrency = { viewModel.setCurrencySymbol(it) },
                    onSetThemeMode = { viewModel.setThemeMode(it) },
                    onOpenCategories = { showCategoriesDialog = true }
                )
            }
        }
    }

    if (showAddSheet) {
        AddEditTransactionSheet(
            existing = editingTransaction,
            categories = state.categories,
            currency = state.currencySymbol,
            onDismiss = { showAddSheet = false },
            onSave = { tx ->
                viewModel.saveTransaction(tx)
                showAddSheet = false
            },
            onDelete = { tx ->
                viewModel.deleteTransaction(tx)
                showAddSheet = false
            }
        )
    }

    if (showCheckInSheet) {
        MonthlyCheckInSheet(
            accounts = state.accounts,
            etfHoldings = state.etfHoldings,
            accountSnapshots = state.accountSnapshots,
            etfSnapshots = state.etfSnapshots,
            currency = state.currencySymbol,
            onDismiss = { showCheckInSheet = false },
            onAddAccount = { name -> viewModel.saveAccount(AccountEntity(name = name)) },
            onAddEtf = { sym, ticker -> viewModel.saveEtfHolding(EtfHoldingEntity(symbol = sym, ticker = ticker, name = sym)) },
            onSaveCheckIn = { ym, accMap, etfMap, notes ->
                viewModel.saveMonthlyCheckIn(ym, accMap, etfMap, notes)
                showCheckInSheet = false
            }
        )
    }

    if (showCategoriesDialog) {
        ManageCategoriesDialog(
            categories = state.categories,
            onAddCategory = { p, s, t -> viewModel.addCategory(p, s, t) },
            onArchiveCategory = { viewModel.archiveCategory(it) },
            onDismiss = { showCategoriesDialog = false }
        )
    }

    val conflict = drivePrompt as? DriveActionPrompt.SyncConflict
    if (conflict != null) {
        AlertDialog(
            onDismissRequest = { viewModel.dismissDrivePrompt() },
            title = { Text("Sync Conflict Detected") },
            text = {
                Text(
                    "Both your local valora.db (${FormatUtils.formatTimestamp(conflict.localModifiedMs)}) " +
                        "and Google Drive (${FormatUtils.formatTimestamp(conflict.remoteModifiedMs)}) changed since the last sync."
                )
            },
            confirmButton = {
                Button(onClick = {
                    viewModel.dismissDrivePrompt()
                    viewModel.pushToDrive(forceOverwrite = true)
                }) { Text("Overwrite Drive") }
            },
            dismissButton = {
                OutlinedButton(onClick = {
                    viewModel.dismissDrivePrompt()
                    viewModel.pullFromDrive(forceOverwrite = true)
                }) { Text("Pull from Drive") }
            }
        )
    }
}
