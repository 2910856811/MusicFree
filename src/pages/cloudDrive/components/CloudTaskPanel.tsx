/**
 * 云盘传输任务条：展示在途 / 刚结束的上传下载任务与进度，可一键清掉已结束项
 * 任务数据来自 core/cloudDrive 的运行时 store；本组件只读与触发清除
 */
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { Text } from '@/components/ui/Text';
import { clearFinishedCloudTasks, useCloudTasks } from '@/core/cloudDrive';
import { borderWidth, radius, space, useColors } from '@/design';
import { useT } from '@/i18n';
import { formatFileSize } from '@/utils/number';

import type { CloudTask } from '@/core/cloudDrive';

function stateText(task: CloudTask, t: ReturnType<typeof useT>): string {
    if (task.state === 'done') {
        return t('cloudDrive.tasks.done');
    }
    if (task.state === 'failed') {
        return t('cloudDrive.tasks.failed');
    }
    return t(
        task.direction === 'upload'
            ? 'cloudDrive.tasks.uploading'
            : 'cloudDrive.tasks.downloading',
    );
}

export function CloudTaskPanel() {
    const t = useT();
    const colors = useColors();
    const tasks = useCloudTasks();
    if (tasks.length === 0) {
        return null;
    }
    const hasFinished = tasks.some(task => task.state !== 'running');
    return (
        <View
            style={[
                styles.root,
                {
                    backgroundColor: colors.surface,
                    borderTopColor: colors.border,
                },
            ]}
        >
            <View style={styles.header}>
                <Text
                    size="sm"
                    color="textSecondary"
                    style={styles.headerTitle}
                >
                    {t('cloudDrive.tasks.title')}
                </Text>
                {hasFinished ? (
                    <Button
                        size="sm"
                        variant="ghost"
                        tone="neutral"
                        onPress={clearFinishedCloudTasks}
                    >
                        {t('cloudDrive.tasks.clearFinished')}
                    </Button>
                ) : null}
            </View>
            {tasks.map(task => {
                const ratio =
                    task.total > 0
                        ? Math.min(task.transferred / task.total, 1)
                        : undefined;
                const progressLabel = t('cloudDrive.progress', {
                    done: formatFileSize(task.transferred),
                    total: formatFileSize(task.total),
                });
                return (
                    <View key={task.id} style={styles.task}>
                        <View style={styles.taskHeader}>
                            <Icon
                                name={
                                    task.direction === 'upload'
                                        ? 'import'
                                        : 'download'
                                }
                                size="sm"
                                color="textSecondary"
                            />
                            <Text
                                size="sm"
                                numberOfLines={1}
                                style={styles.taskName}
                            >
                                {task.name}
                            </Text>
                            <Text
                                size="sm"
                                color={
                                    task.state === 'failed'
                                        ? 'danger'
                                        : task.state === 'done'
                                        ? 'success'
                                        : 'textSecondary'
                                }
                            >
                                {stateText(task, t)}
                            </Text>
                        </View>
                        {task.state === 'running' ? (
                            <ProgressBar
                                value={ratio}
                                accessibilityLabel={progressLabel}
                            />
                        ) : null}
                        {task.state === 'failed' && task.error ? (
                            <Text size="sm" color="danger" numberOfLines={2}>
                                {task.error}
                            </Text>
                        ) : null}
                    </View>
                );
            })}
        </View>
    );
}

const styles = StyleSheet.create({
    root: {
        borderTopWidth: borderWidth.hairline,
        paddingHorizontal: space.lg,
        paddingVertical: space.sm,
        gap: space.sm,
        borderTopLeftRadius: radius.md,
        borderTopRightRadius: radius.md,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    headerTitle: {
        flex: 1,
    },
    task: {
        gap: space.xs,
    },
    taskHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.xs,
    },
    taskName: {
        flex: 1,
    },
});
