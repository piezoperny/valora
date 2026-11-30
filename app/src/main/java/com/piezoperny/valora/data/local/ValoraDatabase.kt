package com.piezoperny.valora.data.local

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.sqlite.db.SimpleSQLiteQuery
import androidx.sqlite.db.SupportSQLiteDatabase
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

@Database(
    entities = [
        CategoryEntity::class,
        TransactionEntity::class,
        AccountEntity::class,
        EtfHoldingEntity::class,
        MonthlySnapshotEntity::class,
        AccountSnapshotEntity::class,
        EtfSnapshotEntity::class
    ],
    version = 1,
    exportSchema = false
)
abstract class ValoraDatabase : RoomDatabase() {
    abstract fun valoraDao(): ValoraDao

    companion object {
        const val DB_NAME = "valora.db"

        @Volatile
        private var INSTANCE: ValoraDatabase? = null

        fun getInstance(context: Context): ValoraDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: buildDatabase(context.applicationContext).also { INSTANCE = it }
            }
        }

        private fun buildDatabase(appContext: Context): ValoraDatabase {
            return Room.databaseBuilder(
                appContext,
                ValoraDatabase::class.java,
                DB_NAME
            )
                .addCallback(object : Callback() {
                    override fun onCreate(db: SupportSQLiteDatabase) {
                        super.onCreate(db)
                        CoroutineScope(Dispatchers.IO).launch {
                            INSTANCE?.valoraDao()?.let { dao ->
                                if (dao.countCategories() == 0) {
                                    dao.insertCategories(DefaultCategories.all())
                                }
                            }
                        }
                    }
                })
                .build()
        }

        suspend fun checkpointWal(context: Context) {
            val db = getInstance(context)
            db.openHelper.writableDatabase.query("PRAGMA wal_checkpoint(TRUNCATE)").use { it.moveToFirst() }
        }

        fun closeForFileOperation() {
            synchronized(this) {
                INSTANCE?.close()
                INSTANCE = null
            }
        }
    }
}

object DefaultCategories {
    fun all(): List<CategoryEntity> = listOf(
        // Bills
        CategoryEntity(primaryName = "bills", secondaryName = "telephone", type = "expense", iconKey = "phone", colorHex = "#7FA8B8"),
        CategoryEntity(primaryName = "bills", secondaryName = "rent/mortgage", type = "expense", iconKey = "home", colorHex = "#7FA8B8"),
        CategoryEntity(primaryName = "bills", secondaryName = "utilities", type = "expense", iconKey = "bolt", colorHex = "#7FA8B8"),
        // Education
        CategoryEntity(primaryName = "education", secondaryName = "books", type = "expense", iconKey = "book", colorHex = "#8C9EFF"),
        CategoryEntity(primaryName = "education", secondaryName = "tuition", type = "expense", iconKey = "school", colorHex = "#8C9EFF"),
        CategoryEntity(primaryName = "education", secondaryName = "courses", type = "expense", iconKey = "school", colorHex = "#8C9EFF"),
        // Dining out
        CategoryEntity(primaryName = "dining out", secondaryName = "dining out", type = "expense", iconKey = "restaurant", colorHex = "#F4A261"),
        // Food
        CategoryEntity(primaryName = "food", secondaryName = "groceries", type = "expense", iconKey = "shopping_basket", colorHex = "#6BCB77"),
        // Gifts
        CategoryEntity(primaryName = "gifts", secondaryName = "family", type = "expense", iconKey = "gift", colorHex = "#E5989B"),
        CategoryEntity(primaryName = "gifts", secondaryName = "friends", type = "expense", iconKey = "gift", colorHex = "#E5989B"),
        CategoryEntity(primaryName = "gifts", secondaryName = "special occasions", type = "expense", iconKey = "gift", colorHex = "#E5989B"),
        // Health
        CategoryEntity(primaryName = "health", secondaryName = "medical exams", type = "expense", iconKey = "medical", colorHex = "#E07A5F"),
        CategoryEntity(primaryName = "health", secondaryName = "medical procedures", type = "expense", iconKey = "medical", colorHex = "#E07A5F"),
        CategoryEntity(primaryName = "health", secondaryName = "drugs", type = "expense", iconKey = "medical", colorHex = "#E07A5F"),
        CategoryEntity(primaryName = "health", secondaryName = "therapy", type = "expense", iconKey = "medical", colorHex = "#E07A5F"),
        // Homeneeds
        CategoryEntity(primaryName = "homeneeds", secondaryName = "clothing", type = "expense", iconKey = "checkroom", colorHex = "#B5838D"),
        CategoryEntity(primaryName = "homeneeds", secondaryName = "others", type = "expense", iconKey = "chair", colorHex = "#B5838D"),
        CategoryEntity(primaryName = "homeneeds", secondaryName = "furniture", type = "expense", iconKey = "chair", colorHex = "#B5838D"),
        CategoryEntity(primaryName = "homeneeds", secondaryName = "appliances", type = "expense", iconKey = "chair", colorHex = "#B5838D"),
        CategoryEntity(primaryName = "homeneeds", secondaryName = "cleaning supplies", type = "expense", iconKey = "cleaning", colorHex = "#B5838D"),
        // Income
        CategoryEntity(primaryName = "income", secondaryName = "salary", type = "income", iconKey = "payments", colorHex = "#4CAF82"),
        CategoryEntity(primaryName = "income", secondaryName = "side projects", type = "income", iconKey = "work", colorHex = "#4CAF82"),
        CategoryEntity(primaryName = "income", secondaryName = "refunds", type = "income", iconKey = "replay", colorHex = "#4CAF82"),
        // Insurance
        CategoryEntity(primaryName = "insurance", secondaryName = "health insurance", type = "expense", iconKey = "shield", colorHex = "#6D6875"),
        CategoryEntity(primaryName = "insurance", secondaryName = "auto insurance", type = "expense", iconKey = "shield", colorHex = "#6D6875"),
        CategoryEntity(primaryName = "insurance", secondaryName = "life insurance", type = "expense", iconKey = "shield", colorHex = "#6D6875"),
        // Leisure
        CategoryEntity(primaryName = "leisure", secondaryName = "entertainment", type = "expense", iconKey = "movie", colorHex = "#9B72CF"),
        CategoryEntity(primaryName = "leisure", secondaryName = "subscriptions", type = "expense", iconKey = "subscriptions", colorHex = "#9B72CF"),
        CategoryEntity(primaryName = "leisure", secondaryName = "hobbies", type = "expense", iconKey = "palette", colorHex = "#9B72CF"),
        CategoryEntity(primaryName = "leisure", secondaryName = "going out", type = "expense", iconKey = "nightlife", colorHex = "#9B72CF"),
        // Miscellaneous
        CategoryEntity(primaryName = "miscellaneous", secondaryName = "unexpected expenses", type = "expense", iconKey = "sparkles", colorHex = "#9AA5B1"),
        // Sport
        CategoryEntity(primaryName = "sport", secondaryName = "cycling", type = "expense", iconKey = "fitness", colorHex = "#48CAE4"),
        CategoryEntity(primaryName = "sport", secondaryName = "gym", type = "expense", iconKey = "fitness", colorHex = "#48CAE4"),
        CategoryEntity(primaryName = "sport", secondaryName = "hiking", type = "expense", iconKey = "fitness", colorHex = "#48CAE4"),
        CategoryEntity(primaryName = "sport", secondaryName = "running", type = "expense", iconKey = "fitness", colorHex = "#48CAE4"),
        // Taxes
        CategoryEntity(primaryName = "taxes", secondaryName = "income tax", type = "expense", iconKey = "receipt", colorHex = "#E76F51"),
        CategoryEntity(primaryName = "taxes", secondaryName = "property tax", type = "expense", iconKey = "receipt", colorHex = "#E76F51"),
        CategoryEntity(primaryName = "taxes", secondaryName = "other taxes", type = "expense", iconKey = "receipt", colorHex = "#E76F51"),
        // Transport
        CategoryEntity(primaryName = "transport", secondaryName = "public transport", type = "expense", iconKey = "train", colorHex = "#577590"),
        CategoryEntity(primaryName = "transport", secondaryName = "fuel", type = "expense", iconKey = "local_gas", colorHex = "#577590"),
        CategoryEntity(primaryName = "transport", secondaryName = "car/bike maintenance", type = "expense", iconKey = "build", colorHex = "#577590"),
        // Vacation
        CategoryEntity(primaryName = "vacation", secondaryName = "transport", type = "expense", iconKey = "flight", colorHex = "#F9C74F"),
        CategoryEntity(primaryName = "vacation", secondaryName = "accommodation", type = "expense", iconKey = "hotel", colorHex = "#F9C74F"),
        CategoryEntity(primaryName = "vacation", secondaryName = "activities", type = "expense", iconKey = "beach", colorHex = "#F9C74F")
    )
}
