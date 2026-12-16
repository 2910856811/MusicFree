import { AppBar } from '@/components/layout/AppBar';
import { PaperPane } from '@/components/layout/PaperPane';
import { Screen } from '@/components/layout/Screen';
import { useBackAction } from '@/hooks/useBackAction';
import { useT } from '@/i18n';
import { MusicBar } from '@/widgets/MusicBar';

import { CloudMusicSection } from './components/CloudMusicSection';

/**
 * 在线音乐页：把原首页的云盘卡片独立成页，保留云盘歌曲对比与一键下载能力
 * 未登录显示连接入口；已登录展示全部歌曲（不折叠），底部播放条与全 App 一致
 */
export default function OnlineMusicScreen() {
    const t = useT();
    const back = useBackAction();
    return (
        <Screen edges={[]}>
            <AppBar
                title={t('home.cloudMusic.title')}
                leading={back}
                contentWidth="list"
            />
            <PaperPane width="list">
                <CloudMusicSection fullPage />
            </PaperPane>
            <MusicBar />
        </Screen>
    );
}
