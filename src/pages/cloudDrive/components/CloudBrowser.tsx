/**
 * 云盘目录浏览器：面包屑进入文件夹、点歌播放（整目录入队）、下载到本地、上传本地歌曲
 * 列表状态是页面级（进入目录 / 刷新时重新拉取）；传输进度由 CloudTaskPanel 订阅 core 展示
 */
import { stat } from '@dr.pogodin/react-native-fs';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { FlashList } from '@shopify/flash-list';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';

import { AppBar } from '@/components/layout/AppBar';
import { Screen } from '@/components/layout/Screen';
import { showToast } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { ContentUnavailable } from '@/components/ui/ContentUnavailable';
import { Icon } from '@/components/ui/Icon';
import { IconButton } from '@/components/ui/IconButton';
import { ListItem } from '@/components/ui/ListItem';
import { Loading } from '@/components/ui/Loading';
import { Text } from '@/components/ui/Text';
import { cloudDrive, toCloudError } from '@/core/cloudDrive';
import { player } from '@/core/player';
import { borderWidth, space, useColors } from '@/design';
import { useT } from '@/i18n';
import { pickFile } from '@/infra/documentPicker';
import { uriToLocalPath } from '@/utils/media';
import { formatFileSize } from '@/utils/number';
import { useCloudDownloadGuard } from '@/widgets/hooks/useCloudDownloadGuard';
import { showActionSheetPanel } from '@/widgets/overlays/ActionSheetPanel';
import { showConfirmDialog } from '@/widgets/overlays/ConfirmDialog';
import { showTextPromptPanel } from '@/widgets/overlays/TextPromptPanel';

import { fileStemOf, splitEntries, toCloudMusicItem } from '../lib/files';

import { CloudTaskPanel } from './CloudTaskPanel';

import type { CloudFile } from '@/core/cloudDrive';

/** 云盘根目录的 parent_file_id（开放平台固定值） */
const ROOT_FOLDER_ID = 'root';

interface FolderCrumb {
    readonly id: string;
    readonly name: string;
}

type BrowserRow =
    | { readonly kind: 'folder'; readonly file: CloudFile }
    | { readonly kind: 'song'; readonly file: CloudFile };

function rowKey(row: BrowserRow): string {
    return `${row.kind}:${row.file.id}`;
}

export function CloudBrowser() {
    const t = useT();
    const colors = useColors();
    const navigation = useNavigation();
    const guardDownload = useCloudDownloadGuard();

    const [pathStack, setPathStack] = useState<readonly FolderCrumb[]>([]);
    const top = pathStack[pathStack.length - 1];
    const parentId = top ? top.id : ROOT_FOLDER_ID;

    const [files, setFiles] = useState<readonly CloudFile[]>([]);
    const [nextMarker, setNextMarker] = useState<string | undefined>(undefined);
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // 请求序号：切目录 / 刷新时丢弃迟到的旧响应
    const requestSeq = useRef(0);

    const loadFirst = useCallback(async (folderId: string) => {
        const seq = requestSeq.current + 1;
        requestSeq.current = seq;
        setLoading(true);
        setError(null);
        try {
            const page = await cloudDrive.list(folderId);
            if (requestSeq.current !== seq) {
                return;
            }
            setFiles(page.items);
            setNextMarker(page.nextMarker);
        } catch (loadError) {
            if (requestSeq.current !== seq) {
                return;
            }
            setFiles([]);
            setNextMarker(undefined);
            setError(toCloudError(loadError).message);
        } finally {
            if (requestSeq.current === seq) {
                setLoading(false);
            }
        }
    }, []);

    useEffect(() => {
        loadFirst(parentId).catch(() => {});
    }, [parentId, loadFirst]);

    const loadMore = useCallback(async () => {
        if (nextMarker === undefined || loadingMore) {
            return;
        }
        setLoadingMore(true);
        try {
            const page = await cloudDrive.list(parentId, nextMarker);
            setFiles(prev => [...prev, ...page.items]);
            setNextMarker(page.nextMarker);
        } catch (loadError) {
            showToast(
                t('cloudDrive.loadFailed', {
                    reason: toCloudError(loadError).message,
                }),
                { type: 'error' },
            );
        } finally {
            setLoadingMore(false);
        }
    }, [parentId, nextMarker, loadingMore, t]);

    const { rows, songs } = useMemo(() => {
        const { folders, songs: audioFiles } = splitEntries(files);
        const combined: BrowserRow[] = [
            ...folders.map(file => ({ kind: 'folder' as const, file })),
            ...audioFiles.map(file => ({ kind: 'song' as const, file })),
        ];
        return { rows: combined, songs: audioFiles };
    }, [files]);

    const enterFolder = useCallback((file: CloudFile) => {
        setPathStack(prev => [...prev, { id: file.id, name: file.name }]);
    }, []);

    const popFolder = useCallback(() => {
        setPathStack(prev => prev.slice(0, -1));
    }, []);

    // 返回键：栈内先退上级；到根交默认 goBack 出页
    const handleBack = useCallback((): boolean => {
        if (pathStack.length === 0) {
            return false;
        }
        popFolder();
        return true;
    }, [pathStack.length, popFolder]);

    const onLeadingBack = useCallback(() => {
        if (!handleBack()) {
            navigation.goBack();
        }
    }, [handleBack, navigation]);

    useFocusEffect(
        useCallback(() => {
            const sub = BackHandler.addEventListener(
                'hardwareBackPress',
                handleBack,
            );
            return () => sub.remove();
        }, [handleBack]),
    );

    const playSong = useCallback(
        (song: CloudFile) => {
            const queue = songs.map(toCloudMusicItem);
            const target = queue.find(item => item.id === song.id);
            if (!target) {
                return;
            }
            player.replaceQueueAndPlay(target, queue).catch(() => {
                showToast(t('feedback.operationFailed'), { type: 'error' });
            });
        },
        [songs, t],
    );

    const downloadSong = useCallback(
        async (song: CloudFile) => {
            // 先过写权限门：没权限时直接下载会在 mkdir/落盘阶段才报错，用户看不懂
            if (!(await guardDownload())) {
                return;
            }
            try {
                await cloudDrive.downloadFile(song);
                showToast(t('cloudDrive.downloadDone'), { type: 'success' });
            } catch (downloadError) {
                showToast(
                    t('cloudDrive.downloadFailed', {
                        reason: toCloudError(downloadError).message,
                    }),
                    { type: 'error' },
                );
            }
        },
        [guardDownload, t],
    );

    const deleteSong = useCallback(
        async (song: CloudFile) => {
            const ok = await showConfirmDialog({
                title: t('cloudDrive.deleteConfirmTitle'),
                message: t('cloudDrive.deleteConfirmMessage', {
                    name: fileStemOf(song.name),
                }),
                confirmText: t('cloudDrive.delete'),
                danger: true,
            }).catch(() => false);
            if (!ok) {
                return;
            }
            try {
                await cloudDrive.removeFile(song.id);
                showToast(t('cloudDrive.deleteDone'), { type: 'success' });
                await loadFirst(parentId);
            } catch (deleteError) {
                showToast(
                    t('cloudDrive.deleteFailed', {
                        reason: toCloudError(deleteError).message,
                    }),
                    { type: 'error' },
                );
            }
        },
        [parentId, loadFirst, t],
    );

    const uploadSong = useCallback(async () => {
        try {
            const picked = await pickFile({ types: ['audio/*'] });
            if (!picked) {
                return;
            }
            const path = uriToLocalPath(picked.uri);
            const info = await stat(path);
            const folderId = await cloudDrive.ensureUploadFolder();
            await cloudDrive.uploadFile(
                { path, name: picked.name, size: info.size },
                folderId,
            );
            showToast(t('cloudDrive.uploadDone'), { type: 'success' });
            await loadFirst(parentId);
        } catch (uploadError) {
            showToast(
                t('cloudDrive.uploadFailed', {
                    reason: toCloudError(uploadError).message,
                }),
                { type: 'error' },
            );
        }
    }, [parentId, loadFirst, t]);

    const createFolder = useCallback(() => {
        showTextPromptPanel<string>({
            title: t('cloudDrive.newFolderTitle'),
            placeholder: t('cloudDrive.newFolderPlaceholder'),
            confirmText: t('common.create'),
            onSubmit: async value => {
                const name = value.trim();
                if (name === '') {
                    return { ok: false };
                }
                try {
                    await cloudDrive.createFolder(parentId, name);
                    return { ok: true, result: name };
                } catch (createError) {
                    showToast(
                        t('cloudDrive.createFailed', {
                            reason: toCloudError(createError).message,
                        }),
                        { type: 'error' },
                    );
                    return { ok: false };
                }
            },
        })
            .then(result => {
                if (result !== undefined) {
                    loadFirst(parentId).catch(() => {});
                }
            })
            .catch(() => {});
    }, [parentId, loadFirst, t]);

    const confirmLogout = useCallback(() => {
        showConfirmDialog({
            title: t('cloudDrive.logoutConfirmTitle'),
            message: t('cloudDrive.logoutConfirmMessage'),
            confirmText: t('cloudDrive.logout'),
            danger: true,
        })
            .then(ok => {
                if (ok) {
                    cloudDrive.logout();
                }
            })
            .catch(() => {});
    }, [t]);

    const openOverflow = useCallback(() => {
        showActionSheetPanel({
            items: [
                {
                    icon: 'refresh-cw',
                    label: t('cloudDrive.refresh'),
                    onPress: () => {
                        loadFirst(parentId).catch(() => {});
                    },
                },
                {
                    icon: 'folder-plus',
                    label: t('cloudDrive.newFolder'),
                    onPress: createFolder,
                },
                {
                    icon: 'log-out',
                    label: t('cloudDrive.logout'),
                    danger: true,
                    onPress: confirmLogout,
                },
            ],
        });
    }, [parentId, loadFirst, createFolder, confirmLogout, t]);

    const renderRow = useCallback(
        ({ item }: { item: BrowserRow }) => {
            const { file } = item;
            if (item.kind === 'folder') {
                return (
                    <ListItem
                        leading={
                            <Icon name="folder-open" color="textSecondary" />
                        }
                        title={<Text numberOfLines={1}>{file.name}</Text>}
                        onPress={() => enterFolder(file)}
                        accessibilityLabel={t('cloudDrive.a11y.enterFolder', {
                            name: file.name,
                        })}
                    />
                );
            }
            const title = fileStemOf(file.name);
            return (
                <ListItem
                    leading={<Icon name="list-music" color="textSecondary" />}
                    title={<Text numberOfLines={1}>{title}</Text>}
                    subtitle={
                        <Text size="sm" color="textSecondary" numberOfLines={1}>
                            {formatFileSize(file.size)}
                        </Text>
                    }
                    onPress={() => playSong(file)}
                    trailing={
                        <View style={styles.rowActions}>
                            <IconButton
                                icon="download"
                                tone="textSecondary"
                                onPress={() => {
                                    downloadSong(file).catch(() => {});
                                }}
                                accessibilityLabel={t(
                                    'cloudDrive.a11y.downloadSong',
                                    { name: title },
                                )}
                            />
                            <IconButton
                                icon="trash-2"
                                tone="danger"
                                edgeAlign="end"
                                onPress={() => {
                                    deleteSong(file).catch(() => {});
                                }}
                                accessibilityLabel={t(
                                    'cloudDrive.a11y.deleteSong',
                                    { name: title },
                                )}
                            />
                        </View>
                    }
                    accessibilityLabel={t('cloudDrive.a11y.playSong', {
                        name: title,
                    })}
                />
            );
        },
        [enterFolder, playSong, downloadSong, deleteSong, t],
    );

    const pathLabel =
        pathStack.length > 0
            ? pathStack.map(crumb => crumb.name).join(' / ')
            : t('cloudDrive.root');

    return (
        <Screen edges={['bottom']}>
            <AppBar
                title={t('cloudDrive.title')}
                leading={{
                    icon: 'chevron-left',
                    label: t('common.back'),
                    onPress: onLeadingBack,
                }}
                actions={[
                    {
                        icon: 'import',
                        label: t('cloudDrive.upload'),
                        onPress: () => {
                            uploadSong().catch(() => {});
                        },
                    },
                    {
                        icon: 'refresh-cw',
                        label: t('cloudDrive.refresh'),
                        onPress: () => {
                            loadFirst(parentId).catch(() => {});
                        },
                    },
                ]}
                overflow={{ onPress: openOverflow }}
            />
            <View
                style={[styles.pathRow, { borderBottomColor: colors.border }]}
            >
                <Text
                    size="sm"
                    color="textSecondary"
                    numberOfLines={1}
                    accessibilityLabel={t('cloudDrive.currentPath', {
                        path: pathLabel,
                    })}
                >
                    {t('cloudDrive.currentPath', { path: pathLabel })}
                </Text>
            </View>

            {loading ? (
                <Loading variant="fullscreen" />
            ) : error !== null ? (
                <ContentUnavailable
                    icon="triangle-alert"
                    title={t('cloudDrive.loadFailed', { reason: error })}
                    action={{
                        label: t('common.retry'),
                        onPress: () => {
                            loadFirst(parentId).catch(() => {});
                        },
                    }}
                    style={styles.fill}
                />
            ) : (
                <FlashList
                    data={rows}
                    keyExtractor={rowKey}
                    renderItem={renderRow}
                    ListEmptyComponent={
                        <ContentUnavailable
                            icon="inbox"
                            title={t('cloudDrive.empty')}
                            style={styles.fill}
                        />
                    }
                    ListFooterComponent={
                        nextMarker !== undefined ? (
                            <View style={styles.footer}>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    tone="primary"
                                    loading={loadingMore}
                                    onPress={() => {
                                        loadMore().catch(() => {});
                                    }}
                                >
                                    {t('cloudDrive.loadMore')}
                                </Button>
                            </View>
                        ) : null
                    }
                    contentContainerStyle={
                        rows.length === 0 ? styles.emptyContent : undefined
                    }
                />
            )}
            <CloudTaskPanel />
        </Screen>
    );
}

const styles = StyleSheet.create({
    fill: { flex: 1 },
    emptyContent: { flexGrow: 1 },
    pathRow: {
        paddingHorizontal: space.lg,
        paddingVertical: space.sm,
        borderBottomWidth: borderWidth.hairline,
    },
    footer: {
        alignItems: 'center',
        paddingVertical: space.md,
    },
    rowActions: {
        flexDirection: 'row',
        alignItems: 'center',
    },
});
