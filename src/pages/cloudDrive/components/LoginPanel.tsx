/**
 * 云盘登录面板：获取阿里云盘扫码登录二维码 → 轮询扫码结果
 * 用阿里云盘 App 或支付宝扫码确认即可，不需要开放平台开发者凭证
 * 登录成功由 config 变更驱动外层切到目录页，本组件不负责跳转
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { cloudDrive, toCloudError } from '@/core/cloudDrive';
import { space } from '@/design';
import { useT } from '@/i18n';

import { QrCode } from './QrCode';

import type { CloudQrSession } from '@/core/cloudDrive';

/** 二维码边长（dp） */
const QR_SIZE = 220;

/** 轮询扫码结果的间隔（毫秒） */
const POLL_INTERVAL_MS = 2000;

type LoginPhase = 'idle' | 'waitLogin' | 'scanSuccess' | 'expired' | 'success';

export function LoginPanel() {
    const t = useT();
    const [session, setSession] = useState<CloudQrSession | null>(null);
    const [phase, setPhase] = useState<LoginPhase>('idle');
    const [starting, setStarting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const autoStarted = useRef(false);

    const requestQr = useCallback(async () => {
        setError(null);
        setStarting(true);
        try {
            const next = await cloudDrive.startQrLogin();
            setSession(next);
            setPhase('waitLogin');
        } catch (startError) {
            setError(toCloudError(startError).message);
            setPhase('idle');
        } finally {
            setStarting(false);
        }
    }, []);

    // 进页面自动要一次二维码，省掉一次点击；失败时下面有按钮可重试
    useEffect(() => {
        if (autoStarted.current) {
            return;
        }
        autoStarted.current = true;
        requestQr().catch(() => {});
    }, [requestQr]);

    // 拿到二维码后每 2s 问一次结果；扫码确认 → 换票落库 → 外层切页
    useEffect(() => {
        if (session === null) {
            return;
        }
        if (phase !== 'waitLogin' && phase !== 'scanSuccess') {
            return;
        }
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const tick = async () => {
            try {
                const poll = await cloudDrive.pollQrLogin(session.sid);
                if (cancelled) {
                    return;
                }
                if (poll.status === 'loginSuccess') {
                    setPhase('success');
                    setSession(null);
                    return;
                }
                if (poll.status === 'expired') {
                    setPhase('expired');
                    return;
                }
                setPhase(poll.status);
            } catch (pollError) {
                if (cancelled) {
                    return;
                }
                setError(toCloudError(pollError).message);
                setPhase('idle');
                setSession(null);
                return;
            }
            timer = setTimeout(() => {
                tick().catch(() => {});
            }, POLL_INTERVAL_MS);
        };
        timer = setTimeout(() => {
            tick().catch(() => {});
        }, POLL_INTERVAL_MS);
        return () => {
            cancelled = true;
            if (timer !== undefined) {
                clearTimeout(timer);
            }
        };
    }, [session, phase]);

    const showQr =
        session !== null && (phase === 'waitLogin' || phase === 'scanSuccess');

    return (
        <ScrollView
            contentContainerStyle={styles.root}
            keyboardShouldPersistTaps="handled"
        >
            <Text size="lg" weight="medium">
                {t('cloudDrive.login.title')}
            </Text>
            <Text size="sm" color="textSecondary">
                {t('cloudDrive.login.intro')}
            </Text>

            {showQr ? (
                <View style={styles.qrBox}>
                    <QrCode
                        content={session.qrCodeUrl}
                        size={QR_SIZE}
                        accessibilityLabel={t('cloudDrive.login.qrA11y')}
                    />
                    <Text size="sm" color="textSecondary" style={styles.qrHint}>
                        {t('cloudDrive.login.qrHint')}
                    </Text>
                    <Text
                        size="sm"
                        color="primary"
                        accessibilityLiveRegion="polite"
                    >
                        {phase === 'scanSuccess'
                            ? t('cloudDrive.login.scanned')
                            : t('cloudDrive.login.scanning')}
                    </Text>
                </View>
            ) : (
                <View style={styles.actionBox}>
                    {phase === 'expired' ? (
                        <Text
                            size="sm"
                            color="warning"
                            accessibilityLiveRegion="polite"
                        >
                            {t('cloudDrive.login.expired')}
                        </Text>
                    ) : null}
                    <Button
                        variant="filled"
                        tone="primary"
                        loading={starting}
                        onPress={() => {
                            requestQr().catch(() => {});
                        }}
                    >
                        {phase === 'expired'
                            ? t('cloudDrive.login.refreshQr')
                            : t('cloudDrive.login.scan')}
                    </Button>
                </View>
            )}

            {error !== null ? (
                <Text size="sm" color="danger" accessibilityLiveRegion="polite">
                    {error}
                </Text>
            ) : null}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    root: {
        paddingHorizontal: space.lg,
        paddingTop: space.md,
        gap: space.md,
    },
    qrBox: {
        alignItems: 'center',
        gap: space.sm,
        paddingVertical: space.md,
    },
    qrHint: {
        textAlign: 'center',
    },
    actionBox: {
        alignItems: 'center',
        gap: space.sm,
        paddingVertical: space.md,
    },
});
