/** @file Auth navigation, provider selection and session-independent deletion recovery without implying completion. */

import React from 'react';
import { Platform } from 'react-native';
import { fireEvent, render, waitFor, within } from '@testing-library/react-native';
import LoginScreen from '../../app/(auth)/login';
import RegisterScreen from '../../app/(auth)/register';
import { useAuth, type PendingProviderRegistration } from './AuthContext';
import { SocialAuthButtons } from './SocialAuthButtons';
import { Link, useLocalSearchParams } from 'expo-router';
import { CALIBRATE_PRODUCT_LINKS } from '@calibrate/shared/product';

jest.mock('./AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('./SocialAuthButtons', () => ({
    SocialAuthButtons: jest.fn(({ onPress, disabled }: { onPress: (provider: string) => void; disabled: boolean }) =>
        require('react').createElement(require('react-native').Button, { title: 'Sign in with Google', disabled, onPress: () => onPress('google.com') }))
}));
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('@expo/vector-icons/Ionicons', () => () => null);
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 })
}));
jest.mock('expo-router', () => {
    const ReactActual = jest.requireActual<typeof React>('react');
    return {
        useLocalSearchParams: jest.fn(),
        useFocusEffect: (effect: React.EffectCallback) => ReactActual.useEffect(effect, [effect]),
        Link: jest.fn(({ children }: { children: React.ReactNode }) =>
            ReactActual.createElement(require('react-native').Text, null, children))
    };
});

const mockUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;
const mockUseLocalSearchParams = useLocalSearchParams as jest.MockedFunction<typeof useLocalSearchParams>;
const mockLink = Link as unknown as jest.Mock;
const SELF_HOSTED_URL = 'http://127.0.0.1:3300';
const HOSTED_URL = 'https://calibratehealth.app';

function authContextStub() {
    return {
        register: jest.fn(async () => true),
        login: jest.fn(async () => true),
        signInWithProvider: jest.fn(async (): Promise<PendingProviderRegistration | null> => null),
        serverUrl: 'http://10.0.2.2:3000',
        authError: null,
        accountDeletionCleanupNotice: null,
        acknowledgeAccountDeletionCleanupNotice: jest.fn(async () => undefined)
    };
}

function expectAuthLink(pathname: string, method?: string) {
    const linkProps = mockLink.mock.calls
        .map(([props]) => props)
        .find((props) => method ? props.href?.pathname === pathname && props.href.params?.method === method : props.href === pathname);
    expect(linkProps).toBeDefined();
    expect(linkProps.href).toEqual(method ? { pathname, params: { method } } : pathname);
    expect(linkProps.children.props.accessibilityRole).toBe('link');
}

describe('fixed-backend auth screens', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockUseLocalSearchParams.mockReturnValue({ serverUrl: SELF_HOSTED_URL, method: 'email' });
        mockUseAuth.mockReturnValue(authContextStub() as unknown as ReturnType<typeof useAuth>);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it.each([
        ['unknown', 'Deletion could not be confirmed'],
        ['pending', 'Deletion request accepted']
    ])('shows %s deletion guidance without requiring sign-in', async (outcome, title) => {
        const auth = authContextStub();
        mockUseAuth.mockReturnValue({
            ...auth,
            accountDeletionCleanupNotice: { version: 1, outcome }
        } as unknown as ReturnType<typeof useAuth>);
        const screen = await render(<LoginScreen />);
        expect(screen.getByText(title)).toBeTruthy();
        expect(screen.queryByText('Account deleted')).toBeNull();
        await fireEvent.press(screen.getByText('I understand'));
        expect(auth.acknowledgeAccountDeletionCleanupNotice).toHaveBeenCalled();
    });

    it('offers native providers on the welcome screen alongside email actions', async () => {
        const auth = authContextStub();
        mockUseAuth.mockReturnValue(auth as unknown as ReturnType<typeof useAuth>);
        mockUseLocalSearchParams.mockReturnValue({ serverUrl: SELF_HOSTED_URL });
        const screen = await render(<LoginScreen />);
        expect(screen.queryByLabelText('Password')).toBeNull();
        expectAuthLink('/(auth)/login', 'email');
        expectAuthLink('/(auth)/register');
        await fireEvent.press(screen.getByText('Sign in with Google'));
        expect(auth.signInWithProvider).toHaveBeenCalledWith('google.com', expect.anything());
        expect(jest.mocked(SocialAuthButtons).mock.calls.at(-1)?.[0].serverUrl).toBe(auth.serverUrl);
        expect(screen.queryByLabelText('Server URL')).toBeNull();
        expect(auth.login).not.toHaveBeenCalled();
    });

    it('collects consent for a new provider account without email fields or a second provider prompt', async () => {
        const auth = authContextStub();
        const complete = jest.fn(async () => true);
        auth.signInWithProvider.mockResolvedValueOnce({ requiresLegalAcceptance: true, complete, cancel: jest.fn() });
        auth.serverUrl = HOSTED_URL;
        mockUseLocalSearchParams.mockReturnValue({});
        mockUseAuth.mockReturnValue(auth as unknown as ReturnType<typeof useAuth>);
        const screen = await render(<LoginScreen />);
        await fireEvent.press(screen.getByText('Sign in with Google'));
        await screen.findByText('Finish creating your account');
        expect(screen.queryByLabelText('Email')).toBeNull();
        await fireEvent.press(screen.getByLabelText('Create account'));
        expect(complete).not.toHaveBeenCalled();
        expect(screen.getByRole('alert')).toHaveTextContent('Review and accept both legal documents to create an account.');
        for (const checkbox of screen.getAllByRole('checkbox')) await fireEvent.press(checkbox);
        await fireEvent.press(screen.getByLabelText('Create account'));
        expect(complete).toHaveBeenCalledWith({ acceptTerms: true, acceptPrivacy: true });
        expect(auth.signInWithProvider).toHaveBeenCalledTimes(1);
        expect(auth.register).not.toHaveBeenCalled();
    });

    it('ignores legacy server parameters and links directly to registration', async () => {
        const screen = await render(<LoginScreen />);

        expect(screen.queryByText(SELF_HOSTED_URL)).toBeNull();
        expect(screen.queryByLabelText('Show advanced connection options')).toBeNull();
        expect(screen.queryByLabelText('Server URL')).toBeNull();
        expectAuthLink('/(auth)/register');
    });

    it('ignores legacy server parameters and links directly to sign-in', async () => {
        const screen = await render(<RegisterScreen />);

        expect(screen.queryByText(SELF_HOSTED_URL)).toBeNull();
        expect(screen.queryByLabelText('Show advanced connection options')).toBeNull();
        expect(screen.queryByLabelText('Server URL')).toBeNull();
        expectAuthLink('/(auth)/login', 'email');
    });

    it('submits login credentials without a backend override', async () => {
        const auth = authContextStub();
        mockUseAuth.mockReturnValue(auth as unknown as ReturnType<typeof useAuth>);
        const screen = await render(<LoginScreen />);

        await fireEvent.changeText(screen.getByLabelText('Email'), 'user@example.com');
        await fireEvent.changeText(screen.getByLabelText('Password'), 'secret');
        await fireEvent.press(screen.getByLabelText('Sign in'));

        await waitFor(() => {
            expect(auth.login).toHaveBeenCalledWith('user@example.com', 'secret');
        });
    });

    it('submits registration credentials without a backend override', async () => {
        const auth = authContextStub();
        mockUseAuth.mockReturnValue(auth as unknown as ReturnType<typeof useAuth>);
        const screen = await render(<RegisterScreen />);

        await fireEvent.changeText(screen.getByLabelText('Email'), 'new@example.com');
        await fireEvent.changeText(screen.getByLabelText('Password'), 'secret12');
        await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'secret12');
        expect(screen.queryByRole('checkbox')).toBeNull();
        await fireEvent.press(screen.getByLabelText('Create account'));

        await waitFor(() => {
            expect(auth.register).toHaveBeenCalledWith('new@example.com', 'secret12', {
                acceptTerms: false,
                acceptPrivacy: false
            });
        });
    });

    it('shows actionable registration credential validation', async () => {
        const auth = authContextStub();
        mockUseAuth.mockReturnValue(auth as unknown as ReturnType<typeof useAuth>);
        const screen = await render(<RegisterScreen />);

        await fireEvent.changeText(screen.getByLabelText('Email'), 'not-an-email');
        await fireEvent.changeText(screen.getByLabelText('Password'), 'secret12');
        await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'secret12');
        await fireEvent.press(screen.getByLabelText('Create account'));

        expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email address.');
        expect(auth.register).not.toHaveBeenCalled();

        await fireEvent.changeText(screen.getByLabelText('Email'), 'new@example.com');
        await fireEvent.changeText(screen.getByLabelText('Password'), 'short');
        await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'short');
        await fireEvent.press(screen.getByLabelText('Create account'));

        expect(screen.getByRole('alert')).toHaveTextContent('Password must be at least 8 characters.');

        const oversizedPassword = String.fromCodePoint(0x1f600).repeat(19);
        await fireEvent.changeText(screen.getByLabelText('Password'), oversizedPassword);
        await fireEvent.changeText(screen.getByLabelText('Confirm password'), oversizedPassword);
        await fireEvent.press(screen.getByLabelText('Create account'));

        expect(screen.getByRole('alert')).toHaveTextContent('Password must be at most 72 bytes.');
        expect(auth.register).not.toHaveBeenCalled();
    });


    it('requires both legal choices for hosted account creation', async () => {
        const auth = authContextStub();
        auth.serverUrl = HOSTED_URL;
        mockUseAuth.mockReturnValue(auth as unknown as ReturnType<typeof useAuth>);
        const screen = await render(<RegisterScreen />);

        await fireEvent.changeText(screen.getByLabelText('Email'), 'new@example.com');
        await fireEvent.changeText(screen.getByLabelText('Password'), 'password123');
        await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'password123');
        await fireEvent.press(screen.getByLabelText('Create account'));

        expect(screen.getByRole('alert')).toHaveTextContent('Review and accept both legal documents to create an account.');
        expect(auth.register).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('accept-terms'));
        await fireEvent.press(screen.getByTestId('accept-privacy'));
        await fireEvent.press(screen.getByLabelText('Create account'));
        await waitFor(() => expect(auth.register).toHaveBeenCalledWith('new@example.com', 'password123', {
            acceptTerms: true, acceptPrivacy: true
        }));
    });
    it('hides server selection and uses the serving server on web', async () => {
        jest.replaceProperty(Platform, 'OS', 'web');
        const auth = authContextStub();
        mockUseAuth.mockReturnValue(auth as unknown as ReturnType<typeof useAuth>);
        const screen = await render(<LoginScreen />);

        expect(screen.queryByText(SELF_HOSTED_URL)).toBeNull();
        expect(screen.queryByLabelText('Show advanced connection options')).toBeNull();

        await fireEvent.changeText(screen.getByLabelText('Email'), 'user@example.com');
        await fireEvent.changeText(screen.getByLabelText('Password'), 'secret');
        await fireEvent.press(screen.getByLabelText('Sign in'));

        await waitFor(() => {
            expect(auth.login).toHaveBeenCalledWith(
                'user@example.com',
                'secret'
            );
        });
        expect(mockLink.mock.calls.some(([props]) => props.href === '/(auth)/register')).toBe(true);
    });

    it('uses canonical privacy, terms, and support destinations on auth surfaces', async () => {
        await render(<LoginScreen />);
        await render(<RegisterScreen />);

        const destinations = mockLink.mock.calls.map(([props]) => props.href);
        expect(destinations).toEqual(expect.arrayContaining([
            CALIBRATE_PRODUCT_LINKS.privacy,
            CALIBRATE_PRODUCT_LINKS.terms,
            CALIBRATE_PRODUCT_LINKS.support
        ]));
    });

    it('restores the create-account action after registration fails', async () => {
        const auth = authContextStub();
        auth.register.mockRejectedValueOnce(new Error('Unable to create account'));
        mockUseAuth.mockReturnValue(auth as unknown as ReturnType<typeof useAuth>);
        const screen = await render(<RegisterScreen />);

        await fireEvent.changeText(screen.getByLabelText('Email'), 'existing@example.com');
        await fireEvent.changeText(screen.getByLabelText('Password'), 'secret12');
        await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'secret12');
        await fireEvent.press(screen.getByLabelText('Create account'));

        await waitFor(() => {
            expect(screen.getByRole('alert')).toHaveTextContent('Unable to create account. Try again.');
        });
        const createAccountButton = screen.getByRole('button', { name: 'Create account' });
        expect(within(createAccountButton).getByText('Create account')).toBeTruthy();
    });

    it('prevents account creation when password confirmation does not match', async () => {
        const auth = authContextStub();
        mockUseAuth.mockReturnValue(auth as unknown as ReturnType<typeof useAuth>);
        const screen = await render(<RegisterScreen />);

        await fireEvent.changeText(screen.getByLabelText('Email'), 'new@example.com');
        await fireEvent.changeText(screen.getByLabelText('Password'), 'secret12');
        await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'different12');
        await fireEvent.press(screen.getByLabelText('Create account'));

        expect(screen.getByRole('alert')).toHaveTextContent('Passwords do not match.');
        expect(auth.register).not.toHaveBeenCalled();
    });
});
