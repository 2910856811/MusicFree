/**
 * 云盘服务（阿里云盘）：账号 / 令牌管理、目录浏览、取播放直链、上传、下载并入本地库
 *
 * 走阿里云盘消费端接口（扫码登录 + 设备会话），不需要开放平台开发者凭证；细节都在 aliyunApi。
 * 令牌与设备 id 只落 config（不进备份）；上传 / 下载任务状态在 store（运行时）。
 * 依赖经构造注入（config / localMusic / getDownloadDir），不反向 import 其他 core 模块。
 */
import {
    CachesDirectoryPath,
    mkdir,
    unlink as fsUnlink,
    write as fsWrite,
} from '@dr.pogodin/react-native-fs';
import CryptoJS from 'crypto-js';

import {
    aliyunCompleteUpload,
    aliyunCreateFolder,
    aliyunCreateSession,
    aliyunCreateUpload,
    aliyunExchangeToken,
    aliyunGetDownloadUrl,
    aliyunGetUserInfo,
    aliyunListFiles,
    aliyunPollQrCode,
    aliyunRecycleFile,
    aliyunRequestQrCode,
    toCloudError,
} from './aliyunApi';
import { readSliceBase64 } from './chunkReader';
import { patchCloudTask, putCloudTask } from './store';
import {
    buildCloudDownloadRecord,
    buildLocalItem,
    CLOUD_DOWNLOAD_HEADERS,
    CLOUD_PLAY_HEADERS,
    downloadFileFast,
    putFileToUrl,
    sanitizeFileName,
    uniquePath,
    UPLOAD_PART_SIZE,
} from './transfer';
import { CloudDriveError } from './types';

import type {
    AliyunSession,
    AliyunTokens,
    AliyunUploadPart,
} from './aliyunApi';
import type {
    CloudAccount,
    CloudFile,
    CloudListPage,
    CloudMediaSource,
    CloudQrPoll,
    CloudQrSession,
    CloudUploadInput,
    ICloudDrive,
} from './types';
import type { IConfig } from '@/core/config';
import type { RecordDownloadedFileInput } from '@/core/download';
import type { ILocalMusic } from '@/core/localMusic';

/** access_token 到期前多久就提前续期（毫秒）：留足余量，避免请求发出时刚好过期 */
const TOKEN_EARLY_REFRESH_MS = 60_000;

/** 播放直链的缓存 TTL（秒）：SourceCache 过期后会重新向云盘要一条新直链 */
const PLAY_URL_TTL_SEC = 300;

/** 下载进度回调节流（毫秒） */
const DOWNLOAD_PROGRESS_INTERVAL_MS = 300;

/** 上传固定目录名：云盘根目录下自动维护的文件夹 */
const UPLOAD_FOLDER_NAME = 'MusicFree';
const ROOT_FOLDER_ID = 'root';

export interface CloudDriveDeps {
    config: IConfig;
    localMusic: ILocalMusic;
    /** 当前有效下载目录（惰性取，避免装配顺序耦合） */
    getDownloadDir: () => string;
    /**
     * 云盘下载完成后的入账口（app/container 注入 download.recordDownloaded）：
     * 落进已下载库并写离线锚点，下载管理「已完成」可见、云盘歌曲可离线播放
     */
    recordDownloaded?: (input: RecordDownloadedFileInput) => boolean;
}

export class CloudDrive implements ICloudDrive {
    readonly #config: IConfig;
    readonly #localMusic: ILocalMusic;
    readonly #getDownloadDir: () => string;
    readonly #recordDownloaded?: (input: RecordDownloadedFileInput) => boolean;
    /** 续期去重：多个请求同时发现令牌过期时只发一次 refresh */
    #refreshing: Promise<AliyunTokens> | null = null;
    /** 上传固定目录 id 缓存（按登录态有效，logout 清空） */
    #uploadFolderId: string | null = null;
    /** 解析上传目录的去重任务：并发上传只创建一次文件夹 */
    #uploadFolderTask: Promise<string> | null = null;

    constructor(deps: CloudDriveDeps) {
        this.#config = deps.config;
        this.#localMusic = deps.localMusic;
        this.#getDownloadDir = deps.getDownloadDir;
        this.#recordDownloaded = deps.recordDownloaded;
    }

    // —— 账号 ——

    isLoggedIn(): boolean {
        return (
            (this.#config.get('cloudDrive.aliyun.userId') ?? '') !== '' &&
            (this.#config.get('cloudDrive.aliyun.refreshToken') ?? '') !== ''
        );
    }

    getAccount(): CloudAccount | null {
        if (!this.isLoggedIn()) {
            return null;
        }
        return {
            userId: this.#config.get('cloudDrive.aliyun.userId') ?? '',
            userName: this.#config.get('cloudDrive.aliyun.userName') ?? '',
            driveId: this.#config.get('cloudDrive.aliyun.driveId') ?? '',
        };
    }

    logout(): void {
        this.#config.set('cloudDrive.aliyun.accessToken', undefined);
        this.#config.set('cloudDrive.aliyun.refreshToken', undefined);
        this.#config.set('cloudDrive.aliyun.accessTokenExpiresAt', undefined);
        this.#config.set('cloudDrive.aliyun.userId', undefined);
        this.#config.set('cloudDrive.aliyun.driveId', undefined);
        this.#config.set('cloudDrive.aliyun.userName', undefined);
        this.#config.set('cloudDrive.aliyun.deviceId', undefined);
        this.#uploadFolderId = null;
        this.#uploadFolderTask = null;
    }

    // —— 扫码登录 ——

    async startQrLogin(): Promise<CloudQrSession> {
        return aliyunRequestQrCode();
    }

    async pollQrLogin(sid: string): Promise<CloudQrPoll> {
        const result = await aliyunPollQrCode(sid);
        if (result.status !== 'loginSuccess') {
            return { status: result.status };
        }
        if (!result.refreshToken) {
            throw new CloudDriveError('api', '登录结果缺少凭证，请重新扫码');
        }
        const tokens = await aliyunExchangeToken(result.refreshToken);
        const deviceId = this.#ensureDeviceId();
        const session: AliyunSession = {
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken,
            deviceId,
        };
        const account: CloudAccount =
            tokens.userId !== '' && tokens.driveId !== ''
                ? {
                      userId: tokens.userId,
                      userName: tokens.userName || tokens.userId,
                      driveId: tokens.driveId,
                  }
                : await aliyunGetUserInfo(session);
        this.#persistTokens(tokens);
        this.#config.set('cloudDrive.aliyun.userId', account.userId);
        this.#config.set('cloudDrive.aliyun.driveId', account.driveId);
        this.#config.set('cloudDrive.aliyun.userName', account.userName);
        // 建设备会话：失败不阻断登录，后续业务请求报设备会话错误时会自动重建
        await aliyunCreateSession(session).catch(() => undefined);
        return { status: 'loginSuccess' };
    }

    // —— 目录与文件操作 ——

    list(parentId: string, marker?: string): Promise<CloudListPage> {
        const driveId = this.#requireDriveId();
        return this.#withToken(session =>
            aliyunListFiles(session, driveId, parentId, marker),
        );
    }

    async getPlaySource(fileId: string): Promise<CloudMediaSource> {
        const driveId = this.#requireDriveId();
        const url = await this.#withToken(session =>
            aliyunGetDownloadUrl(session, driveId, fileId),
        );
        return {
            url,
            maxAge: PLAY_URL_TTL_SEC,
            headers: CLOUD_PLAY_HEADERS,
        };
    }

    async createFolder(parentId: string, name: string): Promise<void> {
        const driveId = this.#requireDriveId();
        await this.#withToken(session =>
            aliyunCreateFolder(session, driveId, parentId, name.trim()),
        );
    }

    ensureUploadFolder(): Promise<string> {
        if (this.#uploadFolderId !== null) {
            return Promise.resolve(this.#uploadFolderId);
        }
        if (this.#uploadFolderTask === null) {
            this.#uploadFolderTask = this.#resolveUploadFolder().finally(() => {
                this.#uploadFolderTask = null;
            });
        }
        return this.#uploadFolderTask;
    }

    async #resolveUploadFolder(): Promise<string> {
        const existing = await this.#findUploadFolder();
        if (existing !== null) {
            this.#uploadFolderId = existing;
            return existing;
        }
        await this.createFolder(ROOT_FOLDER_ID, UPLOAD_FOLDER_NAME);
        const created = await this.#findUploadFolder();
        if (created === null) {
            throw new CloudDriveError('api', '创建上传文件夹失败');
        }
        this.#uploadFolderId = created;
        return created;
    }

    async #findUploadFolder(): Promise<string | null> {
        let marker: string | undefined;
        do {
            const page = await this.list(ROOT_FOLDER_ID, marker);
            const found = page.items.find(
                item => item.isFolder && item.name === UPLOAD_FOLDER_NAME,
            );
            if (found) {
                return found.id;
            }
            const next = page.nextMarker;
            marker = next && next !== marker ? next : undefined;
        } while (marker !== undefined);
        return null;
    }

    async removeFile(fileId: string): Promise<void> {
        const driveId = this.#requireDriveId();
        await this.#withToken(session =>
            aliyunRecycleFile(session, driveId, fileId),
        );
    }

    // —— 上传 / 下载 ——

    async uploadFile(input: CloudUploadInput, parentId: string): Promise<void> {
        const taskId = this.#newTaskId('up');
        putCloudTask({
            id: taskId,
            direction: 'upload',
            name: input.name,
            state: 'running',
            transferred: 0,
            total: input.size,
        });
        const partCount = Math.max(1, Math.ceil(input.size / UPLOAD_PART_SIZE));
        try {
            const driveId = this.#requireDriveId();
            const uploadSession = await this.#withToken(session =>
                aliyunCreateUpload(
                    session,
                    driveId,
                    parentId,
                    input.name,
                    input.size,
                    partCount,
                ),
            );
            if (!uploadSession.rapidUpload) {
                const parts = uploadSession.parts.slice(0, partCount);
                for (let index = 0; index < parts.length; index += 1) {
                    const part = parts[index];
                    if (!part) {
                        continue;
                    }
                    await this.#putPart(
                        input,
                        part,
                        index,
                        parts.length,
                        taskId,
                    );
                }
                await this.#withToken(session =>
                    aliyunCompleteUpload(
                        session,
                        driveId,
                        uploadSession.fileId,
                        uploadSession.uploadId,
                        parts,
                    ),
                );
            }
            patchCloudTask(taskId, {
                state: 'done',
                transferred: input.size,
                total: input.size,
            });
        } catch (error) {
            const normalized = toCloudError(error);
            patchCloudTask(taskId, {
                state: 'failed',
                error: normalized.message,
            });
            throw normalized;
        }
    }

    /** 上传第 index 片：单片直接 PUT 整文件；多片则切片写临时文件再 PUT，用完即删 */
    async #putPart(
        input: CloudUploadInput,
        part: AliyunUploadPart,
        index: number,
        partCount: number,
        taskId: string,
    ): Promise<void> {
        const onProgress = (transferred: number) => {
            patchCloudTask(taskId, {
                transferred: Math.min(transferred, input.size),
                total: input.size,
            });
        };
        if (partCount === 1) {
            await putFileToUrl({
                filePath: input.path,
                fileName: input.name,
                url: part.uploadUrl,
                baseBytes: 0,
                onProgress,
            });
            return;
        }
        const offset = index * UPLOAD_PART_SIZE;
        const length = Math.min(UPLOAD_PART_SIZE, input.size - offset);
        const base64 = await readSliceBase64(
            input.path,
            offset,
            length,
            input.size,
        );
        const chunkPath = `${CachesDirectoryPath}/cloud-upload-${taskId}-${index}.part`;
        await fsWrite(chunkPath, base64, 0, 'base64');
        try {
            await putFileToUrl({
                filePath: chunkPath,
                fileName: input.name,
                url: part.uploadUrl,
                baseBytes: offset,
                onProgress,
            });
        } finally {
            await fsUnlink(chunkPath).catch(() => undefined);
        }
    }

    async downloadFile(file: CloudFile): Promise<string> {
        const taskId = this.#newTaskId('down');
        putCloudTask({
            id: taskId,
            direction: 'download',
            name: file.name,
            state: 'running',
            transferred: 0,
            total: file.size,
        });
        try {
            const driveId = this.#requireDriveId();
            const url = await this.#withToken(session =>
                aliyunGetDownloadUrl(session, driveId, file.id),
            );
            const dir = this.#getDownloadDir();
            await mkdir(dir).catch(() => undefined);
            const targetPath = await uniquePath(
                dir,
                sanitizeFileName(file.name),
            );
            const sizeBytes = await downloadFileFast({
                url,
                targetPath,
                totalSize: file.size,
                headers: CLOUD_DOWNLOAD_HEADERS,
                progressIntervalMs: DOWNLOAD_PROGRESS_INTERVAL_MS,
                onProgress: res => {
                    patchCloudTask(taskId, {
                        transferred: res.bytesWritten,
                        total:
                            res.contentLength > 0
                                ? res.contentLength
                                : file.size,
                    });
                },
            });
            const completedAt = Date.now();
            this.#localMusic.addFile({
                item: buildLocalItem(targetPath, file.name),
                path: targetPath,
                sizeBytes,
                addedAt: completedAt,
            });
            // 同时记入下载模块的已下载库：下载管理「已完成」能看到这次云盘下载，
            // 云盘歌曲也获得离线锚点（sourceResolver 优先用本地文件）
            this.#recordDownloaded?.(
                buildCloudDownloadRecord(
                    file,
                    targetPath,
                    sizeBytes,
                    completedAt,
                ),
            );
            patchCloudTask(taskId, {
                state: 'done',
                transferred: sizeBytes,
                total: sizeBytes,
            });
            return targetPath;
        } catch (error) {
            const normalized = toCloudError(error);
            patchCloudTask(taskId, {
                state: 'failed',
                error: normalized.message,
            });
            throw normalized;
        }
    }

    // —— 令牌与会话 ——

    #persistTokens(tokens: AliyunTokens): void {
        this.#config.set('cloudDrive.aliyun.accessToken', tokens.accessToken);
        this.#config.set('cloudDrive.aliyun.refreshToken', tokens.refreshToken);
        this.#config.set(
            'cloudDrive.aliyun.accessTokenExpiresAt',
            Date.now() + tokens.expiresIn * 1000,
        );
    }

    #requireDriveId(): string {
        const driveId = this.#config.get('cloudDrive.aliyun.driveId') ?? '';
        if (!driveId) {
            throw new CloudDriveError('unauthorized', '尚未登录云盘');
        }
        return driveId;
    }

    /** 设备 id：登录时生成一次并持久化，之后所有业务请求与设备会话共用 */
    #ensureDeviceId(): string {
        const existing = this.#config.get('cloudDrive.aliyun.deviceId') ?? '';
        if (existing !== '') {
            return existing;
        }
        const generated = CryptoJS.lib.WordArray.random(16).toString(
            CryptoJS.enc.Hex,
        );
        this.#config.set('cloudDrive.aliyun.deviceId', generated);
        return generated;
    }

    /** 拿可用会话：未过期直接用，过期 / 强制时用 refresh_token 续期 */
    async #ensureSession(force = false): Promise<AliyunSession> {
        const deviceId = this.#ensureDeviceId();
        const accessToken =
            this.#config.get('cloudDrive.aliyun.accessToken') ?? '';
        const expiresAt =
            this.#config.get('cloudDrive.aliyun.accessTokenExpiresAt') ?? 0;
        if (
            !force &&
            accessToken !== '' &&
            expiresAt - Date.now() > TOKEN_EARLY_REFRESH_MS
        ) {
            return {
                accessToken,
                refreshToken:
                    this.#config.get('cloudDrive.aliyun.refreshToken') ?? '',
                deviceId,
            };
        }
        if (!this.#refreshing) {
            this.#refreshing = this.#doRefresh().finally(() => {
                this.#refreshing = null;
            });
        }
        const tokens = await this.#refreshing;
        return {
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken,
            deviceId,
        };
    }

    async #doRefresh(): Promise<AliyunTokens> {
        const refreshToken =
            this.#config.get('cloudDrive.aliyun.refreshToken') ?? '';
        if (!refreshToken) {
            throw new CloudDriveError('unauthorized', '登录已失效，请重新扫码');
        }
        let tokens: AliyunTokens;
        try {
            tokens = await aliyunExchangeToken(refreshToken);
        } catch (error) {
            const normalized = toCloudError(error);
            // 网络 / 限流保留原归类（可重试）；其余都按登录失效处理（refresh_token 轮换失败 / 过期）
            if (
                normalized.kind === 'network' ||
                normalized.kind === 'rateLimited'
            ) {
                throw normalized;
            }
            throw new CloudDriveError('unauthorized', '登录已失效，请重新扫码');
        }
        this.#persistTokens(tokens);
        return tokens;
    }

    /** 带会话执行；令牌失效（401）时强制续期后重试一次 */
    async #withToken<T>(
        run: (session: AliyunSession) => Promise<T>,
    ): Promise<T> {
        const session = await this.#ensureSession();
        try {
            return await run(session);
        } catch (error) {
            const normalized = toCloudError(error);
            if (normalized.kind !== 'unauthorized') {
                throw normalized;
            }
            let fresh: AliyunSession;
            try {
                fresh = await this.#ensureSession(true);
            } catch (refreshError) {
                const refreshNormalized = toCloudError(refreshError);
                if (refreshNormalized.kind === 'unauthorized') {
                    throw new CloudDriveError(
                        'unauthorized',
                        '登录已失效，请重新扫码',
                    );
                }
                throw refreshNormalized;
            }
            return run(fresh);
        }
    }

    #newTaskId(prefix: string): string {
        return `${prefix}-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 8)}`;
    }
}

/** 云盘服务单例；由 app/container 装配 */
export let cloudDrive: ICloudDrive;

/** 仅 app/container 调：装配云盘单例 */
export function provideCloudDrive(instance: ICloudDrive): void {
    cloudDrive = instance;
}

export { toCloudError };
export { CloudDriveError };
export { clearFinishedCloudTasks, cloudTasksAtom } from './store';
export { useCloudTasks } from './hooks';

export type {
    CloudAccount,
    CloudDriveErrorKind,
    CloudFile,
    CloudListPage,
    CloudMediaSource,
    CloudQrPoll,
    CloudQrSession,
    CloudQrStatus,
    CloudTask,
    CloudTaskDirection,
    CloudTaskState,
    CloudUploadInput,
    ICloudDrive,
} from './types';
