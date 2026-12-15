/**
 * 云盘传输的本地文件辅助：下载落盘路径、上传分片 PUT、错误归一化、本地条目构造
 * 从 index 拆出以控制单文件行数；只被 core/cloudDrive 内部使用
 */
import {
    exists,
    uploadFiles as fsUploadFiles,
} from '@dr.pogodin/react-native-fs';
import CryptoJS from 'crypto-js';

import { LOCAL_MEDIA_PLATFORM, localPathToUri } from '@/utils/media';

import { toCloudError } from './aliyunApi';
import { CloudDriveError } from './types';

import type { MusicItem } from '@/types';

/**
 * 上传分片大小：消费端接口按 10MB 分片；取 10MB - 1（能被 3 整除），
 * 使每片在整文件 base64 里恰好 4 字符对齐（无原生分片读取时的兜底路径依赖）
 */
export const UPLOAD_PART_SIZE = 10_485_759;

/** 路径末段里的非法字符换成下划线，避免写出目录之外 */
export function sanitizeFileName(name: string): string {
    const cleaned = name.replace(/[\\/]/g, '_').trim();
    return cleaned === '' || cleaned === '.' || cleaned === '..'
        ? `cloud-${Date.now()}`
        : cleaned;
}

/** 去掉最后一个扩展名的文件名（展示用标题） */
function fileStem(name: string): string {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(0, dot) : name;
}

/** 下载目标路径：目录下已有同名文件时追加「 (n)」，不覆盖用户已有文件 */
export async function uniquePath(
    dir: string,
    fileName: string,
): Promise<string> {
    const dot = fileName.lastIndexOf('.');
    const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
    const ext = dot > 0 ? fileName.slice(dot) : '';
    let candidate = `${dir}/${fileName}`;
    let index = 1;
    // 极端情况下会多次重名；上限只是防死循环，正常一两次就命中
    while (index < 1000 && (await exists(candidate))) {
        candidate = `${dir}/${stem} (${index})${ext}`;
        index += 1;
    }
    return candidate;
}

/** OSS 错误响应（XML）里提取 <Code>，便于诊断 403 的具体原因 */
function ossErrorCode(body: unknown): string {
    if (typeof body !== 'string') {
        return '';
    }
    const match = body.match(/<Code>\s*([^<\s]+)\s*<\/Code>/i);
    return match?.[1] ?? '';
}

/** rn-fs 上传 / 下载失败时可能把响应挂在 error.result 上，统一收成 CloudDriveError */
export function normalizeTransferError(
    error: unknown,
    label: string,
): CloudDriveError {
    if (error instanceof CloudDriveError) {
        return error;
    }
    const result = (
        error as {
            result?: { statusCode?: unknown; body?: unknown };
        } | null
    )?.result;
    const statusCode =
        typeof result?.statusCode === 'number' ? result.statusCode : undefined;
    if (statusCode !== undefined) {
        const code = ossErrorCode(result?.body);
        const reason = code
            ? `${code}（HTTP ${statusCode}）`
            : `HTTP ${statusCode}`;
        return new CloudDriveError('api', `${label}失败：${reason}`);
    }
    return toCloudError(error);
}

/** 把本地文件（整文件或分片临时文件）PUT 到上传地址 */
export async function putFileToUrl(params: {
    filePath: string;
    fileName: string;
    url: string;
    /** 该分片之前已传字节数（单片上传为 0） */
    baseBytes: number;
    onProgress: (transferred: number) => void;
}): Promise<void> {
    const { promise } = fsUploadFiles({
        toUrl: params.url,
        method: 'PUT',
        binaryStreamOnly: true,
        // 阿里云盘返回的是 OSS 预签名直链，签名不含 Content-Type。
        // Android 的 HttpURLConnection 在 PUT + doOutput 时会自动补
        // `application/x-www-form-urlencoded`，导致签名不匹配（HTTP 403）。
        // 显式传空值覆盖该默认行为，与 AList/官方端的无头 PUT 保持一致。
        headers: { 'Content-Type': '' },
        files: [
            {
                name: params.fileName,
                filename: params.fileName,
                filepath: params.filePath,
            },
        ],
        progress: res => {
            params.onProgress(params.baseBytes + res.totalBytesSent);
        },
    });
    try {
        const result = await promise;
        if (result.statusCode < 200 || result.statusCode >= 300) {
            // 与 rn-fs 的 reject 路径统一走 normalizeTransferError，带上 OSS 错误码便于诊断
            throw { result };
        }
    } catch (error) {
        throw normalizeTransferError(error, '上传');
    }
}

/** 下载落盘后的本地条目：身份用本地库同一套算法（路径 MD5），下次扫描会重读 tag 校正元数据 */
export function buildLocalItem(path: string, fileName: string): MusicItem {
    return {
        platform: LOCAL_MEDIA_PLATFORM,
        id: CryptoJS.MD5(path).toString(),
        title: fileStem(fileName),
        artist: '',
        album: '',
        artwork: '',
        duration: 0,
        url: localPathToUri(path),
    };
}
