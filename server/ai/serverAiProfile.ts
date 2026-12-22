// AI 设置保存后同步到这里，供 QQ 机器人等服务端功能复用。
// apiKey 落盘为 AES-256-GCM 密文（secretBox，密钥由 Electron 主进程注入），
// 历史明文读取时原样透传，下次保存自动加密。
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../paths';
import { decryptSecret, encryptSecret } from '../secretBox';
import type { AIProfile } from './types';
import { readStepCredential } from './stepCredential';
import { STEP_PLAN_MARKER, TEAM_DEEPSEEK_MARKER } from '../../shared/aiProviderConfig';
import { isTeamDesktop } from './teamDeepSeek';

const PROFILE_PATH = dataPath('ai-profile.json');

export function saveServerAiProfile(profile: AIProfile): void {
  if (!profile.apiKey) throw new Error('请填写 API Key');
  fs.mkdirSync(path.dirname(PROFILE_PATH), { recursive: true });
  const contents = JSON.stringify({
    provider: profile.provider,
    model: profile.model,
    apiKey: encryptSecret(profile.apiKey),
    baseUrl: profile.baseUrl,
    temperature: profile.temperature,
  }, null, 2);
  const tempPath = PROFILE_PATH + '.tmp';
  fs.writeFileSync(tempPath, contents, { mode: 0o600 });
  fs.renameSync(tempPath, PROFILE_PATH);
}

/** 读取共享 AI 配置；未配置过返回 undefined */
export function loadServerAiProfile(): AIProfile | undefined {
  try {
    const parsed = JSON.parse(fs.readFileSync(PROFILE_PATH, 'utf8'));
    if (parsed?.apiKey) {
      parsed.apiKey = decryptSecret(parsed.apiKey);
      if (parsed.apiKey === TEAM_DEEPSEEK_MARKER && (!isTeamDesktop() || parsed.provider !== 'deepseek' || parsed.baseUrl)) return;
      if (parsed.provider === 'step-plan' && (parsed.apiKey !== STEP_PLAN_MARKER || !readStepCredential())) return;
      if (parsed.apiKey) return parsed as AIProfile;
    }
  } catch { /* 未配置 */ }
  return undefined;
}
