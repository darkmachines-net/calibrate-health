/** @file Native export sharing and the shared deletion workflow. */

import type { AccountExport } from '@calibrate/api-client';
export { deleteAccountAndClearLocalData } from './accountDeletion';
import {
    ACCOUNT_EXPORT_MIME_TYPE,
    buildAccountExportFilename,
    serializeAccountExport
} from './accountData.shared';

export {
    canSubmitAccountDeletion,
    DELETE_ACCOUNT_CONFIRMATION,
    serializeAccountExport
} from './accountData.shared';

type ShareFile = {
    uri: string;
    exists: boolean;
    create: (options?: { overwrite?: boolean }) => void;
    write: (content: string) => Promise<void>;
    delete: () => void;
};

type AccountExportSharingDependencies = {
    isSharingAvailable: () => Promise<boolean>;
    createCacheFile: (filename: string) => ShareFile;
    share: (uri: string, options: { mimeType: string; dialogTitle: string }) => Promise<void>;
};

async function loadSharingDependencies(): Promise<AccountExportSharingDependencies> {
    const [fileSystem, Sharing] = await Promise.all([
        import('expo-file-system'),
        import('expo-sharing')
    ]);
    return {
        isSharingAvailable: Sharing.isAvailableAsync,
        createCacheFile: (filename) => new fileSystem.File(fileSystem.Paths.cache, filename),
        share: Sharing.shareAsync
    };
}

/** Shares a short-lived cache file and removes it whether sharing succeeds or fails. */
export async function shareAccountExport(
    accountExport: AccountExport,
    dependencies?: AccountExportSharingDependencies
): Promise<void> {
    const sharingDependencies = dependencies ?? await loadSharingDependencies();
    if (!(await sharingDependencies.isSharingAvailable())) {
        throw new Error('File sharing is unavailable on this device.');
    }

    const file = sharingDependencies.createCacheFile(buildAccountExportFilename(accountExport.exported_at));
    try {
        file.create({ overwrite: true });
        await file.write(serializeAccountExport(accountExport));
        await sharingDependencies.share(file.uri, {
            mimeType: ACCOUNT_EXPORT_MIME_TYPE,
            dialogTitle: 'Share calibrate account export'
        });
    } finally {
        if (file.exists) file.delete();
    }
}
