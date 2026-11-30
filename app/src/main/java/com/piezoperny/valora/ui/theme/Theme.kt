package com.piezoperny.valora.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.piezoperny.valora.data.preferences.ThemeMode

private val ValoraLightScheme = lightColorScheme(
    primary = SageMint,
    onPrimary = CreamSurface,
    primaryContainer = SageMintSoft,
    onPrimaryContainer = InkPrimary,
    secondary = SoftLavender,
    background = CreamCanvas,
    onBackground = InkPrimary,
    surface = CreamSurface,
    onSurface = InkPrimary,
    surfaceVariant = CreamSurfaceVariant,
    onSurfaceVariant = InkSecondary,
    outline = WarmOutline,
    error = CoralExpense,
    errorContainer = CoralExpenseSoft
)

private val ValoraDarkScheme = darkColorScheme(
    primary = SageMint,
    onPrimary = CharcoalCanvas,
    primaryContainer = SageMintDarkSoft,
    onPrimaryContainer = DarkInkPrimary,
    secondary = SoftLavender,
    background = CharcoalCanvas,
    onBackground = DarkInkPrimary,
    surface = CharcoalSurface,
    onSurface = DarkInkPrimary,
    surfaceVariant = CharcoalSurfaceVariant,
    onSurfaceVariant = DarkInkSecondary,
    outline = CharcoalOutline,
    error = CoralExpense,
    errorContainer = CoralDarkSoft
)

val ValoraShapes = Shapes(
    small = RoundedCornerShape(14.dp),
    medium = RoundedCornerShape(22.dp),
    large = RoundedCornerShape(28.dp),
    extraLarge = RoundedCornerShape(32.dp)
)

val ValoraTypography = Typography(
    displaySmall = TextStyle(
        fontSize = 34.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.8).sp,
        fontFeatureSettings = "tnum"
    ),
    headlineMedium = TextStyle(
        fontSize = 24.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.4).sp,
        fontFeatureSettings = "tnum"
    ),
    titleLarge = TextStyle(
        fontSize = 19.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.2).sp
    ),
    titleMedium = TextStyle(
        fontSize = 15.sp,
        fontWeight = FontWeight.SemiBold
    ),
    bodyMedium = TextStyle(
        fontSize = 14.sp,
        fontWeight = FontWeight.Normal
    ),
    labelMedium = TextStyle(
        fontSize = 12.sp,
        fontWeight = FontWeight.Medium,
        fontFeatureSettings = "tnum"
    )
)

@Composable
fun ValoraTheme(
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    content: @Composable () -> Unit
) {
    val darkTheme = when (themeMode) {
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
        ThemeMode.LIGHT -> false
        ThemeMode.DARK -> true
    }

    MaterialTheme(
        colorScheme = if (darkTheme) ValoraDarkScheme else ValoraLightScheme,
        shapes = ValoraShapes,
        typography = ValoraTypography,
        content = content
    )
}
