/**
 * 首页「在线音乐」区块：展示云盘歌曲、标注本地已有 / 缺少，多选并一键下载本地缺少的
 * 数据由 useCloudSongs 拉取（云盘根目录递归）；本地对比由 useLocalMusicList 响应式派生，
 * 下载完成写入本地库后状态自动从「缺少」变成「本地已有」。
 */
import { useNavigation } from '@react-navigation/native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { showToast } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Icon } from '@/components/ui/Icon';
import { IconButton } from '@/components/ui/IconButton';
import { ListItem } from '@/components/ui/ListItem';
import { Loading } from '@/components/ui/Loading';
import { Text } from '@/components/ui/Text';
import { cloudDrive } from '@/core/cloudDrive';
import { useConfig } from '@/core/config';
import { useLocalMusicList } from '@/core/localMusic';
import { player } from '@/core/player';
import { borderWidth, layout, radius, space, useColors } from '@/design';
import { useT } from '@/i18n';
import { fileStemOf, toCloudMusicItem } from '@/utils/media';
import { formatFileSize } from '@/utils/number';

import { useCloudSongs } from '../hooks/useCloudSongs';
import { buildLocalIndex, isCloudSongInLocal } from '../lib/cloudLibrary';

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
            setBatch({ done: 0, total: files.length });
            const runBatch = async () => {
                let ok = 0;
                let fail = 0;
                let done = 0;
                for (const file of files) {
                    try {
                        await cloudDrive.downloadFile(file);
                        ok += 1;
                    } catch {
                        fail += 1;
                    }
                    done += 1;
                    setBatch({ done, total: files.length });
                }
                batchRunningRef.current = false;
                setBatch(null);
                if (fail > 0) {
                    showToast(
                        t('home.cloudMusic.downloadPartial', { ok, fail }),
                        { type: 'error' },
                    );
                } else {
                    showToast(
                        t('home.cloudMusic.downloadDone', { count: ok }),
                        { type: 'success' },
                    );
                }
            };
            runBatch().catch(() => {
                batchRunningRef.current = false;
                setBatch(null);
            });
        },
        [t],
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

    const renderRow = useCallback(
        (entry: CloudSongEntry) => {
            const { file, inLocal } = entry;
            const title = fileStemOf(file.name);
            const checked = selectedIds.has(file.id);
            return (
                <ListItem
                    key={file.id}
                    dense
                    leading={
                        selecting ? (
                            <Checkbox checked={checked} />
                        ) : (
                            <Icon name="list-music" color="textSecondary" />
                        )
                    }
                    title={
                        <Text size="md" numberOfLines={1}>
                            {title}
                        </Text>
                    }
                    subtitle={
                        <Text
                            size="xs"
                            color={inLocal ? 'success' : 'textSecondary'}
                            numberOfLines={1}
                        >
                            {`${t(
                                inLocal
                                    ? 'home.cloudMusic.inLocal'
                                    : 'home.cloudMusic.missing',
                            )} · ${formatFileSize(file.size)}`}
                        </Text>
                    }
                    trailing={
                        !selecting && !inLocal ? (
                            <IconButton
                                icon="download"
                                tone="textSecondary"
                                edgeAlign="end"
                                disabled={batch !== null}
                                onPress={() => startDownload([file])}
                                accessibilityLabel={t(
                                    'home.cloudMusic.a11y.downloadSong',
                                    { name: title },
                                )}
                            />
                        ) : undefined
                    }
                    onPress={
                        selecting
                            ? () => toggleSong(file.id)
                            : () => playSong(file)
                    }
                    accessibilityLabel={
                        selecting
                            ? t('home.cloudMusic.a11y.toggleSong', {
                                  name: title,
                              })
                            : t('home.cloudMusic.a11y.playSong', {
                                  name: title,
                              })
                    }
                    accessibilityChecked={selecting ? checked : undefined}
                />
            );
        },
        [selecting, selectedIds, batch, startDownload, toggleSong, playSong, t],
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

    return (
        <View style={wrapStyle}>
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
    /** 独立页：PaperPane 已负责限宽与留白，这里只铺满 */
    pageWrap: {
        width: '100%',
    },
    pageCard: {
        paddingBottom: space.lg,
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
