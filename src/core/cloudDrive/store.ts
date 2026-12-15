/**
 * 云盘传输任务的运行时状态（重启即弃）：供 React 订阅的上传 / 下载任务列表
 * 写一律经本模块的函数，读经 hooks；后台时由 uiMirror 暂存、回前台一次刷入
 */
import { atom } from 'jotai';

import { publishToUi, readLatest } from '@/infra/uiMirror';

import type { CloudTask } from './types';

/** 全部任务（新任务追加在末尾）；只读快照，替换整表发布 */
export const cloudTasksAtom = atom<readonly CloudTask[]>([]);

/** 新增或整条替换同 id 任务 */
export function putCloudTask(task: CloudTask): void {
    const current = readLatest(cloudTasksAtom);
    const index = current.findIndex(item => item.id === task.id);
    const next =
        index >= 0
            ? current.map((item, i) => (i === index ? task : item))
            : [...current, task];
    publishToUi(cloudTasksAtom, next);
}

/** 局部更新同 id 任务；任务已不在（被清掉）时忽略 */
export function patchCloudTask(
    id: string,
    patch: Partial<Omit<CloudTask, 'id'>>,
): void {
    const current = readLatest(cloudTasksAtom);
    const target = current.find(item => item.id === id);
    if (!target) {
        return;
    }
    publishToUi(
        cloudTasksAtom,
        current.map(item => (item.id === id ? { ...item, ...patch } : item)),
    );
}

/** 清掉已完成 / 已失败的任务，只留在途的 */
export function clearFinishedCloudTasks(): void {
    const current = readLatest(cloudTasksAtom);
    const next = current.filter(item => item.state === 'running');
    if (next.length !== current.length) {
        publishToUi(cloudTasksAtom, next);
    }
}
