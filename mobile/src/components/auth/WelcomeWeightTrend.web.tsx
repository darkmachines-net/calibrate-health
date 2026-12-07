/** @file Display a browser welcome example of the Progress chart using fixed, illustrative readings. */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { TrendMetricEntry } from '@calibrate/api-client';
import { radius, spacing, typography, useAppTheme } from '../../theme';
import { formatWeight } from '../../utils/format';
import { AppCard } from '../AppCard';
import { AppText } from '../AppText';
import { buildWeightTrendVisualization, TrendChartLegend, useWeightTrendChartTypography, WeightTrendChart } from '../WeightTrendChart';

// The example matches the welcome design. These values never depend on account data.
const EXAMPLE_READINGS = [
    ['2026-11-03', 90, 90],
    ['2026-11-06', 89.6, 89.82],
    ['2026-11-09', 89.9, 89.65],
    ['2026-11-12', 89.3, 89.47],
    ['2026-11-15', 89.17, 89.29],
    ['2026-11-18', 89.42, 89.11],
    ['2026-11-21', 88.8, 88.93],
    ['2026-11-24', 89.1, 88.76],
    ['2026-11-27', 88.31, 88.58],
    ['2026-11-30', 88.6, 88.4]
] as const;
const EXAMPLE_TREND_WEIGHT = EXAMPLE_READINGS.at(-1)![2];
const EXAMPLE_GOAL_WEIGHT = 87;
// A fixed illustrative interval keeps the range visible at the welcome chart's smaller scale.
const EXAMPLE_MARGIN_KG = 0.42;
const EXAMPLE_METRICS: TrendMetricEntry[] = EXAMPLE_READINGS.map(([date, weight, trend_weight], index) => ({
    id: index,
    date,
    weight,
    user_id: 0,
    body_fat_percent: null,
    trend_is_materialized: true,
    trend_weight,
    trend_ci_lower: trend_weight - EXAMPLE_MARGIN_KG,
    trend_ci_upper: trend_weight + EXAMPLE_MARGIN_KG,
    trend_std: EXAMPLE_MARGIN_KG / 1.96
}));
// Reserve a readable plot in each layout, with width measured from the actual card.
const COMPACT_CHART_HEIGHT = 138;
const WIDE_CHART_HEIGHT = 154;

/** Show a sample trend and goal with the same scale-reading, estimate, and range marks as Progress. */
export function WelcomeWeightTrend({ spacious }: { spacious: boolean }) {
    const { colors } = useAppTheme();
    const [width, setWidth] = useState(0);
    const { axisScale, axisPadding, axisFontSize, axisProbe } = useWeightTrendChartTypography();
    const height = (spacious ? WIDE_CHART_HEIGHT : COMPACT_CHART_HEIGHT) * axisScale;
    const chart = buildWeightTrendVisualization(EXAMPLE_METRICS, {
        width,
        height,
        minHeight: height,
        padding: axisPadding
    });

    return (
        <View style={[styles.frame, spacious && styles.spaciousFrame, { backgroundColor: colors.summaryContainer }]}
            testID="hosted-welcome-weight-trend">
            <AppCard density={spacious ? 'comfortable' : 'compact'} style={{ backgroundColor: colors.surface }}>
                <View style={styles.row}>
                    <AppText variant="card">Weight trend</AppText>
                    <AppText variant="caption">28-day example</AppText>
                </View>
                <View style={styles.row}>
                    <View style={styles.value}>
                        <AppText variant="caption">Trend weight</AppText>
                        <AppText style={typography.styles.measurement}>{formatWeight(EXAMPLE_TREND_WEIGHT, 'KG')}</AppText>
                    </View>
                    <View style={styles.value}>
                        <AppText variant="caption">Goal weight</AppText>
                        <AppText style={typography.styles.measurement}>{formatWeight(EXAMPLE_GOAL_WEIGHT, 'KG')}</AppText>
                    </View>
                </View>
                {axisProbe}
                <View style={{ height }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
                    <WeightTrendChart
                        chartLayout={chart}
                        unit="KG"
                        accessibleChartSummary="Example weight trend over 28 days. Daily weigh-ins fluctuate while the underlying trend falls from 90 to 88.4 kilograms."
                        padding={axisPadding}
                        axisFontSize={axisFontSize}
                    />
                </View>
                <TrendChartLegend />
            </AppCard>
        </View>
    );
}

const styles = StyleSheet.create({
    frame: { padding: spacing.md, borderRadius: radius.lg },
    spaciousFrame: { padding: spacing.xl, borderRadius: radius.xl },
    row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: spacing.sm },
    value: { flexGrow: 1, flexBasis: '40%', gap: spacing.xs }
});
