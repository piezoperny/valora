package com.piezoperny.valora.data.local

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(
    tableName = "categories",
    indices = [Index(value = ["primary_name", "secondary_name"], unique = true)]
)
data class CategoryEntity(
    @PrimaryKey(autoGenerate = true)
    val id: Long = 0,
    @ColumnInfo(name = "primary_name")
    val primaryName: String,
    @ColumnInfo(name = "secondary_name")
    val secondaryName: String,
    @ColumnInfo(name = "type")
    val type: String = "expense", // "expense" | "income"
    @ColumnInfo(name = "icon_key")
    val iconKey: String = "category",
    @ColumnInfo(name = "color_hex")
    val colorHex: String = "#9AA5B1",
    @ColumnInfo(name = "is_archived")
    val isArchived: Int = 0
)

@Entity(
    tableName = "transactions",
    foreignKeys = [
        ForeignKey(
            entity = CategoryEntity::class,
            parentColumns = ["id"],
            childColumns = ["category_id"],
            onDelete = ForeignKey.SET_NULL
        )
    ],
    indices = [
        Index(value = ["date"]),
        Index(value = ["category_id"]),
        Index(value = ["primary_category"])
    ]
)
data class TransactionEntity(
    @PrimaryKey(autoGenerate = true)
    val id: Long = 0,
    @ColumnInfo(name = "date")
    val date: String, // YYYY-MM-DD
    @ColumnInfo(name = "type")
    val type: String, // "withdrawal" | "deposit"
    @ColumnInfo(name = "amount")
    val amount: Double, // negative for withdrawal, positive for deposit
    @ColumnInfo(name = "category_id")
    val categoryId: Long? = null,
    @ColumnInfo(name = "primary_category")
    val primaryCategory: String,
    @ColumnInfo(name = "secondary_category")
    val secondaryCategory: String = "",
    @ColumnInfo(name = "notes")
    val notes: String = "",
    @ColumnInfo(name = "created_at_ms")
    val createdAtMs: Long = System.currentTimeMillis(),
    @ColumnInfo(name = "updated_at_ms")
    val updatedAtMs: Long = System.currentTimeMillis()
)

@Entity(
    tableName = "accounts",
    indices = [Index(value = ["name"], unique = true)]
)
data class AccountEntity(
    @PrimaryKey(autoGenerate = true)
    val id: Long = 0,
    @ColumnInfo(name = "name")
    val name: String,
    @ColumnInfo(name = "group_type")
    val groupType: String = "cash_liquidity", // "cash_liquidity" | "savings" | "cash_on_hand"
    @ColumnInfo(name = "country_code")
    val countryCode: String = "",
    @ColumnInfo(name = "currency")
    val currency: String = "EUR",
    @ColumnInfo(name = "sort_order")
    val sortOrder: Int = 0,
    @ColumnInfo(name = "is_archived")
    val isArchived: Int = 0
)

@Entity(
    tableName = "etf_holdings",
    indices = [Index(value = ["symbol"], unique = true)]
)
data class EtfHoldingEntity(
    @PrimaryKey(autoGenerate = true)
    val id: Long = 0,
    @ColumnInfo(name = "symbol")
    val symbol: String, // e.g., SWRD, VWCE
    @ColumnInfo(name = "ticker")
    val ticker: String, // e.g., SWRD.AS, VWCE.AS
    @ColumnInfo(name = "name")
    val name: String = "",
    @ColumnInfo(name = "current_shares")
    val currentShares: Double = 0.0,
    @ColumnInfo(name = "last_unit_price")
    val lastUnitPrice: Double = 0.0,
    @ColumnInfo(name = "last_price_updated_at")
    val lastPriceUpdatedAt: String = "",
    @ColumnInfo(name = "ytd_start_price")
    val ytdStartPrice: Double = 0.0,
    @ColumnInfo(name = "is_archived")
    val isArchived: Int = 0
)

@Entity(tableName = "monthly_snapshots")
data class MonthlySnapshotEntity(
    @PrimaryKey
    @ColumnInfo(name = "year_month")
    val yearMonth: String, // YYYY-MM
    @ColumnInfo(name = "total_liquidity")
    val totalLiquidity: Double = 0.0,
    @ColumnInfo(name = "total_stocks")
    val totalStocks: Double = 0.0,
    @ColumnInfo(name = "total_net_worth")
    val totalNetWorth: Double = 0.0,
    @ColumnInfo(name = "total_income")
    val totalIncome: Double = 0.0,
    @ColumnInfo(name = "total_expenses")
    val totalExpenses: Double = 0.0,
    @ColumnInfo(name = "notes")
    val notes: String = "",
    @ColumnInfo(name = "updated_at_ms")
    val updatedAtMs: Long = System.currentTimeMillis()
)

@Entity(
    tableName = "account_snapshots",
    foreignKeys = [
        ForeignKey(
            entity = MonthlySnapshotEntity::class,
            parentColumns = ["year_month"],
            childColumns = ["year_month"],
            onDelete = ForeignKey.CASCADE
        ),
        ForeignKey(
            entity = AccountEntity::class,
            parentColumns = ["id"],
            childColumns = ["account_id"],
            onDelete = ForeignKey.CASCADE
        )
    ],
    indices = [
        Index(value = ["year_month", "account_id"], unique = true),
        Index(value = ["account_id"])
    ]
)
data class AccountSnapshotEntity(
    @PrimaryKey(autoGenerate = true)
    val id: Long = 0,
    @ColumnInfo(name = "year_month")
    val yearMonth: String,
    @ColumnInfo(name = "account_id")
    val accountId: Long,
    @ColumnInfo(name = "balance")
    val balance: Double
)

@Entity(
    tableName = "etf_snapshots",
    foreignKeys = [
        ForeignKey(
            entity = MonthlySnapshotEntity::class,
            parentColumns = ["year_month"],
            childColumns = ["year_month"],
            onDelete = ForeignKey.CASCADE
        ),
        ForeignKey(
            entity = EtfHoldingEntity::class,
            parentColumns = ["id"],
            childColumns = ["holding_id"],
            onDelete = ForeignKey.CASCADE
        )
    ],
    indices = [
        Index(value = ["year_month", "holding_id"], unique = true),
        Index(value = ["holding_id"])
    ]
)
data class EtfSnapshotEntity(
    @PrimaryKey(autoGenerate = true)
    val id: Long = 0,
    @ColumnInfo(name = "year_month")
    val yearMonth: String,
    @ColumnInfo(name = "holding_id")
    val holdingId: Long,
    @ColumnInfo(name = "shares")
    val shares: Double,
    @ColumnInfo(name = "unit_price")
    val unitPrice: Double,
    @ColumnInfo(name = "total_value")
    val totalValue: Double
)
