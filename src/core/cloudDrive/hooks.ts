/**
 * 云盘的反应式读取层（React hooks）：只读，写全走命令式 `cloudDrive`
 */
import { useAtomValue } from 'jotai';

import { cloudTasksAtom } from './store';

import type { CloudTask } from './types';

/** 上传 / 下载任务快照（含已完成 / 失败项，由界面决定如何分组展示） */
export function useCloudTasks(): readonly CloudTask[] {
    return useAtomValue(cloudTasksAtom);
}
