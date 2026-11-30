package com.piezoperny.valora.ui

import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs

object FormatUtils {
    private val symbols = DecimalFormatSymbols(Locale.US).apply {
        groupingSeparator = ','
        decimalSeparator = '.'
    }
    private val moneyFormat = DecimalFormat("#,##0.00", symbols)
    private val compactFormat = DecimalFormat("#,##0", symbols)
    private val dateTimeFormatter = DateTimeFormatter.ofPattern("MMM d, HH:mm")

    fun formatMoney(amount: Double, currency: String = "€", showPlus: Boolean = false): String {
        val absFormatted = moneyFormat.format(abs(amount))
        val sign = when {
            amount < 0 -> "-"
            showPlus && amount > 0 -> "+"
            else -> ""
        }
        return "$sign$currency$absFormatted"
    }

    fun formatCompactMoney(amount: Double, currency: String = "€"): String {
        val sign = if (amount < 0) "-" else ""
        return "$sign$currency${compactFormat.format(abs(amount))}"
    }

    fun formatPct(pct: Double, showPlus: Boolean = true): String {
        val sign = if (showPlus && pct > 0) "+" else ""
        return "$sign${String.format(Locale.US, "%.2f", pct)}%"
    }

    fun formatTimestamp(ms: Long): String {
        if (ms <= 0L) return "Never"
        return Instant.ofEpochMilli(ms)
            .atZone(ZoneId.systemDefault())
            .format(dateTimeFormatter)
    }
}
