/** @file Controlled combobox adapter for callers that manage dismissal after selection. */

import { Combobox, type ComboboxOption } from './Combobox';

export type OverlaySelectOption<T extends string> = ComboboxOption<T>;

type OverlaySelectProps<T extends string> = {
    accessibilityLabel: string;
    value: T;
    options: Array<OverlaySelectOption<T>>;
    isOpen: boolean;
    onToggle: () => void;
    onChange: (value: T) => void;
};

/**
 * Forward open-state changes to the owner and leave the menu open until the owner dismisses it.
 */
export function OverlaySelect<T extends string>({
    accessibilityLabel,
    value,
    options,
    isOpen,
    onToggle,
    onChange
}: OverlaySelectProps<T>) {
    return (
        <Combobox
            label={accessibilityLabel}
            value={value}
            options={options}
            open={isOpen}
            onOpenChange={(nextOpen) => {
                if (nextOpen !== isOpen) onToggle();
            }}
            onChange={onChange}
            hideLabel
            closeOnSelect={false}
        />
    );
}
