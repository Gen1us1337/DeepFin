#!/usr/bin/env node
/**
 * 知鱼 DeepFin —— 本地 HTTP 服务入口。
 *
 *   node server.js            （或 npm start / start.bat）
 *
 * 启动流程：
 *   1. 读取项目根 .env.local 到 process.env（不覆盖已存在的环境变量）
 *   2. createApp({ rootDir, dataDir, env }) 装配服务并加载 data/ 下的设置、书库、插件、口味数据
 *   3. 仅监听 127.0.0.1，端口优先级：设置 server.port（data/settings.json 或 .env.local 的 PORT）→ 8787
 *
 * 可选环境变量：PORT、DEEPFIN_DATA_DIR（数据目录，默认 <项目根>/data）、DEEPFIN_LOG_LEVEL（debug|info|warn|error）
 * 密钥只从 .env.local / data/settings.json 读取，绝不打印。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from './src/config/env.js';
import { createApp } from './src/app.js';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

function main() {
  // 1) 加载 .env.local（已存在的环境变量优先，便于临时覆盖）
  let envFileLoaded = false;
  try {
    const parsed = loadEnvFile(path.join(ROOT_DIR, '.env.local'));
    envFileLoaded = Object.keys(parsed).length > 0;
  } catch (err) {
    console.error(`[DeepFin] 读取 .env.local 失败：${err?.message || err}`);
  }

  const dataDir = process.env.DEEPFIN_DATA_DIR ? path.resolve(process.env.DEEPFIN_DATA_DIR) : path.join(ROOT_DIR, 'data');

  createApp({ rootDir: ROOT_DIR, dataDir, env: process.env })
    .then(async (app) => {
      let info;
      try {
        info = await app.start({ host: '127.0.0.1' });
      } catch (err) {
        if (err?.code === 'EADDRINUSE') {
          console.error(`[DeepFin] 端口 ${process.env.PORT || ''} 已被占用：请关闭占用该端口的程序，或在 data/settings.json / .env.local 中修改 PORT`);
        } else {
          console.error(`[DeepFin] 启动失败：${err?.message || err}`);
        }
        process.exitCode = 1;
        return;
      }
      const s = app.services.settings.getEffective();
      console.log('============================================');
      console.log(`  知鱼 DeepFin v${app.config.version}  （本地工作台 · 里程碑 1 后端）`);
      console.log(`  地址：${info.url}`);
      console.log(`  数据目录：${app.config.dataDir}`);
      console.log(`  配置：${envFileLoaded ? '.env.local 已加载' : '.env.local 未找到/为空'}；文本模型 ${app.services.llm.isConfigured() ? '已配置' : '未配置'}；向量检索 ${app.services.embedding.isConfigured() ? '已配置' : '本地关键词'}`);
      console.log(`  对外 API：${info.url}/api/v1/health  ·  API Token：${s.apiToken.enabled ? '已启用' : '未启用（仅本机）'}`);
      console.log('  按 Ctrl+C 停止服务');
      console.log('============================================');

      let closing = false;
      const shutdown = async (signal) => {
        if (closing) return;
        closing = true;
        console.log(`\n[DeepFin] 收到 ${signal}，正在关闭服务…`);
        try {
          await app.close();
        } catch (err) {
          console.error(`[DeepFin] 关闭时出错：${err?.message || err}`);
        }
        process.exit(0);
      };
      process.on('SIGINT', () => { shutdown('SIGINT'); });
      process.on('SIGTERM', () => { shutdown('SIGTERM'); });
    })
    .catch((err) => {
      console.error(`[DeepFin] 初始化失败：${err?.message || err}`);
      process.exitCode = 1;
    });
}

main();
