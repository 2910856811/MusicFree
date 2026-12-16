/**
 * 在线音乐单行：云盘歌曲 + 本地对比标注 + 尾部下载 / 删除按钮（多选态显示复选框）
 */
import { StyleSheet, View } from 'react-native';

import { Checkbox } from '@/components/ui/Checkbox';
import { Icon } from '@/components/ui/Icon';
import { IconButton } from '@/components/ui/IconButton';
import { ListItem } from '@/components/ui/ListItem';
import { Text } from '@/components/ui/Text';
import { useT } from '@/i18n';
import { fileStemOf } from '@/utils/media';
import { formatFileSize } from '@/utils/number';

import type { CloudFile } from '@/core/cloudDrive';

interface CloudSongRowProps {
    readonly file: CloudFile;
    readonly inLocal: boolean;
    readonly selecting: boolean;
    readonly checked: boolean;
    readonly busy: boolean;
    readonly onToggle: (id: string) => void;
    readonly onPlay: (file: CloudFile) => void;
    readonly onDownload: (file: CloudFile) => void;
    readonly onDelete: (file: CloudFile) => void;
}

export function CloudSongRow({
    file,
    inLocal,
    selecting,
    checked,
    busy,
    onToggle,
    onPlay,
    onDownload,
    onDelete,
}: CloudSongRowProps) {
    const t = useT();
    const title = fileStemOf(file.name);
    return (
        <ListItem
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
                !selecting ? (
                    <View style={styles.rowActions}>
                        {!inLocal ? (
                            <IconButton
                                icon="download"
                                tone="textSecondary"
                                disabled={busy}
                                onPress={() => onDownload(file)}
                                accessibilityLabel={t(
                                    'home.cloudMusic.a11y.downloadSong',
                                    { name: title },
                                )}
                            />
                        ) : null}
                        <IconButton
                            icon="trash-2"
                            tone="danger"
                            edgeAlign="end"
                            onPress={() => onDelete(file)}
                            accessibilityLabel={t(
                                'home.cloudMusic.a11y.deleteSong',
                                { name: title },
                            )}
                        />
                    </View>
                ) : undefined
            }
            onPress={selecting ? () => onToggle(file.id) : () => onPlay(file)}
            accessibilityLabel={
                selecting
                    ? t('home.cloudMusic.a11y.toggleSong', { name: title })
                    : t('home.cloudMusic.a11y.playSong', { name: title })
            }
            accessibilityChecked={selecting ? checked : undefined}
        />
    );
}

const styles = StyleSheet.create({
    rowActions: {
        flexDirection: 'row',
        alignItems: 'center',
    },
});
