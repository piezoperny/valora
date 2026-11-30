package com.piezoperny.valora.data.repository

import android.content.Context
import com.piezoperny.valora.data.importer.ExcelMpnwtImporter
import com.piezoperny.valora.data.local.AccountEntity
import com.piezoperny.valora.data.local.AccountSnapshotEntity
import com.piezoperny.valora.data.local.CategoryEntity
import com.piezoperny.valora.data.local.EtfHoldingEntity
import com.piezoperny.valora.data.local.EtfSnapshotEntity
import com.piezoperny.valora.data.local.MonthlySnapshotEntity
import com.piezoperny.valora.data.local.TransactionEntity
import com.piezoperny.valora.data.local.ValoraDatabase
import com.piezoperny.valora.data.market.EtfPriceFetcher
import com.piezoperny.valora.data.preferences.VaultPreferences
import com.piezoperny.valora.sync.DriveSyncManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.InputStream

class ValoraRepository(private val context: Context) {

    private val prefs = VaultPreferences(context)

    private fun dao() = ValoraDatabase.getInstance(context).valoraDao()

    fun observeCategories(): Flow<List<CategoryEntity>> = dao().observeCategories()
    fun observeTransactions(): Flow<List<TransactionEntity>> = dao().observeTransactions()
    fun observeAccounts(): Flow<List<AccountEntity>> = dao().observeAccounts()
    fun observeEtfHoldings(): Flow<List<EtfHoldingEntity>> = dao().observeEtfHoldings()
    fun observeMonthlySnapshots(): Flow<List<MonthlySnapshotEntity>> = dao().observeMonthlySnapshots()
    fun observeAccountSnapshots(): Flow<List<AccountSnapshotEntity>> = dao().observeAccountSnapshots()
    fun observeEtfSnapshots(): Flow<List<EtfSnapshotEntity>> = dao().observeEtfSnapshots()

    private fun onMutated() {
        prefs.markLocalMutation()
        DriveSyncManager.scheduleAutoPush(context)
    }

    suspend fun saveTransaction(tx: TransactionEntity) = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        if (tx.id == 0L) {
            dao().insertTransaction(tx.copy(createdAtMs = now, updatedAtMs = now))
        } else {
            dao().updateTransaction(tx.copy(updatedAtMs = now))
        }
        onMutated()
    }

    suspend fun deleteTransaction(tx: TransactionEntity) = withContext(Dispatchers.IO) {
        dao().deleteTransaction(tx)
        onMutated()
    }

    suspend fun addCategory(primary: String, secondary: String, type: String) = withContext(Dispatchers.IO) {
        dao().insertCategory(
            CategoryEntity(
                primaryName = primary.trim().lowercase(),
                secondaryName = secondary.trim().lowercase(),
                type = type
            )
        )
        onMutated()
    }

    suspend fun archiveCategory(id: Long) = withContext(Dispatchers.IO) {
        dao().archiveCategory(id)
        onMutated()
    }

    suspend fun saveAccount(account: AccountEntity) = withContext(Dispatchers.IO) {
        if (account.id == 0L) {
            dao().insertAccount(account)
        } else {
            dao().updateAccount(account)
        }
        onMutated()
    }

    suspend fun saveEtfHolding(holding: EtfHoldingEntity) = withContext(Dispatchers.IO) {
        if (holding.id == 0L) {
            dao().insertEtfHolding(holding)
        } else {
            dao().updateEtfHolding(holding)
        }
        onMutated()
    }

    suspend fun saveMonthlyCheckIn(
        yearMonth: String,
        accountBalances: Map<Long, Double>,
        etfValues: Map<Long, Triple<Double, Double, Double>>, // holdingId -> (shares, unitPrice, totalValue)
        notes: String = ""
    ) = withContext(Dispatchers.IO) {
        val accSnaps = accountBalances.map { (accId, bal) ->
            AccountSnapshotEntity(yearMonth = yearMonth, accountId = accId, balance = bal)
        }
        val etfSnaps = etfValues.map { (holdingId, triple) ->
            EtfSnapshotEntity(
                yearMonth = yearMonth,
                holdingId = holdingId,
                shares = triple.first,
                unitPrice = triple.second,
                totalValue = triple.third
            )
        }
        // Update current shares/prices on etf_holdings
        val existingHoldings = dao().getAllEtfHoldings().associateBy { it.id }
        etfValues.forEach { (holdingId, triple) ->
            existingHoldings[holdingId]?.let { h ->
                dao().updateEtfHolding(
                    h.copy(
                        currentShares = triple.first,
                        lastUnitPrice = triple.second
                    )
                )
            }
        }

        val totalLiq = accountBalances.values.sum()
        val totalStocks = etfValues.values.sumOf { it.third }
        val txs = dao().getAllTransactions().filter { it.date.startsWith(yearMonth) }
        val income = txs.filter { it.amount > 0 }.sumOf { it.amount }
        val expenses = txs.filter { it.amount < 0 }.sumOf { kotlin.math.abs(it.amount) }

        dao().upsertMonthlySnapshot(
            MonthlySnapshotEntity(
                yearMonth = yearMonth,
                totalLiquidity = totalLiq,
                totalStocks = totalStocks,
                totalNetWorth = totalLiq + totalStocks,
                totalIncome = income,
                totalExpenses = expenses,
                notes = notes,
                updatedAtMs = System.currentTimeMillis()
            )
        )
        dao().upsertAccountSnapshots(accSnaps)
        dao().upsertEtfSnapshots(etfSnaps)
        onMutated()
    }

    suspend fun refreshAllEtfPrices(): Result<Int> = withContext(Dispatchers.IO) {
        runCatching {
            val holdings = dao().getAllEtfHoldings().filter { it.isArchived == 0 && it.ticker.isNotBlank() }
            var updatedCount = 0
            for (h in holdings) {
                val res = EtfPriceFetcher.fetchLatestPrice(h.ticker)
                res.getOrNull()?.let { quote ->
                    dao().updateEtfHolding(
                        h.copy(
                            lastUnitPrice = quote.price,
                            lastPriceUpdatedAt = quote.fetchedDate
                        )
                    )
                    updatedCount++
                }
            }
            if (updatedCount > 0) onMutated()
            updatedCount
        }
    }

    suspend fun importMpnwtExcel(inputStream: InputStream): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val parsed = ExcelMpnwtImporter.parse(inputStream)
            val d = dao()

            if (parsed.categories.isNotEmpty()) {
                d.insertCategories(parsed.categories)
            }
            val dbCategories = d.getAllCategories()
            val catLookup = dbCategories.associateBy {
                "${it.primaryName.lowercase()}|${it.secondaryName.lowercase()}"
            }

            // Insert accounts and build name -> real DB id map
            for (acc in parsed.accounts) {
                d.insertAccount(acc.copy(id = 0))
            }
            val dbAccounts = d.getAllAccounts()
            val accIdRemap = parsed.accounts.associate { temp ->
                temp.id to (dbAccounts.find { it.name == temp.name }?.id ?: 0L)
            }

            // Insert ETFs and build symbol -> real DB id map
            for (etf in parsed.etfHoldings) {
                d.insertEtfHolding(etf.copy(id = 0))
            }
            val dbEtfs = d.getAllEtfHoldings()
            val etfIdRemap = parsed.etfHoldings.associate { temp ->
                temp.id to (dbEtfs.find { it.symbol == temp.symbol }?.id ?: 0L)
            }

            // Transactions (link categoryId if found)
            val mappedTxs = parsed.transactions.map { tx ->
                val key = "${tx.primaryCategory.lowercase()}|${tx.secondaryCategory.lowercase()}"
                val catId = catLookup[key]?.id
                tx.copy(categoryId = catId)
            }
            if (mappedTxs.isNotEmpty()) {
                d.insertTransactions(mappedTxs)
            }

            // Snapshots
            if (parsed.monthlySnapshots.isNotEmpty()) {
                d.upsertMonthlySnapshots(parsed.monthlySnapshots)
            }
            val remappedAccSnaps = parsed.accountSnapshots.mapNotNull { snap ->
                val realId = accIdRemap[snap.accountId] ?: return@mapNotNull null
                if (realId == 0L) return@mapNotNull null
                snap.copy(id = 0, accountId = realId)
            }
            if (remappedAccSnaps.isNotEmpty()) {
                d.upsertAccountSnapshots(remappedAccSnaps)
            }
            val remappedEtfSnaps = parsed.etfSnapshots.mapNotNull { snap ->
                val realId = etfIdRemap[snap.holdingId] ?: return@mapNotNull null
                if (realId == 0L) return@mapNotNull null
                snap.copy(id = 0, holdingId = realId)
            }
            if (remappedEtfSnaps.isNotEmpty()) {
                d.upsertEtfSnapshots(remappedEtfSnaps)
            }

            onMutated()
            "Imported ${mappedTxs.size} transactions, ${parsed.monthlySnapshots.size} monthly snapshots, ${dbAccounts.size} accounts, ${dbEtfs.size} ETFs"
        }
    }

    suspend fun exportAllAsJson(): String = withContext(Dispatchers.IO) {
        val d = dao()
        val root = JSONObject()
        root.put("app", "Valora")
        root.put("exportedAtMs", System.currentTimeMillis())

        val txArr = JSONArray()
        d.getAllTransactions().forEach { tx ->
            txArr.put(JSONObject().apply {
                put("id", tx.id)
                put("date", tx.date)
                put("type", tx.type)
                put("amount", tx.amount)
                put("primary_category", tx.primaryCategory)
                put("secondary_category", tx.secondaryCategory)
                put("notes", tx.notes)
            })
        }
        root.put("transactions", txArr)

        val snapArr = JSONArray()
        d.getAllMonthlySnapshots().forEach { s ->
            snapArr.put(JSONObject().apply {
                put("year_month", s.yearMonth)
                put("total_liquidity", s.totalLiquidity)
                put("total_stocks", s.totalStocks)
                put("total_net_worth", s.totalNetWorth)
                put("total_income", s.totalIncome)
                put("total_expenses", s.totalExpenses)
            })
        }
        root.put("monthly_snapshots", snapArr)
        root.toString(2)
    }

    suspend fun getAllTransactionsSnapshot(): List<TransactionEntity> = withContext(Dispatchers.IO) {
        dao().getAllTransactions()
    }
}
