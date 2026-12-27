import { AppError, ErrorCodes } from '../core/errors.js';
import { HOST_API_VERSION } from './manifest.js';

/**
 * 创建传给插件 activate(context) 的宿主上下文。
 * v1 插件与宿主同进程运行，permissions 仅作声明与展示，不提供安全沙箱（见 docs/PLUGINS.md）。
 *
 * @param {object} deps
 * @param {object} deps.manifest 已校验的 manifest
 * @param {string} deps.pluginDir 插件所在目录（绝对路径）
 * @param {import('../books/formatRegistry.js').FormatRegistry} deps.formats
 * @param {object} deps.logger
 * @returns {{context: object, registrations: Array<{type:string,id:string}>}}
 */
export function createPluginContext({ manifest, pluginDir, formats, logger }) {
  const log = typeof logger?.child === 'function' ? logger.child(`plugin:${manifest.id}`) : logger || {};
  const registrations = [];

  const context = {
    plugin: Object.freeze({ id: manifest.id, name: manifest.name, version: manifest.version, dir: pluginDir }),
    host: Object.freeze({ name: 'DeepFin', apiVersion: HOST_API_VERSION }),
    logger: {
      debug: (m, meta) => log.debug?.(m, meta),
      info: (m, meta) => log.info?.(m, meta),
      warn: (m, meta) => log.warn?.(m, meta),
      error: (m, meta) => log.error?.(m, meta),
    },

    /**
     * 注册书籍格式。插件禁用/卸载时宿主按 pluginId 自动注销。
     * @param {object} spec
     * @param {string} spec.id 格式 id（小写字母/数字/._-，2~64 位，不能与已有格式冲突）
     * @param {string} spec.name 显示名称
     * @param {string[]} spec.extensions 扩展名（不含点）
     * @param {(buffer: Buffer, ctx: {filename?: string, logger?: object}) => Promise<any>|any} spec.parse
     *        返回 { title?, author?, chapters: Array<{title:string, content:string}>, warnings?: string[] }
     * @returns {{id:string,name:string,extensions:string[],source:string,pluginId:string}}
     */
    registerBookFormat(spec) {
      if (!spec || typeof spec !== 'object') {
        throw new AppError(ErrorCodes.FORMAT_INVALID, 'registerBookFormat 需要对象参数', { status: 400 });
      }
      const view = formats.register({
        id: spec.id,
        name: spec.name,
        extensions: spec.extensions,
        parse: spec.parse,
        source: 'plugin',
        pluginId: manifest.id,
      });
      registrations.push({ type: 'bookFormat', id: view.id });
      log.info?.('已注册书籍格式', { formatId: view.id, extensions: view.extensions });
      return view;
    },
  };

  return { context, registrations };
}
