import { readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const retired = new Set(['meissa:7b-q4', 'roleplay-cn:8b-q4', 'roleplay-zh:14b-q4', 'roleplay-qwen35:9b-q4', 'qwen2.5:7b']);

/** 仅在文件不存在时采用默认配置，解析错误必须报出以保护原配置。 */
async function readOptional(url) {
    try { return JSON.parse(await readFile(url, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

/** 配置新酒馆，或升级项目以前安装的本地角色扮演连接；用户自配连接沿用原设置。 */
export async function configureTavernChat({ root, profile, defaults }) {
    const destination = new URL('settings.json', profile);
    const current = await readOptional(destination);
    const old = current?.textgenerationwebui_settings;
    const knownLocal = current?.main_api === 'textgenerationwebui' && old?.type === 'ollama' &&
        retired.has(old.ollama_model) && old.server_urls?.ollama?.replace(/\/$/, '') === 'http://127.0.0.1:11435';
    const settings = current || defaults;
    const primary = (await readOptional(new URL('Novel/settings.json', root)) ??
        await readOptional(new URL('Novel/settings.example.json', root)))?.text;
    if (!primary || primary.protocol !== 'openai') return;
    const base = primary.url.replace(/\/chat\/completions\/?$/, '');
    if (!current || knownLocal) {
        settings.main_api = 'openai';
        settings.firstRun = false;
        Object.assign(settings.oai_settings ??= {}, {
            chat_completion_source: 'custom', custom_url: base, custom_model: primary.model,
            stream_openai: true, openai_max_context: primary.context, openai_max_tokens: primary.output,
            max_context_unlocked: true,
        });
        const pending = new URL('settings.' + randomUUID() + '.tmp', profile);
        await writeFile(pending, JSON.stringify(settings, null, 2), { flag: 'wx' });
        await rename(pending, destination);
    }
    // 只给本应用的 Kyrune 地址初始化服务端凭据，其他自定义连接继续使用各自的钥匙。
    if (settings.main_api !== 'openai' || settings.oai_settings?.chat_completion_source !== 'custom' ||
        settings.oai_settings.custom_url !== 'https://kyrune.red/api/v1' || base !== settings.oai_settings.custom_url) return;
    const { serviceKey } = await import('../Novel/text-upstream.mjs');
    const key = await serviceKey(primary);
    if (!key) return;
    const { setConfigFilePath } = await import('../SillyTavern/src/util.js');
    setConfigFilePath(fileURLToPath(new URL('SillyTavern/config.yaml', root)));
    const { SecretManager, SECRET_KEYS } = await import('../SillyTavern/src/endpoints/secrets.js');
    const secrets = new SecretManager({ root: fileURLToPath(profile) });
    if (!secrets.readSecret(SECRET_KEYS.CUSTOM)) secrets.writeSecret(SECRET_KEYS.CUSTOM, key, 'Kyrune');
}
