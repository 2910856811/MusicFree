/**
 * 首页「在线音乐」区块：展示云盘歌曲、标注本地已有 / 缺少，多选并一键下载本地缺少的
 * 数据由 useCloudSongs 拉取（云盘根目录递归）；本地对比由 useLocalMusicList 响应式派生，
 * 下载完成写入本地库后状态自动从「缺少」变成「本地已有」。
 */
import { useNavigation } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, ScrollView, View } from 'react-native';

import { showToast } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { IconButton } from '@/components/ui/IconButton';
import { Loading } from '@/components/ui/Loading';
import { Text } from '@/components/ui/Text';
import { cloudDrive, toCloudError } from '@/core/cloudDrive';
import { useConfig } from '@/core/config';
import { useLocalMusicList } from '@/core/localMusic';
import { player } from '@/core/player';
import { borderWidth, layout, radius, space, useColors } from '@/design';
import { useT } from '@/i18n';
import { fileStemOf, toCloudMusicItem } from '@/utils/media';
import { useCloudDownloadGuard } from '@/widgets/hooks/useCloudDownloadGuard';

import { useCloudDelete } from '../hooks/useCloudDelete';
import { useCloudSongs } from '../hooks/useCloudSongs';
import { buildLocalIndex, isCloudSongInLocal } from '../lib/cloudLibrary';

import { CloudSongRow } from './CloudSongRow';

import type { CloudFile } from '@/core/cloudDrive';

/** 默认折叠时展示的歌曲数；展开后展示全部（受遍历上限约束） */
const PREVIEW_COUNT = 5;

interface CloudSongEntry {
    readonly file: CloudFile;
    readonly inLocal: boolean;
}

/**
 * 在线音乐内容：未登录只给连接入口；已登录展示云盘歌曲与对比结果
 * fullPage=true 时铺满页面（由外层 PaperPane 限宽/留白），不做 5 首预览折叠
 */
export function CloudMusicSection({ fullPage = false }: { fullPage?: boolean }) {
    const t = useT();
    const colors = useColors();
    const navigation = useNavigation();
    const userId = useConfig('cloudDrive.aliyun.userId') ?? '';
    const loggedIn = userId !== '';
    const localMusicList = useLocalMusicList();
    const { status, songs, truncated, error, refresh } =
        useCloudSongs(loggedIn);

    const [selecting, setSelecting] = useState(false);
    const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
        () => new Set(),
    );
    const [expanded, setExpanded] = useState(false);
    const [batch, setBatch] = useState<{
        done: number;
        total: number;
    } | null>(null);
    const batchRunningRef = useRef(false);
    // 组件卸载后批量任务仍在后台跑（下载由 core 负责），但不能再 setState / 弹 toast
    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);
    const guardDownload = useCloudDownloadGuard();

    const localIndex = useMemo(
        () => buildLocalIndex(localMusicList),
        [localMusicList],
    );
    const entries = useMemo<readonly CloudSongEntry[]>(
        () =>
            songs.map(file => ({
                file,
                inLocal: isCloudSongInLocal(file, localIndex),
            })),
        [songs, localIndex],
    );
    const missing = useMemo(
        () => entries.filter(entry => !entry.inLocal).map(entry => entry.file),
        [entries],
    );
    const selectedMissing = useMemo(
        () =>
            entries
                .filter(
                    entry => !entry.inLocal && selectedIds.has(entry.file.id),
                )
                .map(entry => entry.file),
        [entries, selectedIds],
    );
    const allMissingSelected =
        missing.length > 0 && missing.every(file => selectedIds.has(file.id));

    const toggleSelecting = useCallback(() => {
        setSelecting(prev => {
            if (prev) {
                setSelectedIds(new Set());
            }
            return !prev;
        });
    }, []);

    const toggleSong = useCallback((id: string) => {
        setSelectedIds(prev => {
            const next = new Set(prev);
            if (!next.delete(id)) {
                next.add(id);
            }
            return next;
        });
    }, []);

    const toggleAllMissing = useCallback(() => {
        setSelectedIds(
            allMissingSelected ? new Set() : new Set(missing.map(f => f.id)),
        );
    }, [allMissingSelected, missing]);

    const startDownload = useCallback(
        (files: readonly CloudFile[]) => {
            if (files.length === 0 || batchRunningRef.current) {
                return;
            }
            batchRunningRef.current = true;
            const runBatch = async () => {
                // 批量下载前先过写权限门：被拒时由 guard 引导去设置，不再往下跑
                if (!(await guardDownload())) {
                    return;
                }
                if (mountedRef.current) {
                    setBatch({ done: 0, total: files.length });
                }
                let ok = 0;
                const failures: { name: string; reason: string }[] = [];
                let done = 0;
                for (const file of files) {
                    try {
                        await cloudDrive.downloadFile(file);
                        ok += 1;
                    } catch (downloadError) {
                        failures.push({
                            name: fileStemOf(file.name),
                            reason: toCloudError(downloadError).message,
                        });
                    }
                    done += 1;
                    if (mountedRef.current) {
                        setBatch({ done, total: files.length });
                    }
                }
                if (!mountedRef.current) {
                    return;
                }
                const fail = failures.length;
                if (fail > 0) {
                    // 失败明细只列前 3 首，避免 toast 过长
                    const shown = failures.slice(0, 3);
                    const detail =
                        shown
                            .map(item => `${item.name}: ${item.reason}`)
                            .join('; ') + (fail > shown.length ? '…' : '');
                    showToast(
                        t('home.cloudMusic.downloadPartialDetail', {
                            ok,
                            fail,
                            detail,
                        }),
                        { type: 'error' },
                    );
                } else {
                    showToast(
                        t('home.cloudMusic.downloadDone', { count: ok }),
                        { type: 'success' },
                    );
                }
            };
            runBatch()
                .catch(() => undefined)
                .finally(() => {
                    batchRunningRef.current = false;
                    if (mountedRef.current) {
                        setBatch(null);
                    }
                });
        },
        [guardDownload, t],
    );

    const playSong = useCallback(
        (file: CloudFile) => {
            const queue = songs.map(toCloudMusicItem);
            const target = queue.find(item => item.id === file.id);
            if (!target) {
                return;
            }
            player.replaceQueueAndPlay(target, queue).catch(() => {
                showToast(t('feedback.operationFailed'), { type: 'error' });
            });
        },
        [songs, t],
    );

    const downloadSelected = useCallback(() => {
        if (selectedMissing.length === 0) {
            showToast(t('home.cloudMusic.downloadNoneMissing'), {
                type: 'info',
            });
            return;
        }
        startDownload(selectedMissing);
    }, [selectedMissing, startDownload, t]);

    const clearSelection = useCallback(() => {
        setSelectedIds(new Set());
    }, []);

    // 从云盘删除（移入回收站）：只动云盘文件，本地已下载的文件不受影响
    const removeFromCloud = useCloudDelete({
        refresh,
        onDeleted: clearSelection,
    });

    const renderRow = useCallback(
        (entry: CloudSongEntry) => (
            <CloudSongRow
                key={entry.file.id}
                file={entry.file}
                inLocal={entry.inLocal}
                selecting={selecting}
                checked={selectedIds.has(entry.file.id)}
                busy={batch !== null}
                onToggle={toggleSong}
                onPlay={playSong}
                onDownload={file => startDownload([file])}
                onDelete={file => {
                    removeFromCloud([file]).catch(() => {});
                }}
            />
        ),
        [
            selecting,
            selectedIds,
            batch,
            toggleSong,
            playSong,
            startDownload,
            removeFromCloud,
        ],
    );

    const wrapStyle = fullPage ? styles.pageWrap : styles.wrap;
    const cardStyle = fullPage
        ? styles.pageCard
        : [
              styles.card,
              {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
              },
          ];

    if (!loggedIn) {
        return (
            <View style={wrapStyle}>
                <View style={cardStyle}>
                    <View style={styles.headRow}>
                        <Icon name="cloud-download" color="primary" />
                        <Text size="lg" weight="bold" style={styles.flex}>
                            {t('home.cloudMusic.title')}
                        </Text>
                    </View>
                    <View style={styles.padded}>
                        <Text size="sm" color="textSecondary">
                            {t('home.cloudMusic.loginPrompt')}
                        </Text>
                        <Button
                            size="sm"
                            variant="soft"
                            onPress={() => navigation.navigate('CloudDrive')}
                            accessibilityLabel={t(
                                'home.cloudMusic.a11y.openCloudDrive',
                            )}
                            style={styles.selfStart}
                        >
                            {t('home.cloudMusic.connect')}
                        </Button>
                    </View>
                </View>
            </View>
        );
    }

    const visible =
        fullPage || expanded ? entries : entries.slice(0, PREVIEW_COUNT);
    const localCount = entries.length - missing.length;

    const card = (
        <View style={cardStyle}>
                <View style={styles.headRow}>
                    <Icon name="cloud-download" color="primary" />
                    <Text size="lg" weight="bold" style={styles.flex}>
                        {t('home.cloudMusic.title')}
                    </Text>
                    <IconButton
                        icon="refresh-cw"
                        tone="textSecondary"
                        edgeAlign="end"
                        onPress={refresh}
                        disabled={status === 'loading'}
                        accessibilityLabel={t('home.cloudMusic.a11y.refresh')}
                    />
                    <Button
                        size="sm"
                        variant="ghost"
                        tone="neutral"
                        onPress={toggleSelecting}
                        disabled={status !== 'ready' || entries.length === 0}
                    >
                        {selecting
                            ? t('common.done')
                            : t('home.cloudMusic.select')}
                    </Button>
                </View>

                {status === 'loading' ? (
                    <Loading
                        label={t('common.loading')}
                        style={styles.padded}
                    />
                ) : status === 'error' ? (
                    <View style={[styles.padded, styles.errorRow]}>
                        <Text size="sm" color="danger" style={styles.flex}>
                            {t('home.cloudMusic.loadFailed', {
                                reason: error ?? '',
                            })}
                        </Text>
                        <Button
                            size="sm"
                            variant="ghost"
                            tone="primary"
                            onPress={refresh}
                        >
                            {t('common.retry')}
                        </Button>
                    </View>
                ) : entries.length === 0 ? (
                    <Text size="sm" color="textSecondary" style={styles.padded}>
                        {t('home.cloudMusic.empty')}
                    </Text>
                ) : (
                    <>
                        <Text
                            size="sm"
                            color="textSecondary"
                            style={styles.padded}
                        >
                            {t('home.cloudMusic.summary', {
                                total: entries.length,
                                have: localCount,
                                missing: missing.length,
                            })}
                            {truncated
                                ? ` · ${t('home.cloudMusic.truncated', {
                                      count: entries.length,
                                  })}`
                                : ''}
                        </Text>
                        <View style={styles.actions}>
                            {batch !== null ? (
                                <Loading
                                    label={t('home.cloudMusic.downloading', {
                                        done: batch.done,
                                        total: batch.total,
                                    })}
                                />
                            ) : selecting ? (
                                <>
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        tone="neutral"
                                        onPress={toggleAllMissing}
                                        disabled={missing.length === 0}
                                    >
                                        {allMissingSelected
                                            ? t('common.unselectAll')
                                            : t(
                                                  'home.cloudMusic.selectAllMissing',
                                              )}
                                    </Button>
                                    <Button
                                        size="sm"
                                        icon="download"
                                        disabled={selectedMissing.length === 0}
                                        onPress={downloadSelected}
                                    >
                                        {t('home.cloudMusic.downloadSelected', {
                                            count: selectedMissing.length,
                                        })}
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        tone="danger"
                                        icon="trash-2"
                                        disabled={selectedIds.size === 0}
                                        onPress={() => {
                                            const files = entries
                                                .filter(entry =>
                                                    selectedIds.has(
                                                        entry.file.id,
                                                    ),
                                                )
                                                .map(entry => entry.file);
                                            removeFromCloud(files).catch(
                                                () => {},
                                            );
                                        }}
                                    >
                                        {t('home.cloudMusic.deleteSelected', {
                                            count: selectedIds.size,
                                        })}
                                    </Button>
                                </>
                            ) : missing.length > 0 ? (
                                <Button
                                    size="sm"
                                    icon="download"
                                    onPress={() => startDownload(missing)}
                                >
                                    {t('home.cloudMusic.downloadMissing', {
                                        count: missing.length,
                                    })}
                                </Button>
                            ) : (
                                <Text
                                    size="sm"
                                    color="success"
                                    style={styles.allLocal}
                                >
                                    {t('home.cloudMusic.allLocal')}
                                </Text>
                            )}
                        </View>
                        <View>{visible.map(renderRow)}</View>
                        {!fullPage && entries.length > PREVIEW_COUNT ? (
                            <View style={styles.footer}>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    tone="primary"
                                    onPress={() => setExpanded(prev => !prev)}
                                >
                                    {expanded
                                        ? t('home.cloudMusic.collapse')
                                        : t('home.cloudMusic.expand', {
                                              count: entries.length,
                                          })}
                                </Button>
                            </View>
                        ) : null}
                    </>
                )}
        </View>
    );

    // 独立页：列表可能很长（云盘歌曲上限 500 首），必须放进 ScrollView 才能滑动
    return (
        <View style={wrapStyle}>
            {fullPage ? (
                <ScrollView
                    style={styles.pageScroll}
                    contentContainerStyle={styles.pageScrollContent}
                >
                    {card}
                </ScrollView>
            ) : (
                card
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    wrap: {
        width: '100%',
        maxWidth: layout.listContentMaxWidth,
        alignSelf: 'center',
        paddingHorizontal: layout.screenGutter,
    },
    /** 独立页：PaperPane 已负责限宽与留白，这里铺满并把剩余高度交给滚动容器 */
    pageWrap: {
        flex: 1,
        width: '100%',
    },
    pageScroll: {
        flex: 1,
    },
    pageScrollContent: {
        paddingBottom: space.lg,
    },
    pageCard: {
        paddingBottom: space.sm,
    },
    card: {
        borderRadius: radius.lg,
        borderWidth: borderWidth.hairline,
        overflow: 'hidden',
        paddingVertical: space.sm,
    },
    headRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingLeft: space.lg,
        paddingRight: space.xs,
        minHeight: layout.hitTarget,
    },
    padded: {
        paddingHorizontal: space.lg,
        paddingVertical: space.xs,
    },
    flex: {
        flex: 1,
    },
    errorRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
    },
    actions: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        flexWrap: 'wrap',
        gap: space.sm,
        paddingHorizontal: space.lg,
        paddingVertical: space.sm,
    },
    allLocal: {
        paddingVertical: space.xs,
    },
    footer: {
        alignItems: 'center',
        paddingVertical: space.xs,
    },
    selfStart: {
        alignSelf: 'flex-start',
        marginTop: space.sm,
    },
});
