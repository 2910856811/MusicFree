/**
 * 阿里云盘 HTTP 客户端（消费端 App 同款接口：扫码登录 / 令牌刷新 / 设备会话 / 文件操作）
 *
 * 开放平台已暂停个人开发者申请，故走与官方 App 相同的消费端接口：
 * 登录用 passport 扫码（阿里云盘 App / 支付宝扫码确认），业务接口用 api.aliyundrive.com，
 * 带设备会话头（x-device-id / x-signature）。实现参考开源项目 aligo / AList 的 aliyundrive 驱动。
 *
 * 非官方接口：官方调整协议后可能失效，自用风险较低但需知晓。
 * 约定：响应字段统一在此归一化成领域模型；失败一律转 CloudDriveError。
 */
import axios, { type AxiosRequestConfig } from 'axios';
import CryptoJS from 'crypto-js';

import { CloudDriveError } from './types';

import type {
    CloudAccount,
    CloudFile,
    CloudListPage,
    CloudQrSession,
    CloudQrStatus,
} from './types';

const API_BASE = 'https://api.aliyundrive.com';
const PASSPORT_BASE = 'https://passport.aliyundrive.com';

/** 登录应用名（消费端扫码登录固定值） */
const APP_NAME = 'aliyun_drive';
/** 模拟官方 Android 客户端的 UA / 特征头 */
export const USER_AGENT =
    'AliApp(AYSD/5.8.0) com.alicloud.databox/37029260 Channel/36176927979800@rimet_android_5.8.0 language/zh-CN /Android Mobile/Xiaomi Redmi';
const X_CANARY = 'client=Android,app=adrive,version=v5.8.0';
const REFERER = 'https://aliyundrive.com';
/** 设备会话用的公钥与签名对（消费端固定会话对，取自 aligo 维护的实现） */
const X_PUBLIC_KEY =
    '04d9d2319e0480c840efeeb75751b86d0db0c5b9e72c6260a1d846958adceaf9dee789cab7472741d23aafc1a9c591f72e7ee77578656e6c8588098dea1488ac2a';
const X_SIGNATURE =
    'f4b7bed5d8524a04051bd2da876dd79afe922b8205226d65855d02b267422adb1e0d8a816b021eaf5c36d101892180f79df655c5712b348c2a540ca136e6b22001';

/** access_token 缺失 expires_in 时的保守有效期（秒） */
const DEFAULT_EXPIRES_IN_SEC = 7200;
/** 列表单页条数（消费端接口上限 200） */
const LIST_LIMIT = 200;
/** 下载直链有效期（秒）：不小于播放缓存 TTL，下载也复用同一条 */
const DOWNLOAD_URL_EXPIRE_SEC = 600;

const http = axios.create({
    baseURL: API_BASE,
    timeout: 20_000,
    headers: {
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
        Referer: REFERER,
        'x-canary': X_CANARY,
    },
});

const passportHttp = axios.create({
    baseURL: PASSPORT_BASE,
    timeout: 20_000,
    headers: {
        'User-Agent': USER_AGENT,
        Referer: REFERER,
    },
});

/** 业务调用所需的会话材料（令牌 + 设备 id） */
export interface AliyunSession {
    readonly accessToken: string;
    readonly refreshToken: string;
    readonly deviceId: string;
}

/** 令牌集（含账号信息；刷新接口也会带回账号字段） */
export interface AliyunTokens {
    readonly accessToken: string;
    readonly refreshToken: string;
    /** access_token 有效期（秒） */
    readonly expiresIn: number;
    readonly userId: string;
    readonly driveId: string;
    readonly userName: string;
}

/** 上传分片信息 */
export interface AliyunUploadPart {
    readonly partNumber: number;
    readonly uploadUrl: string;
}

/** 上传会话：createWithFolders 返回的 file_id / upload_id / 各分片上传地址 */
export interface AliyunUploadSession {
    readonly fileId: string;
    readonly uploadId: string;
    readonly parts: readonly AliyunUploadPart[];
    /** 秒传命中：云端已有同内容文件，无需再 PUT */
    readonly rapidUpload: boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : {};
}

function str(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function num(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
}

/** 任意异常 → CloudDriveError；已归一化的原样返回 */
export function toCloudError(error: unknown): CloudDriveError {
    if (error instanceof CloudDriveError) {
        return error;
    }
    if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        const data = asRecord(error.response?.data);
        const code = str(data.code) || undefined;
        const message =
            str(data.message) ||
            str(data.error_description) ||
            error.message ||
            'request failed';
        if (status === 401 || code === 'AccessTokenInvalid') {
            return new CloudDriveError('unauthorized', message, code);
        }
        if (
            status === 429 ||
            code === 'TooManyRequests' ||
            code === 'Too Many Requests'
        ) {
            return new CloudDriveError('rateLimited', message, code);
        }
        if (status === undefined) {
            return new CloudDriveError('network', message);
        }
        return new CloudDriveError('api', message, code ?? `HTTP ${status}`);
    }
    if (error instanceof Error) {
        return new CloudDriveError('unknown', error.message);
    }
    return new CloudDriveError('unknown', String(error));
}

async function request<T>(config: AxiosRequestConfig): Promise<T> {
    try {
        const response = await http.request<T>(config);
        return response.data;
    } catch (error) {
        throw toCloudError(error);
    }
}

async function passportRequest<T>(config: AxiosRequestConfig): Promise<T> {
    try {
        const response = await passportHttp.request<T>(config);
        return response.data;
    } catch (error) {
        throw toCloudError(error);
    }
}

// —— 扫码登录 ——

/** 申请登录二维码：返回二维码内容（授权页 URL）与轮询凭证 sid */
export async function aliyunRequestQrCode(): Promise<CloudQrSession> {
    const raw = await passportRequest<unknown>({
        url: '/newlogin/qrcode/generate.do',
        method: 'GET',
        params: { appName: APP_NAME },
    });
    const data = asRecord(asRecord(asRecord(raw).content).data);
    const qrCodeUrl = str(data.codeContent);
    if (qrCodeUrl === '') {
        throw new CloudDriveError('api', '未获取到登录二维码');
    }
    // 轮询要把 generate 返回的 data 原样作为表单回传；序列化进 sid，核心层无需另存状态
    return { qrCodeUrl, sid: JSON.stringify(data) };
}

function normalizeQrStatus(raw: string): CloudQrStatus {
    const value = raw.toUpperCase();
    if (value === 'SCANED') {
        return 'scanSuccess';
    }
    if (value === 'CONFIRMED') {
        return 'loginSuccess';
    }
    if (value === 'NEW') {
        return 'waitLogin';
    }
    return 'expired';
}

/**
 * 从扫码确认返回的 bizExt 里解出 refreshToken
 * bizExt 是 base64 包着的 JSON（原始字节为 GB18030）；这里按 latin1 解成字节串，
 * 字段名与 token 都是 ASCII，用正则取即可，避开非 ASCII 字节的解码问题
 */
export function extractRefreshToken(bizExt: string): string {
    if (bizExt === '') {
        return '';
    }
    let text: string;
    try {
        text = CryptoJS.enc.Latin1.stringify(CryptoJS.enc.Base64.parse(bizExt));
    } catch {
        return '';
    }
    const matched = /"refreshToken"\s*:\s*"([^"]+)"/.exec(text);
    if (matched?.[1]) {
        return matched[1];
    }
    try {
        const parsed = JSON.parse(text) as {
            pds_login_result?: { refreshToken?: unknown };
        };
        const token = parsed.pds_login_result?.refreshToken;
        return typeof token === 'string' ? token : '';
    } catch {
        return '';
    }
}

function encodeForm(values: Record<string, unknown>): string {
    return Object.keys(values)
        .map(key => {
            const value = values[key];
            const text =
                value === null || value === undefined ? '' : String(value);
            return `${encodeURIComponent(key)}=${encodeURIComponent(text)}`;
        })
        .join('&');
}

/** 轮询扫码状态；CONFIRMED 时带回 refreshToken（供换令牌） */
export async function aliyunPollQrCode(
    sid: string,
): Promise<{ status: CloudQrStatus; refreshToken?: string }> {
    let data: Record<string, unknown>;
    try {
        data = asRecord(JSON.parse(sid));
    } catch {
        throw new CloudDriveError('api', '登录会话无效，请重新获取二维码');
    }
    const raw = await passportRequest<unknown>({
        url: '/newlogin/qrcode/query.do',
        method: 'POST',
        params: { appName: APP_NAME },
        data: encodeForm(data),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    const result = asRecord(asRecord(asRecord(raw).content).data);
    const status = normalizeQrStatus(str(result.qrCodeStatus));
    if (status !== 'loginSuccess') {
        return { status };
    }
    const refreshToken = extractRefreshToken(str(result.bizExt));
    if (refreshToken === '') {
        throw new CloudDriveError('api', '登录结果解析失败，请重新扫码');
    }
    return { status, refreshToken };
}

/** 用 refresh_token 换令牌（登录后首次换取与过期续期共用） */
export async function aliyunExchangeToken(
    refreshToken: string,
): Promise<AliyunTokens> {
    const raw = await request<unknown>({
        url: '/v2/account/token',
        method: 'POST',
        data: { refresh_token: refreshToken, grant_type: 'refresh_token' },
    });
    const tokens = normalizeTokens(raw);
    if (tokens.accessToken === '' || tokens.refreshToken === '') {
        throw new CloudDriveError('api', '登录令牌无效，请重新扫码');
    }
    return tokens;
}

function normalizeTokens(raw: unknown): AliyunTokens {
    const data = asRecord(raw);
    return {
        accessToken: str(data.access_token),
        refreshToken: str(data.refresh_token),
        expiresIn: num(data.expires_in) || DEFAULT_EXPIRES_IN_SEC,
        userId: str(data.user_id),
        driveId: str(data.default_drive_id),
        userName:
            str(data.nick_name) || str(data.user_name) || str(data.user_id),
    };
}

// —— 设备会话 ——

function authedHeaders(session: AliyunSession): Record<string, string> {
    return {
        Authorization: session.accessToken,
        'x-device-id': session.deviceId,
        'x-signature': X_SIGNATURE,
    };
}

/** 设备会话失效类错误码：重建会话后可重试 */
function isDeviceSessionError(error: CloudDriveError): boolean {
    if (
        error.code === 'DeviceSessionSignatureInvalid' ||
        error.code === 'UserDeviceOffline'
    ) {
        return true;
    }
    return error.message.includes('not found device info');
}

/** 建立 / 重建设备会话（登录后调一次；业务接口报设备会话错误时自动重建重试） */
export async function aliyunCreateSession(
    session: AliyunSession,
): Promise<void> {
    await request<unknown>({
        url: '/users/v1/users/device/create_session',
        method: 'POST',
        headers: authedHeaders(session),
        data: {
            deviceName: 'MusicFree - Android',
            modelName: 'Android',
            nonce: 0,
            pubKey: X_PUBLIC_KEY,
            refreshToken: session.refreshToken,
        },
    });
}

/** 带会话头调用业务接口；设备会话失效时重建会话并重试一次 */
async function authed<T>(
    session: AliyunSession,
    config: AxiosRequestConfig,
): Promise<T> {
    const send = () =>
        request<T>({
            ...config,
            headers: { ...config.headers, ...authedHeaders(session) },
        });
    try {
        return await send();
    } catch (error) {
        const normalized = toCloudError(error);
        if (!isDeviceSessionError(normalized)) {
            throw normalized;
        }
        await aliyunCreateSession(session);
        return send();
    }
}

// —— 账号与文件 ——

/** 账号与默认云盘 id */
export async function aliyunGetUserInfo(
    session: AliyunSession,
): Promise<CloudAccount> {
    const raw = await authed<unknown>(session, {
        url: '/v2/user/get',
        method: 'POST',
        data: {},
    });
    const data = asRecord(raw);
    const userId = str(data.user_id);
    const driveId = str(data.default_drive_id) || str(data.resource_drive_id);
    if (userId === '' || driveId === '') {
        throw new CloudDriveError('api', '未获取到云盘账号信息');
    }
    return {
        userId,
        userName: str(data.nick_name) || str(data.user_name) || userId,
        driveId,
    };
}

function normalizeFile(raw: unknown, parentId: string): CloudFile | null {
    const data = asRecord(raw);
    const id = str(data.file_id);
    const name = str(data.name);
    if (!id || !name) {
        return null;
    }
    const updatedAtRaw = str(data.updated_at);
    const updatedAt = updatedAtRaw ? Date.parse(updatedAtRaw) : 0;
    return {
        id,
        parentId: str(data.parent_file_id) || parentId,
        name,
        isFolder: str(data.type) === 'folder',
        size: num(data.size),
        updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
    };
}

/** 列目录（单页 200 条；next_marker 为空串表示没有下一页） */
export async function aliyunListFiles(
    session: AliyunSession,
    driveId: string,
    parentId: string,
    marker?: string,
): Promise<CloudListPage> {
    const raw = await authed<unknown>(session, {
        url: '/v2/file/list',
        method: 'POST',
        data: {
            drive_id: driveId,
            parent_file_id: parentId,
            limit: LIST_LIMIT,
            order_by: 'name',
            order_direction: 'ASC',
            fields: '*',
            url_expire_sec: DOWNLOAD_URL_EXPIRE_SEC,
            ...(marker ? { marker } : {}),
        },
    });
    const data = asRecord(raw);
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const items = rawItems
        .map(item => normalizeFile(item, parentId))
        .filter((item): item is CloudFile => item !== null);
    const nextMarker = str(data.next_marker);
    return nextMarker ? { items, nextMarker } : { items };
}

/** 取临时下载直链（播放与下载共用；过期前会重新取） */
export async function aliyunGetDownloadUrl(
    session: AliyunSession,
    driveId: string,
    fileId: string,
): Promise<string> {
    const raw = await authed<unknown>(session, {
        url: '/v2/file/get_download_url',
        method: 'POST',
        data: {
            drive_id: driveId,
            file_id: fileId,
            expire_sec: DOWNLOAD_URL_EXPIRE_SEC,
        },
    });
    const url = str(asRecord(raw).url);
    if (url === '') {
        throw new CloudDriveError('api', '未获取到下载地址');
    }
    return url;
}

/** 新建文件夹（同名时自动改名） */
export async function aliyunCreateFolder(
    session: AliyunSession,
    driveId: string,
    parentId: string,
    name: string,
): Promise<void> {
    await authed<unknown>(session, {
        url: '/adrive/v2/file/createWithFolders',
        method: 'POST',
        data: {
            drive_id: driveId,
            parent_file_id: parentId,
            name,
            type: 'folder',
            check_name_mode: 'auto_rename',
        },
    });
}

/** 移入回收站 */
export async function aliyunRecycleFile(
    session: AliyunSession,
    driveId: string,
    fileId: string,
): Promise<void> {
    await authed<unknown>(session, {
        url: '/v2/recyclebin/trash',
        method: 'POST',
        data: { drive_id: driveId, file_id: fileId },
    });
}

/**
 * 创建上传会话：按分片数声明 part_info_list，返回各分片的上传地址
 * 消费端接口按 10MB 分片，调用方负责把文件切成 partCount 片依次 PUT
 */
export async function aliyunCreateUpload(
    session: AliyunSession,
    driveId: string,
    parentId: string,
    name: string,
    size: number,
    partCount: number,
): Promise<AliyunUploadSession> {
    const partNumbers = Array.from({ length: partCount }, (_, index) => ({
        part_number: index + 1,
    }));
    const raw = await authed<unknown>(session, {
        url: '/adrive/v2/file/createWithFolders',
        method: 'POST',
        data: {
            drive_id: driveId,
            parent_file_id: parentId,
            name,
            type: 'file',
            check_name_mode: 'auto_rename',
            size,
            part_info_list: partNumbers,
            content_hash_name: 'none',
            proof_version: 'v1',
        },
    });
    const data = asRecord(raw);
    const fileId = str(data.file_id);
    const uploadId = str(data.upload_id);
    const rapidUpload = data.rapid_upload === true;
    const rawParts = Array.isArray(data.part_info_list)
        ? data.part_info_list
        : [];
    const parts: AliyunUploadPart[] = rawParts
        .map((item, index) => {
            const part = asRecord(item);
            return {
                partNumber: num(part.part_number) || index + 1,
                uploadUrl: str(part.upload_url),
            };
        })
        .filter(part => part.uploadUrl !== '');
    if (
        fileId === '' ||
        (!rapidUpload && (uploadId === '' || parts.length < partCount))
    ) {
        throw new CloudDriveError('api', '未获取到上传会话');
    }
    return { fileId, uploadId, parts, rapidUpload };
}

/** 完成上传：合并分片、落盘成文件 */
export async function aliyunCompleteUpload(
    session: AliyunSession,
    driveId: string,
    fileId: string,
    uploadId: string,
    parts: readonly AliyunUploadPart[],
): Promise<void> {
    await authed<unknown>(session, {
        url: '/v2/file/complete',
        method: 'POST',
        data: {
            drive_id: driveId,
            file_id: fileId,
            upload_id: uploadId,
            part_info_list: parts.map(part => ({
                part_number: part.partNumber,
                upload_url: part.uploadUrl,
            })),
        },
    });
}
