package com.piezoperny.valora.data.importer

import android.util.Xml
import com.piezoperny.valora.data.local.AccountEntity
import com.piezoperny.valora.data.local.AccountSnapshotEntity
import com.piezoperny.valora.data.local.CategoryEntity
import com.piezoperny.valora.data.local.EtfHoldingEntity
import com.piezoperny.valora.data.local.EtfSnapshotEntity
import com.piezoperny.valora.data.local.MonthlySnapshotEntity
import com.piezoperny.valora.data.local.TransactionEntity
import org.xmlpull.v1.XmlPullParser
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.time.LocalDate
import java.time.YearMonth
import java.util.zip.ZipInputStream
import kotlin.math.abs

data class ParsedWorkbookData(
    val categories: List<CategoryEntity>,
    val transactions: List<TransactionEntity>,
    val accounts: List<AccountEntity>,
    val etfHoldings: List<EtfHoldingEntity>,
    val monthlySnapshots: List<MonthlySnapshotEntity>,
    val accountSnapshots: List<AccountSnapshotEntity>,
    val etfSnapshots: List<EtfSnapshotEntity>
)

object ExcelMpnwtImporter {

    private val MONTH_MAP = mapOf(
        "jan" to 1, "feb" to 2, "mar" to 3, "apr" to 4,
        "may" to 5, "jun" to 6, "jul" to 7, "aug" to 8,
        "sep" to 9, "oct" to 10, "nov" to 11, "dec" to 12
    )

    fun parse(inputStream: InputStream): ParsedWorkbookData {
        val entries = mutableMapOf<String, ByteArray>()
        ZipInputStream(inputStream).use { zis ->
            var entry = zis.nextEntry
            while (entry != null) {
                if (!entry.isDirectory) {
                    entries[entry.name] = zis.readBytes()
                }
                entry = zis.nextEntry
            }
        }

        val sharedStrings = entries["xl/sharedStrings.xml"]?.let { parseSharedStrings(it) }.orEmpty()
        val rels = entries["xl/_rels/workbook.xml.rels"]?.let { parseRels(it) }.orEmpty()
        val sheets = entries["xl/workbook.xml"]?.let { parseWorkbookSheets(it, rels) }.orEmpty()

        // 1. Categories
        val categories = mutableListOf<CategoryEntity>()
        sheets["categories"]?.let { path ->
            entries[path]?.let { bytes ->
                val rows = parseSheetRows(bytes, sharedStrings)
                for (row in rows.values) {
                    val primary = row["A"]?.trim()?.lowercase().orEmpty()
                    val secondary = row["B"]?.trim()?.lowercase().orEmpty()
                    if (primary.isNotEmpty() && secondary.isNotEmpty()) {
                        categories.add(
                            CategoryEntity(
                                primaryName = primary,
                                secondaryName = secondary,
                                type = if (primary == "income") "income" else "expense"
                            )
                        )
                    }
                }
            }
        }

        // 2. Transactions
        val transactions = mutableListOf<TransactionEntity>()
        sheets["transactions"]?.let { path ->
            entries[path]?.let { bytes ->
                val rows = parseSheetRows(bytes, sharedStrings)
                for ((rowNum, row) in rows) {
                    if (rowNum == 1) continue // header: Y, M, D, Transaction, Amount, Primary, Secondary, Notes
                    val yRaw = row["A"]?.toDoubleOrNull()?.toInt() ?: continue
                    val mRaw = row["B"]?.toDoubleOrNull()?.toInt() ?: continue
                    val dRaw = row["C"]?.toDoubleOrNull()?.toInt() ?: continue
                    val year = if (yRaw < 100) 2000 + yRaw else yRaw
                    val date = runCatching {
                        LocalDate.of(year, mRaw.coerceIn(1, 12), dRaw.coerceIn(1, 28.coerceAtLeast(dRaw)))
                            .toString()
                    }.getOrNull() ?: continue

                    val txTypeRaw = row["D"]?.trim()?.lowercase().orEmpty()
                    val amountVal = row["E"]?.toDoubleOrNull() ?: continue
                    val type = if (txTypeRaw == "deposit" || amountVal > 0) "deposit" else "withdrawal"
                    val signedAmount = if (type == "deposit") abs(amountVal) else -abs(amountVal)

                    val primary = row["F"]?.trim()?.lowercase().orEmpty().ifBlank { "miscellaneous" }
                    val secondary = row["G"]?.trim()?.lowercase().orEmpty()
                    val notes = row["H"]?.trim().orEmpty()

                    transactions.add(
                        TransactionEntity(
                            date = date,
                            type = type,
                            amount = signedAmount,
                            primaryCategory = primary,
                            secondaryCategory = secondary,
                            notes = notes
                        )
                    )
                }
            }
        }

        // 3. Year sheets (2023, 2024, 2025, 2026, 2027, ...)
        val accountMap = linkedMapOf<String, AccountEntity>()
        val etfMap = linkedMapOf<String, EtfHoldingEntity>()
        val monthlySnapshotMap = linkedMapOf<String, MonthlySnapshotEntity>()
        val accountSnapshotsRaw = mutableListOf<Triple<String, String, Double>>() // yearMonth, accountName, balance
        val etfSnapshotsRaw = mutableListOf<Triple<String, String, Double>>() // yearMonth, symbol, totalValue
        val etfPricesRaw = mutableMapOf<Pair<String, String>, Double>() // (yearMonth, symbol) -> unitPrice

        val yearSheetNames = sheets.keys.filter { it.toIntOrNull() != null }.sorted()
        for (sheetName in yearSheetNames) {
            val sheetYear = sheetName.toInt()
            val path = sheets[sheetName] ?: continue
            val bytes = entries[path] ?: continue
            val rows = parseSheetRows(bytes, sharedStrings)
            val headerRow = rows[1] ?: continue

            // Map column letter -> YearMonth
            val colToYm = linkedMapOf<String, YearMonth>()
            val bVal = headerRow["B"]?.toDoubleOrNull()?.toInt()
            if (bVal != null) {
                colToYm["B"] = YearMonth.of(bVal, 12)
            }
            for ((col, label) in headerRow) {
                val monthNum = MONTH_MAP[label.trim().lowercase()]
                if (monthNum != null) {
                    colToYm[col] = YearMonth.of(sheetYear, monthNum)
                }
            }

            var section = ""
            for ((rowNum, row) in rows.toSortedMap()) {
                if (rowNum == 1) continue
                val label = row["A"]?.trim().orEmpty()
                if (label.isEmpty()) continue

                when {
                    label.equals("Stocks / ETF", ignoreCase = true) -> {
                        section = "STOCKS"; continue
                    }
                    label.equals("Cash - Liquidity", ignoreCase = true) -> {
                        section = "CASH"; continue
                    }
                    label.equals("NW", ignoreCase = true) -> {
                        section = "NW"
                        for ((col, ym) in colToYm) {
                            val nw = row[col]?.toDoubleOrNull() ?: continue
                            if (nw == 0.0) continue
                            val ymStr = ym.toString()
                            val existing = monthlySnapshotMap[ymStr] ?: MonthlySnapshotEntity(yearMonth = ymStr)
                            monthlySnapshotMap[ymStr] = existing.copy(totalNetWorth = nw)
                        }
                        continue
                    }
                    label.equals("Finance", ignoreCase = true) -> {
                        section = "FINANCE"; continue
                    }
                    label.equals("Simple Summary", ignoreCase = true) -> {
                        section = "SUMMARY"; continue
                    }
                    label.equals("Cash Flow", ignoreCase = true) -> {
                        section = "CASHFLOW"; continue
                    }
                    label.startsWith("FIRE", ignoreCase = true) -> {
                        section = "FIRE"; continue
                    }
                }

                when (section) {
                    "STOCKS" -> {
                        val symbol = label.uppercase()
                        etfMap.putIfAbsent(
                            symbol,
                            EtfHoldingEntity(
                                symbol = symbol,
                                ticker = "$symbol.AS",
                                name = symbol
                            )
                        )
                        for ((col, ym) in colToYm) {
                            val valNum = row[col]?.toDoubleOrNull() ?: continue
                            etfSnapshotsRaw.add(Triple(ym.toString(), symbol, valNum))
                        }
                    }
                    "CASH" -> {
                        val accName = label
                        val country = if (accName.length >= 5 && accName.substring(2, 5) == " - ") accName.take(2) else ""
                        val groupType = if (accName.contains("cash", ignoreCase = true)) "cash_on_hand" else "cash_liquidity"
                        accountMap.putIfAbsent(
                            accName,
                            AccountEntity(
                                name = accName,
                                groupType = groupType,
                                countryCode = country,
                                sortOrder = accountMap.size
                            )
                        )
                        for ((col, ym) in colToYm) {
                            val bal = row[col]?.toDoubleOrNull() ?: continue
                            accountSnapshotsRaw.add(Triple(ym.toString(), accName, bal))
                        }
                    }
                    "FINANCE" -> {
                        val symbol = label.substringAfter(":").trim().uppercase()
                        val fullTicker = if (label.contains(":")) {
                            val parts = label.split(":")
                            val ex = parts[0].trim().uppercase()
                            val sym = parts[1].trim().uppercase()
                            when (ex) {
                                "AMS" -> "$sym.AS"
                                "BIT" -> "$sym.MI"
                                else -> sym
                            }
                        } else {
                            "$symbol.AS"
                        }
                        etfMap[symbol]?.let { existing ->
                            etfMap[symbol] = existing.copy(ticker = fullTicker)
                        }
                        for ((col, ym) in colToYm) {
                            val price = row[col]?.toDoubleOrNull() ?: continue
                            if (price > 0.0) {
                                etfPricesRaw[ym.toString() to symbol] = price
                                etfMap[symbol]?.let { existing ->
                                    etfMap[symbol] = existing.copy(lastUnitPrice = price)
                                }
                            }
                        }
                    }
                    "SUMMARY" -> {
                        for ((col, ym) in colToYm) {
                            val v = row[col]?.toDoubleOrNull() ?: continue
                            val ymStr = ym.toString()
                            val existing = monthlySnapshotMap[ymStr] ?: MonthlySnapshotEntity(yearMonth = ymStr)
                            if (label.equals("Stocks", ignoreCase = true)) {
                                monthlySnapshotMap[ymStr] = existing.copy(totalStocks = v)
                            } else if (label.equals("Liquidity", ignoreCase = true) || label.equals("Cash", ignoreCase = true)) {
                                monthlySnapshotMap[ymStr] = existing.copy(totalLiquidity = v)
                            }
                        }
                    }
                    "CASHFLOW" -> {
                        for ((col, ym) in colToYm) {
                            val v = row[col]?.toDoubleOrNull() ?: continue
                            val ymStr = ym.toString()
                            val existing = monthlySnapshotMap[ymStr] ?: MonthlySnapshotEntity(yearMonth = ymStr)
                            if (label.equals("Income", ignoreCase = true)) {
                                monthlySnapshotMap[ymStr] = existing.copy(totalIncome = v)
                            } else if (label.equals("Expenses", ignoreCase = true)) {
                                monthlySnapshotMap[ymStr] = existing.copy(totalExpenses = abs(v))
                            }
                        }
                    }
                }
            }
        }

        // Assign temporary sequential IDs for accounts & ETFs (caller will remap after DB insert)
        val accounts = accountMap.values.mapIndexed { idx, acc -> acc.copy(id = (idx + 1).toLong()) }
        val accountIdByName = accounts.associate { it.name to it.id }

        val etfHoldings = etfMap.values.mapIndexed { idx, etf ->
            val latestSnap = etfSnapshotsRaw.lastOrNull { it.second == etf.symbol && it.third > 0.0 }
            val latestPrice = etf.lastUnitPrice
            val shares = if (latestSnap != null && latestPrice > 0.0) latestSnap.third / latestPrice else 0.0
            etf.copy(id = (idx + 1).toLong(), currentShares = shares)
        }
        val etfIdBySymbol = etfHoldings.associate { it.symbol to it.id }

        val accountSnapshots = accountSnapshotsRaw.mapNotNull { (ym, name, bal) ->
            if (!monthlySnapshotMap.containsKey(ym)) return@mapNotNull null
            val id = accountIdByName[name] ?: return@mapNotNull null
            AccountSnapshotEntity(yearMonth = ym, accountId = id, balance = bal)
        }

        val etfSnapshots = etfSnapshotsRaw.mapNotNull { (ym, sym, totalVal) ->
            if (!monthlySnapshotMap.containsKey(ym)) return@mapNotNull null
            val id = etfIdBySymbol[sym] ?: return@mapNotNull null
            val unitPrice = etfPricesRaw[ym to sym] ?: 0.0
            val shares = if (unitPrice > 0.0) totalVal / unitPrice else 0.0
            EtfSnapshotEntity(
                yearMonth = ym,
                holdingId = id,
                shares = shares,
                unitPrice = unitPrice,
                totalValue = totalVal
            )
        }

        return ParsedWorkbookData(
            categories = categories,
            transactions = transactions,
            accounts = accounts,
            etfHoldings = etfHoldings,
            monthlySnapshots = monthlySnapshotMap.values.sortedBy { it.yearMonth },
            accountSnapshots = accountSnapshots,
            etfSnapshots = etfSnapshots
        )
    }

    private fun parseSharedStrings(bytes: ByteArray): List<String> {
        val result = mutableListOf<String>()
        val parser = Xml.newPullParser()
        parser.setInput(ByteArrayInputStream(bytes), "UTF-8")
        var event = parser.eventType
        var inSi = false
        var inT = false
        val current = StringBuilder()
        while (event != XmlPullParser.END_DOCUMENT) {
            when (event) {
                XmlPullParser.START_TAG -> {
                    when (parser.name) {
                        "si" -> {
                            inSi = true
                            current.setLength(0)
                        }
                        "t" -> if (inSi) inT = true
                    }
                }
                XmlPullParser.TEXT -> if (inSi && inT) current.append(parser.text)
                XmlPullParser.END_TAG -> {
                    when (parser.name) {
                        "t" -> inT = false
                        "si" -> {
                            inSi = false
                            result.add(current.toString())
                        }
                    }
                }
            }
            event = parser.next()
        }
        return result
    }

    private fun parseRels(bytes: ByteArray): Map<String, String> {
        val map = mutableMapOf<String, String>()
        val parser = Xml.newPullParser()
        parser.setInput(ByteArrayInputStream(bytes), "UTF-8")
        var event = parser.eventType
        while (event != XmlPullParser.END_DOCUMENT) {
            if (event == XmlPullParser.START_TAG && parser.name == "Relationship") {
                val id = parser.getAttributeValue(null, "Id")
                val target = parser.getAttributeValue(null, "Target")
                if (id != null && target != null) {
                    map[id] = "xl/" + target.trimStart('/')
                }
            }
            event = parser.next()
        }
        return map
    }

    private fun parseWorkbookSheets(bytes: ByteArray, rels: Map<String, String>): Map<String, String> {
        val map = linkedMapOf<String, String>()
        val parser = Xml.newPullParser()
        parser.setInput(ByteArrayInputStream(bytes), "UTF-8")
        var event = parser.eventType
        while (event != XmlPullParser.END_DOCUMENT) {
            if (event == XmlPullParser.START_TAG && parser.name == "sheet") {
                val name = parser.getAttributeValue(null, "name")
                val rid = parser.getAttributeValue("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id")
                    ?: parser.getAttributeValue(null, "r:id")
                val path = rid?.let { rels[it] }
                if (name != null && path != null) {
                    map[name] = path
                }
            }
            event = parser.next()
        }
        return map
    }

    private fun parseSheetRows(bytes: ByteArray, sharedStrings: List<String>): Map<Int, Map<String, String>> {
        val rows = linkedMapOf<Int, MutableMap<String, String>>()
        val parser = Xml.newPullParser()
        parser.setInput(ByteArrayInputStream(bytes), "UTF-8")
        var event = parser.eventType
        var currentRow = -1
        var currentCol = ""
        var cellType = ""
        var inV = false
        var inT = false
        val textBuf = StringBuilder()

        while (event != XmlPullParser.END_DOCUMENT) {
            when (event) {
                XmlPullParser.START_TAG -> {
                    when (parser.name) {
                        "row" -> {
                            currentRow = parser.getAttributeValue(null, "r")?.toIntOrNull() ?: -1
                            if (currentRow > 0) rows.putIfAbsent(currentRow, linkedMapOf())
                        }
                        "c" -> {
                            val ref = parser.getAttributeValue(null, "r").orEmpty()
                            currentCol = ref.takeWhile { it.isLetter() }
                            cellType = parser.getAttributeValue(null, "t").orEmpty()
                            textBuf.setLength(0)
                        }
                        "v" -> inV = true
                        "t" -> if (cellType == "inlineStr") inT = true
                    }
                }
                XmlPullParser.TEXT -> if (inV || inT) textBuf.append(parser.text)
                XmlPullParser.END_TAG -> {
                    when (parser.name) {
                        "v" -> inV = false
                        "t" -> inT = false
                        "c" -> {
                            if (currentRow > 0 && currentCol.isNotEmpty() && textBuf.isNotEmpty()) {
                                val raw = textBuf.toString()
                                val resolved = if (cellType == "s") {
                                    raw.toIntOrNull()?.let { sharedStrings.getOrNull(it) } ?: ""
                                } else {
                                    raw
                                }
                                if (resolved.isNotEmpty() && !resolved.startsWith("#")) {
                                    rows[currentRow]?.put(currentCol, resolved)
                                }
                            }
                        }
                    }
                }
            }
            event = parser.next()
        }
        return rows
    }
}
