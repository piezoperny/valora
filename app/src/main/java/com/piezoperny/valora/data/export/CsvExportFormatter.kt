package com.piezoperny.valora.data.export

import com.piezoperny.valora.data.local.TransactionEntity
import java.util.Locale

object CsvExportFormatter {

    private const val HEADER = "id,date,type,amount,primary_category,secondary_category,notes"

    fun formatTransactions(transactions: List<TransactionEntity>): String {
        val sb = StringBuilder()
        sb.appendLine(HEADER)
        for (tx in transactions.sortedByDescending { it.date }) {
            sb.append(tx.id).append(',')
                .append(escapeCsv(tx.date)).append(',')
                .append(escapeCsv(tx.type)).append(',')
                .append(String.format(Locale.US, "%.2f", tx.amount)).append(',')
                .append(escapeCsv(tx.primaryCategory)).append(',')
                .append(escapeCsv(tx.secondaryCategory)).append(',')
                .append(escapeCsv(tx.notes))
                .appendLine()
        }
        return sb.toString()
    }

    /**
     * Escapes CSV fields and neutralizes spreadsheet formula injection prefixes (=, +, -, @, tab, CR).
     */
    fun escapeCsv(raw: String): String {
        val neutralized = if (raw.isNotEmpty() && raw[0] in charArrayOf('=', '+', '-', '@', '\t', '\r')) {
            "'$raw"
        } else {
            raw
        }
        val escaped = neutralized.replace("\"", "\"\"")
        return "\"$escaped\""
    }
}
