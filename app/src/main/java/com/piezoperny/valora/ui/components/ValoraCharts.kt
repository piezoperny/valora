package com.piezoperny.valora.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.piezoperny.valora.domain.CategoryBreakdownItem
import com.piezoperny.valora.domain.TimelinePoint
import com.piezoperny.valora.ui.FormatUtils
import com.piezoperny.valora.ui.theme.AmberWarm
import com.piezoperny.valora.ui.theme.CoralExpense
import com.piezoperny.valora.ui.theme.SageMint
import com.piezoperny.valora.ui.theme.parseHexColor
import kotlin.math.roundToInt

@Composable
fun NetWorthScrubChart(
    points: List<TimelinePoint>,
    includeRunway: Boolean,
    currency: String,
    onScrubPoint: (TimelinePoint?) -> Unit,
    modifier: Modifier = Modifier
) {
    val displayPoints = remember(points, includeRunway) {
        if (includeRunway) points else points.filter { it.projectedNoIncomeNw == null }
    }
    if (displayPoints.size < 2) {
        Box(
            modifier = modifier
                .fillMaxWidth()
                .height(170.dp),
            contentAlignment = Alignment.Center
        ) {
            Text(
                text = "Add or import monthly snapshots to see your Net Worth curve",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        return
    }

    var scrubbedIndex by remember { mutableStateOf<Int?>(null) }
    val lineColor = SageMint
    val projectionColor = AmberWarm
    val gridColor = MaterialTheme.colorScheme.outline.copy(alpha = 0.4f)

    val values = displayPoints.map { it.projectedNoIncomeNw ?: it.netWorth }
    val minVal = (values.minOrNull() ?: 0.0) * 0.95
    val maxVal = (values.maxOrNull() ?: 1.0).coerceAtLeast(minVal + 1.0)
    val range = (maxVal - minVal).coerceAtLeast(1.0)

    Canvas(
        modifier = modifier
            .fillMaxWidth()
            .height(180.dp)
            .pointerInput(displayPoints) {
                detectTapGestures { offset ->
                    val idx = ((offset.x / size.width) * (displayPoints.size - 1))
                        .roundToInt()
                        .coerceIn(0, displayPoints.lastIndex)
                    scrubbedIndex = if (scrubbedIndex == idx) null else idx
                    onScrubPoint(scrubbedIndex?.let { displayPoints[it] })
                }
            }
            .pointerInput(displayPoints) {
                detectHorizontalDragGestures(
                    onDragEnd = {
                        scrubbedIndex = null
                        onScrubPoint(null)
                    },
                    onDragCancel = {
                        scrubbedIndex = null
                        onScrubPoint(null)
                    },
                    onHorizontalDrag = { change, _ ->
                        val idx = ((change.position.x / size.width) * (displayPoints.size - 1))
                            .roundToInt()
                            .coerceIn(0, displayPoints.lastIndex)
                        scrubbedIndex = idx
                        onScrubPoint(displayPoints[idx])
                    }
                )
            }
    ) {
        val w = size.width
        val h = size.height
        val topPad = 12.dp.toPx()
        val bottomPad = 12.dp.toPx()
        val usableH = h - topPad - bottomPad

        fun xFor(i: Int) = (i.toFloat() / (displayPoints.size - 1)) * w
        fun yFor(v: Double) = topPad + usableH - (((v - minVal) / range).toFloat() * usableH)

        // Subtle horizontal baseline
        drawLine(
            color = gridColor,
            start = Offset(0f, h - bottomPad),
            end = Offset(w, h - bottomPad),
            strokeWidth = 1.dp.toPx()
        )

        val actualLastIdx = displayPoints.indexOfLast { it.projectedNoIncomeNw == null }
            .coerceAtLeast(0)

        val actualPath = Path()
        val fillPath = Path()
        for (i in 0..actualLastIdx) {
            val x = xFor(i)
            val y = yFor(displayPoints[i].netWorth)
            if (i == 0) {
                actualPath.moveTo(x, y)
                fillPath.moveTo(x, h - bottomPad)
                fillPath.lineTo(x, y)
            } else {
                actualPath.lineTo(x, y)
                fillPath.lineTo(x, y)
            }
        }
        fillPath.lineTo(xFor(actualLastIdx), h - bottomPad)
        fillPath.close()

        drawPath(
            path = fillPath,
            brush = Brush.verticalGradient(
                colors = listOf(lineColor.copy(alpha = 0.24f), Color.Transparent),
                startY = topPad,
                endY = h
            )
        )
        drawPath(
            path = actualPath,
            color = lineColor,
            style = Stroke(width = 2.6.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
        )

        // Optional dashed 1Y no-income runway line
        if (includeRunway && actualLastIdx < displayPoints.lastIndex) {
            val projPath = Path()
            projPath.moveTo(xFor(actualLastIdx), yFor(displayPoints[actualLastIdx].netWorth))
            for (i in (actualLastIdx + 1)..displayPoints.lastIndex) {
                val pVal = displayPoints[i].projectedNoIncomeNw ?: displayPoints[i].netWorth
                projPath.lineTo(xFor(i), yFor(pVal))
            }
            drawPath(
                path = projPath,
                color = projectionColor,
                style = Stroke(
                    width = 2.2.dp.toPx(),
                    cap = StrokeCap.Round,
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(12f, 10f), 0f)
                )
            )
        }

        // Scrub indicator
        scrubbedIndex?.let { idx ->
            val sx = xFor(idx)
            val sVal = displayPoints[idx].projectedNoIncomeNw ?: displayPoints[idx].netWorth
            val sy = yFor(sVal)
            val dotColor = if (displayPoints[idx].projectedNoIncomeNw != null) projectionColor else lineColor
            drawLine(
                color = dotColor.copy(alpha = 0.45f),
                start = Offset(sx, 0f),
                end = Offset(sx, h),
                strokeWidth = 1.5.dp.toPx()
            )
            drawCircle(color = dotColor, radius = 6.dp.toPx(), center = Offset(sx, sy))
            drawCircle(color = Color.White, radius = 3.dp.toPx(), center = Offset(sx, sy))
        }
    }
}

@Composable
fun CategoryDonutChart(
    items: List<CategoryBreakdownItem>,
    currency: String,
    modifier: Modifier = Modifier
) {
    val total = items.sumOf { it.totalAmount }
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(210.dp),
        contentAlignment = Alignment.Center
    ) {
        if (items.isEmpty() || total <= 0.0) {
            Text(
                text = "No expenses in this period",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            return@Box
        }

        Canvas(modifier = Modifier.fillMaxSize().padding(16.dp)) {
            val diameter = size.minDimension
            val topLeft = Offset((size.width - diameter) / 2f, (size.height - diameter) / 2f)
            val arcSize = Size(diameter, diameter)
            val strokeWidth = 26.dp.toPx()
            var startAngle = -90f
            val gap = if (items.size > 1) 2.5f else 0f

            for (item in items) {
                val sweep = ((item.totalAmount / total) * 360.0).toFloat()
                if (sweep > gap) {
                    drawArc(
                        color = parseHexColor(item.colorHex),
                        startAngle = startAngle + gap / 2f,
                        sweepAngle = sweep - gap,
                        useCenter = false,
                        topLeft = topLeft,
                        size = arcSize,
                        style = Stroke(width = strokeWidth, cap = StrokeCap.Round)
                    )
                }
                startAngle += sweep
            }
        }

        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                text = "Total Spent",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Text(
                text = FormatUtils.formatCompactMoney(total, currency),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold
            )
        }
    }
}

@Composable
fun CashflowBarChart(
    points: List<TimelinePoint>,
    modifier: Modifier = Modifier
) {
    val recent = points.filter { it.projectedNoIncomeNw == null }.takeLast(8)
    if (recent.isEmpty()) {
        Box(
            modifier = modifier
                .fillMaxWidth()
                .height(160.dp),
            contentAlignment = Alignment.Center
        ) {
            Text(
                text = "No cashflow history yet",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        return
    }

    val maxVal = recent.maxOf { maxOf(it.income, it.expenses, it.movingAvgExpenses12m ?: 0.0) }
        .coerceAtLeast(1.0)
    val incomeColor = SageMint
    val expenseColor = CoralExpense
    val maColor = AmberWarm

    Canvas(
        modifier = modifier
            .fillMaxWidth()
            .height(170.dp)
            .padding(vertical = 8.dp)
    ) {
        val groupWidth = size.width / recent.size
        val barWidth = (groupWidth * 0.28f).coerceAtMost(18.dp.toPx())
        val gap = 4.dp.toPx()
        val chartH = size.height

        val maPath = Path()
        var maStarted = false

        recent.forEachIndexed { idx, pt ->
            val cx = idx * groupWidth + groupWidth / 2f
            val incH = ((pt.income / maxVal) * chartH).toFloat()
            val expH = ((pt.expenses / maxVal) * chartH).toFloat()

            drawRoundRect(
                color = incomeColor,
                topLeft = Offset(cx - barWidth - gap / 2f, chartH - incH),
                size = Size(barWidth, incH),
                cornerRadius = CornerRadius(6.dp.toPx(), 6.dp.toPx())
            )
            drawRoundRect(
                color = expenseColor,
                topLeft = Offset(cx + gap / 2f, chartH - expH),
                size = Size(barWidth, expH),
                cornerRadius = CornerRadius(6.dp.toPx(), 6.dp.toPx())
            )

            pt.movingAvgExpenses12m?.let { ma ->
                val y = chartH - ((ma / maxVal) * chartH).toFloat()
                if (!maStarted) {
                    maPath.moveTo(cx, y)
                    maStarted = true
                } else {
                    maPath.lineTo(cx, y)
                }
            }
        }

        if (maStarted) {
            drawPath(
                path = maPath,
                color = maColor,
                style = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round)
            )
        }
    }
}
