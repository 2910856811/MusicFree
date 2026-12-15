/**
 * 云盘页的纯计算：音频判定、文件名 → 标题、目录排序、云盘文件 → 播放器条目
 */
export { fileStemOf, isAudioFileName, toCloudMusicItem } from '@/utils/media';

import { isAudioFileName } from '@/utils/media';

import type { CloudFile } from '@/core/cloudDrive';

/** 目录排序结果：文件夹在前、歌曲在后，各自按名称升序 */
export interface CloudEntries {
    readonly folders: readonly CloudFile[];
    readonly songs: readonly CloudFile[];
}

function byName(a: CloudFile, b: CloudFile): number {
    return a.name.localeCompare(b.name);
}

/** 把云盘原始列表拆成「文件夹 + 可播放歌曲」，其余类型（图片 / 视频等）不展示 */
export function splitEntries(files: readonly CloudFile[]): CloudEntries {
    const folders: CloudFile[] = [];
    const songs: CloudFile[] = [];
    for (const file of files) {
        if (file.isFolder) {
            folders.push(file);
        } else if (isAudioFileName(file.name)) {
            songs.push(file);
        }
    }
    return { folders: folders.sort(byName), songs: songs.sort(byName) };
}
