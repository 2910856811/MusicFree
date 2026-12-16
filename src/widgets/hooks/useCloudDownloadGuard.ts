import { useCallback } from 'react';
import { Platform } from 'react-native';

import { useT } from '@/i18n';
import {
    openStorageSettings,
    requestStorageWriteAccess,
} from '@/infra/permission';
import { showConfirmDialog } from '@/widgets/overlays/ConfirmDialog';

import type { StorageAccessStatus } from '@/infra/permission';

/**
 * 云盘下载前的写权限门：默认下载目录在公共 Music 下（Android 11+ 需全文件访问），
 * 没权限时直接下载会在 mkdir/落盘才失败，报出的错误用户看不懂。故下载前先过这道门。
 *
 * 与「设置下载目录」那道门的区别：这里是实际下载动作，被拒必须给出可操作的引导
 * （blocked 直接带去系统设置），而不是只提示一句。两者都走同一套 infra 权限门面。
 *
 * request 对已授予的情况直接返回、不重复打扰；桥故障按 denied 处理（对用户一样是没权限）。
 * 返回 true 才继续下载。
 */
export function useCloudDownloadGuard(): () => Promise<boolean> {
    const t = useT();
    return useCallback(async () => {
        // iOS 下载目录是 app 私有沙盒，无需存储权限；门面在非 Android 一律 denied，直接放行
        if (Platform.OS !== 'android') {
            return true;
        }
        const status = await requestStorageWriteAccess().catch(
            (): StorageAccessStatus => 'denied',
        );
        if (status === 'granted') {
            return true;
        }
        // blocked（≤10 永久拒绝 / R+ 跳设置后仍未授予）带去系统设置页
        const go = await showConfirmDialog({
            title: t('musicItemOptionsPanel.writePermission.title'),
            message: t('cloudDrive.downloadNeedsPermission'),
            confirmText: t('musicItemOptionsPanel.writePermission.openSettings'),
        }).catch(() => false);
        if (go) {
            await openStorageSettings().catch(() => undefined);
        }
        return false;
    }, [t]);
}
