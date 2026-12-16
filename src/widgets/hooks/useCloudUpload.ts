import { stat } from '@dr.pogodin/react-native-fs';
import { useCallback } from 'react';

import { showToast } from '@/components/overlay';
import { cloudDrive } from '@/core/cloudDrive';
import { useConfig } from '@/core/config';
import { useT } from '@/i18n';
import { uriToLocalPath } from '@/utils/media';

import type { CloudUploadInput } from '@/core/cloudDrive';
import type { MusicItem } from '@/types';

export type CloudUploadOutcome = 'started' | 'loginRequired' | 'noLocalFile';

/** 本地曲目 → 裸文件路径（只认本地 file:// 音源） */
function localPathOf(item: MusicItem): string | null {
    const url = item.url;
    if (typeof url !== 'string' || !url.startsWith('file://')) {
        return null;
    }
    const path = uriToLocalPath(url);
    return path === '' ? null : path;
}

/**
 * 上传本地歌曲到云盘：单曲「更多」面板与批量操作条共用同一套流程
 * 登录校验、本地路径解析、大小读取、后台上传与结果提示都收在这里；
 * 逐个后台上传、不阻塞界面，进度与结果由云盘任务面板 / 完成提示反馈
 */
export function useCloudUpload(): (
    items: readonly MusicItem[],
) => Promise<CloudUploadOutcome> {
    const t = useT();
    const userId = useConfig('cloudDrive.aliyun.userId') ?? '';
    return useCallback(
        async (items: readonly MusicItem[]): Promise<CloudUploadOutcome> => {
            if (userId === '') {
                showToast(t('musicSelection.uploadLoginRequired'), {
                    type: 'info',
                });
                return 'loginRequired';
            }
            const inputs: CloudUploadInput[] = [];
            let failedCount = 0;
            for (const item of items) {
                const path = localPathOf(item);
                if (path === null) {
                    failedCount += 1;
                    continue;
                }
                try {
                    const info = await stat(path);
                    const slash = path.lastIndexOf('/');
                    const name = slash >= 0 ? path.slice(slash + 1) : path;
                    if (name === '') {
                        failedCount += 1;
                        continue;
                    }
                    inputs.push({ path, name, size: info.size });
                } catch {
                    failedCount += 1;
                }
            }
            if (inputs.length === 0) {
                showToast(t('musicSelection.uploadNoLocalFile'), {
                    type: 'error',
                });
                return 'noLocalFile';
            }
            showToast(
                t('musicSelection.uploadStarted', { count: inputs.length }),
                { type: 'info' },
            );
            const runUpload = async () => {
                let ok = 0;
                let folderId: string;
                try {
                    folderId = await cloudDrive.ensureUploadFolder();
                } catch {
                    showToast(
                        t('musicSelection.uploadPartial', {
                            ok: 0,
                            fail: failedCount + inputs.length,
                        }),
                        { type: 'error' },
                    );
                    return;
                }
                for (const input of inputs) {
                    try {
                        await cloudDrive.uploadFile(input, folderId);
                        ok += 1;
                    } catch {
                        failedCount += 1;
                    }
                }
                if (failedCount > 0) {
                    showToast(
                        t('musicSelection.uploadPartial', {
                            ok,
                            fail: failedCount,
                        }),
                        { type: ok === 0 ? 'error' : 'info' },
                    );
                } else {
                    showToast(t('musicSelection.uploadDone', { count: ok }), {
                        type: 'success',
                    });
                }
            };
            runUpload().catch(() => {
                showToast(t('feedback.operationFailed'), { type: 'error' });
            });
            return 'started';
        },
        [t, userId],
    );
}
