import { AppBar } from '@/components/layout/AppBar';
import { Screen } from '@/components/layout/Screen';
import { useConfig } from '@/core/config';
import { useBackAction } from '@/hooks/useBackAction';
import { useT } from '@/i18n';

import { CloudBrowser } from './components/CloudBrowser';
import { LoginPanel } from './components/LoginPanel';

/** 云盘页：未登录显示登录面板，已登录进入目录浏览器（登录态由 config 的 userId 驱动） */
export default function CloudDriveScreen() {
    const t = useT();
    const back = useBackAction();
    const userId = useConfig('cloudDrive.aliyun.userId') ?? '';
    if (userId !== '') {
        return <CloudBrowser />;
    }
    return (
        <Screen edges={['bottom']}>
            <AppBar title={t('cloudDrive.title')} leading={back} />
            <LoginPanel />
        </Screen>
    );
}
