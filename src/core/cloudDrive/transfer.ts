/**
 * 云盘传输的本地文件辅助：下载落盘路径、上传分片 PUT、错误归一化、本地条目构造
 * 从 index 拆出以控制单文件行数；只被 core/cloudDrive 内部使用
 */
import {
    downloadFile as fsDownloadFile,
    exists,
    read as fsRead,
    stat as fsStat,
    unlink as fsUnlink,
    uploadFiles as fsUploadFiles,
    write as fsWrite,
} from '@dr.pogodin/react-native-fs';
import CryptoJS from 'crypto-js';

import { LOCAL_MEDIA_PLATFORM, localPathToUri, toCloudMusicItem } from '@/utils/media';

import { toCloudError, USER_AGENT } from './aliyunApi';
import { CloudDriveError } from './types';

import type { RecordDownloadedFileInput } from '@/core/download';
import type { MusicItem } from '@/types';

/**
 * 上传分片大小：消费端接口按 10MB 分片；取 10MB - 1（能被 3 整除），
 * 使每片在整文件 base64 里恰好 4 字符对齐（无原生分片读取时的兜底路径依赖）
 */
export const UPLOAD_PART_SIZE = 10_485_759;

/** 云盘直链下载 / 播放时附带的来源头（对齐官方网页端） */
export const CLOUD_PLAY_HEADERS: Record<string, string> = {
    Referer: 'https://www.alipan.com/',
};

/**
 * 下载直链的请求头：在来源头基础上补官方 UA。
 * rn-fs 的原生下载器默认用 Java/1.x，部分 CDN 会对这类 UA 的直链限速；
 * 对齐官方客户端 UA 可避免被降级到低速通道。
 */
export const CLOUD_DOWNLOAD_HEADERS: Record<string, string> = {
    ...CLOUD_PLAY_HEADERS,
    'User-Agent': USER_AGENT,
};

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

/** 下载结果里我们关心的字段（对齐 rn-fs 的 DownloadResult） */
interface DownloadResultLike {
    statusCode: number;
    bytesWritten: number;
}

export interface FastDownloadParams {
    url: string;
    targetPath: string;
    /** 云端记录的字节数；<=0 表示未知，退化为单连接 */
    totalSize: number;
    headers: Record<string, string>;
    progressIntervalMs: number;
    onProgress: (res: { bytesWritten: number; contentLength: number }) => void;
}

/**
 * 分片粒度与并发上限：单连接被限速时，多连接并发可显著提速。
 * 每片 1MB、上限 32 路——3MB 歌切 3 片、9MB 歌切 9 片、32MB 无损切满 32 片。
 * 片太小会让每片 HTTP 固定开销占比升高，片太大则小文件用不满并发；1MB 是平衡点。
 */
const PART_SIZE = 1024 * 1024;
const MAX_PARTS = 32;

function cleanupParts(paths: readonly string[]): Promise<void[]> {
    return Promise.all(
        paths.map(path => fsUnlink(path).catch(() => undefined)),
    );
}

/** 单连接下载（小文件或体积未知时使用） */
async function downloadOne(
    params: FastDownloadParams,
): Promise<DownloadResultLike> {
    const { promise } = fsDownloadFile({
        fromUrl: params.url,
        toFile: params.targetPath,
        headers: params.headers,
        progressInterval: params.progressIntervalMs,
        progress: res => {
            params.onProgress({
                bytesWritten: res.bytesWritten,
                contentLength:
                    res.contentLength > 0
                        ? res.contentLength
                        : params.totalSize,
            });
        },
    });
    let result: DownloadResultLike;
    try {
        result = await promise;
    } catch (error) {
        throw normalizeTransferError(error, '下载');
    }
    if (result.statusCode < 200 || result.statusCode >= 300) {
        throw normalizeTransferError({ result }, '下载');
    }
    return result;
}

/**
 * 下载文件：大文件按 Range 分片并发下载后合并。
 *
 * 阿里云盘对第三方客户端的下载直链按「单连接」限速（常被压到极低），
 * 多连接并发是 aliyunpan/AList 等客户端验证有效的应对方式。
 * OSS 预签名只覆盖签名时声明的 header，额外的 Range 不会破坏签名。
 * 若服务端忽略 Range（返回 200 而非 206）或任一分片失败，清理后回退单连接。
 */
export async function downloadFileFast(
    params: FastDownloadParams,
): Promise<number> {
    const { totalSize } = params;
    const partCount =
        totalSize >= PART_SIZE
            ? Math.min(MAX_PARTS, Math.ceil(totalSize / PART_SIZE))
            : 1;
    if (partCount <= 1) {
        const result = await downloadOne(params);
        return result.bytesWritten || totalSize;
    }

    const partSize = Math.ceil(totalSize / partCount);
    const partPaths = Array.from(
        { length: partCount },
        (_, i) => `${params.targetPath}.part${i}`,
    );
    const written = new Array<number>(partCount).fill(0);

    // 32 路并发时每路都会按 progressInterval 回调，聚合频率会翻几十倍；
    // 这里对聚合进度再做一层节流（前沿立即发 + 尾沿补一帧），避免高频刷任务状态。
    const minEmitGap = Math.max(150, params.progressIntervalMs);
    let lastEmitAt = 0;
    let trailingTimer: ReturnType<typeof setTimeout> | null = null;
    let progressStopped = false;
    const totalWritten = (): number =>
        written.reduce((sum, value) => sum + value, 0);
    const stopProgress = (): void => {
        progressStopped = true;
        if (trailingTimer !== null) {
            clearTimeout(trailingTimer);
            trailingTimer = null;
        }
    };
    const emitProgress = (): void => {
        if (progressStopped) {
            return;
        }
        if (trailingTimer !== null) {
            clearTimeout(trailingTimer);
            trailingTimer = null;
        }
        lastEmitAt = Date.now();
        params.onProgress({
            bytesWritten: totalWritten(),
            contentLength: totalSize,
        });
    };
    const scheduleProgress = (): void => {
        if (progressStopped) {
            return;
        }
        const elapsed = Date.now() - lastEmitAt;
        if (elapsed >= minEmitGap) {
            emitProgress();
            return;
        }
        if (trailingTimer === null) {
            trailingTimer = setTimeout(() => {
                trailingTimer = null;
                emitProgress();
            }, minEmitGap - elapsed);
        }
    };

    let results: DownloadResultLike[];
    try {
        results = await Promise.all(
            Array.from({ length: partCount }, (_, i) => {
                const start = i * partSize;
                const end = Math.min(start + partSize, totalSize) - 1;
                if (start > end) {
                    return Promise.resolve<DownloadResultLike>({
                        statusCode: 206,
                        bytesWritten: 0,
                    });
                }
                return new Promise<DownloadResultLike>((resolve, reject) => {
                    const { promise } = fsDownloadFile({
                        fromUrl: params.url,
                        toFile: partPaths[i]!,
                        headers: {
                            ...params.headers,
                            Range: `bytes=${start}-${end}`,
                        },
                        progressInterval: params.progressIntervalMs,
                        progress: res => {
                            written[i] = res.bytesWritten;
                            scheduleProgress();
                        },
                    });
                    promise.then(res => {
                        // 用下载完成后的真实字节数修正进度（progress 末帧可能丢失）
                        written[i] = res.bytesWritten;
                        scheduleProgress();
                        resolve(res);
                    }, reject);
                });
            }),
        );
    } catch (error) {
        stopProgress();
        await cleanupParts(partPaths);
        throw normalizeTransferError(error, '下载');
    }
    stopProgress();

    // 任一分片失败，或服务端未返回 206 / 200（说明 Range 未按预期生效）→ 回退单连接
    const unsupported =
        results.some(
            result => result.statusCode < 200 || result.statusCode >= 300,
        ) || results.some(result => result.statusCode !== 206);
    if (unsupported) {
        await cleanupParts(partPaths);
        const result = await downloadOne(params);
        return result.bytesWritten || totalSize;
    }

    // 合并：用分片文件在磁盘上的真实大小，而不是 progress 回调记录的字节数。
    // progress 回调按 300ms 节流且末帧可能丢失，用它当长度会截短分片 →
    // 音频尾部数据缺失，表现为「播一会就听不了」。
    const readChunk = 1024 * 1024;
    try {
        await fsWrite(params.targetPath, '', 0, 'base64');
        let offset = 0;
        for (let i = 0; i < partCount; i += 1) {
            const partPath = partPaths[i]!;
            const realSize = (await fsStat(partPath)).size;
            if (realSize <= 0) {
                throw new CloudDriveError('api', '下载分片为空');
            }
            let readPos = 0;
            while (readPos < realSize) {
                const chunk = Math.min(readChunk, realSize - readPos);
                const base64 = await fsRead(partPath, chunk, readPos, 'base64');
                await fsWrite(
                    params.targetPath,
                    base64,
                    offset + readPos,
                    'base64',
                );
                readPos += chunk;
            }
            offset += realSize;
        }
        // 完整性校验：合并结果必须等于云端记录的大小，否则回退单连接重下，
        // 避免把损坏的文件并入本地库（损坏文件往往能播开头，但很快断）。
        if (totalSize > 0 && offset !== totalSize) {
            await fsUnlink(params.targetPath).catch(() => undefined);
            const result = await downloadOne(params);
            return result.bytesWritten || totalSize;
        }
        params.onProgress({ bytesWritten: offset, contentLength: totalSize });
        return offset;
    } finally {
        await cleanupParts(partPaths);
    }
}

/** 无损/高码率扩展名：云盘文件没有音质元数据，按扩展名粗判一档供下载记录展示 */
const LOSSLESS_EXTENSIONS = new Set([
    'flac',
    'wav',
    'ape',
    'aiff',
    'aif',
    'dsf',
    'dff',
]);

/** 文件名 → 小写扩展名（无点；无扩展名返回空串） */
export function fileExtensionOf(fileName: string): string {
    const dot = fileName.lastIndexOf('.');
    return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

/** 云盘下载落盘后的音质档：云盘无音质元数据，按扩展名粗判 */
export function inferCloudQuality(fileName: string): 'super' | 'standard' {
    return LOSSLESS_EXTENSIONS.has(fileExtensionOf(fileName))
        ? 'super'
        : 'standard';
}

/** 云盘下载完成后的下载管理入账输入：云盘歌曲身份 + 落盘文件信息 */
export function buildCloudDownloadRecord(
    file: { readonly id: string; readonly name: string },
    targetPath: string,
    sizeBytes: number,
    completedAt: number,
): RecordDownloadedFileInput {
    return {
        item: toCloudMusicItem(file),
        file: {
            path: targetPath,
            extension: fileExtensionOf(file.name),
            sizeBytes,
            completedAt,
            resolvedQuality: inferCloudQuality(file.name),
        },
    };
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
