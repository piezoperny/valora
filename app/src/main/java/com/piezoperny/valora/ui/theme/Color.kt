package com.piezoperny.valora.ui.theme

import androidx.compose.ui.graphics.Color

// Light Cozy Pastel Minimal palette
val CreamCanvas = Color(0xFFFAF8F5)
val CreamSurface = Color(0xFFFFFFFF)
val CreamSurfaceVariant = Color(0xFFF3EFEA)
val WarmOutline = Color(0xFFE7E1D8)
val InkPrimary = Color(0xFF171918)
val InkSecondary = Color(0xFF6B706C)

// Dark Soft Charcoal palette
val CharcoalCanvas = Color(0xFF111312)
val CharcoalSurface = Color(0xFF1B1E1C)
val CharcoalSurfaceVariant = Color(0xFF242926)
val CharcoalOutline = Color(0xFF2F3531)
val DarkInkPrimary = Color(0xFFF3F5F3)
val DarkInkSecondary = Color(0xFF9BA19D)

// Brand & Semantic Accents (Sage Mint + Coral + Soft Lavender)
val SageMint = Color(0xFF4CAF82)
val SageMintSoft = Color(0xFFE6F4ED)
val SageMintDarkSoft = Color(0xFF1C3528)

val CoralExpense = Color(0xFFE57373)
val CoralExpenseSoft = Color(0xFFFDECEC)
val CoralDarkSoft = Color(0xFF3A2020)

val SoftLavender = Color(0xFF8C9EFF)
val AmberWarm = Color(0xFFF4A261)

fun parseHexColor(hex: String, fallback: Color = Color(0xFF9AA5B1)): Color {
    return runCatching {
        Color(android.graphics.Color.parseColor(hex))
    }.getOrDefault(fallback)
}
