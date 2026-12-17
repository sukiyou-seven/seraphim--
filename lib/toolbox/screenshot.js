'use strict';

const electron = require('electron');
const { desktopCapturer, systemPreferences } = typeof electron === 'object' && electron ? electron : {};

// 「屏幕与窗口截图」：枚举屏幕/窗口缩略图并按区域裁剪。
// 原 picker.js 的截图实现拆到这里；picker.js 现为屏幕取色器。
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function register() {
  return {
    async 'screenshot.sources'(payload) {
      const requested = Array.isArray(payload.types) ? payload.types : (payload.type && payload.type !== 'all' ? [payload.type] : ['screen', 'window']);
      const types = requested.filter((type) => type === 'screen' || type === 'window');
      if (!types.length) throw new Error('请选择屏幕或窗口来源');
      const thumbnailWidth = clamp(Math.round(Number(payload.thumbnailWidth) || 320), 160, 800);
      const thumbnailHeight = clamp(Math.round(Number(payload.thumbnailHeight) || 200), 90, 600);
      if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('screen') === 'denied') {
        throw new Error('没有屏幕录制权限，请在「系统设置 → 隐私与安全性 → 屏幕与系统录音」中允许本应用后重试');
      }
      let sources;
      try {
        sources = await desktopCapturer.getSources({
          types,
          thumbnailSize: { width: thumbnailWidth, height: thumbnailHeight },
          fetchWindowIcons: true
        });
      } catch (err) {
        throw new Error(`获取屏幕来源失败：${err.message}`);
      }
      return {
        sources: sources.map((source) => ({
          id: source.id,
          name: source.name,
          type: source.id.startsWith('screen:') ? 'screen' : 'window',
          thumbnail: source.thumbnail.toDataURL(),
          icon: source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toDataURL() : null
        }))
      };
    },

    async 'screenshot.capture'(payload) {
      const id = payload.id;
      if (!id) throw new Error('请选择要截图的屏幕或窗口');
      const sourceType = String(id).startsWith('screen:') ? 'screen' : 'window';
      let sources;
      try {
        sources = await desktopCapturer.getSources({
          types: [sourceType],
          thumbnailSize: { width: 3840, height: 2160 },
          fetchWindowIcons: false
        });
      } catch (err) {
        throw new Error(`截图失败：${err.message}`);
      }
      const source = sources.find((item) => item.id === id);
      if (!source) throw new Error('对应的屏幕或窗口已不存在，请刷新列表');
      const thumbnail = source.thumbnail;
      if (thumbnail.isEmpty()) throw new Error('没有拿到画面，请检查屏幕录制权限后刷新重试');
      const size = thumbnail.getSize();
      const crop = payload.crop;
      if (!crop) {
        const dataUrl = thumbnail.toDataURL();
        return { name: source.name, dataUrl, size: { width: size.width, height: size.height }, originalSize: { width: size.width, height: size.height } };
      }
      const x = clamp(Math.round(Number(crop.x) || 0), 0, size.width - 1);
      const y = clamp(Math.round(Number(crop.y) || 0), 0, size.height - 1);
      const width = clamp(Math.round(Number(crop.width) || Math.round(Number(crop.w)) || size.width), 1, size.width - x);
      const height = clamp(Math.round(Number(crop.height) || Math.round(Number(crop.h)) || size.height), 1, size.height - y);
      const cropped = thumbnail.crop({ x, y, width, height });
      if (cropped.isEmpty()) throw new Error('裁剪区域无效');
      const dataUrl = cropped.toDataURL();
      return {
        name: source.name,
        dataUrl,
        size: { width, height },
        originalSize: { width: size.width, height: size.height }
      };
    }
  };
}

module.exports = register;
