package com.piezoperny.valora.ui

import android.app.Application
import android.app.PendingIntent
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.piezoperny.valora.data.export.CsvExportFormatter
import com.piezoperny.valora.data.local.AccountEntity
import com.piezoperny.valora.data.local.AccountSnapshotEntity
import com.piezoperny.valora.data.local.CategoryEntity
import com.piezoperny.valora.data.local.EtfHoldingEntity
import com.piezoperny.valora.data.local.EtfSnapshotEntity
import com.piezoperny.valora.data.local.MonthlySnapshotEntity
import com.piezoperny.valora.data.local.TransactionEntity
import com.piezoperny.valora.data.preferences.ThemeMode
import com.piezoperny.valora.data.preferences.VaultPreferences
import com.piezoperny.valora.data.repository.ValoraRepository
import com.piezoperny.valora.domain.AnalyticsEngine
import com.piezoperny.valora.domain.NetWorthSummary
import com.piezoperny.valora.domain.TimelinePoint
import com.piezoperny.valora.security.Aes256CryptoManager
import com.piezoperny.valora.sync.DriveAuthOutcome
import com.piezoperny.valora.sync.DriveSyncManager
import com.piezoperny.valora.sync.DriveSyncResult
import com.piezoperny.valora.sync.GoogleDriveAuthManager
import com.piezoperny.valora.sync.SqliteSafetyHelper
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.io.InputStream
import java.io.OutputStream

data class ValoraUiState(
    val categories: List<CategoryEntity> = emptyList(),
    val transactions: List<TransactionEntity> = emptyList(),
    val accounts: List<AccountEntity> = emptyList(),
    val etfHoldings: List<EtfHoldingEntity> = emptyList(),
    val monthlySnapshots: List<MonthlySnapshotEntity> = emptyList(),
    val accountSnapshots: List<AccountSnapshotEntity> = emptyList(),
    val etfSnapshots: List<EtfSnapshotEntity> = emptyList(),
    val timeline: List<TimelinePoint> = emptyList(),
    val netWorthSummary: NetWorthSummary = AnalyticsEngine.computeNetWorthSummary(emptyList()),
    val currencySymbol: String = "€",
    val themeMode: ThemeMode = ThemeMode.SYSTEM,
    val isPinEnabled: Boolean = false,
    val isBiometricEnabled: Boolean = false,
    val isAutoPushEnabled: Boolean = false,
    val lastDriveSyncMs: Long = 0L
)

sealed class DriveActionPrompt {
    data class AuthResolution(val pendingIntent: PendingIntent, val isPush: Boolean) : DriveActionPrompt()
    data class SyncConflict(val remoteModifiedMs: Long, val localModifiedMs: Long, val isPushAttempt: Boolean) : DriveActionPrompt()
}

class ValoraViewModel(application: Application) : AndroidViewModel(application) {
    private val repo = ValoraRepository(application)
    val prefs = VaultPreferences(application)

    private val _currency = MutableStateFlow(prefs.currencySymbol)
    private val _themeMode = MutableStateFlow(prefs.themeMode)
    private val _pinEnabled = MutableStateFlow(prefs.isPinLockEnabled)
    private val _biometricEnabled = MutableStateFlow(prefs.isBiometricEnabled)
    private val _autoPush = MutableStateFlow(prefs.isAutoPushEnabled)
    private val _lastSyncMs = MutableStateFlow(prefs.lastDriveSyncMs)

    private val _isLocked = MutableStateFlow(prefs.isPinLockEnabled)
    val isLocked: StateFlow<Boolean> = _isLocked

    private val _statusMessage = MutableStateFlow<String?>(null)
    val statusMessage: StateFlow<String?> = _statusMessage

    private val _drivePrompt = MutableStateFlow<DriveActionPrompt?>(null)
    val drivePrompt: StateFlow<DriveActionPrompt?> = _drivePrompt

    private val _isBusy = MutableStateFlow(false)
    val isBusy: StateFlow<Boolean> = _isBusy

    private var cachedAccessToken: String? = null

    val uiState: StateFlow<ValoraUiState> = combine(
        repo.observeCategories(),
        repo.observeTransactions(),
        repo.observeAccounts(),
        repo.observeEtfHoldings(),
        repo.observeMonthlySnapshots(),
        repo.observeAccountSnapshots(),
        repo.observeEtfSnapshots(),
        _currency,
        _themeMode,
        _pinEnabled,
        _biometricEnabled,
        _autoPush,
        _lastSyncMs
    ) { values ->
        @Suppress("UNCHECKED_CAST")
        val cats = values[0] as List<CategoryEntity>
        @Suppress("UNCHECKED_CAST")
        val txs = values[1] as List<TransactionEntity>
        @Suppress("UNCHECKED_CAST")
        val accs = values[2] as List<AccountEntity>
        @Suppress("UNCHECKED_CAST")
        val etfs = values[3] as List<EtfHoldingEntity>
        @Suppress("UNCHECKED_CAST")
        val snaps = values[4] as List<MonthlySnapshotEntity>
        @Suppress("UNCHECKED_CAST")
        val accSnaps = values[5] as List<AccountSnapshotEntity>
        @Suppress("UNCHECKED_CAST")
        val etfSnaps = values[6] as List<EtfSnapshotEntity>

        val timeline = AnalyticsEngine.buildTimeline(snaps, txs)
        val summary = AnalyticsEngine.computeNetWorthSummary(timeline)

        ValoraUiState(
            categories = cats,
            transactions = txs,
            accounts = accs,
            etfHoldings = etfs,
            monthlySnapshots = snaps,
            accountSnapshots = accSnaps,
            etfSnapshots = etfSnaps,
            timeline = timeline,
            netWorthSummary = summary,
            currencySymbol = values[7] as String,
            themeMode = values[8] as ThemeMode,
            isPinEnabled = values[9] as Boolean,
            isBiometricEnabled = values[10] as Boolean,
            isAutoPushEnabled = values[11] as Boolean,
            lastDriveSyncMs = values[12] as Long
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), ValoraUiState())

    fun clearStatusMessage() {
        _statusMessage.value = null
    }

    fun dismissDrivePrompt() {
        _drivePrompt.value = null
    }

    fun unlockWithPin(pin: String): Boolean {
        val ok = prefs.verifyPin(pin)
        if (ok) _isLocked.value = false
        return ok
    }

    fun unlockWithBiometric() {
        _isLocked.value = false
    }

    fun lockNow() {
        if (prefs.isPinLockEnabled) _isLocked.value = true
    }

    fun setPin(pin: String) {
        prefs.setPin(pin)
        _pinEnabled.value = true
        _statusMessage.value = "Vault PIN enabled"
    }

    fun disablePin() {
        prefs.clearPin()
        _pinEnabled.value = false
        _biometricEnabled.value = false
        _isLocked.value = false
        _statusMessage.value = "Vault PIN disabled"
    }

    fun setBiometricEnabled(enabled: Boolean) {
        prefs.isBiometricEnabled = enabled
        _biometricEnabled.value = enabled
    }

    fun setCurrencySymbol(symbol: String) {
        prefs.currencySymbol = symbol
        _currency.value = symbol
    }

    fun setThemeMode(mode: ThemeMode) {
        prefs.themeMode = mode
        _themeMode.value = mode
    }

    fun setAutoPushEnabled(enabled: Boolean) {
        prefs.isAutoPushEnabled = enabled
        _autoPush.value = enabled
        if (enabled) {
            DriveSyncManager.scheduleAutoPush(getApplication())
        }
    }

    fun saveTransaction(tx: TransactionEntity) {
        viewModelScope.launch {
            repo.saveTransaction(tx)
        }
    }

    fun deleteTransaction(tx: TransactionEntity) {
        viewModelScope.launch {
            repo.deleteTransaction(tx)
        }
    }

    fun addCategory(primary: String, secondary: String, type: String) {
        viewModelScope.launch {
            repo.addCategory(primary, secondary, type)
            _statusMessage.value = "Added $primary / $secondary"
        }
    }

    fun archiveCategory(id: Long) {
        viewModelScope.launch {
            repo.archiveCategory(id)
        }
    }

    fun saveAccount(account: AccountEntity) {
        viewModelScope.launch {
            repo.saveAccount(account)
        }
    }

    fun saveEtfHolding(holding: EtfHoldingEntity) {
        viewModelScope.launch {
            repo.saveEtfHolding(holding)
        }
    }

    fun saveMonthlyCheckIn(
        yearMonth: String,
        accountBalances: Map<Long, Double>,
        etfValues: Map<Long, Triple<Double, Double, Double>>,
        notes: String = ""
    ) {
        viewModelScope.launch {
            _isBusy.value = true
            repo.saveMonthlyCheckIn(yearMonth, accountBalances, etfValues, notes)
            _isBusy.value = false
            _statusMessage.value = "Saved $yearMonth snapshot"
        }
    }

    fun refreshEtfPrices() {
        viewModelScope.launch {
            _isBusy.value = true
            val res = repo.refreshAllEtfPrices()
            _isBusy.value = false
            _statusMessage.value = res.fold(
                onSuccess = { count -> if (count > 0) "Updated $count ETF prices" else "No ETFs updated (offline or empty)" },
                onFailure = { "Price refresh failed: ${it.message}" }
            )
        }
    }

    fun importMpnwtExcel(inputStream: InputStream) {
        viewModelScope.launch {
            _isBusy.value = true
            val res = repo.importMpnwtExcel(inputStream)
            _isBusy.value = false
            _statusMessage.value = res.fold(
                onSuccess = { it },
                onFailure = { "Excel import failed: ${it.message}" }
            )
        }
    }

    fun exportRawDb(outputStream: OutputStream) {
        viewModelScope.launch {
            _isBusy.value = true
            val res = SqliteSafetyHelper.exportDatabaseCopy(getApplication(), outputStream)
            _isBusy.value = false
            _statusMessage.value = res.fold(
                onSuccess = { "Exported valora.db" },
                onFailure = { "DB export failed: ${it.message}" }
            )
        }
    }

    fun importRawDb(inputStream: InputStream) {
        viewModelScope.launch {
            _isBusy.value = true
            val res = SqliteSafetyHelper.restoreDatabaseFromStream(getApplication(), inputStream)
            _isBusy.value = false
            _statusMessage.value = res.fold(
                onSuccess = { "Restored valora.db successfully" },
                onFailure = { "DB restore failed (rolled back): ${it.message}" }
            )
        }
    }

    fun exportCsv(outputStream: OutputStream) {
        viewModelScope.launch {
            _isBusy.value = true
            val res = runCatching {
                val txs = repo.getAllTransactionsSnapshot()
                outputStream.write(CsvExportFormatter.formatTransactions(txs).toByteArray())
                outputStream.flush()
            }
            _isBusy.value = false
            _statusMessage.value = res.fold(
                onSuccess = { "Exported transactions.csv" },
                onFailure = { "CSV export failed: ${it.message}" }
            )
        }
    }

    fun exportEncryptedJson(outputStream: OutputStream, passphrase: String) {
        viewModelScope.launch {
            _isBusy.value = true
            val res = runCatching {
                val plain = repo.exportAllAsJson()
                val encrypted = Aes256CryptoManager.encryptJsonWithPassphrase(plain, passphrase)
                outputStream.write(encrypted.toByteArray())
                outputStream.flush()
            }
            _isBusy.value = false
            _statusMessage.value = res.fold(
                onSuccess = { "Exported AES-256 encrypted JSON backup" },
                onFailure = { "Encrypted export failed: ${it.message}" }
            )
        }
    }

    fun pushToDrive(forceOverwrite: Boolean = false) {
        viewModelScope.launch {
            _isBusy.value = true
            val token = cachedAccessToken ?: when (val auth = GoogleDriveAuthManager.requestDriveAccessToken(getApplication())) {
                is DriveAuthOutcome.Authorized -> auth.accessToken.also { cachedAccessToken = it }
                is DriveAuthOutcome.NeedsResolution -> {
                    _isBusy.value = false
                    _drivePrompt.value = DriveActionPrompt.AuthResolution(auth.pendingIntentSender, isPush = true)
                    return@launch
                }
                is DriveAuthOutcome.Failed -> {
                    _isBusy.value = false
                    _statusMessage.value = "Drive auth failed: ${auth.error.message}"
                    return@launch
                }
            }

            when (val res = DriveSyncManager.pushToDrive(getApplication(), token, forceOverwrite)) {
                is DriveSyncResult.Success -> {
                    _lastSyncMs.value = res.syncedAtMs
                    _statusMessage.value = res.message
                }
                is DriveSyncResult.Conflict -> {
                    _drivePrompt.value = DriveActionPrompt.SyncConflict(res.remoteModifiedMs, res.localModifiedMs, isPushAttempt = true)
                }
                is DriveSyncResult.Error -> {
                    cachedAccessToken = null
                    _statusMessage.value = res.message
                }
                is DriveSyncResult.NeedsAuthResolution -> {
                    _drivePrompt.value = DriveActionPrompt.AuthResolution(res.pendingIntent, isPush = true)
                }
            }
            _isBusy.value = false
        }
    }

    fun pullFromDrive(forceOverwrite: Boolean = false) {
        viewModelScope.launch {
            _isBusy.value = true
            val token = cachedAccessToken ?: when (val auth = GoogleDriveAuthManager.requestDriveAccessToken(getApplication())) {
                is DriveAuthOutcome.Authorized -> auth.accessToken.also { cachedAccessToken = it }
                is DriveAuthOutcome.NeedsResolution -> {
                    _isBusy.value = false
                    _drivePrompt.value = DriveActionPrompt.AuthResolution(auth.pendingIntentSender, isPush = false)
                    return@launch
                }
                is DriveAuthOutcome.Failed -> {
                    _isBusy.value = false
                    _statusMessage.value = "Drive auth failed: ${auth.error.message}"
                    return@launch
                }
            }

            when (val res = DriveSyncManager.pullFromDrive(getApplication(), token, forceOverwrite)) {
                is DriveSyncResult.Success -> {
                    _lastSyncMs.value = res.syncedAtMs
                    _statusMessage.value = res.message
                }
                is DriveSyncResult.Conflict -> {
                    _drivePrompt.value = DriveActionPrompt.SyncConflict(res.remoteModifiedMs, res.localModifiedMs, isPushAttempt = false)
                }
                is DriveSyncResult.Error -> {
                    cachedAccessToken = null
                    _statusMessage.value = res.message
                }
                is DriveSyncResult.NeedsAuthResolution -> {
                    _drivePrompt.value = DriveActionPrompt.AuthResolution(res.pendingIntent, isPush = false)
                }
            }
            _isBusy.value = false
        }
    }

    fun onDriveResolutionToken(token: String?, isPush: Boolean) {
        _drivePrompt.value = null
        if (token.isNullOrBlank()) {
            _statusMessage.value = "Google Drive authorization canceled"
            return
        }
        cachedAccessToken = token
        if (isPush) pushToDrive() else pullFromDrive()
    }
}
