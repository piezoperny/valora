package com.piezoperny.valora.data.local

import androidx.room.Dao
import androidx.room.Delete
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.RawQuery
import androidx.room.Update
import androidx.sqlite.db.SupportSQLiteQuery
import kotlinx.coroutines.flow.Flow

@Dao
interface ValoraDao {

    // Categories
    @Query("SELECT * FROM categories WHERE is_archived = 0 ORDER BY primary_name ASC, secondary_name ASC")
    fun observeCategories(): Flow<List<CategoryEntity>>

    @Query("SELECT * FROM categories ORDER BY primary_name ASC, secondary_name ASC")
    suspend fun getAllCategories(): List<CategoryEntity>

    @Query("SELECT COUNT(*) FROM categories")
    suspend fun countCategories(): Int

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertCategory(category: CategoryEntity): Long

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertCategories(categories: List<CategoryEntity>)

    @Update
    suspend fun updateCategory(category: CategoryEntity)

    @Query("UPDATE categories SET is_archived = 1 WHERE id = :id")
    suspend fun archiveCategory(id: Long)

    // Transactions
    @Query("SELECT * FROM transactions ORDER BY date DESC, id DESC")
    fun observeTransactions(): Flow<List<TransactionEntity>>

    @Query("SELECT * FROM transactions ORDER BY date DESC, id DESC")
    suspend fun getAllTransactions(): List<TransactionEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertTransaction(transaction: TransactionEntity): Long

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertTransactions(transactions: List<TransactionEntity>)

    @Update
    suspend fun updateTransaction(transaction: TransactionEntity)

    @Delete
    suspend fun deleteTransaction(transaction: TransactionEntity)

    @Query("DELETE FROM transactions")
    suspend fun clearTransactions()

    // Accounts
    @Query("SELECT * FROM accounts WHERE is_archived = 0 ORDER BY sort_order ASC, name ASC")
    fun observeAccounts(): Flow<List<AccountEntity>>

    @Query("SELECT * FROM accounts ORDER BY sort_order ASC, name ASC")
    suspend fun getAllAccounts(): List<AccountEntity>

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertAccount(account: AccountEntity): Long

    @Update
    suspend fun updateAccount(account: AccountEntity)

    @Query("UPDATE accounts SET is_archived = 1 WHERE id = :id")
    suspend fun archiveAccount(id: Long)

    // ETF Holdings
    @Query("SELECT * FROM etf_holdings WHERE is_archived = 0 ORDER BY symbol ASC")
    fun observeEtfHoldings(): Flow<List<EtfHoldingEntity>>

    @Query("SELECT * FROM etf_holdings ORDER BY symbol ASC")
    suspend fun getAllEtfHoldings(): List<EtfHoldingEntity>

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertEtfHolding(holding: EtfHoldingEntity): Long

    @Update
    suspend fun updateEtfHolding(holding: EtfHoldingEntity)

    @Query("UPDATE etf_holdings SET is_archived = 1 WHERE id = :id")
    suspend fun archiveEtfHolding(id: Long)

    // Monthly Snapshots
    @Query("SELECT * FROM monthly_snapshots ORDER BY year_month ASC")
    fun observeMonthlySnapshots(): Flow<List<MonthlySnapshotEntity>>

    @Query("SELECT * FROM monthly_snapshots ORDER BY year_month ASC")
    suspend fun getAllMonthlySnapshots(): List<MonthlySnapshotEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertMonthlySnapshot(snapshot: MonthlySnapshotEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertMonthlySnapshots(snapshots: List<MonthlySnapshotEntity>)

    // Account Snapshots
    @Query("SELECT * FROM account_snapshots ORDER BY year_month ASC, account_id ASC")
    fun observeAccountSnapshots(): Flow<List<AccountSnapshotEntity>>

    @Query("SELECT * FROM account_snapshots WHERE year_month = :yearMonth")
    suspend fun getAccountSnapshotsForMonth(yearMonth: String): List<AccountSnapshotEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAccountSnapshots(snapshots: List<AccountSnapshotEntity>)

    // ETF Snapshots
    @Query("SELECT * FROM etf_snapshots ORDER BY year_month ASC, holding_id ASC")
    fun observeEtfSnapshots(): Flow<List<EtfSnapshotEntity>>

    @Query("SELECT * FROM etf_snapshots WHERE year_month = :yearMonth")
    suspend fun getEtfSnapshotsForMonth(yearMonth: String): List<EtfSnapshotEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertEtfSnapshots(snapshots: List<EtfSnapshotEntity>)

    // Raw query for WAL checkpoint
    @RawQuery
    suspend fun rawQuery(query: SupportSQLiteQuery): Int
}
