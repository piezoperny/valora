package com.piezoperny.valora.data.market

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.time.LocalDate
import java.util.concurrent.TimeUnit

data class QuoteResult(
    val ticker: String,
    val price: Double,
    val fetchedDate: String
)

object EtfPriceFetcher {
    private val client = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(8, TimeUnit.SECONDS)
        .build()

    suspend fun fetchLatestPrice(ticker: String): Result<QuoteResult> = withContext(Dispatchers.IO) {
        runCatching {
            val cleanTicker = ticker.trim().uppercase()
            val url = "https://query1.finance.yahoo.com/v8/finance/chart/$cleanTicker?interval=1d&range=5d"
            val request = Request.Builder()
                .url(url)
                .header("User-Agent", "Valora/1.0")
                .build()

            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    error("HTTP ${response.code} for $cleanTicker")
                }
                val body = response.body?.string() ?: error("Empty response")
                val root = JSONObject(body)
                val chart = root.getJSONObject("chart")
                val resultArr = chart.getJSONArray("result")
                val meta = resultArr.getJSONObject(0).getJSONObject("meta")
                val price = meta.optDouble("regularMarketPrice", Double.NaN)
                if (price.isNaN() || price <= 0.0) {
                    error("Invalid price for $cleanTicker")
                }
                QuoteResult(
                    ticker = cleanTicker,
                    price = price,
                    fetchedDate = LocalDate.now().toString()
                )
            }
        }
    }
}
