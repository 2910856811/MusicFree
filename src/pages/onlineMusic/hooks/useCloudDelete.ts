/**
 * 从云盘删除歌曲（移入回收站）：单曲与多选共用
 * 确认 → 逐个删除 → 结果提示 → 刷新列表；只动云盘文件，本地已下载的不受影响
 */
import { useCallback, useEffect, useRef } from 'react';

import { showToast } from '@/components/overlay';
import { cloudDrive } from '@/core/cloudDrive';
import { useT } from '@/i18n';
import { fileStemOf } from '@/utils/media';
import { showConfirmDialog } from '@/widgets/overlays/ConfirmDialog';

import type { CloudFile } from '@/core/cloudDrive';

export function useCloudDelete(opts: {
    refresh: () => void;
    onDeleted: () => void;
}): (files: readonly CloudFile[]) => Promise<void> {
    const { refresh, onDeleted } = opts;
    const t = useT();
    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);
    return useCallback(
        async (files: readonly CloudFile[]) => {
            if (files.length === 0) {
                return;
            }
            const first = files[0];
            const ok = await showConfirmDialog({
                title: t('home.cloudMusic.deleteConfirmTitle'),
                message:
                    files.length === 1 && first
                        ? t('home.cloudMusic.deleteConfirmMessage', {
                              name: fileStemOf(first.name),
                          })
                        : t('home.cloudMusic.deleteConfirmMessageMany', {
                              count: files.length,
                          }),
                confirmText: t('home.cloudMusic.deleteFromCloud'),
                danger: true,
            }).catch(() => false);
            if (!ok) {
                return;
            }
            let done = 0;
            let fail = 0;
            for (const file of files) {
                try {
                    await cloudDrive.removeFile(file.id);
                    done += 1;
                } catch {
                    fail += 1;
                }
            }
            if (mountedRef.current) {
                if (fail > 0) {
                    showToast(
                        t('home.cloudMusic.deletePartial', { ok: done, fail }),
                        { type: done === 0 ? 'error' : 'info' },
                    );
                } else {
                    showToast(t('home.cloudMusic.deleteDone', { count: done }), {
                        type: 'success',
                    });
                }
                onDeleted();
            }
            refresh();
        },
        [onDeleted, refresh, t],
    );
}
