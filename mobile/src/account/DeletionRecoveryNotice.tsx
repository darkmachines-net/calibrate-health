/** @file Show durable deletion guidance before sign-in or on the account screen after an interrupted request. */
import { useAuth } from '../auth/AuthContext';
import { AppButton } from '../components/AppButton';
import { AppNotice } from '../components/AppNotice';
import { SectionHeader } from '../components/SectionHeader';
import { accountDeletionCleanupGuidance, deletionNoticeTitle } from './accountDeletionNotice';

/** Surface only the current account's notice, including recovery when the session has been revoked. */
export function DeletionRecoveryNotice() {
    const { user, serverUrl, accountDeletionCleanupNotice: notice, acknowledgeAccountDeletionCleanupNotice } = useAuth();
    if (!notice || (notice.scope && (notice.scope.serverUrl !== serverUrl || (user && user.id !== notice.scope.userId)))) return null;
    return (
        <AppNotice tone="warning" accessibilityLiveRegion="polite">
            <SectionHeader title={deletionNoticeTitle(notice)} description={accountDeletionCleanupGuidance(notice)} />
            <AppButton
                title="I understand"
                variant="secondary"
                disabled={notice.resume}
                onPress={() => void acknowledgeAccountDeletionCleanupNotice()}
            />
        </AppNotice>
    );
}
