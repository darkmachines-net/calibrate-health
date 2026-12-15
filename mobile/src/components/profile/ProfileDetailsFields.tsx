/** @file Profile editor fields for identity, activity and height in the selected account unit. */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import {
    HEIGHT_UNITS,
    type ActivityLevel,
    type HeightUnit,
    type Sex
} from '@calibrate/shared';
import { spacing } from '../../theme';
import { SEX_OPTIONS } from '../../utils/profileOptions';
import { AppChip } from '../AppChip';
import { AppText } from '../AppText';
import { DatePickerField } from '../DatePickerField';
import { NumberStepperField } from '../NumberStepperField';
import { ActivityLevelSelector } from './ActivityLevelSelector';

type ProfileIdentityFieldsProps = {
    dateOfBirth: string;
    minimumDate: string;
    maximumDate: string;
    onDateOfBirthChange: (value: string) => void;
    sex: Sex | null;
    onSexChange: (value: Sex) => void;
};

/** Edit birth date within the supplied bounds and select sex for calorie planning. */
export const ProfileIdentityFields: React.FC<ProfileIdentityFieldsProps> = ({
    dateOfBirth,
    minimumDate,
    maximumDate,
    onDateOfBirthChange,
    sex,
    onSexChange
}) => (
    <>
        <DatePickerField
            label="Date of birth"
            value={dateOfBirth}
            onChangeDate={onDateOfBirthChange}
            minimumDate={minimumDate}
            maximumDate={maximumDate}
            fallbackDate="1990-01-01"
        />
        <AppText variant="label">Sex</AppText>
        <View style={styles.chips}>
            {SEX_OPTIONS.map((option) => (
                <AppChip
                    key={option.value}
                    label={option.label}
                    selected={sex === option.value}
                    onPress={() => onSexChange(option.value)}
                />
            ))}
        </View>
    </>
);

type ProfileEnergyFieldsProps = {
    activityLevel: ActivityLevel | null;
    onActivityLevelChange: (value: ActivityLevel) => void;
    heightUnit: HeightUnit;
    heightCm: string;
    onHeightCmChange: (value: string) => void;
    heightFeet: string;
    onHeightFeetChange: (value: string) => void;
    heightInches: string;
    onHeightInchesChange: (value: string) => void;
};

/** Edit activity and height using the saved unit, pairing feet and inches in one row. */
export const ProfileEnergyFields: React.FC<ProfileEnergyFieldsProps> = ({
    activityLevel,
    onActivityLevelChange,
    heightUnit,
    heightCm,
    onHeightCmChange,
    heightFeet,
    onHeightFeetChange,
    heightInches,
    onHeightInchesChange
}) => (
    <>
        <ActivityLevelSelector value={activityLevel} onChange={onActivityLevelChange} />
        {heightUnit === HEIGHT_UNITS.CM ? (
            <NumberStepperField
                label="Height"
                value={heightCm}
                onChangeText={onHeightCmChange}
                step={1}
                min={100}
                max={250}
                suffix="cm"
            />
        ) : (
            <View style={styles.heightRow}>
                <NumberStepperField
                    label="Feet"
                    value={heightFeet}
                    onChangeText={onHeightFeetChange}
                    step={1}
                    min={3}
                    max={8}
                    containerStyle={styles.heightRowField}
                />
                <NumberStepperField
                    label="Inches"
                    value={heightInches}
                    onChangeText={onHeightInchesChange}
                    step={1}
                    min={0}
                    max={11}
                    containerStyle={styles.heightRowField}
                />
            </View>
        )}
    </>
);

const styles = StyleSheet.create({
    chips: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: spacing.sm
    },
    heightRow: {
        flexDirection: 'row',
        gap: spacing.md
    },
    heightRowField: {
        flex: 1
    }
});
