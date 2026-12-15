/**
 * 首页「在线音乐」的数据：进入页面时递归拉取云盘歌曲，回首页自动静默刷新
 * 未登录时不请求；登录态由 config 的 userId 驱动（与云盘页同一判据）
 */
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';

import { cloudDrive, toCloudError } from '@/core/cloudDrive';

import { collectCloudSongs } from '../lib/cloudLibrary';

import type { CloudFile } from '@/core/cloudDrive';

export type CloudSongsStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface CloudSongsState {
    status: CloudSongsStatus;
    songs: readonly CloudFile[];
    truncated: boolean;
    error: string | null;
    refresh: () => void;
}

export function useCloudSongs(loggedIn: boolean): CloudSongsState {
    const [status, setStatus] = useState<CloudSongsStatus>('idle');
    const [songs, setSongs] = useState<readonly CloudFile[]>([]);
    const [truncated, setTruncated] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const seqRef = useRef(0);
    const hasDataRef = useRef(false);
    hasDataRef.current = songs.length > 0;

    const load = useCallback(async (silent: boolean) => {
        const seq = seqRef.current + 1;
        seqRef.current = seq;
        if (!silent) {
            setStatus(prev => (prev === 'ready' ? prev : 'loading'));
        }
        setError(null);
        try {
            const result = await collectCloudSongs((parentId, marker) =>
                cloudDrive.list(parentId, marker),
            );
            if (seqRef.current !== seq) {
                return;
            }
            setSongs(result.songs);
            setTruncated(result.truncated);
            setStatus('ready');
        } catch (loadError) {
            if (seqRef.current !== seq) {
                return;
            }
            if (hasDataRef.current) {
                // 已有数据时静默刷新失败不打断浏览，保留旧列表
                return;
            }
            setError(toCloudError(loadError).message);
            setStatus('error');
        }
    }, []);

    useEffect(() => {
        if (loggedIn) {
            return;
        }
        // 退出登录：作废在途请求并清空列表
        seqRef.current += 1;
        setSongs([]);
        setTruncated(false);
        setError(null);
        setStatus('idle');
    }, [loggedIn]);

    useFocusEffect(
        useCallback(() => {
            if (!loggedIn) {
                return;
            }
            load(hasDataRef.current).catch(() => {});
        }, [loggedIn, load]),
    );

    const refresh = useCallback(() => {
        if (!loggedIn) {
            return;
        }
        load(hasDataRef.current).catch(() => {});
    }, [loggedIn, load]);

    return { status, songs, truncated, error, refresh };
}
