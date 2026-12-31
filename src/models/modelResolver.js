import { AppError, ErrorCodes } from '../core/errors.js';
import {
  TASK_BY_ID, THINKING_LEVELS, taskCapability,
} from './taskCatalog.js';

const OVERRIDE_KEYS = new Set(['channelId', 'model', 'thinking']);

function notConfiguredError(task, capability, channelId = null) {
  const label = task?.label || task?.id || capability;
  if (capability === 'embedding') {
    return new AppError(
      ErrorCodes.EMBEDDING_NOT_CONFIGURED,
      `尚未配置 Embedding 模型：请到 设置 → 模型与思考 添加带 embedding 能力的模型，并确认任务「${label}」已分配；也可在 设置 → 高级选项 将检索方式改为「本地关键词（BM25）」`,
      { status: 400, details: { setting: 'channels', taskId: task?.id || 'embedding', capability } },
    );
  }
  return new AppError(
    ErrorCodes.MODEL_NOT_CONFIGURED,
    `尚未配置${capability === 'image' ? '画图' : '文本'}模型：请到 设置 → 模型与思考 添加提供商通道与 API Key，并确认任务「${label}」已分配可用模型`,
    { status: 400, details: { setting: 'channels', taskId: task?.id || null, capability, ...(channelId ? { channelId } : {}) } },
  );
}

function findModel(channel, modelId) {
  return (channel?.models || []).find((m) => m.id === modelId) || null;
}

function hasCapability(model, capability) {
  return Boolean(model && Array.isArray(model.capabilities) && model.capabilities.includes(capability));
}

function normalizeOverride(override) {
  if (override === undefined || override === null) return null;
  if (typeof override !== 'object' || Array.isArray(override)) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 'override 必须是对象', { status: 400, details: { field: 'override' } });
  }
  for (const key of Object.keys(override)) {
    if (!OVERRIDE_KEYS.has(key)) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, `override 不支持字段：${key}（仅支持 channelId / model / thinking，且只对本次调用生效）`, { status: 400, details: { field: `override.${key}` } });
    }
  }
  const out = {};
  if (override.channelId !== undefined && override.channelId !== null && override.channelId !== '') {
    if (typeof override.channelId !== 'string' || override.channelId.length > 80) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'override.channelId 必须是字符串（≤80 字）', { status: 400, details: { field: 'override.channelId' } });
    }
    out.channelId = override.channelId.trim();
  }
  if (override.model !== undefined && override.model !== null && override.model !== '') {
    if (typeof override.model !== 'string' || override.model.length > 200) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'override.model 必须是字符串（≤200 字）', { status: 400, details: { field: 'override.model' } });
    }
    out.model = override.model.trim();
  }
  if (override.thinking !== undefined && override.thinking !== null && override.thinking !== '') {
    if (typeof override.thinking !== 'string' || !THINKING_LEVELS.includes(override.thinking)) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, `override.thinking 只能是 ${THINKING_LEVELS.join(' / ')}`, { status: 400, details: { field: 'override.thinking' } });
    }
    out.thinking = override.thinking;
  }
  return out;
}

/**
 * 解析某任务最终使用的通道/模型/思考强度（不落盘）。
 * 优先级：override（仅本次）→ taskModels[taskId]（显式分配）→ 自动（按能力选首个可用通道/模型）。
 *
 * @param {object} effective settings.getEffective()（含迁移后的 channels 与完整 taskModels）
 * @param {string} taskId
 * @param {{channelId?:string, model?:string, thinking?:string}|null} [override]
 * @returns {{taskId:string, capability:string, channel:object, channelId:string, model:string, thinking:string, fallbackModel:string|null, source:'override'|'task'|'auto', modelEntry:object, fallbackEntry:object|null}}
 */
export function resolveFromEffective(effective, taskId, override = null) {
  const task = TASK_BY_ID[taskId];
  if (!task) throw new AppError(ErrorCodes.MODEL_TASK_NOT_FOUND, `未知的模型任务：${taskId}`, { status: 400, details: { taskId } });
  const capability = taskCapability(taskId);
  const channels = Array.isArray(effective?.channels) ? effective.channels : [];
  const tm = effective?.taskModels?.[taskId] || {};
  const ov = normalizeOverride(override) || {};

  let channel = null;
  let modelId = null;
  let source = 'auto';

  const pickFromChannel = (ch) => {
    const m = (ch?.models || []).find((x) => hasCapability(x, capability));
    return m ? m.id : null;
  };

  if (ov.channelId || ov.model) {
    source = 'override';
    if (ov.channelId) {
      channel = channels.find((c) => c.id === ov.channelId);
      if (!channel) {
        throw new AppError(ErrorCodes.MODEL_CHANNEL_NOT_FOUND, `本次临时切换的通道不存在（${ov.channelId}），请重新选择`, {
          status: 400, details: { taskId, channelId: ov.channelId, field: 'override.channelId' },
        });
      }
      if (ov.model) {
        modelId = ov.model;
        const m = findModel(channel, modelId);
        if (!m) {
          throw new AppError(ErrorCodes.MODEL_NOT_FOUND, `本次临时切换的模型不存在于通道「${channel.name}」（${modelId}）`, {
            status: 400, details: { taskId, channelId: channel.id, model: modelId, field: 'override.model' },
          });
        }
        if (!hasCapability(m, capability)) {
          throw new AppError(ErrorCodes.MODEL_CAPABILITY_MISMATCH, `本次临时切换的模型「${modelId}」不具备 ${capability} 能力，不能用于「${task.label}」`, {
            status: 400, details: { taskId, channelId: channel.id, model: modelId, required: capability, actual: m.capabilities || [] },
          });
        }
      } else {
        modelId = pickFromChannel(channel);
        const m = modelId ? findModel(channel, modelId) : null;
        if (!m) {
          // 通道存在但没有任何该能力模型 → 能力不匹配
          throw new AppError(ErrorCodes.MODEL_CAPABILITY_MISMATCH, `通道「${channel.name}」中没有具备 ${capability} 能力的模型，不能用于「${task.label}」`, {
            status: 400, details: { taskId, channelId: channel.id, required: capability },
          });
        }
      }
    } else {
      // 只给 model：在通道中按能力查找（优先任务/默认通道）
      const matches = [];
      for (const ch of channels) {
        const m = (ch.models || []).find((x) => x.id === ov.model);
        if (m) matches.push({ ch, m });
      }
      const capMatches = matches.filter((x) => hasCapability(x.m, capability));
      if (capMatches.length === 0) {
        if (matches.length === 0) {
          throw new AppError(ErrorCodes.MODEL_NOT_FOUND, `本次临时切换的模型不存在（${ov.model}）`, { status: 400, details: { taskId, model: ov.model, field: 'override.model' } });
        }
        throw new AppError(ErrorCodes.MODEL_CAPABILITY_MISMATCH, `本次临时切换的模型「${ov.model}」不具备 ${capability} 能力，不能用于「${task.label}」`, {
          status: 400, details: { taskId, model: ov.model, required: capability, actual: matches[0].m.capabilities || [] },
        });
      }
      const preferred = capMatches.find((x) => x.ch.id === tm.channelId) || capMatches[0];
      channel = preferred.ch; modelId = preferred.m.id;
    }
  } else if (tm.channelId || tm.model) {
    source = 'task';
    if (!tm.channelId || !tm.model) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, `任务「${task.label}」的分配不完整（channelId 与 model 需同时设置），请到 设置 → 模型与思考 重新分配`, {
        status: 400, details: { taskId },
      });
    }
    channel = channels.find((c) => c.id === tm.channelId);
    if (!channel) {
      throw new AppError(ErrorCodes.MODEL_CHANNEL_NOT_FOUND, `任务「${task.label}」分配的通道已不存在（${tm.channelId}），请到 设置 → 模型与思考 重新分配`, {
        status: 400, details: { taskId, channelId: tm.channelId },
      });
    }
    modelId = tm.model;
    const m = findModel(channel, modelId);
    if (!m) {
      throw new AppError(ErrorCodes.MODEL_NOT_FOUND, `任务「${task.label}」分配的模型已不存在（${modelId}），请到 设置 → 模型与思考 重新分配`, {
        status: 400, details: { taskId, channelId: channel.id, model: modelId },
      });
    }
    if (!hasCapability(m, capability)) {
      throw new AppError(ErrorCodes.MODEL_CAPABILITY_MISMATCH, `任务「${task.label}」需要 ${capability} 能力模型，但当前分配「${modelId}」不具备该能力，请到 设置 → 模型与思考 重新选择`, {
        status: 400, details: { taskId, channelId: channel.id, model: modelId, required: capability, actual: m.capabilities || [] },
      });
    }
  } else {
    // 自动：按通道顺序选首个具备该能力的模型
    for (const ch of channels) {
      const id = pickFromChannel(ch);
      if (id) { channel = ch; modelId = id; break; }
    }
    if (!channel) throw notConfiguredError(task, capability);
  }

  const modelEntry = findModel(channel, modelId);
  if (!modelEntry) throw notConfiguredError(task, capability, channel?.id || null);

  // 思考强度：override.thinking → 任务设置 → auto；非文本任务只能 auto。
  let thinking = ov.thinking !== undefined ? ov.thinking : (tm.thinking || 'auto');
  if (!THINKING_LEVELS.includes(thinking)) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, `任务「${task.label}」思考强度无效：${thinking}`, { status: 400, details: { taskId, field: 'thinking' } });
  }
  if (capability !== 'text') {
    if (thinking !== 'auto') {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, `任务「${task.label}」不是文本任务，不能设置思考强度`, { status: 400, details: { taskId, field: 'thinking' } });
    }
    thinking = 'auto';
  }

  // 图片任务备用模型：仅当与当前通道兼容时生效（临时切换到别的通道时不强行沿用旧备用模型）。
  let fallbackEntry = null;
  let fallbackModel = null;
  if (task.allowFallback && tm.fallbackModel && (!ov.channelId && !ov.model || tm.channelId === channel.id)) {
    const fb = findModel(channel, tm.fallbackModel);
    if (fb) {
      if (!hasCapability(fb, 'image')) {
        throw new AppError(ErrorCodes.MODEL_CAPABILITY_MISMATCH, `任务「${task.label}」的备用模型「${tm.fallbackModel}」不具备 image 能力，请重新选择`, {
          status: 400, details: { taskId, channelId: channel.id, model: tm.fallbackModel, required: 'image', actual: fb.capabilities || [] },
        });
      }
      fallbackEntry = fb;
      fallbackModel = fb.id;
    } else if (!ov.channelId && !ov.model) {
      throw new AppError(ErrorCodes.MODEL_NOT_FOUND, `任务「${task.label}」的备用模型已不存在（${tm.fallbackModel}），请到 设置 → 模型与思考 重新选择`, {
        status: 400, details: { taskId, channelId: channel.id, model: tm.fallbackModel },
      });
    }
  }

  return {
    taskId, capability, channel, channelId: channel.id, model: modelId, thinking,
    fallbackModel, fallbackEntry, source, modelEntry,
  };
}

/** 从 SettingsStore 解析（供适配器与测试使用）。 */
export function resolveTaskModel(settings, taskId, override = null) {
  return resolveFromEffective(settings.getEffective(), taskId, override);
}

/** 列出所有可用（具备某能力）的模型，供临时切换 UI 使用。 */
export function listCapabilityModels(effective, capability) {
  const out = [];
  const channels = Array.isArray(effective?.channels) ? effective.channels : [];
  for (const ch of channels) {
    for (const m of (ch.models || [])) {
      if (hasCapability(m, capability)) {
        out.push({ channelId: ch.id, channelName: ch.name, provider: ch.provider, model: m.id, thinking: Boolean(m.thinking) });
      }
    }
  }
  return out;
}
