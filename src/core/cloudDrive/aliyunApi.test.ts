import CryptoJS from 'crypto-js';

import { extractRefreshToken } from './aliyunApi';

function encodeBizExt(payload: unknown): string {
    const json = JSON.stringify(payload);
    return CryptoJS.enc.Base64.stringify(CryptoJS.enc.Utf8.parse(json));
}

describe('extractRefreshToken', () => {
    it('从 bizExt 的 pds_login_result 里解出 refreshToken', () => {
        const bizExt = encodeBizExt({
            pds_login_result: {
                refreshToken: 'refresh-abc-123',
                accessToken: 'ignored',
            },
        });
        expect(extractRefreshToken(bizExt)).toBe('refresh-abc-123');
    });

    it('缺字段 / 空串 / 非法 base64 返回空串', () => {
        expect(extractRefreshToken('')).toBe('');
        expect(extractRefreshToken(encodeBizExt({ other: 1 }))).toBe('');
        expect(extractRefreshToken('!!!not-base64!!!')).toBe('');
    });
});
