/**
 * 云盘模块契约：账号、文件、任务与对外端口（UX 只经 core/cloudDrive 的 index 引用）
 */

/** 失败归类：UX 据此给出不同的下一步（重新登录 / 稍后重试 / 看具体报错） */
export type CloudDriveErrorKind =
    | 'network'
    | 'unauthorized'
    | 'rateLimited'
    | 'api'
    | 'cancelled'
    | 'unknown';

/** 云盘操作失败；`code` 保留服务端错误码，便于排查 */
export class CloudDriveError extends Error {
    readonly kind: CloudDriveErrorKind;
    readonly code?: string;

    constructor(kind: CloudDriveErrorKind, message: string, code?: string) {
        super(message);
        this.name = 'CloudDriveError';
        this.kind = kind;
        this.code = code;
    }
}

/** 已登录账号（由令牌响应 / 用户信息接口得到） */
export interface CloudAccount {
    readonly userId: string;
    readonly userName: string;
    readonly driveId: string;
}

/** 云盘文件 / 文件夹（归一化后的领域模型，与开放平台原始字段解耦） */
export interface CloudFile {
    readonly id: string;
    readonly parentId: string;
    readonly name: string;
    readonly isFolder: boolean;
    /** 字节数；文件夹为 0 */
    readonly size: number;
    /** 更新时间戳（epoch 毫秒；未知为 0） */
    readonly updatedAt: number;
}

/** 一页目录列表（开放平台按 marker 分页） */
export interface CloudListPage {
    readonly items: readonly CloudFile[];
    readonly nextMarker?: string;
}

/** 扫码登录状态：等待扫码 / 已扫码待确认 / 已确认 / 二维码过期 */
export type CloudQrStatus =
    | 'waitLogin'
    | 'scanSuccess'
    | 'loginSuccess'
    | 'expired';

export interface CloudQrSession {
    /** 二维码内容（授权页 URL），交给二维码渲染成图片 */
    readonly qrCodeUrl: string;
    /** 轮询凭证 */
    readonly sid: string;
}

export interface CloudQrPoll {
    readonly status: CloudQrStatus;
}

export type CloudTaskDirection = 'upload' | 'download';
export type CloudTaskState = 'running' | 'done' | 'failed';

/** 上传 / 下载任务（运行时状态，重启即弃；供界面展示进度） */
export interface CloudTask {
    readonly id: string;
    readonly direction: CloudTaskDirection;
    readonly name: string;
    readonly state: CloudTaskState;
    readonly transferred: number;
    readonly total: number;
    readonly error?: string;
}

/** 上传源：本机文件路径、展示名与字节数 */
export interface CloudUploadInput {
    readonly path: string;
    readonly name: string;
    readonly size: number;
}

/** 云盘端口：UX 经此调用，实现（阿里云盘）在 app/container 注入 */
export interface ICloudDrive {
    isLoggedIn(): boolean;
    getAccount(): CloudAccount | null;
    /** 申请登录二维码（阿里云盘 App / 支付宝扫码确认，无需开发者凭证） */
    startQrLogin(): Promise<CloudQrSession>;
    /** 轮询扫码结果；状态为 loginSuccess 时内部完成换票、设备会话与落库 */
    pollQrLogin(sid: string): Promise<CloudQrPoll>;
    logout(): void;
    list(parentId: string, marker?: string): Promise<CloudListPage>;
    /** 取云盘文件的临时播放直链（内建云盘插件在缓存过期后再次调用） */
    getPlaySource(fileId: string): Promise<CloudMediaSource | null>;
    createFolder(parentId: string, name: string): Promise<void>;
    /**
     * 上传固定目录：云盘根目录下的 MusicFree 文件夹；没有就自动创建，返回文件夹 id
     * 所有上传都放进这个文件夹（结果按登录态缓存，退出登录后失效）
     */
    ensureUploadFolder(): Promise<string>;
    /** 移入云盘回收站（不直接物理删除） */
    removeFile(fileId: string): Promise<void>;
    uploadFile(input: CloudUploadInput, parentId: string): Promise<void>;
    /** 下载到本地下载目录并写入本地音乐库，返回落盘路径 */
    downloadFile(file: CloudFile): Promise<string>;
}

/** 播放源：与 utils 的 MediaSource 同形，这里只声明云盘会用到的字段 */
export interface CloudMediaSource {
    readonly url: string;
    /** 直链复用 TTL（秒）：过期后 SourceCache 会重新向插件要新直链 */
    readonly maxAge: number;
    /** 请求直链时要带的头（如来源页 Referer） */
    readonly headers?: Record<string, string>;
}
